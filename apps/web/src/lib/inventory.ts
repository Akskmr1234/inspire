import { request } from '@/lib/api';

/** A unit of measurement, as the master list shows it. */
export interface UnitSummary {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly symbol: string | null;
  /** Null when this unit is the base of its own measurement group. */
  readonly baseUnitId: string | null;
  readonly baseUnitCode: string | null;
  readonly conversionFactor: number;
  readonly decimalPlaces: number;
  readonly isActive: boolean;
}

/** A product category or sub-class. */
export interface CategorySummary {
  readonly id: string;
  readonly parentId: string | null;
  readonly parentName: string | null;
  readonly code: string;
  readonly name: string;
  readonly nameArabic: string | null;
  readonly isActive: boolean;
  /** The firm's Primary category: the default in every picker, kept off the list. */
  readonly isPrimary?: boolean;
}

/** A brand. */
export interface BrandSummary {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly nameArabic: string | null;
  readonly isActive: boolean;
  /** The firm's Primary brand: the default in every picker, kept off the list. */
  readonly isPrimary?: boolean;
}

/** A place stock is held. */
export interface WarehouseSummary {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly nameArabic: string | null;
  readonly branchId: string | null;
  readonly branchName: string | null;
  readonly address: string | null;
  readonly isDefault: boolean;
  readonly isActive: boolean;
  /** The goods-in-transit location, which only a transfer request moves goods through. */
  readonly isTransit?: boolean;
  /** The firm's Primary godown: offered in pickers, kept out of the master list. */
  readonly isPrimary?: boolean;
}

/** What has been said of where a document starts. */
export interface GodownChoice {
  /** The branch worked in, or null for none. */
  readonly branchId: string | null;
  /** The godown Settings starts that branch in; empty where nobody has said. */
  readonly ofBranch: string;
  /** The godown Settings starts the whole firm in; empty where nobody has said. */
  readonly ofFirm: string;
  /** Off, nobody is asked for a godown, so one is found wherever there is any. */
  readonly godownsOn: boolean;
}

/**
 * The godown a document starts in: the one chosen for the branch, else the branch's own,
 * else the firm's. Blank where there are several and nobody has said which.
 *
 * The firm's choice and the master's default are made once for every branch, so by
 * themselves they would start a branch with a godown of its own in somebody else's.
 */
export function startingGodown(
  warehouses: readonly WarehouseSummary[],
  choice: GodownChoice,
): WarehouseSummary | undefined {
  const usable = warehouses.filter((warehouse) => warehouse.isTransit !== true);
  const own = usable.filter(
    (warehouse) => warehouse.branchId && warehouse.branchId === choice.branchId,
  );

  type Godowns = readonly WarehouseSummary[];
  const marked = (among: Godowns): WarehouseSummary | undefined =>
    among.find((warehouse) => warehouse.id === choice.ofFirm) ??
    among.find((warehouse) => warehouse.isDefault);
  const only = (among: Godowns): WarehouseSummary | undefined =>
    among.length === 1 || !choice.godownsOn ? among[0] : undefined;

  return (
    usable.find((warehouse) => warehouse.id === choice.ofBranch) ??
    marked(own) ??
    only(own) ??
    (own.length > 0
      ? marked(usable.filter((warehouse) => !warehouse.branchId))
      : (marked(usable) ?? only(usable)))
  );
}

/**
 * Which master a withdrawal applies to.
 *
 * The names match the server's enum, which is what the route segment binds against.
 */
export type MasterKind = 'UnitOfMeasure' | 'Category' | 'Brand' | 'Warehouse';

const INVENTORY = '/inventory';

/** Lists a master, optionally including records withdrawn from use. */
export function listMaster<TRow>(
  path: string,
  includeInactive: boolean,
): Promise<readonly TRow[]> {
  return request<readonly TRow[]>(
    `${INVENTORY}/${path}?includeInactive=${String(includeInactive)}`,
  );
}

/**
 * Every branch's godowns, withdrawn ones too, for the other end of a transfer: somebody
 * who works in one branch asks another for goods, whose godowns no other list gives them.
 */
export function listEveryBranchsGodowns(): Promise<readonly WarehouseSummary[]> {
  return request<readonly WarehouseSummary[]>(
    `${INVENTORY}/warehouses?includeInactive=true&everyBranch=true`,
  );
}

/** Adds a record to a master. */
export function createMaster(path: string, body: object): Promise<string> {
  return request<string>(`${INVENTORY}/${path}`, { method: 'POST', body });
}

/**
 * Withdraws a record from use, or returns it.
 *
 * Never a delete. A record already named on a document has to go on meaning what it
 * meant, so withdrawal is a flag and the row stays.
 */
export function setMasterActive(
  kind: MasterKind,
  id: string,
  isActive: boolean,
): Promise<void> {
  return request<void>(`${INVENTORY}/${kind}/${id}/active`, {
    method: 'POST',
    body: { isActive },
  });
}

/**
 * Changes a unit of measurement: its name, symbol, decimals and conversion factor.
 *
 * The code never moves, and the server refuses a new factor once a product is measured
 * in the unit or a document was entered in it - changing it then would silently restate
 * quantities recorded months ago.
 */
export function reviseUnit(
  id: string,
  unit: {
    readonly name: string;
    readonly symbol: string | null;
    readonly decimalPlaces: number;
    readonly conversionFactor: number;
  },
): Promise<void> {
  return request<void>(`${INVENTORY}/units/${id}`, {
    method: 'PUT',
    body: unit,
  });
}

/**
 * Corrects a category, brand or warehouse: its names, and a warehouse's address.
 *
 * The code stays as it is - imports and a firm's own lists refer to the record by it.
 */
export function updateMaster(
  kind: Exclude<MasterKind, 'UnitOfMeasure'>,
  id: string,
  body: {
    readonly name: string;
    readonly nameArabic: string | null;
    readonly address?: string | null;
    /** A warehouse's branch, or null for one that every branch shares. */
    readonly branchId?: string | null;
    /** The category a category sits beneath, or null for the top level. */
    readonly parentId?: string | null;
  },
): Promise<void> {
  return request<void>(`${INVENTORY}/${kind}/${id}`, { method: 'PUT', body });
}

/** Makes one warehouse the one new documents default to. */
export function setDefaultWarehouse(id: string): Promise<void> {
  return request<void>(`${INVENTORY}/warehouses/${id}/default`, {
    method: 'POST',
    body: {},
  });
}
