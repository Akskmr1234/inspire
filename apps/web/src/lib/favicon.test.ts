import { beforeEach, describe, expect, it } from 'vitest';
import { showFavicon } from './favicon';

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
