import type { DramaState, Identity, PackFilter, PackKind, PendingCardRef, Person, PityCycleState } from '@/types/game';
import { HISTORICAL_BONUS, TOTAL, TOTAL_BIG, pick, randomFor, weighted } from '@/core/rng';
import {
  GIFT_BLOCKS,
  INNATE_RANK_SOURCES,
  RANK_SOURCES,
  giftId,
  giftSlotAt,
} from '@/core/scoring';
import {
  FAMOUS_UR_SHARE,
  HISTORICAL_TIERS,
  HISTORICAL_TIER_MASS,
  drawPerson,
  drawSnapshot,
  identityOf,
  loadPerson,
  personKey,
  snapshot,
  validKey,
} from '@/core/person';
import { advanceDrama, dramaScore, requiredDrama, reserveLevel } from '@/core/drama';
import {
  applyBlessingWeights,
  blessingAppliesToPack,
  blessingBirthdayRateUp,
  blessingExtraCards,
  blessingFamousMultiplier,
  blessingFamousUrChance,
  blessingPityStepBonus,
} from '@/core/blessings';
import { matchesWishTheme } from '@/core/gameplay';
import { BIRTHDAY_RATE_UP, todaysBirthdayIds } from '@/core/todayInHistory';
import { save } from '@/core/store';
import { RARITIES } from '@/data/abilities';
import { DRAW_WEIGHT, HISTORICAL_ROWS, retiredHistoricalIds } from '@/data/historical/rows';
import { CHINA_PROFILES, NAME_LANGS, NAME_POOLS, latinNameLanguage } from '@/data/names';
import {
  BASE_CARD_WEIGHTS,
  LEVEL_CELLS,
  LEVEL_CHARGE,
  LEVEL_REFERENCE,
  NAME_PACK_WEIGHTS,
  packCards,
  packKind,
} from '@/data/packs';
import { LONGEVITY_IDS, REGIONAL_RESERVES } from '@/data/reserves';
import { availableWish, rememberWish } from '@/data/wishes';
import { BIRTH_GROUP_WEIGHTS, acceptsBirthDate, birthGroup, nationOf, rollBirthGroup } from '@/data/world';

export function idForTicket(ticket: number): number {
  if (ticket < TOTAL) return ticket + 1;
  return HISTORICAL_ROWS[Math.floor((ticket - TOTAL) / HISTORICAL_BONUS)][0];
}

export function drawId(): number {
  const sample = new Uint32Array(2);
  const space = 2 ** 53;
  const limit = space - (space % DRAW_WEIGHT);
  let id: number;
  do {
    let raw: number;
    do {
      crypto.getRandomValues(sample);
      raw = (sample[0] & 0x1fffff) * 4294967296 + sample[1];
    } while (raw >= limit);
    id = idForTicket(raw % DRAW_WEIGHT);
  } while (retiredHistoricalIds.has(id));
  return id;
}

export function rollCardTier(weights = BASE_CARD_WEIGHTS, rng = Math.random): number {
  return weighted(weights.map((weight, tier) => [weight, tier] as [number, number]), rng);
}

interface FamousPoolEntry {
  identity: Identity;
  ages: Array<{ start: number; span: number }>;
  months: number;
}

export function famousPackPool(tiers: number[], groups: number[] | null): FamousPoolEntry[] {
  const people = new Map<number, FamousPoolEntry>();
  for (const tier of tiers) {
    for (const [, { identity, start, span }] of HISTORICAL_TIERS[tier]) {
      if (retiredHistoricalIds.has(identity.id) || (groups && !groups.includes(birthGroup(identity)))) continue;
      if (!people.has(identity.id)) people.set(identity.id, { identity, ages: [], months: 0 });
      const entry = people.get(identity.id)!;
      entry.ages.push({ start, span });
      entry.months += span;
    }
  }
  return [...people.values()];
}

const FAMOUS_PACK_POOLS = new Map<PackKind, { ur: FamousPoolEntry[]; regular: FamousPoolEntry[] }>();

/**
 * Draws a famous-pack card. Figures whose birthday is today get a rate-up inside
 * the rolled pool (never moving cards between the UR and regular pools).
 */
