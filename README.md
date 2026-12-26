# AO3 Enhancements

A browser extension for Firefox and Chrome that adds configurable tools to [Archive of Our Own](https://archiveofourown.org): instant search and filtering over lists AO3 can't sort, your own per-work marks, rules that hide or highlight works, tracked searches with a review of what's new, text replacement, a reader mode, settings sync with backups, offline exports, and a number of smaller tweaks.

It began as a fork of [jsmnbom/ao3-enhancements](https://github.com/jsmnbom/ao3-enhancements) and has grown well beyond it. It is **not published in any extension store**: to use it, [build it and load it yourself](#installation).

## Features

The options live behind the **AO3 Enhancements** menu the extension adds to AO3's header (the floating toolbar and your browser's extension settings open them too). Setting names below are in bold, as the options page labels them; its search box (press `/`) finds any of them.

Some features are on out of the box: the statistics, a narrower reading column, collapsing works that list more than seven fandoms, the instant search views and tracked lists. Everything else is off until you turn it on.

### Reading a work

- Work statistics: **Reading time** and **Finish reading at**, worked out from your **Reading speed**, plus a **Kudos/hits ratio**, wherever a work's stats line appears.
- Chapter statistics: **Word count**, **Reading time**, **Finish reading at** and **Last updated** on each chapter as you read.
- **Show statistics in columns** puts each statistic's value under a small label instead of running them together, so a work's statistics still fit on one row.
- **Reader mode**: Ctrl+scroll or a pinch over the work text resizes and reflows it instead of zooming the page, and handles at its edges set the reading width. Remembered per device. Right-clicking a handle opens the same menu as the work's title, so you can set a mark from anywhere in the work.
- **Narrow the work text** and **Force text alignment** for works that are hard to read as posted.
- **Text replacement**: find-and-replace rules for the displayed text of a work's summary, notes and chapters, with case, whole-word and across-formatting options. The work itself is untouched.
  - **Editing tools on the work page** underline replaced text (click it to edit the rule) and turn any text you select into a new rule.

### Browsing and searching

- Instant search views load a whole listing into one page, with a text search that reads words, "quoted phrases", OR (or ||), NOT (or a leading -) and parentheses as AO3's search does (a single word in quotes matches only as a whole word), sorting (by date, length, kudos, kudos %, hits, comments, bookmarks and more), and include/exclude filters for your marks, rating, warnings, category, fandom, relationship, character, additional tags, language and completion, and ranges of word count, kudos % and score. They're offered on:
  - your Marked for Later page, which **Search your Marked for Later list** replaces with one;
  - your History and Marked for Later pages, as a "Search read items" button (**Search the works you've read**; needs work marks);
  - uncommon tags, which AO3 lists but won't sort or filter (**Search an uncommon tag's works**);
  - series pages (**Search a series' works**);
  - works search results (**Search text-search results**);
  - filtered listings, a tag's, an author's or a collection's works, which AO3 already sorts and filters (**Search a filtered listing's works**, off until you switch it on).
- **Maximum works to load** caps how much a view fetches, and it asks before loading part of a bigger listing; **Results per page** sets the paging. Each view keeps a copy of its list between visits and opens on it without asking AO3 again for as long as **Reload your own lists** (Marked for Later, read works and the review; a day to start with) or **Reload listings** (every other view; every time to start with) says. When Marked for Later, read works, a filtered listing or a works search sorted by date updated is due, it reads back only as far as its last reload went, a page at a time, starting from the page you are on, and the view's Refresh button reads the whole list again whenever it is pressed. A reload you stop, or AO3 cuts short, keeps what it had read.
- **Default language** and **Default word count** pre-fill AO3's Sort & Filter sidebar and search forms when you haven't picked a value.
- **Word count menu** and **Completion menu**: click a work's word count or chapter total to filter by length, or to complete or in-progress works.
- **Compress filter URLs** shortens the address a long set of filters produces, so it stays under AO3's length limit.

### Menus and page controls

- **Right-click menus** (long-press on touch) on tags, fandoms, authors and works let you act on them without leaving the page. Tags, fandoms and authors each have their own switch; works and series get a menu when rules, marks or **Mark a work for later** are on.
  - **Menu on tags**: include or exclude the tag in Sort & Filter, or hide, always-show or highlight it everywhere. It also covers the rating, warning, category and completion symbols on each work.
  - **Menu on fandoms**: the same for fandoms, filtered by tag id from a bundled list, so it works for any fandom rather than only those the sidebar lists.
  - **Hide or highlight an author**, **Subscribe to an author** and **Mute an author** (the last two need you logged in to AO3).
  - **Mark a work for later** adds "Mark for later" and "Mark as read" to a work's menu (needs you logged in). On a work's own page these, and a mark that takes the work off Marked for Later, don't reload it, so you keep your place. On your Marked for Later list's search view every work carries the Marked for Later clock whether this is on or not, and you mark a work read there from its menu.
    - Its **Button beside titles** puts an outlined clock beside each work you haven't read or saved; one click or tap adds the work to Marked for Later.
- **Open menus with a left-click** makes a plain click open the menu instead of following the link; Shift+click still follows it.
- The browser's own right-click menu also gets entries to hide or always-show a tag, an author or one of an author's pseuds.
- A floating button in the corner of AO3 pages holds quick actions: open the options, switch the menus off, toggle reader mode or the text replacement tools, "Track this search", and, with **Reveal filtered works** on, a peek at the works your filters hid and those by authors you muted on AO3.
- **Collapsible dashboard sidebar** folds away the sidebar on your own user pages.
- **Extension theme** (follow AO3, light or dark) for the extension's own pages and menus, and **Hide "muted author" notices**.
- **Dark skin for AO3** restyles AO3 itself to look like the options page in its dark theme — its palette, rounded fields and panels, outlined buttons — on top of any site skin you chose on AO3. The extension's own menus and search view follow it.

### Customize search results

- **Rules**: one list for hiding, collapsing, always-showing or highlighting works by tag (any tag, or one type such as fandom or character), author, work or series, matched exactly, by substring or by regular expression. Rules can also be added straight from the menus above.
  - Each rule has a priority from 0 to 9: when several match a work, the highest wins, and always-show wins a tie. A "hide tag" rule takes just the tag itself out of tag lists and the sidebar. Rules can be disabled without deleting them, and highlight colours can be set per target.
  - In instant search views and offline copies every work gets a score from the rules matching it, each worth its priority + 1: hide and collapse rules subtract theirs, always-show and highlight rules add theirs. When several rules match one tag, only the one with the highest priority counts. Sort by Score, or hover a work's title to see it. Highlight rules have a priority too, used only for scoring.
- **Tag sets** change how a work's tags are shown and matched. Each set has an action, input tags and output tags, and applies wherever a work's tags show: listings, work pages, instant search views and offline copies. Sets apply in the order you arrange them, so one set can act on tags another added. The rules see the changed tags.
  - **Consolidate**: if a work has any of the synonyms, the prime tag shows in their place. A tag can be a synonym of several primes, which splits it in two.
  - **De-duplicate**: if a work has the prime tag, its synonyms are hidden.
  - **Specify**: if a work has any of the specific tags, the general tags are hidden — say, Tree and Plant when the work has Oak Tree or Maple Tree.
  - **Deconstruct**: if a work has the tag, its component tags show in its place.
  - **Combine**: if a work has all of the tags, the combined tags show in their place.
  - **Transform**: if a work has all of the tags, the added tags show as well.
  - In a listing, drag one work's tag onto another tag to add a set from the page: the editor opens as a Consolidate set with the dragged tag as the synonym and the other as the prime tag.
  - An output of Deconstruct, Combine or Transform can have a type of its own (fandom, relationship, character or additional tag), and joins that type's group, starting one where the work has none. Otherwise it takes the type of the tag it replaces. Hovering an added tag names the tags it replaced or was added for.
  - Saving a Consolidate set offers to point the exact rules on its synonyms at the prime, delete them or leave them. A rule left on a tag that a set always replaces is marked as having no effect. Excluding a Consolidate prime or a Deconstruct component from AO3's search excludes the tags it stands for too.
- **Show original tags**, a pill on the floating toolbar wherever tag sets or Hide Tag rules change a page's tags, shows every work's tags as AO3 lists them, and the sidebar rows Hide Tag rules take out, until you switch it back. Rules still go by the changed tags. It stays on this browser only; an offline copy's work page has the same pill, for as long as the page is open.
- **Crossovers** hides works listing more than a set number of fandoms. Languages are left to AO3's own Language filter, through **Default language** above.
- **Works already Marked for Later** takes the works on your Marked for Later list out of AO3's own listings (needs you logged in). It goes by the list as your Marked for Later search view last loaded it, plus what you've saved or removed since, and no Always show rule brings a work back: one already on the list can't go on it again. For as long as **Reload your own lists** says, the same list answers a work's menu for whether it is saved, without asking AO3. Instant search views leave this to their Status filter, and your History and Marked for Later pages are left alone.
- **Collapse or hide** decides whether the works those two take out shrink to a line saying why, with a button to show them, or disappear entirely. Rules and marks decide this for themselves.
- **Show what matched** names the tag, fandom or author behind a collapsed work, with a button to exclude it in the sidebar.
- **Exclude hidden works from the search** adds whatever hid a work to AO3's own Sort & Filter exclusions, so the next page of results isn't mostly hidden works. Nothing is submitted for you. A minimum priority (0 by default) keeps weaker rules out of the search: they still hide works, but aren't excluded.

### Marks and progress

- **Work marks**: mark a work Read, or give it a verdict (Favorite, Good, Boring, Bad, Gross, Hot, Dark, Feelsy, Fluff, No, Abandoned), from its menu, and an icon shows the mark wherever the work is listed. A mark can carry a description of what you mean by it, shown beside it in the options and on hover where you mark a work. Marks are kept by the extension, not on AO3; pressing AO3's own "Mark as Read" records one too.
- Any mark can hide its works from listings. Marks can be renamed, reordered and given other icons (among them rating badges and content-warning icons), and you can add your own.
- **Rating grid**: press R on a work, on AO3 or in an offline copy, to see every mark in colour as a grid of large buttons. Each one clicked moves up into a row of the work's marks, and the grid stays open for the next; R, Escape or a click outside closes it. Pin it (top right) to save the marks only when it closes, so a work on Marked for Later comes off the list once. Its rearrange button lets you drag the tiles into the order your marks are listed in everywhere.
- The Ongoing mark ("Mark as ongoing…") records the chapter you reached and an optional wait-until date; instant search views then show the work as Ready, Waiting or Caught up.

### Tracked lists

- **Tracked lists** gather the new and updated works from saved searches, filtered listings, uncommon tags and series into one review, under a "Tracked" item on your readings page. Lists → Review sets how far you've reviewed and how many works a review aims for, and Start Review opens it.
- Add a list with "Track this search" on the floating toolbar, or by switching on tracking on its row under Lists → Saved lists. Every list is titled for what it searches ("Character: Draco Malfoy") until you retitle it. A title you type that another list has is refused, and two lists that share one, as two searches of the same thing do, are pointed out. Retitle lists, stop or start tracking them, or remove them there: one row per list, with a filter, and a sort by name, status or when its offline copy was last refreshed.
- Every list you track, and every works search, uncommon tag, series or filtered listing you've opened in an instant search view, is a saved list on that browser, kept with its title whether it's tracked or not. Only tracked lists sync: stopping tracking keeps the list saved where it is, and takes it off your other browsers, unless they hold a copy of it or you changed it there.
- To change what a saved list searches, tracked or not, use "View/Edit" on its row under Lists → Saved lists: it opens the list's search, and once you have changed it (the Sort & Filter sidebar, the search form, the instant search view's filters) the floating toolbar offers "Update". The list keeps the title you gave it and, if it's tracked, its place in your review; its old offline copies make way for the new search's, and the update can be undone. This works with Tracked lists switched off. A page that searches what a tracked list does, filtered differently, offers the same through "Track or update…".
- A review covers a range of days, oldest first. Mark whatever deserves marking, then "Mark reviewed" moves on to the next range. Works you've already marked read or saved for later are left out.

