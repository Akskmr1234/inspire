import { request } from '@/lib/api';

/*
  Themes for a firm, a branch or a role.

  A theme says up to three things: light or dark (or follow the device), the accent
  colour of buttons, links and the current menu entry, and the size of the text. Each is
  optional, so a level changes only what it means to. The server works out what a person
  sees - their role's choice, else their branch's, else the firm's - and the screens apply
  it here, over the application's own look.

  The accent is a ramp of eleven steps, the same lightness and colourfulness as the
  application's own indigo with only the hue turned, so every pairing the stylesheet makes
  - white text on step 600, step 300 on a dark surface - keeps its contrast in any colour.
*/

/** Light, dark, or whichever the device prefers. */
export type ThemeMode = 'light' | 'dark' | 'system';

/** How large the text is drawn. */
export type TextSize = 'xsmall' | 'small' | 'normal' | 'large';

/**
 * How the menu down the side is coloured: as the application has it, a light wash of the
 * accent, or a deep shade of it with light text. The stylesheet draws each, from the
 * accent's own ramp: see `.app-sidebar` in index.css.
 */
export type SidebarStyle = 'dark' | 'plain' | 'tinted' | 'solid';

/** The side menu the application has where no theme chooses one: dark, beside a light page. */
export const DEFAULT_SIDEBAR: SidebarStyle = 'dark';

/** One level's theme; a part left null is the level below's. */
export interface ThemeChoice {
  readonly mode?: ThemeMode | null;
  readonly accent?: string | null;
  readonly textSize?: TextSize | null;
  readonly sidebar?: SidebarStyle | null;
}

/** A branch's theme. */
export interface BranchTheme {
  readonly branchId: string;
  readonly theme: ThemeChoice;
}

/** A role's theme. */
export interface RoleTheme {
  readonly roleId: string;
  readonly theme: ThemeChoice;
}

/** A firm's themes: its own, and its branches' and roles'. */
export interface FirmThemes {
  readonly firm: ThemeChoice | null;
  readonly branches: readonly BranchTheme[] | null;
  readonly roles: readonly RoleTheme[] | null;
  /**
   * The firm's logo, as an image data URL: in the menu and on the sign-in page. Null, or
   * left out, for none. Sent back with every save, so a save that leaves it out drops it.
   */
  readonly logo?: string | null;
}

/** Where a part of somebody's theme came from. */
export interface ThemeSource {
  readonly level: 'role' | 'branch' | 'firm';
  readonly id?: string | null;
  readonly name?: string | null;
}

/** The theme a session has, each part with where it came from. */
export interface EffectiveTheme {
  readonly mode: ThemeMode | null;
  readonly modeFrom: ThemeSource | null;
  readonly accent: string | null;
  readonly accentFrom: ThemeSource | null;
  readonly textSize: TextSize | null;
  readonly textSizeFrom: ThemeSource | null;
  readonly sidebar?: SidebarStyle | null;
  readonly sidebarFrom?: ThemeSource | null;
  /** The logo of the firm the person is working in, as an image data URL; null for none. */
  readonly logo?: string | null;
}

/** A named accent: a hue, and how colourful it is beside the application's own. */
export interface AccentPreset {
  readonly id: string;
  readonly hue: number;
  readonly chroma: number;
}

/**
 * The named accents, in the order they are offered. Indigo is the application's own.
 *
 * The yellows and greens are a little less colourful than the rest: at the lightness of
 * a button they leave the range a screen can show sooner than blue or red does, and
 * pulled back they keep their hue rather than being clipped into brown.
 */
export const ACCENTS: readonly AccentPreset[] = [
  { id: 'indigo', hue: 262, chroma: 1 },
  { id: 'blue', hue: 250, chroma: 1 },
  { id: 'sky', hue: 232, chroma: 0.8 },
  { id: 'teal', hue: 185, chroma: 0.62 },
  { id: 'green', hue: 150, chroma: 0.75 },
  { id: 'lime', hue: 128, chroma: 0.7 },
  { id: 'amber', hue: 70, chroma: 0.72 },
  { id: 'orange', hue: 45, chroma: 0.9 },
  { id: 'red', hue: 25, chroma: 1 },
  { id: 'rose', hue: 10, chroma: 1 },
  { id: 'purple', hue: 305, chroma: 1 },
  { id: 'slate', hue: 260, chroma: 0.18 },
];

/** The steps of the ramp, as the stylesheet names them. */
const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

/** The application's own ramp: lightness and colourfulness at each step. */
const LIGHTNESS = [
  0.975, 0.942, 0.895, 0.825, 0.725, 0.635, 0.55, 0.47, 0.395, 0.325, 0.22,
];
const CHROMA = [0.018, 0.038, 0.07, 0.115, 0.165, 0.2, 0.205, 0.18, 0.145, 0.11, 0.08];