export function drawFamousPack(
  kind: PackKind,
  rng = Math.random,
  birthdayIds: ReadonlySet<number> = todaysBirthdayIds(),
): Person {
  if (!FAMOUS_PACK_POOLS.has(kind)) {
    FAMOUS_PACK_POOLS.set(kind, {
      ur: famousPackPool([4], kind.groups),
      regular: famousPackPool(kind.famous!.regularTiers, kind.groups),
    });
  }
  const { ur, regular } = FAMOUS_PACK_POOLS.get(kind)!;
  const urChance = blessingFamousUrChance(kind.famous!.urChance, save.blessing);
  let pool = rng() < urChance ? ur : regular;
  if (birthdayIds.size) {
    const birthday = pool.filter((entry) => birthdayIds.has(entry.identity.id));
    const bdayRate = blessingBirthdayRateUp(BIRTHDAY_RATE_UP, save.blessing);
    if (birthday.length && rng() < bdayRate) pool = birthday;
  }
  const { identity, ages, months } = pool[Math.floor(rng() * pool.length)];
  let offset = Math.floor(rng() * months);
  const stage = ages.find(({ span }) => {
    if (offset < span) return true;
    offset -= span;
    return false;
  })!;
  return snapshot(identity, stage.start + offset);
}

export function ownedHistoricalStages(keys: unknown): Set<string> {
  return new Set(Array.isArray(keys) ? keys.filter(validKey) : []);
}

export function drawNamedCandidate(
  tier: number,
  weights: number[],
  owned = new Set<string>(),
  groups: number[] | null = null,
): Person | null {
  if (!weights[tier] || !HISTORICAL_TIER_MASS[tier]) return null;
  const baseChance = tier < 4 ? [0, 0.00002, 0.002, 0.05][tier] : Math.min(1, FAMOUS_UR_SHARE * 10);
  const mult = blessingFamousMultiplier(save.blessing);
  const effectiveChance = tier < 4 ? Math.min(0.65, baseChance * mult) : Math.min(1, baseChance * mult);
  if (Math.random() >= effectiveChance) return null;
  const pool = HISTORICAL_TIERS[tier].filter(([, entry]) => !groups || groups.includes(birthGroup(entry.identity)));
  if (!pool.length) return null;
  for (let n = 0; n < 60; n++) {
    const { identity, start, span } = weighted(pool, Math.random);
    const person = snapshot(identity, start + Math.floor(Math.random() * span));
    if (!owned.has(personKey(person))) return person;
  }
  return null;
}

export function drawTierId(tier: number): number {
  if (tier < 2 || Math.random() < 0.18) return 1 + Math.floor(Math.random() * TOTAL);
  const longLife = LONGEVITY_IDS[tier];
  if (longLife.length && Math.random() < 0.17) return pick(longLife, Math.random);
  const source = pick(Math.random() < 0.64 ? INNATE_RANK_SOURCES : RANK_SOURCES, Math.random);
  const minimum = RARITIES[tier + 1]?.threshold ?? 0;
  const rank = minimum + 1 + Math.floor(Math.random() * (RARITIES[tier].threshold - minimum));
  const rankIndex = (BigInt(rank - 1) - source.offset + TOTAL_BIG) % TOTAL_BIG;
  return Number((rankIndex * source.inverse) % TOTAL_BIG) + 1;
}

export function drawGifted(tier: number, group?: number, owned?: Set<string>): Person | null {
  const block = GIFT_BLOCKS.find(([t]) => t === tier);
  if (!block) return null;
  const id = giftId(giftSlotAt(tier, Math.random()));
  const identity = identityOf(id);
  if (identity.historical || (group !== undefined && (birthGroup(identity) !== group || !acceptsBirthDate(identity, group)))) {
    return null;
  }
  for (let n = 0; n < 10; n++) {
    const p = drawSnapshot(identity);
    if (p.tier === tier && !owned?.has(personKey(p))) return p;
  }
  for (const f of [0.3, 0.5, 0.7, 0.9]) {
    const p = snapshot(identity, Math.floor(identity.maxAge * f));
    if (p.tier === tier && !owned?.has(personKey(p))) return p;
  }
  return null;
}