### Sync and backups

- **Sync settings across devices** keeps your settings in the browser's own synced storage, so they follow you to other browsers signed in to the same account. Cached lists and work text are never synced. While it is on, the switch heads a panel that says whether sync is working, when it last synced, anything that needs your attention, and how much of the roughly 100 KB quota is in use.
  - Turning it on over settings already synced backs up this browser's first, even with daily backups off. If both this browser and your synced settings hold settings of their own that differ, it asks whether to keep this browser's or use the synced ones, and changes nothing until you answer; either way, what is replaced is backed up first. A browser whose settings are all at their defaults simply takes the synced ones, and synced settings all at their defaults simply take this browser's. Two browsers turning sync on at about the same time don't replace each other's settings either, nor do two keeping their own at about the same time: whichever receives the other's is asked the same way.
  - An incoming update that would delete a large part of your rules, marks, text replacements or tracked lists is held until you choose "Keep this browser's settings" or "Accept the update", and AO3 pages tell you when that happens. Your settings are backed up as it is held, and again as you accept it if you changed them since, even with daily backups off. If that backup can't be saved, the first press changes nothing and the panel says your settings aren't backed up; a second press accepts anyway. Choosing to use the synced settings when asked works the same way. The panel lists what the update would remove and what each answer does. Browsers running different versions of the sync format pause rather than overwrite each other.
  - Synced settings that arrive only partway, with a part missing or not matching the rest, are taken to be still on their way from another browser: they aren't applied, and answering a question over them either way is refused until they're whole, since they can be neither backed up first nor used. If they still aren't whole 30 minutes after they started arriving, the panel says they're inconsistent and, where this browser holds settings of its own, offers to replace them with this browser's; your other browsers then ask before using those wherever their own differ, backing theirs up first.
