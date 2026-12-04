import { historicalById, retiredHistoricalIds } from '@/data/historical/rows';
import {readGallery} from './exhibitions';
import type {
  MarketChoiceState,
  MarketState,
  PendingPack,
  Person,
  PityCycleState,
  PityState,
  SaveData,
} from '@/types/game';
import {
  BASE_CARD_WEIGHTS,
  BASE_START,
  GIFT_DAILY_LIMIT,
  LEVEL_CELLS,
  LEVEL_CHARGE,
  PACK_KINDS,
  packCards,
  packKind,
} from '@/data/packs';
import { RECENT_WISH_LIMIT, WISH_BY_ID, applyWish, availableWish } from '@/data/wishes';
import { loadPerson, personKey, validKey } from '@/core/person';
import { dramaScore, dramaState, requiredDrama, validDramaQueue } from '@/core/drama';
import { ensurePick3ForSlot } from '@/core/gameplay';
import {
  dayKey,
  levelWeights,
  readGoldClaimLevel,
  restock,
  slotKey,
  validPack,
  validPackKey,
} from '@/core/progression';
import { readDailyState } from '@/core/dailyQuestState';
import { readRubbings } from '@/core/rubbings';
import { readBlessing } from '@/core/blessings';

export const STORE = 'human-archive-pixel-2';

let _storageIssue = false;
export const hasStorageIssue = (): boolean => _storageIssue;

const readPity = (p: any, cap: number, keys: string[]): PityState =>
  p && typeof p === 'object' && !p.off
    ? { off: false, boost: Math.max(0, Math.min(cap, Number(p.boost) || 0)) }
    : { off: p ? true : keys.length > 0, boost: 0 };

function readUrPity(value: any, keys: string[], gifted: string[]): number {
  if (value === -1 || (Number.isInteger(value) && value >= 0 && value <= 500)) return value;
  const gifts = new Set(gifted);
  return keys.some(key => !gifts.has(key) && loadPerson(key).tier === 4) ? -1 : 0;
}

const readPityCycle = (raw: any): PityCycleState => ({
  sinceSR:
    raw && Number.isInteger(raw.sinceSR) && raw.sinceSR >= 0 ? Math.min(10, raw.sinceSR) : 0,
  sinceSSR:
    raw && Number.isInteger(raw.sinceSSR) && raw.sinceSSR >= 0 ? Math.min(50, raw.sinceSSR) : 0,
});

export function createFreshSave(): SaveData {
  return {
    gallery: readGallery(undefined, []),
    keys: [],
    favorites: [],
    pending: null,
    draws: 0,
    sound: true,
    guideSeen: false,
    wishHistory: [],
    cardWishes: {},
    drama: dramaState(),
    packs: { 'base:1': BASE_START },
    baseLimited: true,
    chests: 0,
    pity: { off: false, boost: 0 },
    pitySR: { off: false, boost: 0 },
    urPity: 0,
    pityCycle: { sinceSR: 0, sinceSSR: 0 },
    claimedRewards: [],
    chronicles: 0,
    wishFocus: null,
    wishResonated: 0,
    marketChoice: null,
    daily: null,
    rubbings: {},
    blessing: null,
    currentPack: 'base:1',
    market: null,
    gifted: [],
    pastLives: {},
    nameOverrides: {},
    freeUsed: [],
    giftDay: null,
    trophy: { seen: {}, n: {}, kinds: [], day: '' },
    level: { lv: 1, charge: 0, tints: [] },
    parked: {},
  };
}