/** The surfaces' lightness and colourfulness, light and dark, as the stylesheet has them. */
const LIGHT_SURFACES: readonly (readonly [string, number, number])[] = [
  ['canvas', 0.985, 0.003],
  ['surface-2', 0.975, 0.004],
  ['surface-3', 0.952, 0.008],
  ['line', 0.915, 0.007],
  ['line-strong', 0.845, 0.012],
  ['ink', 0.2, 0.024],
  ['ink-muted', 0.48, 0.022],
  ['ink-subtle', 0.62, 0.018],
];
const DARK_SURFACES: readonly (readonly [string, number, number])[] = [
  ['canvas', 0.145, 0.02],
  ['surface', 0.195, 0.022],
  ['surface-2', 0.228, 0.024],
  ['surface-3', 0.265, 0.026],
  ['line', 0.285, 0.024],
  ['line-strong', 0.355, 0.027],
  ['ink', 0.97, 0.005],
  ['ink-muted', 0.75, 0.018],
  ['ink-subtle', 0.62, 0.02],
];

/** The root font size for each text size. */
const TEXT_SIZES: Readonly<Record<TextSize, string>> = {
  xsmall: '87.5%',
  small: '93.75%',
  normal: '100%',
  large: '112.5%',
};

const HEX = /^#[0-9a-f]{6}$/;

/** Whether an accent is one the screens can show: a named one or `#rrggbb`. */
export function isAccent(accent: string | null | undefined): accent is string {
  return (
    typeof accent === 'string' &&
    (ACCENTS.some((preset) => preset.id === accent) || HEX.test(accent))
  );
}

/** A colour written `#rrggbb` as OKLCH lightness, chroma and hue. */
export function hexToOklch(hex: string): { l: number; c: number; h: number } {
  const channel = (offset: number): number => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };

  const r = channel(1);
  const g = channel(3);
  const b = channel(5);

  // Linear sRGB to OKLab, by the published matrices.
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  const chroma = Math.sqrt(a * a + bb * bb);
  const hue = (Math.atan2(bb, a) * 180) / Math.PI;

  return { l: lightness, c: chroma, h: hue < 0 ? hue + 360 : hue };
}

/** The hue of an accent, and how colourful its ramp is beside the application's own. */
export function accentTone(accent: string): { hue: number; chroma: number } {
  const preset = ACCENTS.find((candidate) => candidate.id === accent);

  if (preset) {
    return { hue: preset.hue, chroma: preset.chroma };
  }

  // A colour of the firm's own: its hue, and its colourfulness measured against the
  // application's step 500. A grey stays nearly grey; a vivid colour is as vivid as ours.
  const { c, h } = hexToOklch(accent);

  return { hue: Math.round(h * 10) / 10, chroma: Math.min(1.1, Math.max(0.12, c / 0.2)) };
}

const number = (value: number): string => String(Math.round(value * 10000) / 10000);

/**
 * The light an OKLCH colour gives off as sRGB shows it (its relative luminance), for
 * telling whether text on it can be read. Clipped into what a screen can show first.
 */
export function luminanceOf(lightness: number, chroma: number, hue: number): number {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);

  // OKLab to linear sRGB, by the published matrices.
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (value: number): number => Math.min(1, Math.max(0, value));

  return (
    0.2126 * clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) +
    0.7152 * clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) +
    0.0722 * clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  );
}

/** How far white text stands out from a colour of this luminance. */
export function contrastWithWhite(luminance: number): number {
  return 1.05 / (luminance + 0.05);
}

/** The step the primary button is filled with and links are written in: 600. */
const BUTTON_STEP = 6;

/**
 * What white on that step, and that step on white, must reach: the 4.5 to 1 that
 * ordinary text needs, and a little over, as browsers bring a vivid colour into what
 * the screen can show their own way.
 */
const BUTTON_CONTRAST = 4.6;

/**
 * The accent's eleven steps, lightest first, as CSS colours.
 *
 * Each step has the same lightness whatever the hue, except the button's: a teal, a
 * sky or a green is brighter than a blue at the same lightness, and white on it fell
 * short of being readable. That one step is darkened, as little as it takes.
 */
export function accentRamp(accent: string): readonly string[] {
  const { hue, chroma } = accentTone(accent);

  return LIGHTNESS.map((lightness, step) => {
    const c = CHROMA[step]! * chroma;
    let l = lightness;

    if (step === BUTTON_STEP) {
      while (
        l > LIGHTNESS[BUTTON_STEP + 1]! &&
        contrastWithWhite(luminanceOf(l, c, hue)) < BUTTON_CONTRAST
      ) {
        l -= 0.005;
      }
    }

    return `oklch(${number(l)} ${number(c)} ${hue})`;
  });
}

/**
 * The stylesheet a theme adds over the application's own: the accent's ramp, the
 * surfaces turned to its hue, and the text size. Empty when the theme changes nothing.
 *
 * Screen only, so a printed bill keeps its plain black and grey.
 */
