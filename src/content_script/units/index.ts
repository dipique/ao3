import type { UnitClass } from '#content_script/Unit.js'

import { ApplyTagSets } from './ApplyTagSets.ts'
import { AutoExcludeHidden } from './AutoExcludeHidden.ts'
import { CacheStateButton } from './CacheStateButton.tsx'
import { CacheWorkPage } from './CacheWorkPage.ts'
import { CaptureMarkButtons } from './CaptureMarkButtons.ts'
import { CollapsibleDashboard } from './CollapsibleDashboard.ts'
import { CompletionToolbar } from './CompletionToolbar.tsx'
import { CompressSearchUrls } from './CompressSearchUrls.ts'
import { DefaultSearchLanguage } from './DefaultSearchLanguage.ts'
import { DefaultSearchCompletion, DefaultSearchCrossovers } from './DefaultSearchRadios.ts'
import { DefaultSearchWordCount } from './DefaultSearchWordCount.ts'
import { FandomToolbar } from './FandomToolbar.tsx'
import { FilterSeriesToolbar, FilterWorkToolbar } from './FilterEntityToolbars.tsx'
import { FilterToolbar } from './FilterToolbar.tsx'
import { HideAuthorToolbar } from './HideAuthorToolbar.tsx'
import { HideFilters } from './HideFilters.ts'
import { HideWorks } from './HideWorks.tsx'
import { HighlightAuthors } from './HighlightAuthors.ts'
import { HighlightSeries, HighlightWorks } from './HighlightEntities.ts'
import { HighlightTags } from './HighlightTags.ts'
import { KeepMarkedForLater } from './KeepMarkedForLater.ts'
import { OptionsUpdater } from './OptionsUpdater.tsx'
import { ReaderMode } from './ReaderMode.ts'
import { RequiredTagsToolbar } from './RequiredTagsToolbar.tsx'
import { ReviewTrackedLists } from './ReviewTrackedLists.tsx'
import { SearchFilteredListing } from './SearchFilteredListing.tsx'
import { SearchMarkedForLater } from './SearchMarkedForLater.tsx'
import { SearchReadWorks } from './SearchReadWorks.tsx'
import { SearchSeriesWorks } from './SearchSeriesWorks.tsx'
import { SearchTagWorks } from './SearchTagWorks.tsx'
import { SearchTextResults } from './SearchTextResults.tsx'
import { Stats } from './Stats/Stats.ts'
import { StyleTweaks } from './StyleTweaks.tsx'
import { SyncNotice } from './SyncNotice.ts'
import { TagSetDrag } from './TagSetDrag.ts'
import { TagToolbar } from './TagToolbar.tsx'
import { TextReplace } from './TextReplace.ts'
import { TextReplaceTools } from './TextReplaceTools.tsx'
import { Tools } from './Tools.tsx'
import { UpdateWorkBlurb } from './UpdateWorkBlurb.ts'
import { WordCountToolbar } from './WordCountToolbar.tsx'

export const UNITS = [
  // First: it copies the work's text as AO3 served it, before any unit decorates it.
  CacheWorkPage,
  StyleTweaks,
  // After StyleTweaks so it takes over #workskin's width (its inline width wins
  // over StyleTweaks' stylesheet rule) and measures the resulting column width.
  ReaderMode,
  CollapsibleDashboard,
  // Before TextReplace: these copy the work's summary as the author wrote it.
  KeepMarkedForLater,
  UpdateWorkBlurb,
  // Before TextReplace too: it copies each blurb as AO3 drew it, to keep on a press.
  CacheStateButton,
  // Before TextReplace, which may rewrite a tag's text, and before every unit
  // that reads tag links: the tags it adds are ordinary tag links to them.
  ApplyTagSets,
  TextReplace,
  // After TextReplace, whose spans are what its underlines and click-to-edit hang on.
  TextReplaceTools,
  HideWorks,
  // Runs after HideWorks so it can count the works HideWorks marked as hidden.
  FilterToolbar,
  // Beside HideWorks: it weighs the same works, and turns the ones a rule takes
  // away outright into exclusions in AO3's own filter, so the next search never
  // fetches them.
  AutoExcludeHidden,
  HighlightTags,
  // After HighlightTags: a tag can't be both highlighted and hidden, but if a
  // page ever matched both rules, hiding should be what the reader sees.
  HideFilters,
  HighlightAuthors,
  HighlightWorks,
  HighlightSeries,
  CompressSearchUrls,
  DefaultSearchLanguage,
  DefaultSearchWordCount,
  DefaultSearchCompletion,
  DefaultSearchCrossovers,
  CaptureMarkButtons,
  // The context-menu decorators. Subscribe/mute/mark-for-later were folded into
  // the author and work menus, so they're no longer separate units.
  TagToolbar,
  // Beside the tag menus: dragging a tag onto another opens the tag set editor.
  TagSetDrag,
  RequiredTagsToolbar,
  FandomToolbar,
  HideAuthorToolbar,
  FilterWorkToolbar,
  FilterSeriesToolbar,
  WordCountToolbar,
  CompletionToolbar,
  SearchMarkedForLater,
  // After SearchMarkedForLater, whose button its own sits next to.
  SearchReadWorks,
  // After SearchReadWorks, whose subnav item its own sits next to.
  ReviewTrackedLists,
  SearchSeriesWorks,
  SearchTagWorks,
  SearchTextResults,
  SearchFilteredListing,
  Tools,
  Stats,
  OptionsUpdater,
  // Last: a toast about sync, independent of everything the page itself shows.
  SyncNotice,
] as UnitClass[]