export function normalizeSave(raw: any): { save: SaveData; trophyFirstRun: boolean } | null {
  if (!raw || typeof raw !== 'object') return null;
  try {
    const keys: string[] = Array.isArray(raw.keys) ? [...new Set<string>(raw.keys.filter(validKey))] : [];
    const present = new Set(keys);
    const favorites: string[] = Array.isArray(raw.favorites)
      ? [...new Set<string>(raw.favorites.filter((key: string) => present.has(key)))]
      : [];
    const validWish = (id: unknown): id is number =>
      Number.isInteger(id) && (id as number) >= 0 && (id as number) < WISH_BY_ID.length;
    const cardWishes: Record<string, number> = Object.fromEntries(
      Object.entries(raw.cardWishes ?? {}).filter(
        ([key, id]) => present.has(key) && validWish(id) && (id as number) > 0,
      ),
    ) as Record<string, number>;
    const wishHistory: number[] = Array.isArray(raw.wishHistory)
      ? raw.wishHistory.slice(-RECENT_WISH_LIMIT).map((id: unknown) => (validWish(id) ? id : 0))
      : keys.slice(-RECENT_WISH_LIMIT).map(key => applyWish(loadPerson(key), cardWishes[key]).wishId);
    const drama = dramaState(raw.drama);
    const packs: Record<string, number> = Object.fromEntries(
      Object.entries(raw.packs ?? {}).filter(
        ([key, count]) => validPackKey(key) && Number.isInteger(count) && (count as number) > 0,
      ),
    ) as Record<string, number>;
    if (raw.baseLimited !== true) packs['base:1'] = BASE_START;
    const currentPack =
      validPackKey(raw.currentPack) && packs[raw.currentPack]
        ? raw.currentPack
        : (Object.keys(packs)[0] ?? 'base:1');

    const rm = raw.market;
    const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 24) : '');
    const market: MarketState | null =
      rm && Array.isArray(rm.offers) && rm.offers.length === 6 && rm.offers.every(validPackKey)
        ? {
            slot: str(rm.slot),
            offers: rm.offers.slice(),
            claimed: Array.isArray(rm.claimed)
              ? rm.claimed.filter((i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < 6)
              : [],
            goldClaimLevel: readGoldClaimLevel(rm),
            baseAt: Number.isFinite(rm.baseAt) ? rm.baseAt : 0,
          }
        : null;

    const rmc = raw.marketChoice;
    const marketChoice: MarketChoiceState | null =
      rmc && Array.isArray(rmc.options) && rmc.options.length === 3 && rmc.options.every(validPackKey)
        ? {
            slot: str(rmc.slot),
            options: rmc.options.slice(),
            picked:
              Number.isInteger(rmc.picked) && rmc.picked >= 0 && rmc.picked < 3 ? rmc.picked : null,
          }
        : null;

    const rt = raw.trophy;
    const cnt = (v: unknown) => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : 0);
    const cmap = (o: any, max: number): Record<string, number> =>
      Object.fromEntries(
        Object.entries(o && typeof o === 'object' ? o : {})
          .filter(([k, v]) => k.length < 12 && Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) < max)
          .slice(0, 80),
      ) as Record<string, number>;

    const rawTrophy =
      rt && typeof rt === 'object'
        ? {
            seen: cmap(rt.seen, 20),
            n: rt.n && typeof rt.n === 'object' ? cmap(rt.n, 1e9) : null,
            legacy: rt.n ? undefined : { market: cnt(rt.market), gifts: cnt(rt.gifts), ads: cnt(rt.ads), streak: cnt(rt.streak) },
            kinds: Array.isArray(rt.kinds)
              ? rt.kinds.filter((k: unknown) => typeof k === 'string' && !!PACK_KINDS[k]).slice(0, 200)
              : [],
            day: typeof rt.day === 'string' ? rt.day.slice(0, 12) : '',
          }
        : null;
    const trophyFirstRun = !rawTrophy || !rawTrophy.n;
    const trophy = {
      seen: rawTrophy?.seen ?? {},
      n: rawTrophy?.n ?? rawTrophy?.legacy ?? {},
      kinds: rawTrophy?.kinds ?? [],
      day: rawTrophy?.day ?? '',
    };

    const level =
      raw.level &&
      Number.isSafeInteger(raw.level.lv) &&
      raw.level.lv >= 1 &&
      Number.isInteger(raw.level.charge) &&
      raw.level.charge >= 0 &&
      raw.level.charge < 10
        ? {
            lv: raw.level.lv,
            charge: raw.level.charge,
            tints: Array.isArray(raw.level.tints)
              ? raw.level.tints.slice(0, raw.level.charge).map((t: number) => Math.max(0, Math.min(4, t | 0)))
              : [],
          }
        : { lv: 1, charge: 0, tints: [] };

    const freeUsed: string[] = Array.isArray(raw.freeUsed)
      ? raw.freeUsed.filter((k: unknown) => typeof k === 'string' && k.length < 20).slice(0, 20)
      : [];
    const giftDay =
      raw.giftDay && typeof raw.giftDay.day === 'string' && Number.isInteger(raw.giftDay.count)
        ? { day: raw.giftDay.day.slice(0, 12), count: Math.max(0, raw.giftDay.count) }
        : null;
    const pastLives: Record<string, string> = Object.fromEntries(
      Object.entries(raw.pastLives ?? {})
        .filter(([key, name]) => present.has(key) && typeof name === 'string')
        .map(([key, name]) => [key, (name as string).slice(0, 20)]),
    );
    const nameOverrides: Record<string, string> = Object.fromEntries(
      Object.entries(raw.nameOverrides ?? {})
        .filter(([key, name]) => present.has(key) && typeof name === 'string')
        .map(([key, name]) => [key, (name as string).slice(0, 20)]),
    );
    const gifted: string[] = Array.isArray(raw.gifted)
      ? raw.gifted.filter((key: string) => present.has(key))
      : [];
    const urPity = readUrPity(raw.urPity, keys, gifted);

    const claimedRewards: string[] = Array.isArray(raw.claimedRewards)
      ? [...new Set<string>(raw.claimedRewards.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length < 48))].slice(0, 200)
      : [];
    const chronicles = Number.isSafeInteger(raw.chronicles) && raw.chronicles >= 0 ? Math.min(1e7, raw.chronicles) : 0;
    const wishFocus = typeof raw.wishFocus === 'string' && raw.wishFocus.length > 0 && raw.wishFocus.length < 24 ? raw.wishFocus : null;
    const wishResonated = Number.isSafeInteger(raw.wishResonated) && raw.wishResonated >= 0 ? raw.wishResonated : 0;

    const readPending = (p: any): PendingPack | null =>
      validPack(p?.cards)
        ? {
            cards: p.cards.slice(0, 1),
            queue: validDramaQueue(p.queue),
            name: typeof p.name === 'string' ? p.name.slice(0, 20) : undefined,
            wishId: p.wishId,
            pack: validPackKey(p.pack) ? p.pack : 'base:1',
            rest:
              Array.isArray(p.rest) &&
              p.rest.length <= 12 &&
              p.rest.every((c: any) => c && validPack([c.key]) && Number.isInteger(c.tier))
                ? p.rest.map((c: any) => ({
                    key: c.key,
                    wishId: c.wishId,
                    queue: validDramaQueue(c.queue),
                    tier: c.tier,
                  }))
                : undefined,
          }
        : null;

    let pending = readPending(raw.pending);
    const parked: Record<string, PendingPack> = Object.fromEntries(
      Object.entries(raw.parked && typeof raw.parked === 'object' ? raw.parked : {})
        .filter(([k]) => validPackKey(k))
        .map(([k, p]) => [k, readPending(p)])
        .filter((pair): pair is [string, PendingPack] => !!pair[1])
        .slice(0, 80),
    );

    if (pending) {
      const person = availableWish(applyWish(loadPerson(pending.cards[0]), pending.wishId), new Set(wishHistory));
      pending.wishId = person.wishId;
      if (!pending.rest && packCards(pending.pack) <= 1) pending.rest = [];
      if (!packKind(pending.pack).famous && dramaScore(person) < requiredDrama(drama) && !pending.rest?.length) {
        const carried = pending.queue.concat(person.historical ? pending.cards : []);
        drama.queue = [...new Set([...drama.queue, ...carried])];
        pending = null;
      }
    }

    const gallery = readGallery(raw.gallery, keys);
    if (gallery.target && (!historicalById.has(gallery.target) || retiredHistoricalIds.has(gallery.target))) gallery.target=null;
    return {
      trophyFirstRun,
      save: {
        gallery,
        keys,
        favorites,
        wishHistory,
        cardWishes,
        pending,
        draws: Number.isSafeInteger(raw.draws) && raw.draws >= 0 ? raw.draws : 0,
        sound: raw.sound !== false,
        guideSeen: raw.guideSeen === true,
        drama,
        packs,
        currentPack,
        market,
        gifted,
        pastLives,
        nameOverrides,
        freeUsed,
        giftDay,
        trophy,
        level,
        parked,
        baseLimited: true,
        chests: Number.isSafeInteger(raw.chests) && raw.chests >= 0 ? raw.chests : 0,
        pity: readPity(raw.pity, 0.8, keys),
        pitySR: readPity(raw.pitySR, 0.5, keys),
        urPity,
        pityCycle: readPityCycle(raw.pityCycle),
        claimedRewards,
        chronicles,
        wishFocus,
        wishResonated,
        marketChoice,
        daily: readDailyState(raw.daily),
        rubbings: readRubbings(raw.rubbings),
        blessing: readBlessing(raw.blessing),
      },
    };
  } catch {
    return null;
  }
}

