import { request } from '@/lib/api';

/** What happens when goods would leave a position below zero. */
export const NegativeStockPolicy = { block: 1, warn: 2, allow: 3 } as const;

/** What happens when a credit sale would take a customer past their limit. */
export const CreditLimitPolicy = { ignore: 1, warn: 2, block: 3 } as const;

/**
 * The rules a firm chose that the server enforces.
 *
 * Kept apart from the screens' preferences: these change what a document is allowed to
 * do, so the server validates them when they are saved and reads them when a document
 * posts.
 */
export interface FirmPolicies {
  readonly negativeStock: number;
  readonly creditLimit: number;
  readonly transfersRequireApproval: boolean;
  readonly editsRequireApproval: boolean;
  readonly purchasesUpdateProductRates: boolean;
  /** Whether a sale may be posted at a total of nothing: free samples, replacements. */
  readonly allowZeroValueSales: boolean;
  /** Whether products may be put on batch tracking. */
  readonly batchManagement: boolean;
  /** Whether goods arriving with no batch number are given the next one. */
  readonly autoBatchNumbers: boolean;
  /** Whether the screens ask for a batch's expiry date. */
  readonly batchExpiry: boolean;
}

/** What a firm starts with. */
export const DEFAULT_POLICIES: FirmPolicies = {
  negativeStock: NegativeStockPolicy.block,
  creditLimit: CreditLimitPolicy.warn,
  transfersRequireApproval: false,
  editsRequireApproval: false,
  purchasesUpdateProductRates: false,
  allowZeroValueSales: false,
  batchManagement: true,
  autoBatchNumbers: true,
  batchExpiry: true,
};

/** Reads the firm's policies. */
export function getPolicies(): Promise<FirmPolicies> {
  return request<FirmPolicies>('/settings/policies');
}

/**
 * Changes some of the firm's policies, leaving the rest as the server holds them now, and
 * answers with them all. They are kept together but shown on several cards, which other
 * people have open too.
 */
export async function changePolicies(
  patch: Partial<FirmPolicies>,
): Promise<FirmPolicies> {
  const policies: FirmPolicies = { ...(await getPolicies()), ...patch };

  await request<void>('/settings/policies', { method: 'PUT', body: policies });
  return policies;
}
