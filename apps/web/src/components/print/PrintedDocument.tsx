import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useGodownsOn } from '@/stores/settings';
import clsx from 'clsx';
import { moneyAlways } from '@/lib/money';
import { useCurrency } from '@/lib/currency';
import {
  TOTAL_LABELS,
  type PaperSize,
  type PrintTemplate,
  type PrintableDocument,
} from '@/lib/printing';
import { quantityText } from '@/lib/quantity';

/**
 * How wide each paper prints, and the size the page rule gives it.
 *
 * A till roll is cut to the length of what is on it, which no page rule can say, so its
 * page is whatever roll the printer has in it.
 */
export const PAPER: Readonly<
  Record<PaperSize, { readonly width: string; readonly page: string }>
> = {
  A4: { width: '210mm', page: 'A4 portrait' },
  A5: { width: '148mm', page: 'A5 portrait' },
  '80mm': { width: '80mm', page: 'auto' },
  '58mm': { width: '58mm', page: 'auto' },
};

/**
 * The white around what is printed. On a roll it is what the print head cannot reach -
 * it prints 72 mm of an 80 mm roll and 48 mm of a 58 mm one - where the first letter of
 * a line and the last digit of an amount were lost.
 */
const MARGIN: Readonly<Record<PaperSize, string>> = {
  A4: 'p-[10mm]',
  A5: 'p-[10mm]',
  '80mm': 'px-[4mm] py-2',
  '58mm': 'px-[5mm] py-2',
};

/** A column of figures, kept clear of the one before it: 2 at 1.50 read as 21.50. */
const FIGURE = 'py-1 ps-2 text-end';

const ROLL: readonly PaperSize[] = ['80mm', '58mm'];

const FONT: Readonly<Record<PrintTemplate['style']['fontScale'], string>> = {
  small: 'text-[10px]',
  normal: 'text-[11.5px]',
  large: 'text-[13px]',
};

/**
 * Arabic among English.
 *
 * It runs right to left inside its own span, so a block aligned to one edge keeps it
 * under that edge with the lines around it: said of the block itself, right to left
 * also turned its alignment round, and the Arabic stood at the other side.
 */
function Arabic({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <span dir="rtl" lang="ar" className="font-sans">
      {children}
    </span>
  );
}

/** Arabic on one line and the English beneath it. */
function Both({
  ar,
  en,
  className,
}: {
  readonly ar: React.ReactNode;
  readonly en: React.ReactNode;
  readonly className?: string;
}): React.JSX.Element {
  return (
    <>
      {ar ? (
        <div className={className}>
          <Arabic>{ar}</Arabic>
        </div>
      ) : null}
      <div className={className}>
        <bdi>{en}</bdi>
      </div>
    </>
  );
}

/**
 * One document on one template.
 *
 * The same component draws the preview and the printed copies, so what is seen before
 * printing is what comes out of the printer. A till roll gets a narrow, ruled layout
 * rather than a shrunken A4: a 58 mm column cannot hold seven columns of figures.
 */