export function loadSave(): { save: SaveData; trophyFirstRun: boolean } {
  const fresh = createFreshSave();
  try {
    const rawStr = typeof localStorage !== 'undefined' ? localStorage.getItem(STORE) : null;
    if (!rawStr) return { save: fresh, trophyFirstRun: true };
    const parsed = JSON.parse(rawStr);
    const normalized = normalizeSave(parsed);
    if (!normalized) {
      _storageIssue = true;
      return { save: fresh, trophyFirstRun: true };
    }
    return normalized;
  } catch {
    _storageIssue = true;
    return { save: fresh, trophyFirstRun: true };
  }
}

const SAVE_CODE_PREFIX = '100B2:';

function utf8ToBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUtf8(code: string): string {
  const padded = code.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(code.length / 4) * 4, '=');
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Exports the save as formatted human-readable JSON envelope for file backup. */
export function exportSavePayload(data: SaveData = save): string {
  return JSON.stringify(
    {
      app: '100bcards-gachalab',
      version: 2,
      exportedAt: new Date().toISOString(),
      save: data,
    },
    null,
    2,
  );
}

/** Encodes the save into a compact UTF-8-safe single-line backup code. */
export function encodeSaveCode(data: SaveData = save): string {
  return SAVE_CODE_PREFIX + utf8ToBase64Url(JSON.stringify(data));
}

