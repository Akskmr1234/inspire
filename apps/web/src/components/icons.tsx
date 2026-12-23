import { Svg } from '@/components/iconFrame';
import {
  IconActivity,
  IconDatabase,
  IconShoppingBag,
  IconWrench,
  IconPackageOpen,
  IconLibrary,
  IconCompass,
  IconArrowLeftRight,
  IconCalculator,
  IconPieChart,
  IconBoxes,
  IconFolderTree,
  IconAward,
  IconRuler,
  IconClipboardList,
  IconPackagePlus,
  IconBookOpen,
  IconNetwork,
  IconIdCard,
  IconHandshake,
  IconGlobe,
  IconMapPin,
  IconFilePen,
  IconClipboardCheck,
  IconStore,
  IconUndo,
  IconRedo,
  IconFileInput,
  IconHandCoins,
  IconWallet,
  IconNotebookPen,
  IconCalendarClock,
  IconListChecks,
  IconArrowUpDown,
  IconSend,
  IconPencil,
  IconPackageX,
  IconFactory,
  IconHeadset,
  IconClipboardPen,
  IconTrendingUp,
  IconTrendingDown,
  IconCoins,
  IconScrollText,
  IconBookMarked,
  IconFiles,
  IconSigma,
  IconContact,
  IconArrowDownToLine,
  IconBriefcase,
  IconArrowUpFromLine,
  IconFolders,
  IconChartLine,
  IconTable,
  IconStamp,
  IconGem,
  IconList,
  IconHourglass,
  IconSquareStack,
  IconBookCopy,
  IconHistory,
  IconRoute,
  IconCalendarX,
  IconPiggyBank,
  IconSlidersHorizontal,
  IconUserCog,
  IconShieldCheck,
  IconCircleCheck,
  IconLayoutTemplate,
  IconFingerprint,
  IconFileChart,
} from '@/components/menuIcons';
/**
 * The icon set.
 *
 * Drawn here rather than pulled from a package. An ERP ships to sites that install
 * from a private registry or from a tarball, and a hundred kilobytes of icon
 * dependency to draw the twenty glyphs this navigation actually uses is a poor
 * trade. They are stroke-based on a 24-unit grid with round joins, so they sit at
 * the same visual weight as the medium-weight text beside them.
 *
 * Every path is geometry only — no fills, no baked-in colour — so a glyph takes the
 * colour of whatever it is placed in and therefore follows the theme for free.
 */

/*
  `| undefined` is written out rather than left to the `?`. The project compiles with
  exactOptionalPropertyTypes, under which an optional property may be absent but may
  not be present and undefined — so passing a `className` that is sometimes undefined
  is an error without it.
*/
export interface IconProps {
  readonly className?: string | undefined;
}

export function IconGrid({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </Svg>
  );
}

export function IconBook({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
      <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5" />
    </Svg>
  );
}

export function IconScale({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M12 4v16" />
      <path d="M7 20h10" />
      <path d="M5 7h14" />
      <path d="M5 7 2.5 13h5z" />
      <path d="M19 7l-2.5 6h5z" />
    </Svg>
  );
}

export function IconReceipt({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M5 3h14v18l-2.5-1.6L14 21l-2-1.6L10 21l-2.5-1.6L5 21z" />
      <path d="M9 8h6" />
      <path d="M9 12h6" />
    </Svg>
  );
}

export function IconChart({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M3 21h18" />
      <rect x="5" y="11" width="4" height="7" rx="1" />
      <rect x="10" y="6" width="4" height="12" rx="1" />
      <rect x="15" y="14" width="4" height="4" rx="1" />
    </Svg>
  );
}

export function IconCash({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6 10v4" />
      <path d="M18 10v4" />
    </Svg>
  );
}

export function IconBank({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M3 10 12 4l9 6" />
      <path d="M5 10v8" />
      <path d="M10 10v8" />
      <path d="M14 10v8" />
      <path d="M19 10v8" />
      <path d="M3 21h18" />
    </Svg>
  );
}

export function IconFlow({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M4 8h13" />
      <path d="m14 5 3 3-3 3" />
      <path d="M20 16H7" />
      <path d="m10 13-3 3 3 3" />
    </Svg>
  );
}

export function IconPercent({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M19 5 5 19" />
      <circle cx="7.5" cy="7.5" r="2.5" />
      <circle cx="16.5" cy="16.5" r="2.5" />
    </Svg>
  );
}

