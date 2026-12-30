import { describe, expect, it } from 'vitest';
import {
  startingGodown,
  type GodownChoice,
  type WarehouseSummary,
} from '@/lib/inventory';

/*
  Where a document starts, in a firm of two shops. The firm's choice and the master's
  default are made once for all of it, so they must not start one shop in the other's
  godown.
*/

const godown = (
  id: string,
  branchId: string | null,
  more: Partial<WarehouseSummary> = {},
): WarehouseSummary => ({
  id,
  code: id,
  name: id,
  nameArabic: null,
  branchId,
  branchName: branchId,
  address: null,
  isDefault: false,
  isActive: true,
  ...more,
});

const nothingSaid: GodownChoice = {
  branchId: 'mall',
  ofBranch: '',
  ofFirm: '',
  godownsOn: true,
};

const starts = (
  warehouses: readonly WarehouseSummary[],
  said: Partial<GodownChoice> = {},
): string | undefined => startingGodown(warehouses, { ...nothingSaid, ...said })?.id;

describe('the godown a document starts in', () => {
  const townsDefault = godown('town-1', 'town', { isDefault: true });
  const shared = godown('shared', null);

  it('is the branch’s own one, not the firm’s default in another branch', () => {
    const all = [townsDefault, godown('mall-1', 'mall'), shared];

    expect(starts(all)).toBe('mall-1');
    expect(starts(all, { ofFirm: 'town-1' })).toBe('mall-1');
    // In the other branch, and for somebody in none, the default stands.
    expect(starts(all, { branchId: 'town' })).toBe('town-1');
    expect(starts(all, { branchId: null })).toBe('town-1');
  });

  it('is the one chosen for the branch before anything else', () => {
    const all = [
      townsDefault,
      godown('mall-1', 'mall'),
      godown('mall-2', 'mall'),
      shared,
    ];

    expect(starts(all, { ofBranch: 'mall-2' })).toBe('mall-2');
    expect(starts(all, { ofBranch: 'shared' })).toBe('shared');
    // One since withdrawn is no longer in the list, so it is as if nobody had said.
    expect(starts([townsDefault, godown('mall-1', 'mall')], { ofBranch: 'gone' })).toBe(
      'mall-1',
    );
  });

  it('is asked for where the branch has several and nobody has said which', () => {
    const two = [godown('mall-1', 'mall'), godown('mall-2', 'mall')];

    expect(starts([townsDefault, ...two])).toBeUndefined();
    expect(starts([townsDefault, ...two], { ofFirm: 'mall-2' })).toBe('mall-2');
    // The default, where it is one that every branch shares.
    expect(starts([...two, godown('shared', null, { isDefault: true })])).toBe('shared');
    // With godowns switched off there is nobody to ask, so its first stands in.
    expect(starts([townsDefault, ...two], { godownsOn: false })).toBe('mall-1');
  });

  it('is the firm’s, as it always was, for a branch with none of its own', () => {
    expect(starts([townsDefault, shared])).toBe('town-1');
    expect(starts([townsDefault, shared], { ofFirm: 'shared' })).toBe('shared');
    expect(starts([shared])).toBe('shared');
    expect(starts([shared, godown('shared-2', null)])).toBeUndefined();
  });

  it('is never goods in transit', () => {
    const road = godown('road', 'mall', { isTransit: true });

    expect(starts([road, shared])).toBe('shared');
    expect(starts([road])).toBeUndefined();
  });
});