/**
 * Validates and parses either a JSON backup payload (envelope or raw SaveData)
 * or a `100B2:` compact backup code. Returns null if malformed or unrecognized.
 */
export function parseSaveImport(input: string): SaveData | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    let raw: any;
    if (trimmed.startsWith(SAVE_CODE_PREFIX)) {
      raw = JSON.parse(base64UrlToUtf8(trimmed.slice(SAVE_CODE_PREFIX.length)));
    } else {
      const parsed = JSON.parse(trimmed);
      raw = parsed && typeof parsed === 'object' && parsed.save && typeof parsed.save === 'object' ? parsed.save : parsed;
    }
    if (!raw || typeof raw !== 'object') return null;
    const hasKnownShape =
      Array.isArray(raw.keys) ||
      (raw.level && typeof raw.level === 'object') ||
      (raw.packs && typeof raw.packs === 'object');
    if (!hasKnownShape) return null;
    const normalized = normalizeSave(raw);
    return normalized ? normalized.save : null;
  } catch {
    return null;
  }
}

const saveSubscribers = new Set<() => void>();

/** Registers a listener invoked whenever `storeSave()` persists changes (zero overhead when unused). */
export function subscribeSave(listener: () => void): () => void {
  saveSubscribers.add(listener);
  return () => {
    saveSubscribers.delete(listener);
  };
}

