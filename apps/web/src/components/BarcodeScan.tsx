import clsx from 'clsx';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Field } from '@/components/Form';
import { IconBarcode } from '@/components/icons';
import { ApiError, unanswered } from '@/lib/api';
import { ItemType, listProducts, type ProductSummary } from '@/lib/products';
import { findSerial, type SerialNumberView } from '@/lib/stock';

/**
 * The product a scanned code names, most exact first.
 *
 * Its own code; then the server's search, which also matches every barcode on the
 * product - taken only when it finds exactly one, so a scan never adds whichever of
 * several products happened to come first.
 *
 * @throws ApiError Where the server did not answer: nobody can say there is no such
 * product then.
 */
export async function findScanned(
  scanned: string,
  products: readonly ProductSummary[],
): Promise<ProductSummary | null> {
  const code = scanned.trim();

  if (!code) return null;

  const byCode = products.find(
    (product) => product.code.toLowerCase() === code.toLowerCase(),
  );

  if (byCode) return byCode;

  try {
    const matches = await listProducts(code, '', false);
    const only = matches.length === 1 ? matches[0] : undefined;

    return only ? (products.find((product) => product.id === only.id) ?? only) : null;
  } catch (cause) {
    if (unanswered(cause)) throw cause;
    return null;
  }
}

/** The units a scanned serial number names: none, too, for somebody who may not look. */
async function unitsScanned(scanned: string): Promise<readonly SerialNumberView[]> {
  try {
    return await findSerial(scanned);
  } catch (cause) {
    if (unanswered(cause)) throw cause;
    return [];
  }
}

/**
 * One more of a scanned product: on the line that already has it, else on the first
 * empty line, else on a new one.
 *
 * @returns The lines, and the quantity the product now stands at.
 */
export function addScanned<
  TLine extends { readonly productId: string; readonly quantity: string },
>(
  lines: readonly TLine[],
  product: ProductSummary,
  fresh: (product: ProductSummary) => TLine,
): { readonly lines: readonly TLine[]; readonly quantity: number } {
  const existing = lines.findIndex((line) => line.productId === product.id);

  if (existing >= 0) {
    const quantity = (Number(lines[existing]?.quantity) || 0) + 1;

    return {
      lines: lines.map((line, at) =>
        at === existing ? { ...line, quantity: String(quantity) } : line,
      ),
      quantity,
    };
  }

  const line = { ...fresh(product), quantity: '1' };
  const empty = lines.findIndex((candidate) => candidate.productId === '');

  return {
    lines:
      empty >= 0
        ? lines.map((candidate, at) => (at === empty ? line : candidate))
        : [...lines, line],
    quantity: 1,
  };
}

/**
 * A box a barcode scanner types into.
 *
 * A scanner is a keyboard that types the code and presses Enter, so Enter is the scan -
 * and the only way to it: a Scan button beside the box was one more thing on the
 * screen for something no scanner needs, and a phone's keyboard has its own Go key.
 * What it finds is handed to `onScan`, which puts it on the document and says what
 * quantity it now stands at; the box empties and keeps the focus for the next one.
 */
export function BarcodeScan({
  products,
  onScan,
  onScanUnits,
  goodsOnly = false,
  disabled = false,
  className,
}: {
  readonly products: readonly ProductSummary[];
  /**
   * Adds the product, and returns the quantity of it the document now holds - or,
   * where this document cannot take it, the reason why.
   */
  readonly onScan: (product: ProductSummary) => number | string;
  /**
   * Adds one of the units a scanned serial number names, and answers as `onScan` does.
   * Given only where the document takes serial numbers; one number can be on several
   * products, so it is handed every unit that has it.
   */
  readonly onScanUnits?: (
    units: readonly SerialNumberView[],
  ) => { readonly code: string; readonly added: number } | string;
  /** Whether the document moves stock, which a service or a non-stock item has none of. */
  readonly goodsOnly?: boolean;
  readonly disabled?: boolean;
  readonly className?: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState<{
    readonly text: string;
    readonly found: boolean;
  } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  // The lookup can wait on the server, so the document it lands on is the one on
  // screen by then, not the one there was when the code was scanned.
  const latest = useRef(onScan);
  latest.current = onScan;
  const latestUnits = useRef(onScanUnits);
  latestUnits.current = onScanUnits;

  const say = (text: string, found: boolean, forMs = 3000): void => {
    window.clearTimeout(timer.current);
    setNotice({ text, found });
    timer.current = window.setTimeout(() => setNotice(null), forMs);
  };

  const add = async (scanned: string): Promise<void> => {
    // A product's own code first; then a unit whose number it is, so an IMEI adds the
    // very handset; and only then whatever the server's search makes of it.
    if (
      latestUnits.current &&
      !products.some((product) => product.code.toLowerCase() === scanned.toLowerCase())
    ) {
      const units = await unitsScanned(scanned);
      const answer = units.length > 0 ? latestUnits.current(units) : null;

      if (answer !== null) {
        say(
          typeof answer === 'string'
            ? answer
            : t('stock.barcodeAdded', {
                code: `${answer.code} · ${scanned}`,
                qty: answer.added,
              }),
          typeof answer !== 'string',
        );
        return;
      }
    }

    const product = await findScanned(scanned, products);

    if (product && goodsOnly && product.itemType !== ItemType.stock) {
      say(t('adjustment.notCountable', { code: product.code }), false);
    } else if (product) {
      const added = latest.current(product);

      if (typeof added === 'string') {
        say(added, false);
      } else {
        say(t('stock.barcodeAdded', { code: product.code, qty: added }), true);
      }
    } else {
      say(t('stock.barcodeNotFound', { barcode: scanned }), false);
    }
  };

  const scan = async (): Promise<void> => {
    const scanned = code.trim();

    if (!scanned) return;

    setCode('');

    try {
      await add(scanned);
    } catch (cause) {
      // Longer than the rest: it names the goods that are not on the bill.
      const why = cause instanceof ApiError ? cause.detail : t('failure.unreachable');
      say(`${scanned}: ${why}`, false, 10_000);
    }
  };

  return (
    <ScanField
      value={code}
      onChange={setCode}
      onScan={() => void scan()}
      disabled={disabled}
      label={t('invoice.scanLabel')}
      placeholder={t('stock.barcodeScanPlaceholder')}
      className={className}
      notice={
        notice && (
          <span
            role="status"
            className={
              notice.found
                ? 'font-medium text-brand-700 dark:text-brand-300'
                : 'font-medium text-red-700 dark:text-red-300'
            }
          >
            {notice.text}
          </span>
        )
      }
    />
  );
}

/**
 * The scan box as a field: a caption, what the last scan found at the end of it,
 * and the box underneath - the height of every other field, so it sits in a row of
 * them. Enter is the scan, as a scanner sends it.
 */
export function ScanField({
  value,
  onChange,
  onScan,
  label,
  placeholder,
  notice,
  disabled = false,
  className,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onScan: () => void;
  readonly label: string;
  readonly placeholder: string;
  readonly notice?: React.ReactNode;
  readonly disabled?: boolean;
  readonly className?: string | undefined;
}): React.JSX.Element {
  const id = useId();

  return (
    <Field
      label={label}
      htmlFor={id}
      aside={notice}
      className={clsx('no-print', className)}
    >
      <div className="relative min-w-0">
        <IconBarcode className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-amber-600 dark:text-amber-400" />
        <input
          id={id}
          type="text"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              onScan();
            }
          }}
          placeholder={placeholder}
          enterKeyHint="go"
          className="field-input field-barcode ps-9"
        />
      </div>
    </Field>
  );
}