export function drawTierCandidate(tier: number, group?: number, owned?: Set<string>): Person | null {
  if (tier >= 2 || (tier === 1 && group !== undefined && Math.random() < 0.7)) {
    return drawGifted(tier, group, owned);
  }
  const id = drawTierId(tier);
  if (retiredHistoricalIds.has(id)) return null;
  const identity = identityOf(id);
  if (group !== undefined && (identity.historical || birthGroup(identity) !== group || !acceptsBirthDate(identity, group))) {
    return null;
  }
  const person = drawSnapshot(identity);
  return owned?.has(personKey(person)) ? null : person;
}

export function drawPityUR(
  owned: Set<string>,
  groups: number[] | null = null,
  accepts: (p: Person) => boolean = () => true,
): Person {
  const pool = HISTORICAL_TIERS[4];
  const offset = Math.floor(Math.random() * pool.length);
  let fallback: Person | null = null;
  for (let n = 0; n < pool.length; n++) {
    const { identity, start, span } = pool[(offset + n) % pool.length][1];
    const person = snapshot(identity, start + Math.floor(Math.random() * span));
    if (owned.has(personKey(person))) continue;
    if (person.tier !== 4) continue;
    if ((!groups || groups.includes(birthGroup(person))) && accepts(person)) return person;
    fallback ??= person;
  }
  return fallback ?? drawPerson(11451419198);
}

export function drawDramaticPack(
  state: DramaState,
  seenWishes: number[],
  weights = BASE_CARD_WEIGHTS,
  recentNames = new Set<string>(),
  owned = new Set<string>(),
  groups: number[] | null = null,
  keepUR = false,
  wishFocus: string | null = null,
): { person: Person; queue: string[] } {
  if (!weights.some(w => w > 0)) weights = [1, 0, 0, 0, 0];
  const tier = rollCardTier(weights);
  const minimum = requiredDrama(state);
  const group = groups
    ? weighted(BIRTH_GROUP_WEIGHTS.filter(([, g]) => groups.includes(g)), Math.random)
    : rollBirthGroup();
  const named = drawNamedCandidate(tier, weights, owned, groups);
  const queue = state.queue.slice();
  if (named) queue.push(personKey(named));

  for (const [i, key] of queue.entries()) {
    const person = loadPerson(key);
    if (person.tier !== tier || owned.has(personKey(person)) || (groups && !groups.includes(birthGroup(person)))) continue;
    if (dramaScore(person) < minimum) {
      const nearEnd = snapshot(person, person.maxAge);
      if (nearEnd.tier !== tier || dramaScore(nearEnd) < minimum) continue;
      queue.splice(i, 1);
      return { person: nearEnd, queue };
    }
    queue.splice(i, 1);
    return { person, queue };
  }
  if (named && tier === 4) {
    queue.splice(queue.indexOf(personKey(named)), 1);
    return { person: named, queue };
  }

  const seen = new Set(seenWishes.slice(-99));
  const preferred = minimum || (Math.random() < 0.48 ? 2 : 0);
  let wishFallback: Person | null = null;
  let wishExtraTries = 0;
  for (let i = 0, tried = 0; i < 8000 && tried < 480; i++) {
    const person = drawTierCandidate(tier, group, owned);
    if (person) tried++;
    if (!person || person.tier !== tier || recentNames.has(person.name) || owned.has(personKey(person))) continue;
    let candidate: Person;
    if (dramaScore(person) < preferred) {
      if (preferred < 6 || person.life === null) continue;
      const late = snapshot(person, person.maxAge);
      if (late.tier !== tier || dramaScore(late) < preferred) continue;
      candidate = availableWish(late, seen);
    } else {
      candidate = availableWish(person, seen);
    }
    if (!wishFocus || matchesWishTheme(candidate, wishFocus)) {
      return { person: candidate, queue };
    }
    wishFallback ??= candidate;
    if (++wishExtraTries >= 4) return { person: wishFallback, queue };
  }
  if (wishFallback) return { person: wishFallback, queue };

  const fresh = (list: string[]) => list.filter(key => !owned.has(key));
  let reserve = fresh(REGIONAL_RESERVES[tier][group][reserveLevel(preferred)]);
  if (!reserve.length) reserve = REGIONAL_RESERVES[tier][group].map(fresh).find(list => list.length) ?? [];
  if (!reserve.length) {
    reserve = fresh(REGIONAL_RESERVES[tier].flatMap((lists, g) => (!groups || groups.includes(g) ? lists.flat() : [])));
  }
  if (!reserve.length && HISTORICAL_TIERS[tier].length) {
    const pool = HISTORICAL_TIERS[tier].filter(([, e]) => !groups || groups.includes(birthGroup(e.identity)));
    if (pool.length) {
      for (let n = 0; n < 80; n++) {
        const { identity, start, span } = weighted(pool, Math.random);
        const person = snapshot(identity, start + Math.floor(Math.random() * span));
        if (!owned.has(personKey(person))) return { person, queue };
      }
    }
  }
  if (!reserve.length) {
    if (tier === 4 && keepUR) return { person: drawPityUR(owned, groups), queue };
    return drawDramaticPack(state, seenWishes, weights.map((w, i) => (i < tier ? w : 0)), recentNames, owned, groups);
  }
  if (minimum > 0) {
    const pool = fresh(REGIONAL_RESERVES[tier].flatMap((lists, g) => (!groups || groups.includes(g) ? lists.flat() : [])));
    const offset = Math.floor(Math.random() * pool.length);
    for (let n = 0; n < Math.min(pool.length, 240); n++) {
      const p = loadPerson(pool[(offset + n) % pool.length]);
      if (recentNames.has(p.name)) continue;
      if (dramaScore(p) >= minimum) return { person: availableWish(p, seen), queue };
      if (p.life !== null) {
        const late = snapshot(p, p.maxAge);
        if (late.tier === tier && dramaScore(late) >= minimum && !owned.has(personKey(late))) {
          return { person: availableWish(late, seen), queue };
        }
      }
    }
    if (tier > 1 && !(tier === 4 && keepUR)) {
      return drawDramaticPack(state, seenWishes, weights.map((w, i) => (i < tier ? w : 0)), recentNames, owned, groups);
    }
  }
  const start = Math.floor(Math.random() * reserve.length);
  const first = loadPerson(reserve[start]);
  if (!recentNames.has(first.name)) return { person: availableWish(first, seen), queue };
  for (let i = 1; i < reserve.length; i++) {
    const person = loadPerson(reserve[(start + i) % reserve.length]);
    if (!recentNames.has(person.name)) return { person: availableWish(person, seen), queue };
  }
  return { person: availableWish(first, seen), queue };
}

