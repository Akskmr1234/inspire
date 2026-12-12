import { request } from '@/lib/api';
import type { BranchSummary } from '@/lib/branches';

/** A firm, with its branches. */
export interface FirmSummary {
  readonly firmId: string;
  /** Fixed once made. */
  readonly code: string;
  readonly name: string;
  readonly nameArabic: string | null;
  /** The currency its books are kept in, fixed once made. */
  readonly baseCurrency: string;
  readonly taxRegistrationNumber: string | null;
  readonly isActive: boolean;
  /** How many users may work in it. */
  readonly userCount: number;
  /** Head office first. */
  readonly branches: readonly BranchSummary[];
}

export interface SaveFirm {
  /** Read when the firm is made; a firm keeps its code. */
  readonly code: string;
  readonly name: string;
  readonly nameArabic: string | null;
  /** Read when the firm is made; a firm keeps its currency. */
  readonly baseCurrency: string;
  readonly taxRegistrationNumber: string | null;
  readonly isActive: boolean;
  /** Read when the firm is made: where it keeps its books. */
  readonly storage?: FirmStorage;
}

/** Where a new firm keeps its books. */
export const FirmStorage = {
  /** With every other firm's, in the configuration database. */
  shared: 0,
  /** In a schema of its own, in the customer's database. */
  schema: 1,
  /** In a database of its own. */
  database: 2,
} as const;
export type FirmStorage = (typeof FirmStorage)[keyof typeof FirmStorage];

const FIRMS = '/platform/firms';

/** Every firm with every branch, for the screens that manage them. */
export const listFirms = (): Promise<readonly FirmSummary[]> =>
  request<readonly FirmSummary[]>(FIRMS);

/** The firms the signed-in user may work in, each with only their branches. */
export const listMyFirms = (): Promise<readonly FirmSummary[]> =>
  request<readonly FirmSummary[]>(`${FIRMS}/mine`);

export const createFirm = (body: SaveFirm): Promise<FirmSummary> =>
  request<FirmSummary>(FIRMS, { method: 'POST', body });

export const updateFirm = (firmId: string, body: SaveFirm): Promise<FirmSummary> =>
  request<FirmSummary>(`${FIRMS}/${firmId}`, { method: 'PUT', body });

/**
 * The masters a firm can copy from another firm of the company, in the order the server
 * copies them in.
 */
export const COPIED_MASTERS = [
  'units',
  'categories',
  'brands',
  'taxRates',
  'warehouses',
  'places',
  'accountGroups',
  'ledgers',
  'employees',
  'customers',
  'suppliers',
  'agents',
  'products',
  'billsOfMaterials',
] as const;
export type CopiedMaster = (typeof COPIED_MASTERS)[number];

/** What each master cannot be copied without, as the server has it. */
export const MASTER_NEEDS: Partial<Record<CopiedMaster, readonly CopiedMaster[]>> = {
  products: ['units', 'categories', 'brands', 'taxRates'],
  billsOfMaterials: ['products'],
  ledgers: ['accountGroups'],
  employees: ['accountGroups'],
  customers: ['accountGroups'],
  suppliers: ['accountGroups'],
  agents: ['accountGroups'],
};

/** The masters chosen with everything they need, in the order they are copied in. */
export function withNeeds(chosen: Iterable<CopiedMaster>): readonly CopiedMaster[] {
  const wanted = new Set<CopiedMaster>();
  const pending = [...chosen];

  while (pending.length > 0) {
    const master = pending.pop()!;
    if (wanted.has(master)) continue;
    wanted.add(master);
    pending.push(...(MASTER_NEEDS[master] ?? []));
  }

  return COPIED_MASTERS.filter((master) => wanted.has(master));
}

/** What became of one kind of record copied. */
export interface CopiedRecords {
  /** A master, or `barcodes`, `charges` or `materials`, copied with their masters. */
  readonly records: string;
  readonly copied: number;
  /** Kept as the firm had them: the same code, or its own Primary record. */
  readonly alreadyThere: number;
  /** Left out: a barcode another product of the company has, or one naming what was not copied. */
  readonly skipped: number;
}

export interface CopyMastersResult {
  readonly fromFirmId: string;
  readonly toFirmId: string;
  readonly masters: readonly CopiedMaster[];
  readonly records: readonly CopiedRecords[];
}

/** Copies masters into a firm from another firm of the company. */
export const copyMasters = (
  firmId: string,
  body: { readonly fromFirmId: string; readonly masters: readonly CopiedMaster[] },
): Promise<CopyMastersResult> =>
  request<CopyMastersResult>(`${FIRMS}/${firmId}/copy-masters`, { method: 'POST', body });