export function IconTag({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M3 12.5V4a1 1 0 0 1 1-1h8.5a1 1 0 0 1 .7.3l7.5 7.5a1 1 0 0 1 0 1.4l-8.5 8.5a1 1 0 0 1-1.4 0L3.3 13.2a1 1 0 0 1-.3-.7z" />
      <circle cx="8" cy="8" r="1.4" />
    </Svg>
  );
}

export function IconCart({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M2.5 4h2l2.2 10.2a1.5 1.5 0 0 0 1.5 1.2h8.4a1.5 1.5 0 0 0 1.5-1.2L20 7H5.5" />
      <circle cx="9" cy="19.5" r="1.4" />
      <circle cx="17" cy="19.5" r="1.4" />
    </Svg>
  );
}

export function IconInbox({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M3 13h5l1.5 3h5L16 13h5" />
      <path d="M5.5 4h13l2.5 9v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z" />
    </Svg>
  );
}

export function IconBox({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M12 3 20.5 7.5v9L12 21l-8.5-4.5v-9z" />
      <path d="m3.5 7.5 8.5 4.5 8.5-4.5" />
      <path d="M12 12v9" />
    </Svg>
  );
}

export function IconWarehouse({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M3 21V9l9-5 9 5v12" />
      <path d="M3 21h18" />
      <rect x="8" y="13" width="8" height="8" rx="1" />
    </Svg>
  );
}

export function IconUsers({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M16.5 5.2a3.5 3.5 0 0 1 0 5.6" />
      <path d="M18.5 14.6A6.5 6.5 0 0 1 21.5 20" />
    </Svg>
  );
}

export function IconTruck({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M2.5 16V6h11v10" />
      <path d="M13.5 9h4l4 4v3h-2" />
      <path d="M2.5 16h2" />
      <path d="M9.5 16h5" />
      <circle cx="6.5" cy="17.5" r="1.8" />
      <circle cx="17.5" cy="17.5" r="1.8" />
    </Svg>
  );
}

export function IconCheque({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <rect x="2.5" y="5" width="19" height="14" rx="2" />
      <path d="M6 10h6" />
      <path d="m14.5 14.5 2 2 4-4.5" />
    </Svg>
  );
}

export function IconCalendar({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18" />
      <path d="M8 3v4" />
      <path d="M16 3v4" />
    </Svg>
  );
}

export function IconLayers({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="m12 3 9 5-9 5-9-5z" />
      <path d="m3 13 9 5 9-5" />
    </Svg>
  );
}

export function IconSettings({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2v3" />
      <path d="M12 19v3" />
      <path d="M2 12h3" />
      <path d="M19 12h3" />
      <path d="m5 5 2.1 2.1" />
      <path d="M16.9 16.9 19 19" />
      <path d="M19 5l-2.1 2.1" />
      <path d="M7.1 16.9 5 19" />
    </Svg>
  );
}

export function IconMenu({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M4 6h16" />
      <path d="M4 12h16" />
      <path d="M4 18h16" />
    </Svg>
  );
}

export function IconPlus({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Svg>
  );
}

export function IconClose({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M6 6 18 18" />
      <path d="M18 6 6 18" />
    </Svg>
  );
}

export function IconChevron({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="m9 6 6 6-6 6" />
    </Svg>
  );
}

export function IconSun({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m4.9 4.9 1.4 1.4" />
      <path d="m17.7 17.7 1.4 1.4" />
      <path d="m19.1 4.9-1.4 1.4" />
      <path d="m6.3 17.7-1.4 1.4" />
    </Svg>
  );
}

export function IconMoon({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5" />
    </Svg>
  );
}

export function IconLogout({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
      <path d="M10 8 6 12l4 4" />
      <path d="M6 12h9" />
    </Svg>
  );
}

export function IconDot({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="3" />
    </Svg>
  );
}

export function IconSearch({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.6-3.6" />
    </Svg>
  );
}

export function IconBuilding({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <rect x="4" y="2" width="16" height="20" rx="2" />
      <path d="M9 22v-4h6v4" />
      <path d="M8 6h.01M16 6h.01M8 10h.01M16 10h.01M8 14h.01M16 14h.01" />
    </Svg>
  );
}

export function IconImage({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="1.75" />
      <path d="m21 16-5-5-9 9" />
    </Svg>
  );
}