export function filterAccepts(f: PackFilter, identity: Identity): boolean {
  if (f.from !== undefined && ((f.from !== null && identity.birth < f.from) || (f.to !== null && identity.birth >= f.to!))) {
    return false;
  }
  if (f.countries && !identity.historical) {
    if (!f.countries.includes(nationOf(identity)!)) return false;
  } else {
    if (f.profiles && !f.profiles.includes(identity.profile)) return false;
    if (f.places && !f.places.includes(identity.place)) return false;
  }
  if (f.female !== undefined && identity.female !== f.female) return false;
  if (f.age && identity.maxAge < f.age[0]) return false;
  return true;
}

export function filterAges(f: PackFilter, identity: Identity, many: boolean): number[] {
  if (f.age) {
    const lo = f.age[0];
    const hi = Math.min(f.age[1], identity.maxAge);
    return Array.from({ length: many ? 4 : 1 }, () => lo + Math.floor(Math.random() * (hi - lo + 1)));
  }
  return many
    ? [0.3, 0.5, 0.7, 0.9].map(k => Math.floor(identity.maxAge * k))
    : [Math.floor(Math.random() * (identity.maxAge + 1))];
}

export function drawFiltered(kind: PackKind, weights: number[], lv: number, keepUR: boolean): Person {
  const f = kind.filter!;
  const owned = ownedHistoricalStages(save.keys);
  const fits = (p: Person) => !f.test || f.test(p);
  const tries = f.test || f.age ? 9000 : 60000;
  for (let tier = rollCardTier(weights); tier >= 0; tier--) {
    if (tier === 4 || (tier === 3 && Math.random() < 0.05)) {
      const pool = HISTORICAL_ROWS.filter(row =>
        f.countries ? f.countries.includes(row[11]) : filterAccepts({ ...f, profiles: null, places: null }, identityOf(row[0])),
      );
      for (let n = 0; n < 40 && pool.length; n++) {
        const identity = identityOf(pool[Math.floor(Math.random() * pool.length)][0]);
        const p = snapshot(identity, filterAges(f, identity, false)[0]);
        if (p.tier === tier && fits(p) && !owned.has(personKey(p))) return p;
      }
    }
    const block = GIFT_BLOCKS.find(([t]) => t === tier);
    for (let n = 0; n < tries; n++) {
      const id = block ? giftId(giftSlotAt(tier, Math.random())) : 1 + Math.floor(Math.random() * TOTAL);
      const identity = identityOf(id);
      if (identity.historical || !filterAccepts(f, identity)) continue;
      for (const age of filterAges(f, identity, !!block)) {
        const p = snapshot(identity, age);
        if (p.tier === tier && fits(p) && !owned.has(personKey(p))) return p;
      }
    }
    if (tier === 4 && keepUR) {
      return drawPityUR(owned, null, p => filterAccepts(f, p) && fits(p) && (!f.age || (p.age >= f.age[0] && p.age <= f.age[1])));
    }
    if (!kind.weights!.slice(0, tier).some(Boolean)) break;
  }
  return drawFromPack('base:1', save.drama, lv).person;
}

