import { ADDON_CLASS, chapterDates } from '#common'
import { fetchArchiveDocument } from '#content_script/archiveDoc.ts'
import { unitReading } from '#content_script/Unit.js'
import React from '#dom'

import { lacksChapter } from './chapterDates.ts'
import { finishAtValueElement, formatDuration } from './utils.tsx'

type StatElements = {
  label: string
  value: string | Element
  klass: string
}[]

export class ChapterStats extends unitReading('showChapterDate', 'showChapterFinish', 'showChapterTime', 'showChapterWords', 'wordsPerMinute') {
  static override get name() { return 'ChapterStats' }
  override get enabled() {
    return (
      this.options.showChapterWords
      || this.options.showChapterTime
      || this.options.showChapterFinish
      || this.options.showChapterDate
    )
  }

  override async ready(): Promise<void> {
    // Find all chapters (multiple can exist on same page when viewing entire work)
    const chapters = this.root.querySelectorAll('#chapters > div.chapter')

    if (chapters.length === 0)
      return

    this.logger.debug('Adding to chapters: ', chapters)

    const dates = this.options.showChapterDate
      ? await this.getChapterDates(chapters)
      : []

    for (const chapter of chapters) {
      // Find note after the chapter title and summary, notes etc.
      const lastPrefaceModule = chapter.querySelector(
        '.chapter.preface.group:first-of-type > :last-child',
      )!

      const chapterStats: StatElements = []

      if (
        this.options.showChapterWords
        || this.options.showChapterTime
        || this.options.showChapterFinish
      ) {
        this.addWordsAndTime(chapter, chapterStats)
      }

      if (this.options.showChapterDate) {
        // TODO: Is it published or updated date?
        const workId = new URL(document.location.toString()).pathname.split('/')[2]
        const value = dates[Number.parseInt(chapter.id.substring(8)) - 1]
        chapterStats.push({
          label: 'Published:',
          value: <a href={`https://archiveofourown.org/works/${workId}/navigate`}>{value}</a>,
          klass: 'published',
        })
      }

      const moduleElement = (
        <div
          id="chapter-stats"
          class={`${ADDON_CLASS}  ${ADDON_CLASS}--chapter-stats module`}
          role="complementary"
        >
          <h3 class="heading">Chapter stats:</h3>
          <blockquote class="meta">
            <dl class="stats">
              {chapterStats.map(({ label, value, klass }) => {
                return (
                  <div>
                    <dt class={klass}>{label}</dt>
                    <dd class={klass}>{value}</dd>
                  </div>
                )
              })}
            </dl>
          </blockquote>
        </div>
      )

      // Insert the stats mode at the end of the modules
      lastPrefaceModule.parentNode!.insertBefore(
        this.own(moduleElement),
        lastPrefaceModule.nextSibling,
      )
    }
  }

  addWordsAndTime(chapter: Element, chapterStats: StatElements): void {
    // Find the text element or abort
    const chapterTextElement = chapter.querySelector(
      '.userstuff[role="article"]',
    )
    if (!chapterTextElement)
      return

    // Count the amount of words
    const chapterText = chapterTextElement.textContent!
    const chapterWordCount = chapterText.split(/\s+/).length

    // Turn into total minutes
    const totalMinutes = chapterWordCount / this.options.wordsPerMinute
    // Calc total seconds
    const totalSeconds = totalMinutes * 60

    if (this.options.showChapterWords) {
      chapterStats.push({
        label: 'Words:',
        value: `${chapterWordCount}`,
        klass: 'words',
      })
    }
    if (this.options.showChapterTime) {
      chapterStats.push({
        label: 'Reading time:',
        value: `${formatDuration(totalSeconds)}`,
        klass: 'reading-time',
      })
    }
    if (this.options.showChapterFinish) {
      chapterStats.push({
        label: 'Finish reading at:',
        value: finishAtValueElement(totalSeconds),
        klass: 'finish-at',
      })
    }
  }

  async getChapterDates(chapters: NodeListOf<Element>): Promise<string[]> {
    // Get last (usually current) chapter number
    const lastChapter = chapters[chapters.length - 1]!
    const lastChapterNum = Number.parseInt(lastChapter.id.substring(8)) - 1

    const workId = new URL(document.location.toString()).pathname.split('/')[2]

    if (!workId)
      return []

    let dates = await chapterDates.read(workId)

    if (dates === undefined || lacksChapter(dates, lastChapterNum)) {
      this.logger.debug('Cached chapter dates were', JSON.stringify(dates), 'Fetching...')
      const read: string[] = []
      dates = read
      try {
        const navigateUrl = `https://archiveofourown.org/works/${workId}/navigate`
        const doc = await fetchArchiveDocument(navigateUrl)
        const chapterDatetimes = doc.querySelectorAll(
          '.chapter.index li .datetime',
        )
        for (const chapterDatetime of chapterDatetimes)
          read.push(chapterDatetime.textContent!.slice(1, -1))

        await chapterDates.update(workId, () => read)
      }
      catch (err) {
        this.logger.error(err)
      }
    }

    return dates
  }
}
