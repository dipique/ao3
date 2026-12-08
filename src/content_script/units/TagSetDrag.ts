import { ADDON_CLASS, consolidateDraft } from '#common'
import { dropClasses } from '#content_script/attributes.ts'
import { extensionAlive } from '#content_script/extensionAlive.js'
import { openTagSetEditor } from '#content_script/tagSetEditor.js'
import { unitReading } from '#content_script/Unit.js'
import { getTagFromElement } from '#content_script/utils.js'

/** The tags of a work in a listing: its fandoms and its tag list. */
const TAG_LINKS = '.blurb .fandoms a.tag, .blurb ul.tags a.tag'
/** A bookmark's own tags, which are the bookmarker's and not the work's. */
const BOOKMARK_TAGS = '.own'

/** On the tag a dragged tag would be dropped on now. */
const DROP_TARGET_CLASS = `${ADDON_CLASS}--tag-drop-target`

/** The drag's own data type, beside the link AO3's tag carries anyway. */
const DRAG_TYPE = 'application/x-ao3e-tag'

/**
 * Everything one run set up, at module scope so the static `clean()`, which
 * runs before every re-run, can take it down: the listeners, and the class on
 * the tag a drag is over.
 */
let detach: Array<() => void> = []

function teardown(): void {
  detach.forEach(fn => fn())
  detach = []
}

/** The tag link at `node` in a listing, with its name; null for anything else. */
function tagAt(node: EventTarget | null): { link: HTMLAnchorElement, name: string } | null {
  if (!(node instanceof Element))
    return null
  const found = node.closest<HTMLAnchorElement>(TAG_LINKS)
  const link = found?.closest(BOOKMARK_TAGS) ? null : found
  const name = link ? getTagFromElement(link).name.trim() : ''
  return link && name ? { link, name } : null
}

/**
 * Dragging one of a listing's tags onto another opens the tag set editor on
 * a Consolidate set of the two: the dragged tag a synonym of the one it was
 * dropped on (see `consolidateDraft`). The tag links are AO3's own, which the
 * browser already drags, so this only listens: one set of listeners on the
 * document covers the listing and any search view drawn into it.
 *
 * Only while tag sets are on, since a set saved while they're off would
 * change nothing on the page.
 */
export class TagSetDrag extends unitReading('rules', 'tagSets') {
  static override get name() { return 'TagSetDrag' }
  override get enabled() { return this.options.tagSets.enabled }

  static override async clean(): Promise<void> {
    teardown()
  }

  override async ready(): Promise<void> {
    teardown()
    const { rules, tagSets } = this.options

    let dragged: string | null = null
    let over: HTMLAnchorElement | null = null
    const mark = (link: HTMLAnchorElement | null): void => {
      if (over === link)
        return
      if (over)
        dropClasses(over, DROP_TARGET_CLASS)
      over = link
      over?.classList.add(DROP_TARGET_CLASS)
    }
    const end = (): void => {
      dragged = null
      mark(null)
    }

    const listen = <K extends keyof DocumentEventMap>(type: K, handler: (event: DocumentEventMap[K]) => void): void => {
      document.addEventListener(type, handler)
      detach.push(() => document.removeEventListener(type, handler))
    }

    listen('dragstart', (event) => {
      const tag = tagAt(event.target)
      dragged = tag?.name ?? null
      if (tag)
        event.dataTransfer?.setData(DRAG_TYPE, tag.name)
    })

    listen('dragover', (event) => {
      if (dragged === null)
        return
      const tag = tagAt(event.target)
      if (!tag || consolidateDraft(dragged, tag.name) === null) {
        mark(null)
        return
      }
      event.preventDefault()
      if (event.dataTransfer)
        event.dataTransfer.dropEffect = 'link'
      mark(tag.link)
    })

    listen('drop', (event) => {
      if (dragged === null)
        return
      const tag = tagAt(event.target)
      const draft = tag ? consolidateDraft(dragged, tag.name) : null
      end()
      if (!draft)
        return
      event.preventDefault()
      if (!extensionAlive())
        return
      openTagSetEditor({ draft, tagSets, rules, at: { x: event.clientX, y: event.clientY } })
    })

    listen('dragend', end)
    detach.push(() => mark(null))
  }
}
