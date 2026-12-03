import { packTierOfKey } from '@/core/gameplay';
import { save } from '@/core/store';
import { BASIC_PACK, BATCH_UNLOCK_LEVEL, NAME_PACKS } from '@/data/packs';
import { app } from '@/ui/appContext';

/** Name packs (past life / namesake) need a typed name, so they never join a batch. */
export function isBatchablePack(key: string): boolean {
  return (save.packs[key] ?? 0) > 0 && !NAME_PACKS[key.split(':')[0]];
}

/**
 * Every batchable pack in stock, ordered from the plainest shelf to the rarest
 * so an all-stock run builds up to its best packs at the end.
 */
export function allStockQueue(): string[] {
  return Object.keys(save.packs)
    .filter(isBatchablePack)
    .map((key, index) => ({ key, index, tier: packTierOfKey(key) }))
    .sort((a, b) => a.tier - b.tier || Number(b.key === BASIC_PACK) - Number(a.key === BASIC_PACK) || a.index - b.index)
    .map((entry) => entry.key);
}

export function allStockTotal(): number {
  return allStockQueue().reduce((sum, key) => sum + (save.packs[key] ?? 0), 0);
}

/** The all-stock entry only appears once there are at least two pack kinds to chain. */
export function canAllStockBatch(): boolean {
  return save.level.lv >= BATCH_UNLOCK_LEVEL && allStockQueue().length >= 2;
}

/** Packs the running batch can still open, honouring the "open 5 first" limit. */
export function batchStockLeft(packKey: string | null): number {
  const raw = app.batchAllStock ? allStockTotal() : (save.packs[packKey ?? BASIC_PACK] ?? 0);
  const limit = app.batchRemainingLimit;
  return limit === null ? raw : Math.max(0, Math.min(raw, limit));
}

/** Pack the batch should draw next: keep the current kind while it lasts, then move down the queue. */
export function nextBatchPack(current: string): string | null {
  if (app.batchAllStock) return isBatchablePack(current) ? current : (allStockQueue()[0] ?? null);
  return (save.packs[current] ?? 0) > 0 ? current : null;
}
