import { objectKeys, objectPick } from '@antfu/utils'
import type { CustomIconLoader } from '@iconify/utils'
import { parseCssColor, variantGetParameter } from '@unocss/rule-utils'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import * as svgo from 'svgo'
import type { Preset, PresetWind3Theme, UserConfig, UserShortcuts, VariantObject } from 'unocss'
import { presetAttributify, presetIcons, presetWind3, transformerDirectives } from 'unocss'
import unocssPresetAnimations from 'unocss-preset-animations'
import { FileSystemIconLoader } from 'unplugin-icons/loaders'

import { knockOutWhite, MARK_ICON_NAMES, markIconClassName } from './src/common/markIcons.ts'

export const SVGO_CONFIG = {
  plugins: [{
    name: 'preset-default',
    params: {
      overrides: {
        minifyStyles: false,
      },
    },
  }],
} satisfies svgo.Config

export const BREAKPOINTS = {
  'sm': '640px',
  'md': '768px',
  'lg': '1024px',
  'xl': '1280px',
  '2xl': '1536px',
} satisfies PresetWind3Theme['breakpoints']

export const COLORS = {
  light: {
    'default': ['#ffffff', '#09090b'],
    'card': ['#f7f7f7', '#09090b'],
    'popover': ['#f9f9f9', '#09090b'],
    'primary': ['#990000', '#ffffff'],
    'secondary': ['#f4f4f5', '#18181b'],
    'muted': ['#f4f4f5', '#71717a'],
    'accent': ['#60a5fa', '#18181b'],
    'destructive': ['#ef4444', '#fafafa'],
    // A destructive control asking to be pressed again: a deeper red than
    // `destructive`, on which its words read at AA.
    'armed': ['#dc2626', '#fafafa'],
    'border': '#e4e4e7',
    'input': '#e4e4e7',
    'ring': '#60a5fa',
    'brand-fg': '#990000',
    'hair': '#ededef',
    'warning': '#b45309',
    'success': '#15803d',
    'sunken': '#f7f7f7',
    // Told-apart hues for the parts of one whole, in the order they are drawn:
    // no status colour among them, and any two tell apart in each theme, with
    // colour-blindness too, so a part left out brings no pair together that can't.
    'series-1': '#2a78d6',
    'series-2': '#eb6834',
    'series-3': '#1baf7a',
  },
  dark: {
    'default': ['#09090b', '#ffffff'],
    'card': ['#18181b', '#f7f7f7'],
    'popover': ['#1f1f23', '#f9f9f9'],
    'primary': ['#990000', '#ffffff'],
    'secondary': ['#27272a', '#f4f4f5'],
    'muted': ['#27272a', '#a1a1aa'],
    'accent': ['#3b82f6', '#f1f5f9'],
    'destructive': ['#dc2626', '#fafafa'],
    'armed': ['#dc2626', '#fafafa'],
    'border': '#3f3f46',
    'input': '#3f3f46',
    'ring': '#3b82f6',
    'brand-fg': '#d96666',
    'hair': '#2a2a2f',
    'warning': '#f59e0b',
    'success': '#4ade80',
    'sunken': '#131316',
    'series-1': '#3987e5',
    'series-2': '#d95926',
    'series-3': '#199e70',
  },
} as const

/**
 * Neutral overlays a token can't carry, each at an alpha of its own in each
 * theme, set beside the tokens as plain CSS variables (`var(--row-hover)`): a
 * list's scrollbar thumb, at rest and hovered; the shade at an edge a list
 * scrolls past; the tint under a hovered row; the shadow under a menu, and
 * under a dialog; and the scrim a dialog dims the page with.
 */
