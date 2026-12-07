import { isContextInvalidatedError, isExtensionContextValid } from './extensionContext.ts'

/**
 * The name of every key in `storage.local`, with no value read: the store holds
 * megabytes of cached work text, and a caller looking for the keys of one
 * prefix must not pay for all of it. None on a page the extension was reloaded
 * under.
 */
export async function storageKeys(): Promise<string[]> {
  if (!isExtensionContextValid())
    return []
  try {
    return await browser.storage.local.getKeys()
  }
  catch (error) {
    if (isContextInvalidatedError(error))
      return []
    throw error
  }
}
