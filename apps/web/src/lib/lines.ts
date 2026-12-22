/** What a line has to say about how much of its product it moves. */
interface QuantityLine {
  readonly productId: string;
  readonly quantity: string;
}

/**
 * Where the first line is that names a product but no quantity, or -1.
 *
 * Asked for rather than left out: a line without a quantity is not sent, so a save that
 * passed over it would lose the item without a word.
 */
export function lineWithoutQuantity<T extends QuantityLine>(
  lines: readonly T[],
  entered: (line: T) => boolean = (line) => Number(line.quantity) > 0,
): number {
  return lines.findIndex((line) => line.productId !== '' && !entered(line));
}

/** The code of the product a line names, for a message about it. */
export function codeOf(
  products: readonly { readonly id: string; readonly code: string }[] | undefined,
  productId: string | undefined,
): string {
  return products?.find((product) => product.id === productId)?.code ?? '';
}