export const OVERLAYS = {
  light: {
    'scroll-thumb': 'rgb(113 113 122 / 0.32)',
    'scroll-thumb-hover': 'rgb(113 113 122 / 0.55)',
    'scroll-shade': 'rgb(9 9 11 / 0.1)',
    'row-hover': 'rgb(9 9 11 / 0.028)',
    'pop-shadow': '0 12px 32px rgb(9 9 11 / 0.14), 0 2px 6px rgb(9 9 11 / 0.08)',
    'dlg-shadow': '0 24px 60px rgb(9 9 11 / 0.22), 0 4px 14px rgb(9 9 11 / 0.1)',
    'scrim': 'rgb(9 9 11 / 0.38)',
  },
  dark: {
    'scroll-thumb': 'rgb(161 161 170 / 0.3)',
    'scroll-thumb-hover': 'rgb(161 161 170 / 0.55)',
    'scroll-shade': 'rgb(0 0 0 / 0.55)',
    'row-hover': 'rgb(255 255 255 / 0.035)',
    'pop-shadow': '0 12px 32px rgb(0 0 0 / 0.55), 0 2px 6px rgb(0 0 0 / 0.4)',
    'dlg-shadow': '0 24px 60px rgb(0 0 0 / 0.6), 0 4px 14px rgb(0 0 0 / 0.4)',
    'scrim': 'rgb(0 0 0 / 0.62)',
  },
} as const satisfies Record<keyof typeof COLORS, Record<string, string>>

// Load the installed @iconify-json/* collections explicitly, by require rather
// than by letting a preset go looking for them. This began as a workaround for
// pnpm's symlinked store on Windows, which the FS scan couldn't walk; that reason
// is gone (pnpm-workspace.yaml pins `nodeLinker: hoisted`, so node_modules is
// flat), but the explicit map is worth keeping on its own: it's the same list
// both builders already hand unplugin-icons, and it keeps a build from reaching
// the network to install a collection mid-compile.
const iconifyRequire = createRequire(import.meta.url)
const iconifyCollection = (name: string) => () => iconifyRequire(`@iconify-json/${name}/icons.json`)

export const ICONS_CUSTOM_COLLECTIONS = {
  // unplugin-icons types a loader's result as `PromiseLike`, @iconify/utils
  // (whose CustomIconLoader is what presetIcons accepts) as `Promise` — the same
  // loader, incompatible on paper only. It really does return a Promise.
  'ao3e': FileSystemIconLoader(fileURLToPath(new URL('./src/icons', import.meta.url))) as CustomIconLoader,
  'codicon': iconifyCollection('codicon'),
  'mdi': iconifyCollection('mdi'),
  'tabler': iconifyCollection('tabler'),
  'line-md': iconifyCollection('line-md'),
}

export const ICONS_TRANSFORM = (svg: string) => svgo.optimize(svg, SVGO_CONFIG).data

const THEME_COLOR: Record<string, string> = {}
const COLOR_SHORTCUTS: [string, string][] = []
const COLOR_CSS: Record<keyof typeof COLORS, string[]> = { light: [], dark: [] }

function addColor(name: string, value: { light: string, dark: string }) {
  THEME_COLOR[name] = `rgb(var(--color-${name}) / %alpha)`
  for (const type of objectKeys(COLOR_CSS)) {
    const [r, g, b] = parseCssColor(value[type])!.components
    COLOR_CSS[type].push(`--color-${name}: ${r} ${g} ${b};\n`)
  }
}

for (const name of objectKeys(COLORS.light)) {
  if (Array.isArray(COLORS.light[name])) {
    addColor(name, { light: COLORS.light[name][0], dark: COLORS.dark[name][0] })
    addColor(`${name}-fg`, { light: COLORS.light[name][1], dark: COLORS.dark[name][1] })
    COLOR_SHORTCUTS.push([name, `bg-${name} text-${name}-fg`])
    COLOR_SHORTCUTS.push([`on-${name}`, `bg-${name}-fg text-${name}`])
  }
  else {
    addColor(name, { light: COLORS.light[name] as string, dark: COLORS.dark[name] as string })
  }
}