export function themeCss(accent: string | null, textSize: TextSize | null): string {
  const rules: string[] = [];

  if (accent !== null && isAccent(accent) && accent !== 'indigo') {
    const { hue, chroma } = accentTone(accent);
    const ramp = accentRamp(accent)
      .map((colour, step) => `--color-brand-${STEPS[step]}:${colour};`)
      .join('');
    const surfaces = (list: typeof LIGHT_SURFACES): string =>
      list
        .map(
          ([name, lightness, c]) =>
            `--app-${name}:oklch(${lightness} ${number(c * Math.min(chroma, 1))} ${hue});`,
        )
        .join('');

    rules.push(`:root{${ramp}${surfaces(LIGHT_SURFACES)}}`);
    rules.push(
      `:root.dark{${surfaces(DARK_SURFACES)}--app-glass:oklch(0.195 ${number(0.022 * Math.min(chroma, 1))} ${hue} / 0.85);}`,
    );
  }

  if (textSize !== null && textSize !== 'normal' && TEXT_SIZES[textSize]) {
    rules.push(`html{font-size:${TEXT_SIZES[textSize]};}`);
  }

  return rules.length === 0 ? '' : `@media screen{${rules.join('')}}`;
}

/**
 * The custom properties a theme sets, for drawing a preview of it inside one element:
 * the accent's ramp and the surfaces, light or dark. The application's own where the
 * accent is null.
 */
export function previewVariables(
  accent: string | null,
  dark: boolean,
): Record<string, string> {
  const shown = accent !== null && isAccent(accent) ? accent : 'indigo';
  const { hue, chroma } = accentTone(shown);
  const variables: Record<string, string> = {};

  accentRamp(shown).forEach((colour, step) => {
    variables[`--color-brand-${STEPS[step]}`] = colour;
  });

  // The --color- names the utilities read, as well as the --app- ones beneath them:
  // those are resolved once, at the root, so setting them here alone would change nothing.
  for (const [name, lightness, c] of dark ? DARK_SURFACES : LIGHT_SURFACES) {
    const colour = `oklch(${lightness} ${number(c * Math.min(chroma, 1))} ${hue})`;
    variables[`--app-${name}`] = colour;
    variables[`--color-${name}`] = colour;
  }

  const surface = dark
    ? `oklch(0.195 ${number(0.022 * Math.min(chroma, 1))} ${hue})`
    : 'oklch(1 0 0)';
  variables['--app-surface'] = surface;
  variables['--color-surface'] = surface;

  return variables;
}

/** Where the theme's stylesheet is kept between visits, for index.html to apply before the first paint. */
export const THEME_CSS_KEY = 'erp.themeCss';

/** Where the mode the person's role, branch or firm chose is kept between visits. */
export const ASSIGNED_MODE_KEY = 'erp.assignedTheme';

/** Where the side menu's colouring chosen for the person is kept between visits. */
export const ASSIGNED_SIDEBAR_KEY = 'erp.assignedSidebar';

/** Whether a side menu colouring is one the stylesheet draws. */
export function isSidebarStyle(value: unknown): value is SidebarStyle {
  return value === 'dark' || value === 'plain' || value === 'tinted' || value === 'solid';
}

const STYLE_ID = 'erp-theme';

/** Puts a theme's stylesheet on the page, replacing any before it. */
export function applyThemeCss(css: string): void {
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;

  if (css === '') {
    style?.remove();
    return;
  }

  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }

  style.textContent = css;
}

/** Remembers a theme's stylesheet for the next visit, or forgets it. */
export function rememberThemeCss(css: string): void {
  try {
    if (css === '') localStorage.removeItem(THEME_CSS_KEY);
    else localStorage.setItem(THEME_CSS_KEY, css);
  } catch {
    // Storage refused: the theme still applies once the server has answered.
  }
}

/** The theme of the person signed in, where they are working now. */
export function fetchMyTheme(): Promise<EffectiveTheme> {
  return request<EffectiveTheme>('/settings/themes/mine');
}

/** The firm's themes, for the screen that sets them. */
export function fetchFirmThemes(): Promise<FirmThemes> {
  return request<FirmThemes>('/settings/themes');
}

/** Replaces the firm's themes. */
export function saveFirmThemes(themes: FirmThemes): Promise<void> {
  return request<void>('/settings/themes', { method: 'PUT', body: themes });
}

/** Whether a theme chooses nothing at all. */
export function isEmptyChoice(choice: ThemeChoice | null | undefined): boolean {
  return (
    !choice || (!choice.mode && !choice.accent && !choice.textSize && !choice.sidebar)
  );
}

/**
 * One level's theme laid over another's: each part from `over` where it chose one.
 * Used to preview a branch or role over the firm's, as the server would combine them.
 */
export function layer(
  over: ThemeChoice | null | undefined,
  under: ThemeChoice | null | undefined,
): ThemeChoice {
  return {
    mode: over?.mode ?? under?.mode ?? null,
    accent: over?.accent ?? under?.accent ?? null,
    textSize: over?.textSize ?? under?.textSize ?? null,
    sidebar: over?.sidebar ?? under?.sidebar ?? null,
  };
}
