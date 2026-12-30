import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shrinkPicture, thumbnailOf } from '@/lib/photos';

/*
  A test browser opens no pictures and draws none, so both are stood in for here: a picture
  opens at the size a test gives it, and what is drawn is noted down.
*/

const picture = { width: 0, height: 0, opens: true, perPixel: 0 };
const drawings: string[] = [];

class StubImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly width = picture.width;
  readonly height = picture.height;

  set src(_source: string) {
    queueMicrotask(() => (picture.opens ? this.onload?.() : this.onerror?.()));
  }
}

const file = new File(['picture'], 'picture.png', { type: 'image/png' });

beforeEach(() => {
  Object.assign(picture, { width: 4000, height: 3000, opens: true, perPixel: 0 });
  drawings.length = 0;
  vi.stubGlobal('Image', StubImage);

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        set fillStyle(colour: string) {
          drawings.push(`fill ${colour}`);
        },
        fillRect: () => undefined,
        drawImage: (_image: unknown, _x: number, _y: number, w: number, h: number) =>
          drawings.push(`draw ${w}x${h}`),
      }) as never,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
    this: HTMLCanvasElement,
    type?: string,
    quality?: unknown,
  ) {
    return `${type} ${String(quality)} `.padEnd(
      this.width * this.height * picture.perPixel,
    );
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('making a picture small enough to keep', () => {
  it('fits it to the shape asked for, on white', async () => {
    expect(await shrinkPicture(file)).toBe('image/jpeg 0.8 ');
    expect(drawings).toEqual(['fill #ffffff', 'draw 800x600']);
  });

  it('leaves a small one the size it is, and a PNG see-through', async () => {
    Object.assign(picture, { width: 300, height: 100 });

    await shrinkPicture(file, { width: 400, height: 160, type: 'image/png' });
    expect(drawings).toEqual(['draw 300x100']);
  });

  it('draws one full of detail smaller, until the server takes it', async () => {
    picture.perPixel = 2;

    const kept = await shrinkPicture(file);
    expect(kept.length).toBeLessThanOrEqual(700_000);
    expect(drawings.filter((step) => step.startsWith('draw'))).toEqual([
      'draw 800x600',
      'draw 680x510',
    ]);
  });

  it('makes a thumbnail of one already made smaller', async () => {
    Object.assign(picture, { width: 800, height: 600 });

    expect(await thumbnailOf('data:image/jpeg;base64,AAAA')).toBe('image/jpeg 0.7 ');
    expect(drawings.at(-1)).toBe('draw 96x72');
  });

  it('says so where a file is no picture', async () => {
    picture.opens = false;

    await expect(shrinkPicture(file)).rejects.toThrow('not a picture');
  });
});
