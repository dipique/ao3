import type { PartialDeep } from 'type-fest'

export default function (): PartialDeep<browser._manifest.WebExtensionManifest> {
  const firefox = process.env.BROWSER === 'firefox'
  const chrome = process.env.BROWSER === 'chrome'

  return {
    manifest_version: 3,
    name: 'AO3 Enhancements',
    short_name: 'AO3 Enhancements',
    description: 'Various tweaks and enhancements for ArchiveOfOurOwn.org',
    author: 'Jasmin Bom',
    icons: {
      ...firefox && {
        48: './icons/icon.svg',
        96: './icons/icon.svg',
      },
      ...chrome && {
        48: './icons/icon-48.png',
        96: './icons/icon-96.png',
        128: './icons/icon-128.png',
      },
    },
    background: {
      ...firefox && {
        scripts: ['./background/background.ts'],
        type: 'module',
      },
      ...chrome && {
        service_worker: './background/background.ts',
        type: 'module',
      },
    },
    options_ui: {
      page: './options_ui/options_ui.html',
      open_in_tab: true,
    },
    content_scripts: [
      {
        matches: ['*://*.archiveofourown.org/*'],
        js: ['./content_script/content_script.ts'],
        css: ['./content_script/content_script.css'],
        run_at: 'document_start',
      },
    ],
    // What an AO3 page may reach. `options_ui.html` used to be here and has been
    // taken out: nothing on an archive page opens it (the toolbar and the menus
    // go through `runtime.openOptionsPage()`), so listing it only let any script
    // on the archive fetch or iframe the page that holds every setting.
    //
    // `icon.svg` stays, and not only because an icon is nothing to protect: this
    // listing is also what makes the builder emit it, and the options page's
    // `<link rel="icon">` points at it.
    web_accessible_resources: [
      {
        resources: [
          './icons/icon.svg',
          './data/fandom-index.json',
        ],
        matches: ['*://*.archiveofourown.org/*'],
      },
    ],
    permissions: [
      'storage',
      'unlimitedStorage',
      'contextMenus',
      'alarms',
    ],
    host_permissions: [
      '*://*.archiveofourown.org/*',
    ],
    ...firefox && {
      browser_specific_settings: {
        gecko: {
          // Needed for proper storage
          id: 'ao3-enhancements@jsmnbom',
          // `storage.local.getKeys` is only supported in FF143+
          strict_min_version: '143.0',
        },
        gecko_android: {
          strict_min_version: '143.0',
        },
      },
    },
    ...chrome && {
      // `storage.local.getKeys` is only supported in Chrome 130+
      minimum_chrome_version: '130.0',
    },
  }
}