- **Keep daily backups** takes a local snapshot the first time you change a setting each day, keeping as many as **Number of daily backups to keep**. **Restore a backup** lists every snapshot, newest first: the daily ones, and those taken around turning on sync, a restore, or a sync update you held back or declined, the newest ten of each; one that would hold just what the newest of its kind holds isn't saved again. A second press of a snapshot's Restore rolls back to it, backing up your current settings first.

### Your data and offline exports

- **Import & export your settings** saves every setting, rule and mark to a file (everything, options only, or cache only) or loads one back. A settings file from the original AO3 Enhancements can be imported too.
- **Learned fandom ids**: the fandom, character and relationship tag ids the extension picks up as you browse, which you can export or clear.
- A saved list's offline copy, under Lists → Saved lists, downloads, with the full text of its works, as one self-contained HTML file that runs the same instant search view offline, on any device, with no extension installed. So do your own Marked for Later and read works, as the tiles under Lists → User profile lists, and the range you're reviewing, as This review under Lists → Review. Lists → Offline reading holds the rest of it.
  - Fetching runs one job at a time, waits out AO3's rate limits, and can be stopped and continued later.
  - In an export, a work opens from the file however you open it, a new tab included; its page has reader mode, its title's menu of marks, a **Jump to chapter** list for a work of more than one chapter, and a floating toolbar to jump back to the top, down to the comments, or open the menu of marks. The **Status** filter's **Cached** value tells cached works from the rest. The filters open on the layout the list had on AO3, and remember yours while the browser keeps the file's storage.
  - Marks you make while reading an export can be saved from it and replayed here with **Changes made in an export**. Each saved file holds every change that browser still has, so the newest one is all you need to load. Once a file is saved, **Clear exported changes** removes the changes in it from the browser. A work you marked read that AO3 couldn't take off Marked for Later, while it was down for instance, is sent with your next import if it's still marked read by then.
  - A newer export opened in the same browser keeps the marks you made in older ones that you haven't imported yet, and removes from the browser the changes the extension had already imported when it was made.
  - **Save comments with cached works** caches every page of a work's comments with its text, one more request per page, and an export shows them under the work; the comment count in its stats leads to them.
  - **Cache button beside titles** puts a download icon before each work's title, on listings, instant search views and the work's own page, showing whether its blurb and text are cached. Click it to cache the blurb as the page shows it, again to fetch and cache the text, and again to remove both.
  - **Cached work text** and **Discard unneeded blurbs automatically** control what is kept on disk between exports. **Download all cached** writes every cached work into one export, whichever list it came from, without asking AO3 for anything.
  - Safari won't run scripts in a local file. `src/site/serve.py` is a standard-library Python server for opening a folder of exports over your network instead.

