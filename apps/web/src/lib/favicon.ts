/** The size the logo is drawn at for the browser tab: sharp at twice the tab's 16 pixels, and more. */
const ICON_SIZE = 64;

/** The product's own icon, as the page set it at start, to go back to. */
let productIcon: string | null = null;

/** The logo the tab shows now; null for the product's icon. */
let shown: string | null = null;

/** The pixels of a picture, as a canvas hands them over: four bytes a pixel, RGBA. */
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
}

/** What of a logo the tab shows, and on what. */
export interface IconPlan {
  /** The part of the picture drawn, in its own pixels. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The colour of the square under it, so the tab shows it on any bar, light or dark. */
  readonly fill: string;
}

/** Beyond this, wider than tall (or taller than wide), a logo is looked into for its mark. */
const LONG_LOGO = 1.6;

/**
 * What of a logo a browser tab can show. A tab is 16 pixels square: a logo drawn whole
 * into it, margins and all, is a smudge, and a wide one - a mark with the firm's name
 * written out beside it - a thin line. So the margins go, and a long logo gives up its
 * written name for its mark where it has one: a part at its start, as tall as the logo,
 * near square, set off by a clear gap. One that has none - a name alone - is kept
 * whole, as large as the square takes it.
 *
 * The square is filled in the logo's own background, or, for a logo on nothing, in
 * white, or dark for a light logo, so a tab bar of either colour shows it.
 */
export function planIcon({ width, height, data }: Pixels): IconPlan {
  const whole = { x: 0, y: 0, width, height };
  if (width < 1 || height < 1) return { ...whole, fill: '#ffffff' };

  const at = (x: number, y: number): number => (y * width + x) * 4;
  const corners = [
    at(0, 0),
    at(width - 1, 0),
    at(0, height - 1),
    at(width - 1, height - 1),
  ];
  const opaque = corners.filter((index) => (data[index + 3] ?? 0) >= 32);
  const clear = opaque.length < 3;
  const background = [0, 1, 2].map((channel) =>
    opaque.length
      ? opaque.reduce((sum, index) => sum + (data[index + channel] ?? 0), 0) /
        opaque.length
      : 255,
  );

  // Ink: what is drawn, as against the ground it is drawn on.
  const ink = (x: number, y: number): boolean => {
    const index = at(x, y);
    if ((data[index + 3] ?? 0) < 48) return false;
    if (clear) return true;
    return (
      Math.abs((data[index] ?? 0) - background[0]!) +
        Math.abs((data[index + 1] ?? 0) - background[1]!) +
        Math.abs((data[index + 2] ?? 0) - background[2]!) >
      60
    );
  };

  const columns = new Array<number>(width).fill(0);
  const rows = new Array<number>(height).fill(0);
  let lightness = 0;
  let inked = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!ink(x, y)) continue;
      columns[x]!++;
      rows[y]!++;
      inked++;
      const index = at(x, y);
      lightness +=
        (0.2126 * (data[index] ?? 0) +
          0.7152 * (data[index + 1] ?? 0) +
          0.0722 * (data[index + 2] ?? 0)) /
        255;
    }
  }

  const fill = clear
    ? inked && lightness / inked > 0.72
      ? '#1f2937'
      : '#ffffff'
    : `rgb(${background.map((channel) => Math.round(channel)).join(' ')})`;
  if (!inked) return { ...whole, fill };

  const first = (counts: readonly number[]): number =>
    counts.findIndex((count) => count > 0);
  const last = (counts: readonly number[]): number =>
    counts.length - 1 - [...counts].reverse().findIndex((count) => count > 0);

  // The bounds of what is drawn within a band of columns (or of rows).
  const bounds = (x0: number, x1: number, y0: number, y1: number) => {
    let top = y1;
    let bottom = y0;
    let left = x1;
    let right = x0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!ink(x, y)) continue;
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
    return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  };

  // Where the first run of drawn lines ends at a clear gap: the mark, if there is one.
  const leading = (
    counts: readonly number[],
    from: number,
    to: number,
  ): number | null => {
    const gap = Math.max(2, Math.round((to - from + 1) * 0.03));
    let empty = 0;
    for (let index = from; index <= to; index++) {
      empty = counts[index] ? 0 : empty + 1;
      if (empty >= gap) return index - gap;
    }
    return null;
  };

  const box = { x: first(columns), y: first(rows), width: 0, height: 0 };
  box.width = last(columns) - box.x + 1;
  box.height = last(rows) - box.y + 1;
  const ratio = box.width / box.height;

  const mark = (part: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): boolean => {
    const shape = part.width / part.height;
    return shape >= 0.5 && shape <= 2 && part.width > 0 && part.height > 0;
  };

  if (ratio > LONG_LOGO) {
    const end = leading(columns, box.x, box.x + box.width - 1);
    if (end !== null && end - box.x + 1 >= box.width * 0.12) {
      const part = bounds(box.x, end, box.y, box.y + box.height - 1);
      if (part.height >= box.height * 0.75 && mark(part)) return { ...part, fill };
    }
  } else if (ratio < 1 / LONG_LOGO) {
    const end = leading(rows, box.y, box.y + box.height - 1);
    if (end !== null && end - box.y + 1 >= box.height * 0.12) {
      const part = bounds(box.x, box.x + box.width - 1, box.y, end);
      if (part.width >= box.width * 0.75 && mark(part)) return { ...part, fill };
    }
  }

  return { ...box, fill };
}