/** Replaces the active live save in-place and persists to localStorage. */
export function replaceSaveData(next: SaveData, opts?: { silent?: boolean }): void {
  for (const key of Object.keys(save) as Array<keyof SaveData>) {
    delete (save as any)[key];
  }
  Object.assign(save, next);
  applyLevel();
  storeSave(opts);
}

/** Resets the live save to a clean fresh account and persists to localStorage. */
export function resetSaveData(opts?: { silent?: boolean }): void {
  replaceSaveData(createFreshSave(), opts);
}

export function addChronicles(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return save.chronicles ?? 0;
  save.chronicles = Math.min(1e7, (save.chronicles ?? 0) + Math.floor(amount));
  return save.chronicles;
}

const loaded = loadSave();
export const save: SaveData = loaded.save;
export const trophyFirstRun: boolean = loaded.trophyFirstRun;

export function applyLevel(): void {
  BASE_CARD_WEIGHTS.splice(0, 5, ...levelWeights(save.level.lv));
}

applyLevel();

export function storeSave(opts?: { silent?: boolean }): void {
  if (save.gallery.target && save.keys.some(k => Number(k.split(':')[0]) === save.gallery.target)) { save.gallery.target = null; save.gallery.changed = Date.now(); }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORE, JSON.stringify(save));
    }
    _storageIssue = false;
  } catch {
    _storageIssue = true;
  }
  if (!opts?.silent && saveSubscribers.size > 0) {
    for (const listener of saveSubscribers) {
      try {
        listener();
      } catch {}
    }
  }
}

export const tn = (key: string): number => save.trophy.n[key] ?? 0;

export const isNamesakeCard = (key: string): boolean => Object.hasOwn(save.nameOverrides, key);

export const isGifted = (key: string): boolean => (save.gifted ?? []).includes(key);

export const loadCollectedPerson = (key: string): Person => {
  const person = applyWish(loadPerson(key), save.cardWishes[key]);
  const name = save.nameOverrides?.[key];
  return name ? { ...person, name } : person;
};

export function marketState(now = Date.now()): MarketState {
  const slot = slotKey(now);
  const m = (save.market ??= { slot: '', offers: [], claimed: [], goldClaimLevel: 0, baseAt: 0 });
  if (m.slot !== slot || m.offers.length !== 6) {
    m.slot = slot;
    restock(m);
    save.marketChoice = ensurePick3ForSlot(save.marketChoice, slot);
    storeSave();
  }
  return m;
}

export function marketChoiceState(now = Date.now()): MarketChoiceState {
  const slot = slotKey(now);
  const next = ensurePick3ForSlot(save.marketChoice, slot);
  if (save.marketChoice !== next) {
    save.marketChoice = next;
    storeSave();
  }
  return next;
}

export const giftToday = (): { day: string; count: number } => {
  const day = dayKey();
  if (save.giftDay?.day !== day) save.giftDay = { day, count: 0 };
  return save.giftDay;
};

export const giftQuota = (today: { count: number }): string =>
  `今日已领取 ${Math.min(today.count, GIFT_DAILY_LIMIT)} / ${GIFT_DAILY_LIMIT} 份礼物`;

export function gainExp(tier: number): void {
  const L = save.level;
  L.tints ??= [];
  const up = () => {
    L.charge = 0;
    L.lv++;
    L.tints = [];
    save.chests = (save.chests ?? 0) + 1;
  };
  for (let n = LEVEL_CHARGE[tier] ?? 0; n > 0; n--) {
    if (L.charge >= LEVEL_CELLS) up();
    L.charge++;
    L.tints.push(tier);
  }
  if (L.charge >= LEVEL_CELLS) up();
  applyLevel();
}

export function savedPending(): Person | null {
  return save.pending ? applyWish(loadPerson(save.pending.cards[0]), save.pending.wishId) : null;
}