export function pityWeights(w: number[]): number[] {
  if (!w[0]) return w;
  const total = w.reduce((a, b) => a + b, 0);
  const out = w.slice();
  for (const [p, tier] of [
    [save.pity, 1],
    [save.pitySR, 2],
  ] as const) {
    if (!p || p.off || !p.boost) continue;
    const move = Math.min(out[0], total * p.boost);
    out[0] -= move;
    out[tier] += move;
  }
  return out;
}

export function urPityWeights(weights: number[], lv: number): number[] {
  if (lv < LEVEL_REFERENCE || save.urPity <= 0) return weights;
  const total = weights.reduce((sum, w) => sum + w, 0);
  const ur = weights[4];
  const other = total - ur;
  if (other <= 0) return weights;
  const move = Math.min(other, (total * save.urPity) / 500);
  const scale = (other - move) / other;
  return weights.map((weight, tier) => (tier === 4 ? ur + move : weight * scale));
}

export function packPityProgress(): { lv: number; charge: number } {
  return { lv: save.level.lv, charge: save.level.charge };
}

export function advancePackPity(progress: { lv: number; charge: number }, tier: number): void {
  if (tier === 4) save.urPity = -1;
  else if (progress.lv >= LEVEL_REFERENCE && save.urPity >= 0) save.urPity = Math.min(500, save.urPity + 1);
  const charge = progress.charge + LEVEL_CHARGE[tier];
  progress.lv += Math.floor(charge / LEVEL_CELLS);
  progress.charge = charge % LEVEL_CELLS;
}

export function pityAfterPack(people: Person[]): void {
  const best = Math.max(...people.map(who => who.tier));
  for (const [field, tier, step, cap] of [
    ['pity', 1, 0.2, 0.8],
    ['pitySR', 2, 0.02, 0.5],
  ] as const) {
    const p = save[field];
    if (!p || p.off) continue;
    if (best >= tier) {
      save[field] = { off: true, boost: 0 };
      continue;
    }
    if (save.draws >= 2) p.boost = Math.min(cap, (p.boost ?? 0) + step);
  }
}

export const SR_PITY_SOFT = 7;
export const SR_PITY_HARD = 10;
export const SSR_PITY_SOFT = 35;
export const SSR_PITY_HARD = 50;