### The options page

- One category at a time, picked from a rail that also lists the open category's sections and, as the page scrolls, marks the one being read; on a narrow window the rail is a row of chips.
- Settings search (`/` to focus, Escape to clear) looks across every category, and the rail narrows to the categories with a match.
- A switch in the top bar flips between light and dark. It sets the same choice as **Extension theme**.
- A link anchor on every setting, and on every category and section.
- Settings that **Right-click menus** switches off hang beneath it, and are greyed out, with the reason, while it is off.
- **Debug mode** logs what the extension is doing to the browser's developer console, which helps when reporting a problem.
- **Impersonate user requests** gets the extension's requests to AO3 past traffic control AO3 applies on purpose. It may cause problems for AO3 and may get your account banned, so it stays off unless you turn it on, and only on the browser where you do.

The aim is for the extension to be at least as accessible as AO3 itself. If it falls short somewhere, please [open an issue](https://github.com/dipique/ao3/issues); bug reports and feature requests go there too.

## Installation

This fork isn't in the Chrome Web Store or on Firefox Add-ons. The store listings called AO3 Enhancements install the [original extension](#credits), not this one. To use this one, build it from source and load it into your browser.

You need Node.js 24 and pnpm 10 (the versions CI uses). Then:

```sh
git clone https://github.com/dipique/ao3.git
cd ao3
pnpm install
```

After loading it, open AO3 and use the **AO3 Enhancements** menu in the site's header to reach the options.

### Chrome

Needs Chrome 130 or later.

```sh
pnpm run build:prod:chrome   # builds into dist/chrome
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `dist/chrome` folder.

After rebuilding, press the reload button on the extension's card. Don't rely on restarting Chrome: it can keep running the previous build's background script.

### Firefox

Needs Firefox 143 or later.

```sh
pnpm run build:prod:firefox  # builds into dist/firefox
```

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and choose `dist/firefox/manifest.json`.

A temporary add-on is removed when Firefox closes, so load it again after each restart. Release versions of Firefox only install signed add-ons permanently, and there is no signed build of this fork.

This build uses the same Firefox add-on ID as the original extension, so the two can't be installed side by side. Use a separate Firefox profile if you want to keep the original.

For development, `pnpm run start:chrome` and `pnpm run start:firefox` launch a browser with the build already loaded; see [Developing](#developing).

## Privacy and permissions

- **Where it runs:** only on `archiveofourown.org` and its subdomains. That is its one content-script match and its only host permission.
- **What it sends:** requests go to AO3 and nowhere else. It loads the listing pages, works and chapter indexes its features need (search views, tracked lists, site export, chapter dates), looks up your subscription or Marked for Later state when a menu needs it, and performs the actions you choose from its menus. These requests carry your AO3 login, as your own browsing does. There is no analytics or telemetry.
- **Where your data lives:** settings, marks and cached lists are kept in the browser's local extension storage. If you turn sync on, settings travel through the browser's own sync service (your Firefox or Google account) and nowhere else. Backups stay on the device. Reader mode's text size, the dashboard sidebar's folded state, whether the dark skin is on (so the next page can apply it before it's drawn) and which tracked list a tab is refining are kept in AO3's page storage on that device.
- **Permissions:** `storage` for settings and cached lists; `unlimitedStorage` because cached lists and exported work text outgrow the default quota; `contextMenus` for the entries in the browser's right-click menu; `alarms` to schedule sync.

## Developing

You need Node.js 24 and pnpm 10, as above; the build scripts are TypeScript files that Node runs directly. The end-to-end tests and a few unit tests also need Google Chrome.

```sh
pnpm install
```

### Building

Builds go to `dist/<browser>/` (`dist/chrome` or `dist/firefox`). The builder starts from `src/manifest.ts`, which generates each browser's manifest in code, and bundles everything the manifest references: scripts with esbuild, the options page with Vite. Development builds are unminified; production builds are minified, with source maps beside them.

| | Chrome | Firefox |
| --- | --- | --- |
| Development build | `pnpm run build:dev:chrome` | `pnpm run build:dev:firefox` |
| Production build | `pnpm run build:prod:chrome` | `pnpm run build:prod:firefox` |
| Watch and rebuild | `pnpm run serve:dev:chrome` | `pnpm run serve:dev:firefox` |
| Launch a browser with the build | `pnpm run start:chrome` | `pnpm run start:firefox` |

`pnpm run build` makes production builds for both browsers. `build:dev`, `build:prod`, `serve:dev` and `serve:prod` with no browser suffix are Chrome, and `serve:prod:chrome` / `serve:prod:firefox` watch a production build.

Every build script wraps one command, which you can also run directly with the browser and mode in environment variables. They default to `chrome` and `development`; use `serve` in place of `build` to watch.

```sh
BROWSER=firefox NODE_ENV=production node scripts/builder/build.ts build
```

```powershell
$env:BROWSER="firefox"; $env:NODE_ENV="production"; node scripts/builder/build.ts build
```

The `start:*` scripts run [web-ext](https://github.com/mozilla/web-ext) against an existing build, so build (or `serve`) first. web-ext reloads the extension when the build changes; press R in its terminal if it doesn't. Their settings are in `scripts/web-ext.chrome.mjs` and `scripts/web-ext.firefox.mjs`. The Firefox one launches Firefox Developer Edition (`firefox-developer-edition`) with a profile named `development`, so adjust those to match your setup. `pnpm run start:firefox-android` targets Firefox for Android the same way.

Two things to know about the output:

- **Reload after rebuilding.** Outside web-ext, reload the extension yourself after a rebuild. In Chrome use the reload button on `chrome://extensions`: Chrome can keep serving an unpacked extension's old background script across rebuilds and even restarts.
- **`dist/` is never emptied.** A file a build stops emitting stays in `dist/<browser>/` and gets packaged. Delete `dist/` when output names change. `pnpm run clean` still points at an old `build/` directory and doesn't touch `dist/`.

`src/data/fandom-index.json`, the bundled fandom-to-tag-id lookup, is generated by `pnpm run gen:fandom-index` from a fandom id cross-reference that is maintained by tooling outside this repository. Don't edit it by hand.

### Type checking

```sh
pnpm run typecheck         # vue-tsc -b, incremental
pnpm run typecheck:force   # rebuild everything
```

esbuild and Vite strip types without checking them, so this is the only type check. It is `vue-tsc` rather than `tsc` because plain `tsc` can't resolve the options page's `.vue` files.

### Tests

Tests use Node's built-in test runner; there's no test framework to install.

```sh
pnpm run tests:unit   # everything in test/ except test/e2e/; no build needed
pnpm run tests:e2e    # test/e2e/; builds dist/chrome and drives it in headless Chrome
pnpm run tests:e2e:visual  # test/e2e/visual/: how the pages are drawn (layout, contrast, theme, hit areas), the same way
pnpm run tests        # unit and e2e (alias for tests:all)
pnpm run verify       # typecheck, lint, then unit and e2e tests: run this before sending a change
pnpm run verify:full  # verify, then the visual tier: run this before sending a change to styling, layout or theme
```

- **Unit tests** import modules straight from `src/`. Node strips TypeScript types instead of compiling them, so only pure modules (no `#common` import, no `browser` APIs) can be tested this way, and syntax that would emit code (`enum`, namespaces with a body, parameter properties) is rejected; `erasableSyntaxOnly` in the tsconfig enforces this. A few site-export tests load one module into headless Chrome for a DOM, and skip when Chrome isn't found.
- **End-to-end tests** build a production `dist/chrome` if it's missing or older than its sources, then drive the built options page and content scripts in headless Chrome through `puppeteer-core`. The files run in parallel, and the build is taken under a lock so they don't build over each other. The content script keeps where its runs stand on `<html>`: `data-ao3e-runs` counts the runs finished, every unit ready, and `data-ao3e-busy` is there while one is under way or an options change has asked for one. `settled` in `test/e2e/trackedPages.mjs` waits on them, so a test that injects the content script waits for the page rather than for a guessed length of time. The files under `test/e2e/` test behaviour: what a control does, what is stored, what is asked of AO3. The files under `test/e2e/visual/` test how a surface is drawn: the options page's layout at each width, its text contrast in each theme, its focus rings and touch targets, the floating surfaces' palette, the dark skin, the search view's columns and the toolbar's hit area. They import the same fixtures by relative path, and `tests:e2e:visual` runs them through the same global setup. A rule a pure module decides is tested in its unit test, case by case; the e2e test for its surface checks once that the control drives the module and the page shows the result.
- **Options-page tests** open the page through `test/e2e/optionsPage.mjs`. It finds a settings row by its anchor id, the categories the pane shows by their `data-category`, the rail's links by `data-rail-item`, an editable list by its `data-list`, the list's rows by their `data-list-row` and its count by `data-list-count` (as laid out, the short count where the frame is narrow), a row under Lists → Saved lists by its `data-saved-list` (`savedList`, and `savedListDetails` to open its details), a profile list's tile by its `data-tile`, and controls by role and accessible name, with what their `aria-describedby` says and what their tooltip says (`tooltip`, which opens it by focusing the control), so the tests don't depend on the page's markup. Its `theme` option seeds the reader's choice in `option.theme`, since that, not the system's colour scheme, is what the page follows. Puppeteer hides headless Chrome's scrollbars, so they take no room; `startOptions({ scrollbars: true })` keeps them for a test of what a scrollbar does to a layout, and `colourAt` reads a pixel off the screen for what only shows there, such as a list's scroll shadows. `contrast` gives the contrast ratio of an element's text against what is drawn behind it, for asserting that text reads at AA (4.5:1), and `illegibleText` lists every piece of text in a part of the page that doesn't, placeholders included; `calm` waits for the page to stop animating first. `stubArchive` stands in for AO3, for a page that would ask the archive for something, such as the rule editor's suggestions, so no test reaches the real archive. `captureDownloads` catches the files a page saves, such as a settings export, and `lastDownload` reads the last one back. `scriptBackground` stands in for the background, answering each API message from a table of replies, and `sent` reads back what the page sent; where a test asserts what the background stores, the background's own code goes into the page instead (`bundleForPage` in `test/siteExport/helpers.mjs`, as `options-sync-safety` does for turning sync on); `toasts` reads the toasts on screen. `openOptions` returns once the page has opened on its hash (the body's `data-landed`, which names the hash once its jump has scrolled), `goTo` and `land` move the page to another hash and return once it has landed there, `reload` once the reloaded page has, and `until` waits for a condition, such as a write landing, by asking again until it holds, so no test sleeps for a guessed length of time. The page is served from the build's root, and `runtime.getURL` names files there, so it reads what the build ships, such as the bundled fandom index.

