import { beforeEach, describe, expect, it } from 'vitest';
import { planIcon, showFavicon, type Pixels } from './favicon';

const PRODUCT = 'data:image/svg+xml,%3Csvg%3E%3C/svg%3E';
const LOGO = 'data:image/png;base64,iVBORw0KGgo=';

const icon = (): HTMLLinkElement => document.querySelector('link[rel="icon"]')!;

beforeEach(() => {
  if (!document.querySelector('link[rel="icon"]')) {
    const link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    link.href = PRODUCT;
    document.head.appendChild(link);
  }
});

describe('the browser tab', () => {
  it('shows the firm’s logo, and the product’s icon again where there is none', async () => {
    showFavicon(LOGO);
    // Drawn into a square where the browser can; the logo itself where it cannot.
    await expect
      .poll(() => icon().getAttribute('type'), { timeout: 4000 })
      .toBe('image/png');
    expect(icon().getAttribute('href')).toMatch(/^data:image\/png/);

    showFavicon(null);
    expect(icon().getAttribute('href')).toBe(PRODUCT);
    expect(icon().getAttribute('type')).toBe('image/svg+xml');
  });
});

/** A picture of the given size on a ground, with rectangles painted on it. */
function picture(
  width: number,
  height: number,
  ground: readonly [number, number, number, number],
  shapes: readonly {
    x: number;
    y: number;
    width: number;
    height: number;
    colour: readonly [number, number, number];
  }[],
): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index++) data.set(ground, index * 4);
  for (const shape of shapes) {
    for (let y = shape.y; y < shape.y + shape.height; y++) {
      for (let x = shape.x; x < shape.x + shape.width; x++) {
        data.set([...shape.colour, 255], (y * width + x) * 4);
      }
    }
  }
  return { width, height, data };
}

const DARK = [20, 30, 60] as const;
const NOTHING = [0, 0, 0, 0] as const;
const WHITE = [255, 255, 255, 255] as const;

describe('what of a logo the tab shows', () => {
  it('takes a wide logo’s mark and leaves its written name', () => {
    // A 40px mark at the start, a clear gap, then a long name, on nothing.
    const plan = planIcon(
      picture(240, 80, NOTHING, [
        { x: 10, y: 20, width: 40, height: 40, colour: DARK },
        { x: 70, y: 30, width: 160, height: 20, colour: DARK },
      ]),
    );

    expect(plan).toMatchObject({ x: 10, y: 20, width: 40, height: 40 });
    // On nothing and dark: a white square, so a dark tab bar still shows it.
    expect(plan.fill).toBe('#ffffff');
  });

  it('keeps a name alone whole, without its margins', () => {
    // A wordmark with no gap to set a mark off, on a white ground.
    const plan = planIcon(
      picture(240, 80, WHITE, [{ x: 20, y: 30, width: 200, height: 20, colour: DARK }]),
    );

    expect(plan).toMatchObject({ x: 20, y: 30, width: 200, height: 20 });
    expect(plan.fill).toBe('rgb(255 255 255)');
  });

  it('does not take a short part of the name for a mark', () => {
    // A flower above a name, the name's first word set off by a gap: that word is no
    // taller than the name, so it is not the mark, and the logo is kept whole.
    const plan = planIcon(
      picture(240, 80, WHITE, [
        { x: 100, y: 10, width: 40, height: 30, colour: DARK },
        { x: 10, y: 50, width: 40, height: 20, colour: DARK },
        { x: 70, y: 50, width: 160, height: 20, colour: DARK },
      ]),
    );

    expect(plan).toMatchObject({ x: 10, y: 10, width: 220, height: 60 });
  });

  it('crops a square logo to what is drawn on it', () => {
    const plan = planIcon(
      picture(100, 100, WHITE, [{ x: 25, y: 20, width: 50, height: 60, colour: DARK }]),
    );

    expect(plan).toMatchObject({ x: 25, y: 20, width: 50, height: 60 });
  });

  it('puts a light logo on nothing on a dark square', () => {
    const plan = planIcon(
      picture(60, 60, NOTHING, [
        { x: 10, y: 10, width: 40, height: 40, colour: [250, 250, 250] },
      ]),
    );

    expect(plan.fill).toBe('#1f2937');
  });

  it('shows a blank picture whole', () => {
    expect(planIcon(picture(30, 20, WHITE, []))).toMatchObject({
      x: 0,
      y: 0,
      width: 30,
      height: 20,
    });
  });
});