export function applyRecurringPityWeights(weights: number[], cycle: PityCycleState): number[] {
  // Only boost standard/rare pools that can roll lower tiers and include SR/SSR.
  if (!weights[0] && !weights[1]) return weights;
  const out = weights.slice();
  const total = out.reduce((a, b) => a + b, 0);
  if (total <= 0) return out;

  if (out[3] > 0 && cycle.sinceSSR >= SSR_PITY_HARD - 1) {
    return [0, 0, 0, out[3], out[4]];
  }
  if (out[2] > 0 && cycle.sinceSR >= SR_PITY_HARD - 1) {
    return [0, 0, out[2], out[3], out[4]];
  }

  let low = out[0] + out[1];
  if (low <= 0) return out;

  if (out[3] > 0 && cycle.sinceSSR >= SSR_PITY_SOFT) {
    const progress = (cycle.sinceSSR - SSR_PITY_SOFT + 1) / (SSR_PITY_HARD - SSR_PITY_SOFT);
    const boost = Math.min(low * 0.65, total * 0.14 * progress);
    const ratio = (low - boost) / low;
    out[0] *= ratio;
    out[1] *= ratio;
    out[3] += boost;
    low -= boost;
  }

  if (out[2] > 0 && cycle.sinceSR >= SR_PITY_SOFT && low > 0) {
    const progress = (cycle.sinceSR - SR_PITY_SOFT + 1) / (SR_PITY_HARD - SR_PITY_SOFT);
    const boost = Math.min(low * 0.75, total * 0.25 * progress);
    const ratio = (low - boost) / low;
    out[0] *= ratio;
    out[1] *= ratio;
    out[2] += boost;
  }

  return out;
}

export function advanceRecurringPity(cycle: PityCycleState, tier: number): void {
  if (tier >= 3) {
    cycle.sinceSSR = 0;
    cycle.sinceSR = 0;
  } else if (tier >= 2) {
    cycle.sinceSR = 0;
    cycle.sinceSSR = Math.min(SSR_PITY_HARD, cycle.sinceSSR + 1);
  } else {
    cycle.sinceSR = Math.min(SR_PITY_HARD, cycle.sinceSR + 1);
    cycle.sinceSSR = Math.min(SSR_PITY_HARD, cycle.sinceSSR + 1);
  }
}

export function drawFromPack(
  key: string,
  state: DramaState = save.drama,
  lv = save.level.lv,
  slotIndex = 0,
): { person: Person; queue: string[] } {
  const kind = packKind(key);
  if (kind.famous) return { person: drawFamousPack(kind), queue: state.queue.slice() };
  const activeBlessing = blessingAppliesToPack(key) ? save.blessing : null;
  const pityBase = applyRecurringPityWeights(pityWeights(kind.weights!), save.pityCycle);
  const baseWeights = applyBlessingWeights(pityBase, activeBlessing, slotIndex);
  const weights = urPityWeights(baseWeights, lv);
  const keepUR = weights !== baseWeights;
  if (kind.filter) {
    return { person: availableWish(drawFiltered(kind, weights, lv, keepUR), new Set(save.wishHistory)), queue: state.queue.slice() };
  }
  const recentNames = new Set(save.keys.slice(-99).map(item => identityOf(Number(item.split(':')[0])).name));
  if (!save.draws && !save.keys.length) {
    for (let i = 0; i < 12; i++) {
      const first = drawDramaticPack(state, save.wishHistory, [1, 0, 0, 0, 0], recentNames, new Set(), kind.groups);
      if (first.person.tier === 0) return first;
    }
  }
  const got = drawDramaticPack(
    state,
    save.wishHistory,
    weights,
    recentNames,
    ownedHistoricalStages(save.keys),
    kind.groups,
    keepUR,
    save.wishFocus ?? null,
  );
  if (got.person.tier === 4 && Math.random() < 0.05) {
    const choices: Person[] = [];
    for (const id of [1635859085, 4469487301]) {
      for (let n = 0; n < 8; n++) {
        const person = drawPerson(id);
        if (!save.keys.includes(personKey(person))) {
          choices.push(person);
          break;
        }
      }
    }
    if (choices.length) return { ...got, person: choices[Math.floor(Math.random() * choices.length)] };
  }
  return got;
}

export function collectCard(who: Person, queue: string[], pityBonus = 0): void {
  const key = personKey(who);
  if (!save.keys.includes(key)) save.keys.push(key);
  save.wishHistory = rememberWish(save.wishHistory, who.wishId);
  if (who.wishId && who.wishId !== loadPerson(key).wishId) save.cardWishes[key] = who.wishId;
  else delete save.cardWishes[key];
  save.drama = advanceDrama(save.drama, who, queue);
  advanceRecurringPity(save.pityCycle, who.tier);
  if (pityBonus > 0) {
    if (who.tier < 2) save.pityCycle.sinceSR = Math.min(SR_PITY_HARD, save.pityCycle.sinceSR + pityBonus);
    if (who.tier < 3) save.pityCycle.sinceSSR = Math.min(SSR_PITY_HARD, save.pityCycle.sinceSSR + pityBonus);
  }
}

