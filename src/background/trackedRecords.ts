import { copyLabel, getArchiveLink, LIST_VERSION, lists, options, planRecordMigration, READ_RECORD_PREFIX, storageKeys } from '#common'

/**
 * The read records an older build kept for the tracked review, one per list,
 * are moved onto the lists' offline copies at start-up
 * ({@link planRecordMigration}), so the review goes on where it was, and
 * then removed. With the records gone, running it again finds nothing.
 */

/** At start: move the tracked lists' read records onto their copies, then remove them, and the review's old gathering claim. */
export async function migrateReadRecords(): Promise<void> {
  await browser.storage.local.remove('cache.trackedReviewClaim')
  const keys = (await storageKeys()).filter(key => key.startsWith(READ_RECORD_PREFIX))
  if (!keys.length)
    return
  const option = await options.get('trackedLists')
  const raw = await browser.storage.local.get(keys)
  const records = new Map(Object.entries(raw).map(([key, value]) => [key.slice(READ_RECORD_PREFIX.length), value]))
  if (!records.size)
    return
  const stored = await lists.readAll()
  // A tag's or a series' page lists its works where only the content script
  // knows to look, so a copy of one isn't made here: its list is read again by
  // date instead, which for a series is one read anyway.
  const plan = planRecordMigration(records, option.lists, stored, list => (list.kind === 'tag-works' || list.kind === 'series-works'
    ? null
    : { v: LIST_VERSION, scrapedAt: 0, ids: '', descriptor: { sourceId: list.kind, label: copyLabel(list), listUrl: getArchiveLink(list.url) } }))
  if (Object.keys(plan.writes).length)
    await lists.rewrite(all => ({ ...all, ...plan.writes }))
  await browser.storage.local.remove(plan.drop)
}