export function IconUpload({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" />
      <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
    </Svg>
  );
}

export function IconCopy({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" />
    </Svg>
  );
}

export function IconLink({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M10 14a4.5 4.5 0 0 0 6.36 0l3-3a4.5 4.5 0 0 0-6.36-6.36l-1 1" />
      <path d="M14 10a4.5 4.5 0 0 0-6.36 0l-3 3a4.5 4.5 0 0 0 6.36 6.36l1-1" />
    </Svg>
  );
}

export function IconUser({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <circle cx="12" cy="8" r="4" />
      <path d="M5 20c0-3.87 3.13-7 7-7s7 3.13 7 7" />
    </Svg>
  );
}

export function IconLock({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
      <circle cx="12" cy="16" r="1.5" />
    </Svg>
  );
}

export function IconEye({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" />
      <circle cx="12" cy="12" r="3" />
    </Svg>
  );
}

export function IconEyeOff({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.4 0 10 7 10 7a18.3 18.3 0 0 1-4.04 5.06" />
      <path d="M6.61 6.61A18.8 18.8 0 0 0 2 12s3.6 7 10 7c1.88 0 3.59-.53 5.07-1.42" />
      <path d="m2 2 20 20" />
    </Svg>
  );
}

export function IconCheck({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="m5 13 4 4L19 7" />
    </Svg>
  );
}

export function IconArrowUp({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M12 19V5M5 12l7-7 7 7" />
    </Svg>
  );
}

export function IconArrowDown({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M12 5v14M19 12l-7 7-7-7" />
    </Svg>
  );
}

export function IconArrowRight({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M5 12h14M12 5l7 7-7 7" />
    </Svg>
  );
}

export function IconSparkles({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
      <path d="M19 18l.8 2.2L22 21l-2.2.8L19 24l-.8-2.2L16 21l2.2-.8z" />
    </Svg>
  );
}

export function IconDownload({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M12 3v13M7 11l5 5 5-5" />
      <path d="M4 20h16" />
    </Svg>
  );
}

export function IconFilter({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </Svg>
  );
}

export function IconColumns({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M12 3v18" />
    </Svg>
  );
}

export function IconRefresh({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
      <path d="M16 21h5v-5" />
    </Svg>
  );
}

export function IconBell({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </Svg>
  );
}

export function IconDotsVertical({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <circle cx="12" cy="5" r="1.5" fill="currentColor" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
      <circle cx="12" cy="19" r="1.5" fill="currentColor" />
    </Svg>
  );
}

export function IconBarcode({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M4 5v14M7 5v14M10 5v14M13 5v14M17 5v14M20 5v14" />
    </Svg>
  );
}

/**
 * Picks a glyph for a menu entry.
 *
 * The menu carries an `icon` name an administrator can set, so that is honoured
 * first. Where it is unset — which is most entries, since nothing in the seed
 * populates it — the route is matched instead, longest and most specific patterns
 * first, so `/accounting/cash-flow` gets the flow arrows rather than the banknote
 * that `cash` alone would have won.
 *
 * Falls back to a dot. An entry with no recognisable route still needs something
 * occupying the icon column, or the labels beside it stop lining up.
 */
const BY_NAME: Record<string, (props: IconProps) => React.JSX.Element> = {
  grid: IconGrid,
  dashboard: IconGrid,
  book: IconBook,
  scale: IconScale,
  receipt: IconReceipt,
  chart: IconChart,
  cash: IconCash,
  bank: IconBank,
  flow: IconFlow,
  percent: IconPercent,
  tag: IconTag,
  cart: IconCart,
  inbox: IconInbox,
  box: IconBox,
  warehouse: IconWarehouse,
  users: IconUsers,
  truck: IconTruck,
  cheque: IconCheque,
  calendar: IconCalendar,
  layers: IconLayers,
  settings: IconSettings,
};