export function drawPackRest(first: Person, queue: string[], packKey: string): PendingCardRef[] {
  const activeBlessing = blessingAppliesToPack(packKey) ? save.blessing : null;
  const total = packCards(packKey) + blessingExtraCards(activeBlessing);
  if (total <= 1) return [];
  const keep = {
    keys: save.keys.slice(),
    wishHistory: save.wishHistory.slice(),
    cardWishes: { ...save.cardWishes },
    drama: JSON.parse(JSON.stringify(save.drama)),
    urPity: save.urPity,
    pityCycle: { ...save.pityCycle },
  };
  const rest: PendingCardRef[] = [];
  const progress = packPityProgress();
  const pityBonus = blessingPityStepBonus(activeBlessing);
  try {
    collectCard(first, queue, pityBonus);
    advancePackPity(progress, first.tier);
    for (let n = 1; n < total; n++) {
      const next = drawFromPack(packKey, save.drama, progress.lv, n);
      const who = availableWish(next.person, new Set(save.wishHistory));
      collectCard(who, next.queue, pityBonus);
      advancePackPity(progress, who.tier);
      rest.push({ key: personKey(who), wishId: who.wishId, queue: next.queue, tier: who.tier });
    }
  } finally {
    Object.assign(save, keep);
  }
  return rest;
}

export function pastLife(name: string): Person {
  let a = 0x811c9dc5;
  let b = 0x9e3779b1;
  for (const ch of name.normalize('NFKC')) {
    const c = ch.codePointAt(0)!;
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul((b + c) ^ (b >>> 15), 0x85ebca6b) >>> 0;
  }
  a = Math.imul(a ^ (a >>> 16), 0xc2b2ae35) >>> 0;
  b = Math.imul(b ^ (b >>> 13), 0x27d4eb2f) >>> 0;
  const r = randomFor(a, b);
  const tier = rollCardTier(NAME_PACK_WEIGHTS, r);
  if (tier === 4) {
    const row = HISTORICAL_ROWS[Math.floor(r() * HISTORICAL_ROWS.length)];
    const identity = identityOf(row[0]);
    return snapshot(identity, Math.floor(r() * (identity.maxAge + 1)));
  }
  const block = GIFT_BLOCKS.find(([t]) => t === tier);
  let last: Person | null = null;
  for (let n = 0; n < 200; n++) {
    const id = block ? giftId(giftSlotAt(tier, r())) : 1 + Math.floor(r() * TOTAL);
    const identity = identityOf(id);
    if (identity.historical) continue;
    const ages = block ? [0.3, 0.5, 0.7, 0.9].map(f => Math.floor(identity.maxAge * f)) : [Math.floor(r() * (identity.maxAge + 1))];
    for (const age of ages) {
      last = snapshot(identity, age);
      if (last!.tier === tier) return last!;
    }
  }
  return last!;
}

const nameParts = (key: string) => {
  const [m, w, f] = NAME_POOLS[key];
  return { given: new Set([...m, ...w]), family: new Set(f) };
};

