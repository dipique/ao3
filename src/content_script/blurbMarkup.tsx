import type { AuthorRef, BlurbFields, BlurbStats, SeriesRef, TagRef } from '#common'

import { authorFromURL, authorHref, authorText, categoryClass, chaptersComplete, entityIdFromURL, RATING_CLASSES, STAT_NAMES, tagUrlFromName, warningClass } from '#common'
import React from '#dom'

/** What relative archive links are read against, wherever the markup was parsed. */
const ARCHIVE = 'https://archiveofourown.org'

const STAT_LABELS: Record<keyof BlurbStats, string> = {
  words: 'Words',
  chapters: 'Chapters',
  comments: 'Comments',
  kudos: 'Kudos',
  bookmarks: 'Bookmarks',
  hits: 'Hits',
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A tag link for the blurb, keeping the address it came with. */
function tagLink(tag: TagRef): HTMLElement {
  return (<a class="tag" href={tag.href ?? tagUrlFromName(tag.name)}>{tag.name}</a>) as HTMLElement
}

/** One symbol in the blurb's `ul.required-tags`, in the markup AO3's sprite expects. */
function symbol(className: string, text: string): HTMLElement {
  return (
    <li>
      <a class="help symbol question modal" title="Symbols key" href="/help/symbols_key">
        <span class={className} title={text}><span class="text">{text}</span></span>
      </a>
    </li>
  ) as HTMLElement
}

/** Links joined the way AO3 joins them: ", " between. */
function commaJoined(links: HTMLElement[]): (HTMLElement | string)[] {
  return links.flatMap((link, index) => (index ? [', ', link] : [link]))
}

/** Markup as nodes, through a template so nothing in it loads or runs before it is placed. */
function fragmentOf(html: string): DocumentFragment {
  const template = document.createElement('template')
  template.innerHTML = html
  return template.content
}

/** A listing blurb in AO3's own markup, saying what `fields` say. */
export function buildBlurb(fields: BlurbFields): HTMLLIElement {
  const { workId, rating, warnings, categories, stats, date } = fields
  const byline = fields.authors.length
    ? commaJoined(fields.authors.map(author => (<a rel="author" href={authorHref(author)}>{authorText(author)}</a>) as HTMLElement))
    : [fields.byline || 'Anonymous']
  const warningNames = warnings.map(tag => tag.name)
  const complete = chaptersComplete(stats.chapters)

  const requiredTags = (
    <ul class="required-tags">
      {rating ? symbol(`${RATING_CLASSES[rating] ?? 'rating-notrated'} rating`, rating) : null}
      {warningNames.length ? symbol(`${warningClass(warningNames)} warnings`, warningNames.join(', ')) : null}
      {categories.length ? symbol(`${categoryClass(categories)} category`, categories.join(', ')) : null}
      {symbol(complete ? 'complete-yes iswip' : 'complete-no iswip', complete ? 'Complete Work' : 'Work in Progress')}
    </ul>
  )

  const tagItems = [
    ...warnings.map(tag => (<li class="warnings"><strong>{tagLink(tag)}</strong></li>)),
    ...fields.relationships.map(tag => (<li class="relationships">{tagLink(tag)}</li>)),
    ...fields.characters.map(tag => (<li class="characters">{tagLink(tag)}</li>)),
    ...fields.freeforms.map(tag => (<li class="freeforms">{tagLink(tag)}</li>)),
  ]

  const summaryEl = (<blockquote class="userstuff summary" />) as HTMLElement
  summaryEl.append(fragmentOf(fields.summaryHtml))

  const statRows: (HTMLElement | null)[] = [
    fields.language ? (<dt class="language">Language:</dt>) as HTMLElement : null,
    fields.language ? (<dd class="language">{fields.language}</dd>) as HTMLElement : null,
  ]
  for (const name of STAT_NAMES) {
    const value = stats[name]
    if (value)
      statRows.push((<dt class={name}>{`${STAT_LABELS[name]}:`}</dt>) as HTMLElement, (<dd class={name}>{value}</dd>) as HTMLElement)
  }

  const heading = (
    <h4 class="heading">
      <a href={`/works/${workId}`}>{fields.title}</a>
      {' by '}
      {...byline}
      {fields.restricted ? (<img alt="(Restricted)" title="Restricted" src="/images/lockblue.png" width="15" height="15" />) : null}
    </h4>
  ) as HTMLElement

  // AO3 marks an anonymous work's blurb and header with this class, which is
  // what `getBlurb` reads.
  const anonymousClass = fields.authors.length ? '' : 'anonymous '
  const header = (
    <div class={`${anonymousClass}header module`}>
      {heading}
      <h5 class="fandoms heading">
        <span class="landmark">Fandoms:</span>
        {' '}
        {...commaJoined(fields.fandoms.map(tagLink))}
      </h5>
      {requiredTags}
      {date ? (<p class="datetime">{date.display}</p>) : null}
    </div>
  ) as HTMLElement
  // Where a real blurb keeps the timestamp `parseWork` reads.
  header.prepend(document.createComment(` updated_at=${date?.epoch ?? 0} `))

  const series = fields.series.length
    ? [
        (<h6 class="landmark heading">Series</h6>) as HTMLElement,
        (
          <ul class="series">
            {...fields.series.map(s => (
              <li>
                {'Part '}
                <strong>{String(s.part)}</strong>
                {' of '}
                <a href={`/series/${s.id}`}>{s.name}</a>
              </li>
            ))}
          </ul>
        ) as HTMLElement,
      ]
    : []

  return (
    <li id={`work_${workId}`} class={`${anonymousClass}work blurb group`} role="article">
      {header}
      <h6 class="landmark heading">Tags</h6>
      <ul class="tags commas">{...tagItems}</ul>
      <h6 class="landmark heading">Summary</h6>
      {summaryEl}
      {...series}
      <dl class="stats">{...statRows}</dl>
    </li>
  ) as HTMLElement as HTMLLIElement
}

/** A byline link: its address and text as written, and the author it names, if it names one. */
function authorOf(link: HTMLAnchorElement): AuthorRef {
  const href = link.getAttribute('href') ?? ''
  const author = authorFromURL(new URL(href, ARCHIVE).href) ?? { userId: '' }
  return { ...author, text: link.textContent?.trim() ?? '', href }
}

/** A tag link as a {@link TagRef}, keeping its address as written. */
function tagOf(link: Element): TagRef {
  return { name: link.textContent?.trim() ?? '', href: link.getAttribute('href') ?? '' }
}

/** The `a.tag` links in one of the work page's `dd.<type>.tags` cells. */
function metaTags(meta: Element, type: string): TagRef[] {
  return [...meta.querySelectorAll(`dd.${type}.tags a.tag`)].map(tagOf)
}

/** A work page's `2026-02-12` as midnight UTC in epoch seconds, and as a blurb's `12 Feb 2026`. */
function workDate(text: string | undefined): { epoch: number, display: string } | null {
  const match = text?.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match)
    return null
  const [, year, month, day] = match.map(Number) as [number, number, number, number]
  return {
    epoch: Date.UTC(year, month - 1, day) / 1000,
    display: `${day} ${MONTHS[month - 1]} ${year}`,
  }
}

