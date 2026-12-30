import { useQuery } from '@tanstack/react-query';
import { request, type ApiError } from '@/lib/api';

/** How many photographs a product or a person may have. */
export const PHOTO_SLOTS = 3;

/** What a picture is made into before it is kept. */
export interface PictureShape {
  /** The most it measures, in pixels; a smaller picture stays the size it is. */
  readonly width: number;
  readonly height: number;
  /** A PNG keeps a transparent background, which a logo needs and a photograph does not. */
  readonly type?: 'image/jpeg' | 'image/png';
  readonly quality?: number;
}

/** Plenty for a product card or a staff record. */
const RECORD_PHOTO: PictureShape = { width: 800, height: 800 };

/** The most of a picture the server keeps, in characters of its data URL. */
const LONGEST_KEPT = 700_000;

function openPicture(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error('not a picture'));
    image.onload = () => resolve(image);
    image.src = source;
  });
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('unreadable'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

/** A picture drawn at a share of its size, as a data URL. */
function drawn(
  image: HTMLImageElement,
  scale: number,
  { type = 'image/jpeg', quality = 0.8 }: Omit<PictureShape, 'width' | 'height'>,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));

  const context = canvas.getContext('2d');
  if (context && type === 'image/jpeg') {
    // A JPEG shows nothing through, and what a picture leaves clear would come out black.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context?.drawImage(image, 0, 0, canvas.width, canvas.height);

  return canvas.toDataURL(type, quality);
}

/**
 * Makes a picture file small enough to keep: no larger than the shape asked for, and drawn
 * smaller still while one full of detail comes to more than the server takes.
 */
export async function shrinkPicture(
  file: File,
  shape: PictureShape = RECORD_PHOTO,
): Promise<string> {
  const image = await openPicture(await readFile(file));
  let scale = Math.min(1, shape.width / image.width, shape.height / image.height);
  let picture = drawn(image, scale, shape);

  while (picture.length > LONGEST_KEPT) {
    scale *= 0.85;
    picture = drawn(image, scale, shape);
  }

  return picture;
}

interface PhotoSet {
  readonly photos: readonly (string | null)[];
}

/** A product's photographs, one entry a slot; null where a slot is empty. */
export async function getProductPhotos(
  productId: string,
): Promise<readonly (string | null)[]> {
  return (await request<PhotoSet>(`/inventory/products/${productId}/photos`)).photos;
}

/**
 * A small copy of a picture already held as a data URL - about 96 pixels on its longer
 * side, a few kilobytes - for lists that show many products at once.
 */
export async function thumbnailOf(dataUrl: string, longest = 96): Promise<string> {
  const image = await openPicture(dataUrl);
  const scale = Math.min(1, longest / Math.max(image.width, image.height));

  return drawn(image, scale, { quality: 0.7 });
}

/**
 * Sets one of a product's photographs; null removes it. A thumbnail goes with it, for
 * the sales catalog; a picture the browser cannot shrink is saved without one.
 */
export async function setProductPhoto(
  productId: string,
  slot: number,
  content: string | null,
): Promise<void> {
  const thumbnail = content ? await thumbnailOf(content).catch(() => null) : null;

  return request<void>(`/inventory/products/${productId}/photos/${slot}`, {
    method: 'PUT',
    body: { content, thumbnail },
  });
}

/** Every product's thumbnail, by product id: one small request for the whole catalog. */
export function fetchProductThumbnails(): Promise<Readonly<Record<string, string>>> {
  return request<Readonly<Record<string, string>>>('/inventory/products/thumbnails');
}

const NO_THUMBNAILS: Readonly<Record<string, string>> = {};

/**
 * Whether the firm keeps any product pictures at all - one that keeps none should see
 * no empty frames. Stops at the first, so it costs nothing however many there are.
 */
export function hasThumbnails(thumbnails: Readonly<Record<string, string>>): boolean {
  for (const key in thumbnails) {
    if (Object.hasOwn(thumbnails, key)) {
      return true;
    }
  }

  return false;
}

/**
 * Every product's thumbnail, by product id, for any screen that lists products.
 *
 * One request shared by them all and kept for a few minutes. With file storage on the
 * answers are links that expire after hours, so the screens ask again now and then.
 * Somebody who may not read it simply sees no pictures.
 */
export function useProductThumbnails(enabled = true): Readonly<Record<string, string>> {
  const query = useQuery<Readonly<Record<string, string>>, ApiError>({
    queryKey: ['product-thumbnails'],
    queryFn: fetchProductThumbnails,
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });

  return query.data ?? NO_THUMBNAILS;
}

/** An employee's, customer's or supplier's photographs, one entry a slot. */
export async function getLedgerPhotos(
  ledgerId: string,
): Promise<readonly (string | null)[]> {
  return (await request<PhotoSet>(`/accounting/ledgers/${ledgerId}/photos`)).photos;
}

/** Sets one of an employee's, customer's or supplier's photographs; null removes it. */
export function setLedgerPhoto(
  ledgerId: string,
  slot: number,
  content: string | null,
): Promise<void> {
  return request<void>(`/accounting/ledgers/${ledgerId}/photos/${slot}`, {
    method: 'PUT',
    body: { content },
  });
}