export function nameProfiles(name: string): string[] {
  const has = (re: RegExp) => re.test(name);
  if (has(/[\u3040-\u30ff]/)) return ['japan'];
  if (has(/[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/)) return ['korea'];
  if (has(/[\u0b80-\u0bff]/)) return ['tamil'];
  if (has(/[\u0980-\u09ff]/)) return ['india', 'southasiaMuslim'];
  if (has(/[\u0900-\u097f\u0a00-\u0b7f\u0c00-\u0dff]/)) return ['india', 'tamil'];
  if (has(/[\u0e00-\u0e7f]/)) return ['thai'];
  if (has(/[\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff]/)) return ['southeast'];
  if (has(/[\u0590-\u05ff]/)) return ['west', 'westAncient'];
  if (has(/[\u0679\u0688\u0691\u06ba\u06be\u06c1\u06d2]/)) return ['southasiaMuslim'];
  if (has(/[\u0600-\u06ff\u0750-\u077f]/)) return has(/[\u067e\u0686\u0698\u06af\u06cc\u06a9]/) ? ['persian', 'iran'] : ['west'];
  if (has(/[\u0370-\u03ff]/)) return ['mediterranean', 'europe'];
  if (has(/[\u0400-\u04ff]/)) return ['russian'];
  if (has(/[\u1200-\u137f]/)) return ['eastafrica'];
  if (has(/[\u4e00-\u9fff\u3400-\u4dbf]/)) {
    const parts = name.split(/[·•・.\s]+/).filter(Boolean);
    if (parts.length > 1) {
      let best: string[] = [];
      let top = 0;
      for (const key of Object.keys(NAME_POOLS)) {
        if (key === 'early') continue;
        const { given, family } = nameParts(key);
        const hits = parts.filter(p => given.has(p) || family.has(p)).length;
        if (hits > top) {
          top = hits;
          best = [key];
        } else if (hits && hits === top) {
          best.push(key);
        }
      }
      return best.length ? best : ['british', 'north', 'europe'];
    }
    for (const key of ['korea', 'vietnam', 'japan']) {
      const { given, family } = nameParts(key);
      for (let i = 1; i < name.length; i++) {
        if (family.has(name.slice(0, i)) && given.has(name.slice(i))) return [key];
      }
    }
    const lang = (typeof navigator !== 'undefined' ? navigator.language || '' : '').toLowerCase();
    if (lang.startsWith('ja') && !CHINA_PROFILES.some(k => [...nameParts(k).family].some(f => name.startsWith(f)))) return ['japan'];
    if (lang.startsWith('ko')) return ['korea'];
    return CHINA_PROFILES;
  }
  if (has(/[a-z]/i)) return NAME_LANGS[latinNameLanguage(name)];
  return CHINA_PROFILES;
}

const FAMOUS_BY_NAME = (() => {
  let map: Map<string, number> | null = null;
  const norm = (t: string) => String(t || '').normalize('NFKC').toLowerCase().replace(/[\s·•・.\-]/g, '');
  return (key: string): number | undefined => {
    if (!map) {
      map = new Map();
      for (const row of HISTORICAL_ROWS) {
        for (const n of [row[1], row[16]]) {
          if (n && !map.has(norm(n))) map.set(norm(n), row[0]);
        }
      }
    }
    return map.get(norm(key));
  };
})();

export function namesake(name: string): Person {
  {
    const id = FAMOUS_BY_NAME(name);
    if (id && Math.random() < 0.01) {
      const identity = identityOf(id);
      const owned = ownedHistoricalStages(save.keys);
      for (let n = 0; n < 12; n++) {
        const p = snapshot(identity, Math.floor(Math.random() * (identity.maxAge + 1)));
        if (!owned.has(personKey(p))) return p;
      }
    }
  }
  const want = new Set(nameProfiles(name));
  const weights = urPityWeights(NAME_PACK_WEIGHTS, save.level.lv);
  for (let tier = rollCardTier(weights); tier >= 0; tier--) {
    const block = GIFT_BLOCKS.find(([t]) => t === tier);
    for (let n = 0; n < 40000; n++) {
      const id = block ? giftId(giftSlotAt(tier, Math.random())) : 1 + Math.floor(Math.random() * TOTAL);
      const identity = identityOf(id);
      if (identity.historical || !want.has(identity.profile)) continue;
      const ages = block ? [0.3, 0.5, 0.7, 0.9].map(f => Math.floor(identity.maxAge * f)) : [Math.floor(Math.random() * (identity.maxAge + 1))];
      for (const age of ages) {
        const p = snapshot(identity, age);
        if (p.tier === tier && !save.keys.includes(personKey(p))) return p;
      }
    }
    if (tier === 4 && weights !== NAME_PACK_WEIGHTS) {
      return drawPityUR(ownedHistoricalStages(save.keys), null, p => want.has(p.profile));
    }
  }
  return drawFromPack('base:1').person;
}
