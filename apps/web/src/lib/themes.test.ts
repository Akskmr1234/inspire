import { describe, expect, it } from 'vitest';
import {
  ACCENTS,
  accentRamp,
  contrastWithWhite,
  hexToOklch,
  luminanceOf,
  isAccent,
  isSidebarStyle,
  layer,
  themeCss,
} from '@/lib/themes';

describe('an accent', () => {
  it('is a named colour or one written #rrggbb, and nothing else', () => {
    expect(isAccent('teal')).toBe(true);
    expect(isAccent('#0f766e')).toBe(true);
    expect(isAccent('chartreuse')).toBe(false);
    expect(isAccent('#0f766')).toBe(false);
    // Whatever reaches the stylesheet must be a colour and only a colour.
    expect(isAccent('red;}body{display:none')).toBe(false);
    expect(isAccent(null)).toBe(false);
  });

  it('keeps the application’s own lightness at its steps, for a hue that reads at it', () => {
    const indigo = accentRamp('indigo');
    const amber = accentRamp('amber');

    expect(indigo).toHaveLength(11);
    expect(indigo[6]).toBe('oklch(0.55 0.205 262)');
    expect(amber[6]).toMatch(/^oklch\(0\.55 [\d.]+ 70\)$/);
    expect(accentRamp('#0f766e')[6]).toMatch(/^oklch\(0\.55 /);
  });
});

describe('the button’s step', () => {
  it('carries white text readably, and is readable on white, in every colour', () => {
    const colours = [
      ...ACCENTS.map((preset) => preset.id),
      '#0f766e',
      '#14b8a6',
      '#22c55e',
      '#38bdf8',
      '#e8c547',
      '#84cc16',
      '#06b6d4',
    ];

    for (const accent of colours) {
      const step = accentRamp(accent)[6]!;
      const [l, c, h] = step.slice(6, -1).split(' ').map(Number);

      expect(
        contrastWithWhite(luminanceOf(l!, c!, h!)),
        `${accent}: ${step}`,
      ).toBeGreaterThanOrEqual(4.5);
      // Still lighter than the step above it, which a hover darkens to.
      expect(l!, accent).toBeGreaterThan(0.47);
    }
  });

  it('is left as it was where white on it already reads', () => {
    expect(accentRamp('indigo')[6]).toBe('oklch(0.55 0.205 262)');
    expect(accentRamp('red')[6]).toMatch(/^oklch\(0\.55 /);
  });
});

describe('a colour of the firm’s own', () => {
  it('is read as OKLCH', () => {
    const white = hexToOklch('#ffffff');
    expect(white.l).toBeCloseTo(1, 3);
    expect(white.c).toBeCloseTo(0, 3);

    const red = hexToOklch('#ff0000');
    expect(red.l).toBeCloseTo(0.628, 2);
    expect(red.h).toBeCloseTo(29.2, 0);
  });
});

describe('the stylesheet a theme adds', () => {
  it('is nothing when the theme changes nothing', () => {
    expect(themeCss(null, null)).toBe('');
    expect(themeCss('indigo', 'normal')).toBe('');
  });

  it('sets the accent, the surfaces light and dark, and the text size, on screen only', () => {
    const css = themeCss('teal', 'large');

    expect(css.startsWith('@media screen{')).toBe(true);
    expect(css).toMatch(/--color-brand-600:oklch\(0\.5\d+ [\d.]+ 185\);/);
    expect(css).toContain(':root.dark{--app-canvas:oklch(0.145 ');
    expect(css).toContain('html{font-size:112.5%;}');
  });

  it('leaves out an accent that is not a colour', () => {
    expect(themeCss('red;}body{display:none', null)).toBe('');
  });
});

describe('a branch or role over the firm', () => {
  it('takes each part from the level above where it chose one', () => {
    expect(
      layer({ accent: 'orange' }, { mode: 'dark', accent: 'teal', textSize: 'small' }),
    ).toEqual({
      mode: 'dark',
      accent: 'orange',
      textSize: 'small',
      sidebar: null,
    });
  });
});

describe('the extra small text size', () => {
  it('sets the root font a step below small', () => {
    expect(themeCss(null, 'xsmall')).toBe('@media screen{html{font-size:87.5%;}}');
  });
});

describe('the side menu', () => {
  it('is plain, tinted or solid, and nothing else', () => {
    expect(['plain', 'tinted', 'solid'].every(isSidebarStyle)).toBe(true);
    expect(isSidebarStyle('striped')).toBe(false);
    expect(isSidebarStyle(null)).toBe(false);
  });

  it('is laid over the firm’s like every other part', () => {
    expect(layer({ accent: 'teal' }, { sidebar: 'solid' })).toMatchObject({
      accent: 'teal',
      sidebar: 'solid',
    });
  });
});