/**
 * What a work's own page says its blurb would, or null if `doc` isn't one — a
 * login page, an adult-content gate, a notice that the work is gone. The
 * series it is part of are left to {@link workPageSeries}.
 */
export function workPageFields(doc: Document, workId: string): BlurbFields | null {
  const meta = doc.querySelector('dl.work.meta')
  const preface = doc.querySelector('#workskin > .preface.group')
  const titleEl = preface?.querySelector('h2.title.heading')
  if (!meta || !preface || !titleEl)
    return null

  const authors = [...preface.querySelectorAll<HTMLAnchorElement>('h3.byline a[rel=author]')]
    .map(authorOf)
  const stat = (name: string): string => meta.querySelector(`dl.stats dd.${name}`)?.textContent?.trim() ?? ''
  const stats: BlurbStats = {}
  for (const name of STAT_NAMES) {
    const value = stat(name)
    if (value)
      stats[name] = value
  }

  return {
    workId,
    title: titleEl.textContent?.trim() || '(untitled)',
    authors,
    byline: authors.length ? undefined : preface.querySelector('h3.byline')?.textContent?.trim() || 'Anonymous',
    restricted: !!titleEl.querySelector('img[title="Restricted"]'),
    fandoms: metaTags(meta, 'fandom'),
    rating: metaTags(meta, 'rating')[0]?.name || null,
    warnings: metaTags(meta, 'warning').filter(tag => tag.name),
    categories: metaTags(meta, 'category').map(tag => tag.name).filter(Boolean),
    relationships: metaTags(meta, 'relationship'),
    characters: metaTags(meta, 'character'),
    freeforms: metaTags(meta, 'freeform'),
    series: [],
    summaryHtml: preface.querySelector('.summary blockquote.userstuff')?.innerHTML ?? '',
    language: meta.querySelector('dd.language')?.textContent?.trim() || null,
    stats,
    // "Updated:" or "Completed:" when there has been one, else the day it went up.
    date: workDate(stat('status') || stat('published')),
  }
}

