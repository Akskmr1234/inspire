import { request } from '@/lib/api';
import { isAccent, type ThemeMode } from '@/lib/themes';

/**
 * A company's or a firm's look on the sign-in page: its name, logo and colours. Read
 * before anybody has signed in, by the company's code or a firm's.
 */
export interface LoginBranding {
  /** The company code, as the sign-in form takes it. */
  readonly company: string;
  /** The company's name. */
  readonly name: string;
  /**
   * The name of the firm whose look it is: the one asked for by its code, or the
   * company's only firm. Null for a company of several firms, shown by its name alone.
   */
  readonly firm: string | null;
  /** That firm's logo, as an image data URL; null for none. */
  readonly logo: string | null;
  /** That firm's colour; null for the application's own. */
  readonly accent: string | null;
  /** That firm's light or dark; null for the device's own. */
  readonly mode: ThemeMode | null;
  /**
   * The firm's code, where the code asked about was a firm's rather than the company's:
   * signing in with it opens that firm.
   */
  readonly firmCode?: string | null;
}

/** The code a look is for, as the address and the box carry it: the firm's, else the company's. */
export function brandingCode(branding: LoginBranding): string {
  return companyKey(branding.firmCode ?? branding.company);
}

/** The longest company code there is; anything longer is not worth asking about. */
export const MAXIMUM_COMPANY_LENGTH = 64;

/**
 * Reads a company's sign-in look by its code; with no code, the look of the only company
 * there is, where there is just one.
 */
export function fetchLoginBranding(
  company: string,
  signal?: AbortSignal,
): Promise<LoginBranding> {
  const code = company.trim();
  const path =
    code === '' ? '/auth/branding' : `/auth/branding/${encodeURIComponent(code)}`;

  return request<LoginBranding>(path, {
    skipRefresh: true,
    ...(signal ? { signal } : {}),
  });
}

/** The company code as it is asked about and kept: trimmed and in lower case. */
export function companyKey(code: string | null | undefined): string {
  return (code ?? '').trim().toLowerCase();
}

const BRANDING_KEY = 'erp.loginBranding';

/**
 * Whether something read back from storage is a company's look: what was kept on this
 * device can have been written by an older screen, or by hand.
 */
function isBranding(value: unknown): value is LoginBranding {
  if (typeof value !== 'object' || value === null) return false;

  const branding = value as Record<string, unknown>;
  const text = (key: string): boolean =>
    branding[key] === null || typeof branding[key] === 'string';

  return (
    typeof branding.company === 'string' &&
    typeof branding.name === 'string' &&
    text('firm') &&
    text('logo') &&
    text('accent') &&
    text('mode') &&
    (branding.firmCode === undefined || text('firmCode'))
  );
}

/**
 * The look last shown for this company on this device, so the sign-in page opens in it
 * at once rather than changing colour when the server answers. Null for any other company.
 */
export function readKeptBranding(company: string): LoginBranding | null {
  const key = companyKey(company);
  if (key === '') return null;

  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(BRANDING_KEY) ?? 'null');
    return isBranding(parsed) && brandingCode(parsed) === key ? parsed : null;
  } catch {
    return null;
  }
}

/** Keeps a company's look for the next visit to its sign-in page. */
export function keepBranding(branding: LoginBranding): void {
  try {
    localStorage.setItem(BRANDING_KEY, JSON.stringify(branding));
  } catch {
    // Storage full or refused: the page still asks the server next time.
  }
}

/** Forgets the company's look kept here: the company no longer exists, or was changed. */
export function forgetBranding(): void {
  try {
    localStorage.removeItem(BRANDING_KEY);
  } catch {
    // Nothing was kept to forget.
  }
}

/** The colour of a look, where it is one the screens can show; null for the application's own. */
export function brandingAccent(branding: LoginBranding | null): string | null {
  return branding && isAccent(branding.accent) ? branding.accent : null;
}

/** The light or dark of a look, where it chose one. */
export function brandingMode(branding: LoginBranding | null): ThemeMode | null {
  const mode = branding?.mode;
  return mode === 'light' || mode === 'dark' || mode === 'system' ? mode : null;
}

/** Whether a logo is a picture the page may show: an image kept in the page itself. */
export function isLogo(logo: string | null | undefined): logo is string {
  return (
    typeof logo === 'string' &&
    /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(logo)
  );
}

/** Up to two letters standing for a name, where there is no logo: "Al Noor Trading" is AN. */
export function initialsOf(name: string): string {
  const words = name
    .split(/[\s\-_.]+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((word) => word !== '');

  const letters =
    words.length >= 2
      ? [...words[0]!].slice(0, 1).join('') + [...words[1]!].slice(0, 1).join('')
      : [...(words[0] ?? '')].slice(0, 2).join('');

  return letters.toUpperCase();
}

/**
 * The address of a company's or a firm's sign-in page, for people to open it in its
 * look: the code after `/login/`.
 */
export function signInLink(company: string, origin = window.location.origin): string {
  return `${origin}/login/${encodeURIComponent(companyKey(company))}`;
}

/**
 * Where to go once signed in: the screen somebody opened before they were asked to sign
 * in, when it is one of this application's own. Anything else - another site, the sign-in
 * page itself - is no destination, and the home screen is used.
 */
export function safeNext(
  next: string | null | undefined,
  origin = window.location.origin,
): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) {
    return null;
  }

  try {
    const url = new URL(next, origin);
    if (url.origin !== origin) return null;
    if (
      url.pathname === '/' ||
      url.pathname === '/login' ||
      url.pathname.startsWith('/login/')
    ) {
      return null;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** The longest side a logo is kept at, in pixels: sharp at twice the size it is shown. */
export const LOGO_SIZE = 256;

/** Why a picture could not be made a logo. */
export class LogoError extends Error {
  constructor(readonly reason: 'notPicture' | 'unreadable') {
    super(reason);
    this.name = 'LogoError';
  }
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new LogoError('unreadable'));
    image.src = source;
  });
}

/**
 * Makes a picture file a logo: no larger than {@link LOGO_SIZE} on its longest side, as a
 * PNG, so a transparent background stays transparent. A drawing (SVG) is drawn as a
 * picture, so the logo never carries anything that could run.
 *
 * A PNG that size is at most about 350 KB written out, under what the server keeps.
 */
export async function prepareLogo(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new LogoError('notPicture');
  }

  const address = URL.createObjectURL(file);

  try {
    const image = await loadImage(address);

    // A drawing with no size of its own is drawn square.
    let width = image.naturalWidth || LOGO_SIZE;
    let height = image.naturalHeight || LOGO_SIZE;
    const scale = Math.min(1, LOGO_SIZE / Math.max(width, height));
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    // Halved a step at a time down to the size wanted, so a large photo of a logo
    // keeps its edges rather than shrinking to a jagged one in a single step.
    let source: CanvasImageSource = image;

    while (width / 2 >= targetWidth * 1.5 && height / 2 >= targetHeight * 1.5) {
      const step = document.createElement('canvas');
      step.width = Math.round(width / 2);
      step.height = Math.round(height / 2);
      const context = step.getContext('2d');
      if (!context) throw new LogoError('unreadable');
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, step.width, step.height);
      source = step;
      width = step.width;
      height = step.height;
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new LogoError('unreadable');
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, targetWidth, targetHeight);

    const logo = canvas.toDataURL('image/png');
    if (!isLogo(logo)) throw new LogoError('unreadable');

    return logo;
  } finally {
    URL.revokeObjectURL(address);
  }
}