export function PrintedDocument({
  document,
  template,
  copyLabel,
  bilingual = false,
}: {
  readonly document: PrintableDocument;
  readonly template: PrintTemplate;
  readonly copyLabel?: string | null;
  /**
   * Every line in Arabic and English: the Arabic first, the English on the line beneath.
   * The firm's Gulf-mode option; labels come from both languages whatever the screen's.
   */
  readonly bilingual?: boolean;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const currency = useCurrency();
  const en = useMemo(() => i18n.getFixedT('en'), [i18n]);
  const ar = useMemo(() => i18n.getFixedT('ar'), [i18n]);
  // With one godown there is nothing to say about where the goods came from.
  const godownsOn = useGodownsOn();
  const warehouse = godownsOn && template.show.warehouse ? document.warehouse : null;

  /** A fixed label: in the screen's language, or in Arabic over English. */
  const label = (key: string): React.ReactNode =>
    bilingual ? <Both ar={ar(key)} en={en(key)} /> : t(key);

  /**
   * A label with its value: the Arabic label over the English one and the value.
   *
   * The value is set apart from the words around it: after an Arabic label a date was
   * printed back to front, the day where the year belongs. So is every line below that
   * somebody typed, an English one on an Arabic bill having its full stop in front.
   */
  const labelled = (key: string, value: React.ReactNode): React.ReactNode =>
    bilingual ? (
      <Both
        ar={ar(key)}
        en={
          <>
            {en(key)}: <bdi>{value}</bdi>
          </>
        }
      />
    ) : (
      <div>
        {t(key)}: <bdi>{value}</bdi>
      </div>
    );
  const roll = ROLL.includes(template.paper);
  const accent = template.style.accent || '#1e293b';
  const title =
    template.title.trim() ||
    (bilingual ? en : t)(`printing.titles.${document.type}.${document.mode}`);
  const arabic = t(`printing.titlesArabic.${document.type}.${document.mode}`);
  const company = template.company;
  const goods = document.goods.length > 0;
  const cols = template.columns;

  return (
    <div
      className={clsx(
        'printed-document relative mx-auto bg-white text-black',
        FONT[template.style.fontScale],
        MARGIN[template.paper],
        roll ? 'font-mono leading-snug' : 'leading-relaxed',
      )}
      style={{ width: PAPER[template.paper].width }}
    >
      {document.watermark && (
        <div
          aria-hidden="true"
          className={clsx(
            'pointer-events-none absolute inset-0 flex items-center justify-center',
            // On every page of a long document, not only the middle one.
            !roll && 'printed-watermark',
          )}
        >
          <span className="-rotate-30 text-center text-6xl font-black tracking-widest text-black/10 uppercase">
            {label(`printing.watermark.${document.watermark}`)}
          </span>
        </div>
      )}

      {copyLabel && (
        <div className="mb-1 text-end text-[9px] font-semibold tracking-wider uppercase">
          {copyLabel}
        </div>
      )}

      {/* Company and title */}
      <header
        className={clsx(
          roll ? 'text-center' : 'flex items-start justify-between gap-4 pb-3',
          !roll && template.style.borders && 'border-b-2',
        )}
        style={!roll ? { borderColor: accent } : undefined}
      >
        <div className={clsx(roll ? 'space-y-0.5' : 'flex items-start gap-3')}>
          {company.logo && (
            <img
              src={company.logo}
              alt=""
              className={clsx(
                'object-contain',
                roll ? 'mx-auto max-h-10' : 'max-h-16 max-w-28',
              )}
            />
          )}
          <div>
            {bilingual && company.nameArabic && (
              <div className="text-[1.3em] font-black">
                <Arabic>{company.nameArabic}</Arabic>
              </div>
            )}
            {company.name && (
              <div className="text-[1.5em] font-black">
                <bdi>{company.name}</bdi>
              </div>
            )}
            {!bilingual && company.nameArabic && (
              <div className="font-semibold">
                <Arabic>{company.nameArabic}</Arabic>
              </div>
            )}
            {company.details
              .split('\n')
              .filter((line) => line.trim() !== '')
              .map((line) => (
                <div key={line}>
                  <bdi>{line}</bdi>
                </div>
              ))}
            {company.taxNumber &&
              labelled(
                'printing.taxNumber',
                <span className="font-mono">{company.taxNumber}</span>,
              )}
          </div>
        </div>

        <div
          className={clsx(
            roll ? 'mt-2 border-y border-dashed border-black py-1' : 'text-end',
          )}
        >
          {bilingual && (
            <div className="text-[1.2em] font-black">
              <Arabic>{ar(`printing.titles.${document.type}.${document.mode}`)}</Arabic>
            </div>
          )}
          <div
            className={clsx(
              'font-black tracking-wide uppercase',
              roll
                ? 'text-[1.2em]'
                : // Printed as it is shown: a browser leaves colours out unless told not to,
                  // and the title was faint grey on white.
                  'inline-block rounded px-3 py-1 text-[1.25em] text-white print-color-exact',
            )}
            style={!roll ? { backgroundColor: accent } : undefined}
          >
            <bdi>{title}</bdi>
          </div>
          {!bilingual && template.show.arabicTitle && arabic && (
            <div className="font-semibold">
              <Arabic>{arabic}</Arabic>
            </div>
          )}
          <div className={clsx(roll ? '' : 'mt-2', 'font-mono')}>
            {labelled('printing.number', <b>{document.number}</b>)}
          </div>
          <div className="font-mono">{labelled('printing.date', document.date)}</div>
          {/* A sale with no reference of its own takes its number, which is above already;
              a return's is often the number of its sale, which is below. */}
          {template.show.reference &&
            document.reference &&
            document.reference !== document.number &&
            document.reference !== document.against?.number && (
              <div className="font-mono">
                {labelled('printing.reference', document.reference)}
              </div>
            )}
          {/* Not a matter of layout: a credit note has to say which bill it takes from. */}
          {document.against && (
            <div className="font-mono">
              {labelled(
                'printing.against',
                [document.against.number, document.against.date]
                  .filter(Boolean)
                  .join(' · '),
              )}
            </div>
          )}
        </div>
      </header>

      {/* Party */}
      {(document.party || warehouse) && (
        <section
          className={clsx(
            roll
              ? 'border-b border-dashed border-black py-1'
              : 'grid grid-cols-2 gap-4 py-3',
          )}
        >
          {document.party && document.partyLabel && (
            <div>
              <div className="text-[0.85em] font-bold tracking-wider uppercase opacity-70">
                {label(`printing.party.${document.partyLabel}`)}
              </div>
              {bilingual ? (
                <Both
                  className="font-bold"
                  ar={document.party.nameArabic}
                  en={document.party.name}
                />
              ) : (
                <div className="font-bold">
                  <bdi>{document.party.name}</bdi>
                </div>
              )}
              {template.show.partyAddress &&
                document.party.lines.map((line) => (
                  <div key={line}>
                    <bdi>{line}</bdi>
                  </div>
                ))}
              {template.show.partyTaxNumber &&
                document.party.taxNumber &&
                labelled('printing.taxNumber', document.party.taxNumber)}
            </div>
          )}
          {warehouse && (
            <div className={clsx(!roll && 'text-end')}>
              <div className="text-[0.85em] font-bold tracking-wider uppercase opacity-70">
                {label('printing.warehouse')}
              </div>
              <div>
                <bdi>{warehouse}</bdi>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Goods */}
      {goods && (
        <table className="mt-1 w-full border-collapse">
          <thead>
            <tr
              className={clsx(
                'text-[0.85em] font-bold uppercase',
                roll
                  ? 'border-b border-dashed border-black'
                  : template.style.borders && 'border-y-2',
              )}
              style={!roll ? { borderColor: accent } : undefined}
            >
              {!roll && <th className="w-6 py-1 text-start">#</th>}
              <th className="py-1 text-start">{label('printing.item')}</th>
              <th className={FIGURE}>{label('printing.quantity')}</th>
              {cols.unit && !roll && (
                <th className="py-1 text-start ps-1">{label('printing.unit')}</th>
              )}
              {cols.rate && <th className={FIGURE}>{label('printing.rate')}</th>}
              {cols.discount && !roll && (
                <th className={FIGURE}>{label('printing.discount')}</th>
              )}
              {cols.taxPercent && !roll && document.mode === 'tax' && (
                <th className={FIGURE}>{label('printing.taxPercent')}</th>
              )}
              {cols.tax && document.mode === 'tax' && (
                <th className={FIGURE}>{label('printing.tax')}</th>
              )}
              <th className={FIGURE}>{label('printing.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {document.goods.map((line, index) => (
              <tr
                key={`${line.description}-${String(index)}`}
                className={clsx(
                  'align-top',
                  template.style.borders && !roll && 'border-b border-black/15',
                )}
              >
                {!roll && <td className="py-1">{index + 1}</td>}
                <td className="py-1 pe-1">
                  {bilingual ? (
                    <Both
                      className="font-semibold"
                      ar={line.descriptionArabic}
                      en={line.description}
                    />
                  ) : (
                    <div className="font-semibold">{line.description}</div>
                  )}
                  {template.show.productCode && line.code && (
                    <div className="font-mono text-[0.85em] opacity-70">{line.code}</div>
                  )}
                  {template.show.batch && line.batch && (
                    <div className="text-[0.85em]">
                      {labelled(
                        'printing.batch',
                        <>
                          <span className="font-mono">{line.batch}</span>
                          {line.expiresOn && (
                            <>
                              {' · '}
                              {(bilingual ? en : t)('printing.expires')}{' '}
                              <span className="font-mono">{line.expiresOn}</span>
                            </>
                          )}
                        </>,
                      )}
                    </div>
                  )}
                  {template.show.serials && line.serials.length > 0 && (
                    <div className="font-mono text-[0.85em]">
                      {labelled('printing.serials', line.serials.join(', '))}
                    </div>
                  )}
                </td>
                <td className={clsx(FIGURE, 'font-mono')}>
                  {quantityText(line.quantity)}
                  {line.free ? (
                    <div className="text-[0.85em]">
                      {(bilingual ? en : t)('sales.plusFree', {
                        quantity: quantityText(line.free),
                      })}
                    </div>
                  ) : null}
                </td>
                {cols.unit && !roll && <td className="py-1 ps-1">{line.unit ?? ''}</td>}
                {cols.rate && (
                  <td className={clsx(FIGURE, 'font-mono')}>{moneyAlways(line.rate)}</td>
                )}
                {cols.discount && !roll && (
                  <td className={clsx(FIGURE, 'font-mono')}>
                    {line.discount > 0 ? moneyAlways(line.discount) : ''}
                  </td>
                )}
                {cols.taxPercent && !roll && document.mode === 'tax' && (
                  <td className={clsx(FIGURE, 'font-mono')}>{line.taxPercent}%</td>
                )}
                {cols.tax && document.mode === 'tax' && (
                  <td className={clsx(FIGURE, 'font-mono')}>{moneyAlways(line.tax)}</td>
                )}
                <td className={clsx(FIGURE, 'font-mono font-semibold')}>
                  {moneyAlways(line.total)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* Entries, for a voucher */}
      {document.entries.length > 0 && (
        <table className="mt-2 w-full border-collapse">
          <thead>
            <tr
              className={clsx(
                'text-[0.85em] font-bold uppercase',
                template.style.borders && 'border-y-2',
              )}
              style={{ borderColor: accent }}
            >
              <th className="py-1 text-start">{label('printing.account')}</th>
              <th className={FIGURE}>{label('printing.debit')}</th>
              <th className={FIGURE}>{label('printing.credit')}</th>
            </tr>
          </thead>
          <tbody>
            {document.entries.map((entry, index) => (
              <tr
                key={`${entry.account}-${String(index)}`}
                className={clsx(template.style.borders && 'border-b border-black/15')}
              >
                <td className="py-1">
                  {bilingual ? (
                    <Both
                      className="font-semibold"
                      ar={entry.accountArabic}
                      en={entry.account}
                    />
                  ) : (
                    <div className="font-semibold">{entry.account}</div>
                  )}
                  {entry.narration && (
                    <div className="text-[0.85em]">{entry.narration}</div>
                  )}
                </td>
                <td className={clsx(FIGURE, 'font-mono')}>
                  {entry.debit > 0 ? moneyAlways(entry.debit) : ''}
                </td>
                <td className={clsx(FIGURE, 'font-mono')}>
                  {entry.credit > 0 ? moneyAlways(entry.credit) : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* Totals */}
      <section
        className={clsx(
          'mt-2 flex break-inside-avoid gap-4',
          roll
            ? 'flex-col border-t border-dashed border-black pt-1'
            : 'items-start justify-between',
        )}
      >
        <div className="min-w-0 flex-1 space-y-1">
          {template.show.amountInWords &&
            (bilingual ? (
              <Both
                ar={
                  <>
                    <span className="text-[0.85em] font-bold opacity-70">
                      {ar('printing.inWords')}:
                    </span>{' '}
                    <i>{currency.wordsArabic(document.grandTotal, document.currency)}</i>
                  </>
                }
                en={
                  <>
                    <span className="text-[0.85em] font-bold uppercase opacity-70">
                      {en('printing.inWords')}:
                    </span>{' '}
                    <i>{currency.words(document.grandTotal, document.currency)}</i>
                  </>
                }
              />
            ) : (
              <div>
                <span className="text-[0.85em] font-bold uppercase opacity-70">
                  {t('printing.inWords')}:
                </span>{' '}
                <i>
                  <bdi>
                    {i18n.dir() === 'rtl'
                      ? currency.wordsArabic(document.grandTotal, document.currency)
                      : currency.words(document.grandTotal, document.currency)}
                  </bdi>
                </i>
              </div>
            ))}
          {template.show.narration &&
            document.narration &&
            (bilingual ? (
              <Both
                ar={
                  <span className="text-[0.85em] font-bold opacity-70">
                    {ar('printing.narration')}
                  </span>
                }
                en={
                  <>
                    <span className="text-[0.85em] font-bold uppercase opacity-70">
                      {en('printing.narration')}:
                    </span>{' '}
                    <span className="whitespace-pre-line">{document.narration}</span>
                  </>
                }
              />
            ) : (
              <div>
                <span className="text-[0.85em] font-bold uppercase opacity-70">
                  {t('printing.narration')}:
                </span>{' '}
                <bdi className="whitespace-pre-line">{document.narration}</bdi>
              </div>
            ))}
        </div>
        <div className={clsx(roll ? 'w-full' : 'w-[45%]', 'space-y-0.5 font-mono')}>
          {document.totals.map((row) => (
            <div key={row.label} className="flex items-end justify-between gap-2">
              <span>
                {bilingual && row.key ? label(TOTAL_LABELS[row.key]) : row.label}
              </span>
              <span>{moneyAlways(row.amount)}</span>
            </div>
          ))}
          <div
            className={clsx(
              'flex justify-between gap-2 pt-1 text-[1.2em] font-black',
              template.style.borders && 'border-t-2',
            )}
            style={{ borderColor: accent }}
          >
            <span className="font-sans uppercase">{label('printing.total')}</span>
            <span>
              {roll ? '' : `${currency.label(document.currency)} `}
              {moneyAlways(document.grandTotal)}
            </span>
          </div>
        </div>
      </section>

      {/* Terms, note and signatures */}
      {template.footer.terms.trim() !== '' && (
        <section className="mt-3 break-inside-avoid text-[0.9em] whitespace-pre-line">
          <div className="font-bold uppercase opacity-70">{label('printing.terms')}</div>
          <div className="bidi-text">{template.footer.terms}</div>
        </section>
      )}

      {template.show.signatures &&
        (template.footer.signatureLeft || template.footer.signatureRight) && (
          <section className="mt-10 flex break-inside-avoid justify-between gap-6">
            {[template.footer.signatureLeft, template.footer.signatureRight].map(
              (label, index) => (
                <div key={`${label}-${String(index)}`} className="w-44 text-center">
                  {label && (
                    <div className="border-t border-black pt-1">
                      <bdi>{label}</bdi>
                    </div>
                  )}
                </div>
              ),
            )}
          </section>
        )}

      {template.footer.note.trim() !== '' && (
        <footer
          className={clsx(
            'mt-3 text-center text-[0.9em]',
            roll && 'border-t border-dashed border-black pt-1',
          )}
        >
          <bdi>{template.footer.note}</bdi>
        </footer>
      )}
    </div>
  );
}
