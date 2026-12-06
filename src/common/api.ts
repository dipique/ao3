import type { Tag } from './data.ts'
import type { ArchiveForm } from './markedForLater.ts'
import type { RuleTiming } from './ruleTiming.ts'
import type { UsagePart } from './syncCodec.ts'
import type { AnswerRefusal } from './syncConsistency.ts'
import type { toast } from './toast/toast.tsx'

import { isContextInvalidatedError, isExtensionContextValid } from './extensionContext.ts'

/**
 * What a receiver sends back for every message it handles. Wrapped, so a
 * handler's `undefined` or `false` is still an answer, and its error is told
 * apart from a value. The key is not `ok`: some values carry an `ok` of their
 * own, and a bare reply from a background on the previous build must not be
 * read as an envelope.
 */
type Reply
  = | { ao3eReply: 'value', value: unknown }
    | { ao3eReply: 'error', name: string, message: string }

/** A handler in another context failed; its message is the handler's own. */
export class ApiError extends Error {
  override name = 'ApiError'
}

/** The method a message asks for and its arguments, where it is a request this receiver has a handler for. */
function requestFor(handlers: ReadonlyMap<string, unknown>, message: unknown): [string, unknown[]] | undefined {
  if (!message || typeof message !== 'object' || Array.isArray(message))
    return undefined
  for (const [method, args] of Object.entries(message)) {
    if (handlers.has(method) && Array.isArray(args))
      return [method, args]
  }
  return undefined
}

/**
 * The reply to `message` from `handlers`, or undefined when it is not theirs to
 * answer. Never rejects: a handler's error is logged here, where its stack is,
 * and only its name and message go back.
 */
export function answer(handlers: ReadonlyMap<string, (...args: any[]) => Promise<unknown>>, message: unknown): Promise<Reply> | undefined {
  const request = requestFor(handlers, message)
  if (!request)
    return undefined
  const [method, args] = request
  return (async (): Promise<Reply> => {
    try {
      return { ao3eReply: 'value', value: await handlers.get(method)!(...args) }
    }
    catch (error) {
      console.error(`[api] ${method} failed`, error)
      return error instanceof Error
        ? { ao3eReply: 'error', name: error.name, message: error.message }
        : { ao3eReply: 'error', name: 'Error', message: String(error) }
    }
  })()
}

function isReply(response: unknown): response is Reply {
  if (!response || typeof response !== 'object')
    return false
  const kind = (response as { ao3eReply?: unknown }).ao3eReply
  return kind === 'value' || kind === 'error'
}

/**
 * What a sender makes of a response: the value, a thrown {@link ApiError}, or
 * undefined where nothing answered. Anything that is not an envelope is a bare
 * reply from a background on the previous build, and is taken as it is.
 */
export function unwrap(response: unknown): unknown {
  if (!isReply(response))
    return response
  if (response.ao3eReply === 'error')
    throw new ApiError(response.message)
  return response.value
}

type Handler = (...args: any[]) => Promise<unknown>

/** This context's handlers, one per method, all answered by one `onMessage` listener. */
const handlers = new Map<string, Handler>()
let listening = false

/**
 * Hold the channel only for a message this context has a handler for, so one
 * no handler here knows is answered with nothing at once. Chrome takes no
 * promise from a listener, hence `true` and `sendResponse`.
 */
function listen(): void {
  if (listening)
    return
  listening = true
  browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse: (response: unknown) => void) => {
    const reply = answer(handlers, message)
    if (!reply)
      return false
    void reply.then(sendResponse)
    return true
  })
}

class APIMethod<Name extends string, Fn extends (...args: any) => Promise<any>> {
  private readonly name: Name

  constructor(name: Name) {
    this.name = name
  }

  async sendToBackground(...args: Parameters<Fn>): Promise<Awaited<ReturnType<Fn>> | undefined> {
    // An orphaned content script has nothing to send to — see
    // {@link file://./extensionContext.ts}. Resolving undefined keeps a stale
    // tab quiet, as nothing answering does.
    if (!isExtensionContextValid())
      return undefined
    let response: unknown
    try {
      response = await browser.runtime.sendMessage({ [this.name]: args })
    }
    catch (error) {
      if (!isContextInvalidatedError(error))
        throw error
      return undefined
    }
    return unwrap(response) as Awaited<ReturnType<Fn>> | undefined
  }

  /** Rejects where the tab has nothing listening, so a caller can try another tab. */
  async sendToTab(tabId: number, ...args: Parameters<Fn>): Promise<Awaited<ReturnType<Fn>> | undefined> {
    return unwrap(await browser.tabs.sendMessage(tabId, { [this.name]: args })) as Awaited<ReturnType<Fn>> | undefined
  }

