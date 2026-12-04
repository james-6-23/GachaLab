import {mergeGallery} from './exhibitions';
import type { SaveData } from '@/types/game';
import { createFreshSave, normalizeSave } from '@/core/store';
import { computeLeaderboardSnapshot } from '@/core/leaderboardMetrics';
import { mergeDailyState } from '@/core/dailyQuestState';
import { mergeRubbings } from '@/core/rubbings';
import { mergeBlessing } from '@/core/blessings';

export interface SaveSummary {
  level: number;
  totalCards: number;
  draws: number;
  historicalUnique: number;
  chronicles: number;
  compositeScore: number;
}

export function isSaveEmpty(data: SaveData | null | undefined): boolean {
  if (!data) return true;
  return !data.gallery?.changed && data.draws === 0 && data.keys.length === 0 && data.level.lv <= 1 && data.level.charge === 0;
}

export function summarizeSave(data: SaveData): SaveSummary {
  const snap = computeLeaderboardSnapshot(data);
  return {
    level: snap.level,
    totalCards: snap.totalCards,
    draws: snap.draws,
    historicalUnique: snap.historicalUnique,
    chronicles: snap.chronicles,
    compositeScore: snap.compositeScore,
  };
}

/**
 * Checks whether local and cloud saves diverge in gameplay-relevant state
 * (ignoring transient UI preferences like `sound` or `pending` / `parked`).
 */
export function savesDifferMeaningfully(local: SaveData, cloud: SaveData): boolean {
  if (JSON.stringify(local.gallery) !== JSON.stringify(cloud.gallery)) return true;
  if (local.draws !== cloud.draws) return true;
  if (local.level.lv !== cloud.level.lv || local.level.charge !== cloud.level.charge) return true;
  if ((local.chronicles ?? 0) !== (cloud.chronicles ?? 0)) return true;
  if ((local.blessing?.id ?? null) !== (cloud.blessing?.id ?? null)) return true;
  if ((local.blessing?.remaining ?? 0) !== (cloud.blessing?.remaining ?? 0)) return true;
  if (local.keys.length !== cloud.keys.length) return true;
  if (local.favorites.length !== cloud.favorites.length) return true;

  const cloudKeys = new Set(cloud.keys);
  for (const key of local.keys) {
    if (!cloudKeys.has(key)) return true;
  }
  const cloudFavs = new Set(cloud.favorites);
  for (const fav of local.favorites) {
    if (!cloudFavs.has(fav)) return true;
  }
  return false;
}

function mergeMaxNumMap(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = Math.max(out[k] ?? 0, v);
  }
  return out;
}

/**
 * Deterministically merges local guest progress and existing cloud progress
 * so no collected cards, historical figures, favorites, or milestones are lost.
 */
export function mergeSaveData(local: SaveData, cloud: SaveData): SaveData {
  // Base dominant side on higher level/cards so auxiliary fields (market, drama, pity) remain coherent
  const localAhead =
    local.level.lv > cloud.level.lv ||
    (local.level.lv === cloud.level.lv && local.keys.length > cloud.keys.length);
  const primary = localAhead ? local : cloud;
  const secondary = localAhead ? cloud : local;

  const keys = [...new Set([...cloud.keys, ...local.keys])];
  const favorites = [...new Set([...cloud.favorites, ...local.favorites])];
  const gifted = [...new Set([...(cloud.gifted ?? []), ...(local.gifted ?? [])])];
  const claimedRewards = [...new Set([...(cloud.claimedRewards ?? []), ...(local.claimedRewards ?? [])])];
  const freeUsed = [...new Set([...(cloud.freeUsed ?? []), ...(local.freeUsed ?? [])])];

  const cardWishes: Record<string, number> = { ...secondary.cardWishes, ...primary.cardWishes };
  const pastLives: Record<string, string> = { ...secondary.pastLives, ...primary.pastLives };
  const nameOverrides: Record<string, string> = { ...secondary.nameOverrides, ...primary.nameOverrides };

  const packs = mergeMaxNumMap(cloud.packs ?? {}, local.packs ?? {});
  const trophySeen = mergeMaxNumMap(cloud.trophy?.seen ?? {}, local.trophy?.seen ?? {});
  const trophyN = mergeMaxNumMap(cloud.trophy?.n ?? {}, local.trophy?.n ?? {});
  const trophyKinds = [...new Set([...(cloud.trophy?.kinds ?? []), ...(local.trophy?.kinds ?? [])])];
  const trophyDay =
    (local.trophy?.day ?? '') >= (cloud.trophy?.day ?? '')
      ? (local.trophy?.day ?? '')
      : (cloud.trophy?.day ?? '');

  const level =
    local.level.lv > cloud.level.lv
      ? { ...local.level, tints: [...local.level.tints] }
      : cloud.level.lv > local.level.lv
        ? { ...cloud.level, tints: [...cloud.level.tints] }
        : local.level.charge >= cloud.level.charge
          ? { ...local.level, tints: [...local.level.tints] }
          : { ...cloud.level, tints: [...cloud.level.tints] };

  const candidate = {
    ...primary,
    gallery: mergeGallery(local.gallery, cloud.gallery),
    keys,
    favorites,
    gifted,
    claimedRewards,
    freeUsed,
    cardWishes,
    pastLives,
    nameOverrides,
    packs,
    draws: Math.max(local.draws, cloud.draws),
    chests: Math.max(local.chests ?? 0, cloud.chests ?? 0),
    chronicles: Math.max(local.chronicles ?? 0, cloud.chronicles ?? 0),
    wishResonated: Math.max(local.wishResonated ?? 0, cloud.wishResonated ?? 0),
    guideSeen: local.guideSeen || cloud.guideSeen,
    level,
    trophy: {
      seen: trophySeen,
      n: trophyN,
      kinds: trophyKinds,
      day: trophyDay,
    },
    daily: mergeDailyState(local.daily, cloud.daily),
    rubbings: mergeRubbings(local.rubbings, cloud.rubbings),
    blessing: mergeBlessing(local.blessing, cloud.blessing),
    pending: primary.pending,
    parked: { ...secondary.parked, ...primary.parked },
  };

  return normalizeSave(candidate)?.save ?? createFreshSave();
}