Chrome is found in its usual install locations on Windows, macOS and Linux. Set `CHROME_PATH` to a Chrome or Chromium binary if it's somewhere else.

To run one file, or a few:

```sh
node --test test/searchView/engine.test.mjs
node --test "test/siteExport/*.test.mjs"
```

Quote globs, so that Node expands them rather than your shell. Pass a glob rather than a directory: `node --test` on a directory fails on Windows.

CI (`.github/workflows/ci.yml`) runs the typecheck, lint and unit tests on every push and pull request. The end-to-end tests are run locally only.

### Linting

```sh
pnpm run lint       # checks the generated auto-import type stubs, then runs eslint .
pnpm run lint:fix   # eslint . --fix
```

ESLint uses `@antfu/eslint-config`, with stylistic rules, UnoCSS class ordering and sorted imports. To fix only the files you changed, run `pnpm exec eslint --fix <files>`; a repository-wide fix can restyle files you didn't mean to touch.

### Packaging

```sh
pnpm run build      # production builds for both browsers
pnpm run dist       # zips them with web-ext, plus a source archive
pnpm run dist:lint  # runs web-ext lint on the Firefox build
```

`pnpm run dist` writes `ao3-enhancements_chrome_<version>.zip` and `ao3-enhancements_firefox_<version>.zip` under `dist/artifacts/<browser>/`, taking the version from `package.json` and leaving source maps out, plus `dist/artifacts/source/ao3-enhancements_source_<version>.zip`, a `git archive` of `HEAD`. It runs on Windows as well as Linux; the release workflow runs it on Linux.

