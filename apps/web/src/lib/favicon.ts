/** The size the logo is drawn at for the browser tab: sharp at twice the tab's 16 pixels, and more. */
const ICON_SIZE = 64;

/** The product's own icon, as the page set it at start, to go back to. */
let productIcon: string | null = null;

/** The logo the tab shows now; null for the product's icon. */
let shown: string | null = null;

/**
 * The logo drawn into a square, as a tab icon must be: the whole logo, centred, with
 * the rest of the square left clear. A browser that cannot draw gets the logo as it is.
 */
function squareIcon(logo: string): Promise<string> {
  return new Promise((resolve) => {
    const image = new Image();
    // A picture that never finishes loading still gives the tab the logo as it is.
    window.setTimeout(() => resolve(logo), 1500);

    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = ICON_SIZE;
      canvas.height = ICON_SIZE;
      const context = canvas.getContext('2d');

      if (!context || !image.naturalWidth || !image.naturalHeight) {
        resolve(logo);
        return;
      }

      const scale = Math.min(
        ICON_SIZE / image.naturalWidth,
        ICON_SIZE / image.naturalHeight,
      );
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      context.imageSmoothingQuality = 'high';
      context.drawImage(
        image,
        (ICON_SIZE - width) / 2,
        (ICON_SIZE - height) / 2,
        width,
        height,
      );

      try {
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