for (const type of objectKeys(COLOR_CSS)) {
  for (const [name, value] of Object.entries(OVERLAYS[type]))
    COLOR_CSS[type].push(`--${name}: ${value};\n`)
}

const THEME = {
  breakpoints: BREAKPOINTS,
  container: {
    center: false,
    padding: '0',
    maxWidth: objectPick(BREAKPOINTS, ['sm', 'md']),
  },
  colors: THEME_COLOR,
  fontFamily: {
    sans: '"Lucida Grande", "Lucida Sans Unicode", "GNU Unifont", Verdana, Helvetica, sans-serif',
    serif: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
  },
  animation: {
    keyframes: {
      'collapsible-down': '{from {height:0} to {height:var(--reka-collapsible-content-height)}}',
      'collapsible-up': '{from {height:var(--reka-collapsible-content-height)} to {height:0}}',
    },
  },
} satisfies PresetWind3Theme

const STATE_VARIANT: VariantObject = {
  name: 'state',
  match(matcher, ctx) {
    const variant = variantGetParameter('state-', matcher, ctx.generator.config.separators)
    if (variant) {
      const [match, rest] = variant
      return {
        matcher: rest,
        selector: s => `${s}[data-state="${match}"]`,
      }
    }
  },
}

const ANIMATION_SHORTCUTS: UserShortcuts<PresetWind3Theme> = [
  ['animate-tooltip', [
    ...s('animate-name-una-in animate-duration-100ms animate-ease-in fade-in-0 will-change-opacity '),
  ]],
  ['animate-collapsible', [
    ...s('will-change-height transition-height animate-duration-300ms'),
    ...vg('state-open', 'animate-name-collapsible-down animate-ease-out'),
    ...vg('state-closed', 'animate-name-collapsible-up animate-ease-in'),
  ]],
  ['animate-overlay', [
    ...s('animate-duration-200ms will-change-opacity'),
    ...vg('state-open', 'animate-name-una-in animate-ease-in fade-in-0'),
    ...vg('state-closed', 'animate-name-una-out animate-ease-out fade-out-0'),
  ]],
  ['animate-dialog', [
    ...s('animate-duration-200ms will-change-opacity will-change-transform'),
    ...vg('state-open', 'animate-name-una-in animate-ease-in fade-in-0 zoom-in-95 slide-in-from-left-1/2 slide-in-from-top-48%'),
    ...vg('state-closed', 'animate-name-una-out animate-ease-out fade-out-0 zoom-out-95 slide-out-to-left-1/2 slide-out-to-top-48%'),
  ]],
  ['animate-popover', [
    ...s('animate-name-una-in animate-duration-200ms animate-ease-in fade-in-0 zoom-in-95 will-change-opacity will-change-transform'),
    ...vg('state-closed', 'animate-name-una-out fade-out-0 zoom-out-95'),
    'data-[side=bottom]:slide-in-from-top-2',
    'data-[side=left]:slide-in-from-right-2',
    'data-[side=right]:slide-in-from-left-2',
    'data-[side=top]:slide-in-from-bottom-2',
  ]],
]