const BY_ROUTE: readonly (readonly [string, (props: IconProps) => React.JSX.Element])[] =
  [
    ['/dashboard', IconGrid],
    ['ledger-list', IconBook],
    ['journals', IconBook],
    ['receipts', IconCash],
    ['payments', IconBank],
    ['cheque-calendar', IconCalendar],
    ['cheque', IconCheque],
    ['cash-flow', IconFlow],
    ['cash-book', IconCash],
    ['bank-book', IconBank],
    ['trial-balance', IconScale],
    ['balance-sheet', IconScale],
    ['profit-and-loss', IconChart],
    ['account-group-summary', IconChart],
    ['transaction-summary', IconChart],
    ['tax-returns', IconPercent],
    ['voucher', IconReceipt],
    ['day-book', IconBook],
    ['ledgers', IconBook],
    ['customers', IconUsers],
    ['suppliers', IconTruck],
    ['sales', IconCart],
    ['purchase', IconInbox],
    ['products', IconTag],
    ['warehouses', IconWarehouse],
    ['categories', IconLayers],
    ['brands', IconLayers],
    ['units', IconLayers],
    ['expiry', IconCalendar],
    ['valuation', IconChart],
    ['stock', IconBox],
    ['batch', IconBox],
    ['item-movement', IconFlow],
    ['inventory', IconBox],
    ['settings', IconSettings],
    ['accounting', IconBook],
  ];

export function IconDocument({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h4" />
    </Svg>
  );
}

export function IconCreditCard({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 10h18M7 15h3" />
    </Svg>
  );
}

export function IconTrash({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M4 7h16" />
      <path d="M9 7V4h6v3" />
      <path d="m6 7 1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
      <path d="M10 11v6M14 11v6" />
    </Svg>
  );
}

export function IconPrinter({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </Svg>
  );
}

export function IconKeyboard({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M8 16h8" />
    </Svg>
  );
}

/** Hold: a bill put aside, to be taken up again. */
export function IconPause({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 9v6M14 9v6" />
    </Svg>
  );
}

/** Something to be looked at: a triangle with an exclamation mark. */
export function IconWarning({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <path d="M12 8v5" />
      <path d="M12 16.5v.01" />
      <path d="M10.3 3.9 2.4 17.4A1.9 1.9 0 0 0 4 20.3h16a1.9 1.9 0 0 0 1.6-2.9L13.7 3.9a1.9 1.9 0 0 0-3.4 0z" />
    </Svg>
  );
}

/** Held bills: the time each was put aside. */
export function IconClock({ className }: IconProps): React.JSX.Element {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Svg>
  );
}

/**
 * The picture beside each heading, by the heading's catalogue code: the top-level ones and
 * the sections within them, each its own.
 */
const BY_HEADING: Record<string, (props: IconProps) => React.JSX.Element> = {
  masters: IconDatabase,
  'masters.inventory': IconPackageOpen,
  'masters.accounts': IconLibrary,
  'masters.general': IconCompass,
  sales: IconCart,
  purchase: IconShoppingBag,
  accounts: IconBook,
  cheques: IconCheque,
  inventory: IconBox,
  service: IconWrench,
  reports: IconChart,
  'reports.transactions': IconFileChart,
  'accounts-reports': IconCalculator,
  'reports.financial': IconPieChart,
  'inventory-reports': IconBoxes,
  settings: IconSettings,
};

/**
 * The picture for each screen of the default menu, by its address. No two alike, and
 * none the same as a heading's, so a screen can be told by its icon alone - in the menu,
 * its flyout and the search.
 */