  addListener(handler: Fn): void {
    if (handlers.has(this.name))
      throw new Error(`${this.name} already has a handler in this context`)
    handlers.set(this.name, handler)
    listen()
  }
}

function createAPI<const API extends { [k: string]: (...args: any) => Promise<any> }>() {
  return new Proxy({} as { [k: string]: APIMethod<string, any> }, {
    get(api, prop: string) {
      return api[prop] ??= new APIMethod<typeof prop, API[typeof prop]>(prop)
    },
  }) as {
    [K in keyof API]: K extends string ? APIMethod<K, API[K]> : never
  }
}

/**
 * What an AO3 tab made of a Marked for Later request it was asked to run.
 *
 * The archive's own list is changed by a request AO3 has to accept, and the
 * extension normally makes that request itself. Where it won't be accepted from
 * an extension origin, a page already *on* AO3 can make it instead — see
 * {@link file://./../content_script/markForLater.ts}. The answer comes back as a
 * value rather than as a rejection, because a message that crosses contexts
 * loses everything about an error except its text anyway, and the caller has to
 * tell "no tab heard this" from "a tab tried and AO3 said no". Where AO3 did
 * answer, its status and `Retry-After` come too, so a 429 the tab was given can
 * be waited out by the page that asked.
 */
export type MarkDelegation = { ok: true } | { ok: false, error: string, status?: number, retryAfter?: string | null }

/** Lightweight backup descriptor for the options UI (no heavy options blob). */
export type BackupKind = 'daily' | 'pre-restore' | 'pre-sync' | 'sync-held' | 'sync-declined'
export interface BackupSummary {
  key: string
  createdAt: number
  date: string
  kind: BackupKind
  label: string
}

export interface SyncUsage {
  used: number
  quota: number
  overheadBytes: number
  /** How the bytes past the overhead split between the synced copy's parts; absent while it can't be read whole. */
  parts?: Record<UsagePart, number>
}

/**
 * What turning sync on did. Refused when the cloud copy was written at a higher
 * sync version than this build speaks: this build can't safely read it or write
 * over it.
 */
export type SetSyncResult
  = | { ok: true }
    | { ok: false, reason: 'newer-version', remoteVersion: number, version: number }

/**
 * Why an answer to sync's question was refused: the synced settings can't be
 * read whole ({@link AnswerRefusal}), or, for an answer that replaces this
 * browser's settings, their backup couldn't be saved (`unbacked`), which the
 * question now records, so a second press goes ahead.
 */
export type HeldRefusal = AnswerRefusal | 'unbacked'

/**
 * What answering sync's question did. Over synced settings that can't be read
 * whole, nothing was backed up, sent, applied or cleared; where this browser's
 * backup couldn't be saved, nothing was applied. Not `resolved`, with nothing
 * refused: nothing was asked.
 */
export interface HeldAnswer { resolved: boolean, refused?: HeldRefusal }

export interface SyncStatus {
  enabled: boolean
  lastError: string
  lastSyncAt: number
  generation: number
  dirty: boolean
}

export const api = /* @__PURE__ */ createAPI<{
  getTag: (linkUrl: string) => Promise<Tag | undefined>
  toast: (...args: Parameters<typeof toast>) => Promise<void>
  openOptionsPage: () => Promise<void>
  runMigrations: () => Promise<void>

  /**
   * Post one of the forms that put a work on Marked for Later or take it off,
   * from a tab that is already on AO3. Sent to a tab, never to the background.
   */
  submitListForm: (form: ArchiveForm) => Promise<MarkDelegation>

  setSyncEnabled: (enabled: boolean) => Promise<SetSyncResult>
  /**
   * Answer what sync asks: a sync update held back by the deletion guard, or
   * which settings to keep as sync turned on over synced settings that differ
   * (`accept` uses the synced ones). `resolved: false` when nothing was asked,
   * or the answer was refused.
   */
  resolveHeldSync: (choice: 'accept' | 'keep') => Promise<HeldAnswer>
  /**
   * Replace synced settings that still can't be read whole past the wait with
   * this browser's, under a new ID. `replaced: false` where there is nothing
   * to replace, or this browser's own settings can't stand in.
   */
  replaceSyncedCopy: () => Promise<{ replaced: boolean }>
  /** Which build the background is running, for the options page to compare with its own. */
  getBuildInfo: () => Promise<{ buildId: string, syncVersion: number }>
  clearSyncedData: () => Promise<void>
  getSyncUsage: () => Promise<SyncUsage>
  getSyncStatus: () => Promise<SyncStatus>
  listBackups: () => Promise<BackupSummary[]>
  restoreBackup: (key: string) => Promise<void>

  /** Add one pass of the rules to the stored record of them. */
  recordRuleTiming: (entry: RuleTiming) => Promise<void>
}>()
