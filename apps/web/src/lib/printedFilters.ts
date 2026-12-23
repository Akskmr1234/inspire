/** One of a report's filters, as its paper copy names it. */
export interface PrintedFilter {
  /** What it narrows by; empty for a tick, whose own words say it all. */
  readonly label: string;
  readonly value: string;
}

/**
 * What a report's filters are set to, read from the boxes themselves.
 *
 * The boxes are for choosing, and printed they were captions over dates over the words
 * "all branches". On paper it is one line saying what the figures are of, and a filter
 * that narrows nothing is not on it.
 */
export function readFilters(strip: HTMLElement | null): readonly PrintedFilter[] {
  if (!strip) return [];

  return Array.from(
    strip.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'),
  ).flatMap((box) => {
    // The order a list is in is not what is in it.
    if (box.closest('.grid-sort')) return [];

    const label = captionOf(box);

    if (box instanceof HTMLSelectElement) {
      const chosen = box.selectedOptions[0]?.text.trim() ?? '';
      return box.value !== '' && chosen !== '' ? [{ label, value: chosen }] : [];
    }

    if (box.type === 'checkbox') return box.checked ? [{ label: '', value: label }] : [];
    if (box.type === 'radio') return [];

    // A picker with nothing chosen shows the words for that as its value.
    const narrows = box.dataset['value'] !== '' && box.value.trim() !== '';
    return narrows ? [{ label, value: box.value.trim() }] : [];
  });
}

/** A box's caption as a sheet says it: not the star, the dots or the colon it ends in. */
export function asCaption(words: string): string {
  return words.replace(/[\s*…:]+$/, '').trim();
}

/** What a box is called. */
function captionOf(box: HTMLInputElement | HTMLSelectElement): string {
  const caption = box.labels?.[0];
  const words =
    caption?.querySelector('.field-label')?.textContent ??
    (caption && ownWords(caption)) ??
    box.closest('.field')?.querySelector('.field-label')?.textContent ??
    box.getAttribute('aria-label') ??
    '';

  return asCaption(words);
}

/** A caption's own words, without the choices of a list that stands inside it. */
function ownWords(caption: HTMLLabelElement): string {
  const copy = caption.cloneNode(true) as HTMLLabelElement;
  copy.querySelectorAll('select, button').forEach((control) => control.remove());

  return copy.textContent ?? '';
}