const BY_SCREEN: Record<string, (props: IconProps) => React.JSX.Element> = {
  '/dashboard': IconGrid,
  // Masters: products
  '/inventory/products': IconTag,
  '/inventory/categories': IconFolderTree,
  '/inventory/brands': IconAward,
  '/inventory/units': IconRuler,
  '/inventory/tax-rates': IconPercent,
  '/inventory/warehouses': IconWarehouse,
  '/inventory/boms': IconClipboardList,
  '/inventory/opening-stock': IconPackagePlus,
  // Masters: ledgers and parties
  '/accounting/ledger-list': IconBookOpen,
  '/accounting/ledgers': IconNetwork,
  '/sales/customers': IconUsers,
  '/purchase/suppliers': IconTruck,
  '/accounting/employees': IconIdCard,
  '/sales/agents': IconHandshake,
  '/masters/online-payment-types': IconCreditCard,
  // Masters: general
  '/sales/countries': IconGlobe,
  '/sales/territories': IconMapPin,
  // Sales
  '/sales/quotations': IconFilePen,
  '/sales/orders': IconClipboardCheck,
  '/sales/delivery-notes': IconSend,
  '/sales/pos': IconStore,
  '/sales/invoices': IconReceipt,
  '/sales/returns': IconUndo,
  // Purchase
  '/purchase/orders': IconFileInput,
  '/purchase/receipt-notes': IconInbox,
  '/purchase/invoices': IconDocument,
  '/purchase/returns': IconRedo,
  // Accounts
  '/accounting/receipts': IconHandCoins,
  '/accounting/payments': IconWallet,
  '/accounting/journals': IconNotebookPen,
  '/accounting/post-dated-cheques': IconCalendarClock,
  '/accounting/cheque-calendar': IconCalendar,
  '/accounting/cheque-register': IconListChecks,
  // Inventory
  '/inventory/stock': IconArrowUpDown,
  '/inventory/stock-transfers': IconArrowLeftRight,
  '/inventory/stock-adjustment': IconPencil,
  '/inventory/damaged-stock': IconPackageX,
  '/inventory/production': IconFactory,
  // Service
  '/service/sales': IconHeadset,
  '/service/job-cards': IconClipboardPen,
  '/service/rmas': IconRefresh,
  // Reports: sales and purchase
  '/reports/sales': IconTrendingUp,
  '/reports/purchases': IconTrendingDown,
  '/reports/profit': IconCoins,
  // Reports: accounts
  '/accounting/ledger-statement': IconScrollText,
  '/accounting/day-book': IconBookMarked,
  '/accounting/cash-book': IconCash,
  '/accounting/bank-book': IconBank,
  '/accounting/voucher-report': IconFiles,
  '/accounting/transaction-summary': IconSigma,
  '/accounting/debtors': IconContact,
  '/accounting/receivables': IconArrowDownToLine,
  '/accounting/creditors': IconBriefcase,
  '/accounting/payables': IconArrowUpFromLine,
  // Reports: financial statements
  '/accounting/trial-balance': IconScale,
  '/accounting/account-group-summary': IconFolders,
  '/accounting/profit-and-loss': IconChartLine,
  '/accounting/balance-sheet': IconTable,
  '/accounting/cash-flow': IconActivity,
  '/accounting/tax-returns': IconStamp,
  // Reports: stock
  '/inventory/valuation': IconGem,
  '/inventory/stock-register': IconList,
  '/inventory/stock-aging': IconHourglass,
  '/inventory/stock-summary': IconSquareStack,
  '/inventory/stock-ledger': IconBookCopy,
  '/inventory/product-history': IconHistory,
  '/inventory/item-movement': IconRoute,
  '/inventory/batch-stock': IconLayers,
  '/inventory/expiry': IconCalendarX,
  '/inventory/batch-profit': IconPiggyBank,
  '/inventory/serials': IconBarcode,
  // Settings
  '/settings': IconSlidersHorizontal,
  '/settings/users': IconUserCog,
  '/settings/roles': IconShieldCheck,
  '/settings/approvals': IconCircleCheck,
  '/settings/menu': IconMenu,
  '/settings/printing': IconPrinter,
  '/settings/print-templates': IconLayoutTemplate,
  '/settings/audit-log': IconFingerprint,
  '/settings/import': IconUpload,
  '/settings/data': IconTrash,
};

/** Every screen's and heading's picture, for checking that no two are alike. */
export const MENU_ICONS: {
  readonly screens: Readonly<Record<string, (props: IconProps) => React.JSX.Element>>;
  readonly headings: Readonly<Record<string, (props: IconProps) => React.JSX.Element>>;
} = { screens: BY_SCREEN, headings: BY_HEADING };

/** The icon for a heading: its own if it names one, else the catalogue's for its code. */
export function headingIconFor(
  icon: string | null,
  code: string,
): (props: IconProps) => React.JSX.Element {
  return (
    (icon ? BY_NAME[icon.toLowerCase()] : undefined) ?? BY_HEADING[code] ?? IconLayers
  );
}

export function iconFor(
  icon: string | null,
  route: string | null,
): (props: IconProps) => React.JSX.Element {
  const named = icon ? BY_NAME[icon.toLowerCase()] : undefined;

  if (named) {
    return named;
  }

  if (route) {
    // The screen's own, else the first family its address belongs to - for an entry an
    // administrator added that the catalogue does not know.
    const screen = BY_SCREEN[route.split(/[?#]/)[0] ?? route];
    if (screen) {
      return screen;
    }

    const match = BY_ROUTE.find(([pattern]) => route.includes(pattern));

    if (match) {
      return match[1];
    }
  }

  return IconDot;
}