### Project layout

- `src/manifest.ts`: the manifest, generated per browser. Permissions, content-script matches and minimum browser versions are set here.
- `src/background/`: the service worker (Chrome) or background script (Firefox): message routing, storage migrations, the browser's context-menu entries, sync and backups.
- `src/content_script/`: runs on AO3 pages. Each feature is a `Unit` subclass in `src/content_script/units/`, registered in order in `units/index.ts`. The instant search views are in `searchView/`.
- `src/options_ui/`: the options page, in Vue 3 with reka-ui and UnoCSS. Its colours are the theme tokens (`COLORS` in `uno.config.ts`), each with a light and a dark value, and `test/options/no-literal-colours.test.mjs` fails on a hex colour written into its source. A message with a severity is a `Callout`, its colour on a glyph (`SeverityGlyph`), an edge and a tint while its words stay in the text colour; a list row's error is drawn the same way. A state with a glyph of its own, such as a sync pause, passes it as `glyph`, and keeps its severity's colour and screen-reader word. An editable list is a `ListFrame` of `ListRow`s, with a `ListNote` beside it for what no control in it says and, where a line is about the whole list, a foot under its rows (Work marks' storage size); an on/off setting in a row is an `IconToggle`, and a button whose action can't be taken back asks again in its own place (`useConfirmInPlace`), filled in the `armed` red while it asks (`armed-btn`). A settings row's 28 px controls are the `outline-btn`, `ghost-btn` and `primary-btn` button shortcuts (`uno.config.ts`; `small-btn` makes one the 26 px of a list's or a tile's own actions), `Select` with `size="row"`, `NumberInput`, `Stepper`, and `RadioBox`, a segmented control. Below 768 px, where the page is touched, buttons with words grow to 34–36 px, list rows to 48, and every control answers a touch anywhere in a 44 px square around it: the button shortcuts and the `touch-target` class give it an invisible hit area that lies under the controls themselves. What a row reveals, or keeps under its line, sits in an `OptionRowInset`. Decisions the page makes, such as what the settings search keeps and what the category rail lists, are pure functions in `src/options_ui/model/`, unit-tested under `test/options/` (the sync status under `test/sync/`); the components and composables only wire them up.
- `src/site/`: the app inside a site export, which reuses the content script's search view.
- `src/common/`: shared code, mostly pure so it can be unit-tested.
- `test/`: unit tests by area, and `test/e2e/` for the end-to-end tests.

The content scripts' `.tsx` files use a small JSX factory (`#dom`) that builds real DOM nodes immediately. It is not React: there's no virtual DOM and there are no hooks. The options page is ordinary Vue.

To add a setting, add it to the `Options` interface in `src/common/options.ts` and its default to `OPTION_DEFAULTS` in `src/common/optionDefaults.ts`. If it syncs, bump `SYNC_SCHEMA_VERSION` in `src/common/syncCodec.ts`; `test/sync/compat.test.mjs` fails until you do.

## Releasing

Releases are driven by git tags. The workflow was inherited from the original extension, and its store steps still assume that extension's accounts.

1. `pnpm version <version>` sets the version in `package.json` and creates a matching `v<version>` tag. The only pre-release form the build accepts is `-beta.N`: `1.2.0-beta.1` becomes manifest version `1.2.0.1`, so the stable release after a beta needs a higher version number than the beta's base (`1.2.1`, not `1.2.0`).
2. `git push && git push --tags`. A pushed `v*` tag runs `.github/workflows/build-extension.yml`, which:
   - runs the CI checks (typecheck, lint, unit tests);
   - runs `pnpm run build`, `pnpm run dist` and `pnpm run dist:lint`;
   - signs the Firefox build and submits it to addons.mozilla.org with `web-ext sign` (listed, or unlisted for a beta), using the `AMO_API_KEY` and `AMO_API_SECRET` secrets;
   - uploads the Chrome zip to the Chrome Web Store (not for betas), using the `CHROME_*` secrets;
   - creates a draft GitHub release with the source, Chrome and Firefox packages, but only if the Firefox job succeeded.

The workflow can also be started by hand with a version and a store, to submit an existing tag to that one store.

This fork isn't listed in either store, and its manifest still carries the original's Firefox add-on ID (`ao3-enhancements@jsmnbom`), which addons.mozilla.org ties to the original's listing. Without store secrets the Firefox job fails, and the draft GitHub release, which waits on it, isn't created. `pnpm run build` and `pnpm run dist` produce the same packages locally.

## Credits

This is a fork of [AO3 Enhancements](https://github.com/jsmnbom/ao3-enhancements) by Jasmin Bom ([@jsmnbom](https://github.com/jsmnbom)), and much of it is still the original's code. The original extension is published on [Firefox Add-ons][amo] and the [Chrome Web Store][cws]. Those listings install the original, not this fork.

Thanks to:

- the icon's sources: the AO3 logo (SVG version from IconFinder), combined with the Gear icon from GitHub's Octicons pack;
- the userscripts that inspired the original extension:
  - [AO3: Kudos/hits ratio](https://greasyfork.org/en/scripts/3144-ao3-kudos-hits-ratio) by `Min`
  - [AO3: Estimated reading time](https://greasyfork.org/en/scripts/391940-ao3-estimated-reading-time) by `oulfis`
  - [ao3 crossover savior](https://greasyfork.org/en/scripts/13274-ao3-crossover-savior) by `tegan`

## License

MIT, as the original is. See [LICENSE](LICENSE), which carries the original extension's copyright notice.

[amo]: https://addons.mozilla.org/en-US/firefox/addon/ao3-enhancements/ 'The original AO3 Enhancements on Firefox Add-ons'
[cws]: https://chrome.google.com/webstore/detail/ao3-enhancements/eljennickgdbghppcaenkcinjafmnfoi 'The original AO3 Enhancements on the Chrome Web Store'