/** A "Part 2 of …" entry's series, from its link and the number before it. */
function seriesOf(entry: Element): SeriesRef | null {
  const link = entry.querySelector('a[href*="/series/"]')
  const id = link ? entityIdFromURL(link.getAttribute('href') ?? '', 'series', ARCHIVE) : undefined
  if (!link || !id)
    return null
  const part = Number(entry.textContent?.match(/Part\s+(\d+)/)?.[1] ?? 1)
  return { id, name: link.textContent?.trim() ?? '', part }
}

/** The series a work's own page says it is part of. */
export function workPageSeries(doc: Document): SeriesRef[] {
  return [...doc.querySelectorAll('dl.work.meta dd.series .position')].flatMap(entry => seriesOf(entry) ?? [])
}

/** The epoch in a blurb's `<!-- updated_at=N -->` comment, or 0. */
function updatedAt(el: Element): number {
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_COMMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const match = node.textContent?.match(/updated_at=(\d+)/)
    if (match)
      return Number(match[1])
  }
  return 0
}

/** The text of a required-tags symbol ("F/F, Gen"), as its values. */
function symbolValues(el: Element | null): string[] {
  return (el?.textContent ?? '').split(',').map(s => s.trim()).filter(Boolean)
}

/** A listing blurb's tags of one type, as links. */
function listedTags(li: Element, typeClass: string): TagRef[] {
  return [...li.querySelectorAll(`:not(.own) > ul.tags li.${typeClass} a.tag`)].map(tagOf).filter(tag => tag.name)
}

/** What a listing blurb, as AO3 drew it, says: so it can be drawn again, or edited. */
export function fieldsFromBlurb(li: Element): BlurbFields {
  const titleLink = li.querySelector('.header h4.heading a[href*="/works/"]')
  const workId = li.id.match(/work_(\d+)/)?.[1]
    ?? (titleLink ? entityIdFromURL(titleLink.getAttribute('href') ?? '', 'works', ARCHIVE) : undefined)
    ?? ''
  const stats: BlurbStats = {}
  for (const name of STAT_NAMES) {
    const value = li.querySelector(`dl.stats dd.${name}`)?.textContent?.trim()
    if (value)
      stats[name] = value
  }
  const listedWarnings = listedTags(li, 'warnings')
  const epoch = updatedAt(li)
  const display = li.querySelector('p.datetime')?.textContent?.trim() ?? ''

  return {
    workId,
    title: titleLink?.textContent?.trim() ?? '(untitled)',
    authors: [...li.querySelectorAll<HTMLAnchorElement>('.heading a[rel=author]')].map(authorOf),
    restricted: !!li.querySelector('img[title="Restricted"]'),
    fandoms: [...li.querySelectorAll('.fandoms a.tag')].map(tagOf),
    rating: li.querySelector('.required-tags .rating')?.textContent?.trim() || null,
    warnings: listedWarnings.length
      ? listedWarnings
      : symbolValues(li.querySelector('.required-tags .warnings')).map(name => ({ name })),
    categories: symbolValues(li.querySelector('.required-tags .category')),
    relationships: listedTags(li, 'relationships'),
    characters: listedTags(li, 'characters'),
    freeforms: listedTags(li, 'freeforms'),
    series: [...li.querySelectorAll('ul.series > li')].flatMap(entry => seriesOf(entry) ?? []),
    summaryHtml: li.querySelector('blockquote.userstuff.summary')?.innerHTML.trim() ?? '',
    language: li.querySelector('dd.language')?.textContent?.trim() || null,
    stats,
    date: epoch || display ? { epoch, display } : null,
  }
}