const OTHER_SHORTCUTS: UserShortcuts<PresetWind3Theme> = {
  'input-ring-visible': 'ring-ring/50 ring-3',
  'input-ring': 'outline-none focus-visible:input-ring-visible',
  'btn': 'input-ring flex-inline items-center justify-center hover:bg-input cursor-pointer rounded-md',
  'link': 'input-ring color-inherit underline underline-accent hover:no-underline',
  // A glyph-only button for a list's header or row, quiet until hovered, and at
  // 48% while inert.
  'icon-btn': 'input-ring size-6 inline-grid shrink-0 place-items-center rounded-md bg-transparent p-0 text-muted-fg cursor-pointer enabled:hover:bg-[var(--row-hover)] enabled:hover:text-default-fg disabled:cursor-default disabled:op-48',
  // A button with words, and a glyph before them if it has one, at the height
  // of a settings row's other controls (28 px), and at 48% while inert; below
  // 768 px, where it is touched, 36 px. `small-btn` makes it the 26 px of a
  // list's or a tile's own actions (34 px below 768 px). Its look is one of the
  // four below: `outline-btn` is framed on the page's ground; `ghost-btn` has
  // no frame, and recedes to the muted colour until hovered; `primary-btn` is
  // filled, for the one thing a place most wants pressed; `armed-btn` is filled
  // red, for a destructive button asking to be pressed again.
  'label-btn': 'input-ring h-7 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] border border-solid px-[11px] text-[12.5px] cursor-pointer disabled:cursor-default disabled:op-48 lt-md:h-9 lt-md:rounded-lg lt-md:px-[13px] lt-md:text-[13px]',
  'small-btn': 'h-[26px]! px-[9px]! text-[12px]! lt-md:h-[34px]! lt-md:px-[13px]! lt-md:text-[13px]!',
  'outline-btn': 'label-btn border-input bg-default text-default-fg enabled:hover:border-muted-fg enabled:hover:bg-[var(--row-hover)]',
  'ghost-btn': 'label-btn border-transparent bg-transparent text-muted-fg enabled:hover:text-default-fg',
  'primary-btn': 'label-btn border-primary bg-primary text-primary-fg font-600 enabled:hover:bg-primary/90',
  'armed-btn': 'label-btn border-armed armed font-600',
}

function presetAnimations(): Preset {
  const { shortcuts: _, ...rest } = unocssPresetAnimations()
  return rest
}

export default {
  shortcuts: [
    ...COLOR_SHORTCUTS,
    ...ANIMATION_SHORTCUTS,
    OTHER_SHORTCUTS,
  ],
  // The mark icons are picked by data (a mark's `icon` field) and offered as a
  // palette the reader chooses from, so no template ever spells their class out
  // for the extractor to find. Built from the shared name list rather than
  // written out, so adding an icon there is the only edit an icon needs here.
  safelist: [
    'keyframes-una-in',
    'keyframes-una-out',
    'keyframes-collapsible-down',
    'keyframes-collapsible-up',
    'sr-only',
    ...MARK_ICON_NAMES.map(markIconClassName),
  ],
  // A double negation in a script (`!!muted`) reads to the extractor as a
  // utility marked important twice, which writes CSS the build can't parse.
  // No utility is ever written that way.
  blocklist: [/^!!/],
  presets: [
    presetWind3(),
    presetAttributify({ strict: false }),
    presetAnimations(),
    presetIcons({
      // No autoInstall: every collection the codebase uses is in the map below,
      // so it could only ever fire for a typo'd prefix — and fetching a package
      // mid-build is a worse answer to that than failing. Matches how both
      // builders configure unplugin-icons.
      prefix: 'i-',
      collections: ICONS_CUSTOM_COLLECTIONS,
      // A class draws its icon as a one-colour mask, so the white in the
      // extension's own icons is cut out rather than lost (see knockOutWhite).
      customizations: { transform: (svg, collection) => ICONS_TRANSFORM(collection === 'ao3e' ? knockOutWhite(svg) : svg) },
      extraProperties: {
        'display': 'inline-block',
        'vertical-align': 'middle',
      },
    }),
  ],
  transformers: [
    transformerDirectives(),
    // https://github.com/unocss/unocss/issues/4405
    // transformerVariantGroup({ separators: [':'] }),
  ],
  theme: THEME,
  preflights: [
    { getCSS: () => Object.entries(COLOR_CSS).map(([type, colors]) => `.${type} {${colors.join('')} }`).join('\n') },
  ],
  variants: [STATE_VARIANT],
} satisfies UserConfig

function s(utilities: string): string[] {
  return utilities.split(' ')
}

function vg(variant: string, utilities: string): string[] {
  return s(utilities).map(utility => `${variant}:${utility}`)
}