/**
 * The logo drawn into a square for the tab, as `planIcon` lays it out. A browser that
 * cannot draw gets the logo as it is.
 */
function squareIcon(logo: string): Promise<string> {
  return new Promise((resolve) => {
    const image = new Image();
    // A picture that never finishes loading still gives the tab the logo as it is.
    window.setTimeout(() => resolve(logo), 1500);

    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) {
        resolve(logo);
        return;
      }

      // Read at no more than a stored logo's size: enough to find its mark, quick to scan.
      const scale = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
      const source = document.createElement('canvas');
      source.width = Math.max(1, Math.round(image.naturalWidth * scale));
      source.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const reading = source.getContext('2d', { willReadFrequently: true });
      const canvas = document.createElement('canvas');
      canvas.width = ICON_SIZE;
      canvas.height = ICON_SIZE;
      const context = canvas.getContext('2d');

      if (!reading || !context) {
        resolve(logo);
        return;
      }

      try {
        reading.drawImage(image, 0, 0, source.width, source.height);
        const plan = planIcon(reading.getImageData(0, 0, source.width, source.height));

        context.fillStyle = plan.fill;
        if (typeof context.roundRect === 'function') {
          context.beginPath();
          context.roundRect(0, 0, ICON_SIZE, ICON_SIZE, ICON_SIZE * 0.2);
          context.fill();
        } else {
          context.fillRect(0, 0, ICON_SIZE, ICON_SIZE);
        }

        // A little room round it, so the mark does not touch the square's edge.
        const room = ICON_SIZE * 0.08;
        const inner = ICON_SIZE - room * 2;
        const fit = Math.min(inner / plan.width, inner / plan.height);
        const width = plan.width * fit;
        const height = plan.height * fit;
        context.imageSmoothingQuality = 'high';
        context.drawImage(
          source,
          plan.x,
          plan.y,
          plan.width,
          plan.height,
          (ICON_SIZE - width) / 2,
          (ICON_SIZE - height) / 2,
          width,
          height,
        );
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(logo);
      }
    };
    image.onerror = () => resolve(logo);
    image.src = logo;
  });
}

/**
 * Puts a firm's logo in the browser tab, or the product's icon back where there is none:
 * the sign-in page in the look of the firm it is for, and the application in the firm
 * the person works in.
 */
export function showFavicon(logo: string | null): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) return;

  productIcon ??= link.getAttribute('href');
  if (logo === shown) return;
  shown = logo;

  if (!logo) {
    link.setAttribute('type', 'image/svg+xml');
    if (productIcon) link.setAttribute('href', productIcon);
    return;
  }

  void squareIcon(logo).then((icon) => {
    // Another logo, or none, asked for while this one was drawn: that one stands.
    if (shown !== logo) return;
    link.setAttribute('type', 'image/png');
    link.setAttribute('href', icon);
  });
}
