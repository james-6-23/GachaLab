import type { MarketState, SaveData, TrophyState, TrophyStats } from '@/types/game';
import { pick, weighted } from '@/core/rng';
import {
  BASE_CD,
  BASE_CARD_WEIGHTS,
  CHEST_ODDS,
  LEVEL_FULL,
  LEVEL_REFERENCE,
  LEVEL_START,
  PACK_KINDS,
  SHELF_INTERVAL,
  SHELF_WEIGHTS,
  packKind,
  shelfKinds,
} from '@/data/packs';
import { TROPHY_ERAS, TROPHY_TRACKS, stepGoal, type TrophyEvalContext } from '@/data/trophies';
import { loadPerson, validKey } from '@/core/person';
import { rubbingTotals } from '@/core/rubbings';

export function validPackKey(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  const [kind, cards, extra] = key.split(':');
  if (!Object.hasOwn(PACK_KINDS, kind)) return false;
  return PACK_KINDS[kind].famous
    ? cards === '1' && extra === undefined
    : [1, 3, 5, 10].includes(Number(cards));
}

export function validPack(keys: unknown): keys is string[] {
  return Array.isArray(keys) && [1, 5].includes(keys.length) && keys.every(validKey);
}

export function originalLevelWeights(lv){
  const k=.045,t=(1-Math.exp(-k*(lv-1)))/(1-Math.exp(-k*(LEVEL_REFERENCE-1)));
  return LEVEL_START.map((a,i)=>a**(1-t)*LEVEL_FULL[i]**t);
}
export function weightShares(weights){
  const total=weights.reduce((sum,w)=>sum+w,0);
  return weights.map(w=>w/total);
}
export const LEVEL_REFERENCE_SHARES=weightShares(LEVEL_FULL);
export const LEVEL_NEXT_SHARES=weightShares(originalLevelWeights(LEVEL_REFERENCE+1));
// Keep the original first step past 100, then taper toward each target.
export const HIGH_LEVEL_CURVES=[.10,.01,.001].map((target,i)=>{
  const tier=i+2,start=LEVEL_REFERENCE_SHARES[tier],gap=target-start;
  const rate=Math.log1p(-(LEVEL_NEXT_SHARES[tier]-start)/gap);
  return {start,gap,rate};
});
export function levelWeights(lv){
  const weights=originalLevelWeights(lv),extra=lv-LEVEL_REFERENCE;
  if(extra<=0)return weights;
  const rare=weightShares(weights)[1];
  const high=HIGH_LEVEL_CURVES.map(({start,gap,rate})=>start-gap*Math.expm1(rate*extra));
  return [1-rare-high.reduce((sum,p)=>sum+p,0),rare,...high];
}

export function oddsPct(weights,i){
  const p=100*weights[i]/weights.reduce((a,b)=>a+b,0);
  const rounded=p.toFixed(4);
  return p>0&&rounded==='0.0000'?'&lt;0.0001%':rounded+'%';
}
// the level-up window: where the player was, where they are, and what each rarity's odds became
let levelFrom=null,levelSoon=null,levelDialogFrom=null,levelDialogTo=null;

export const dayKey=(d=new Date())=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
export const shelfSlot=now=>Math.floor(now/SHELF_INTERVAL);
export const slotKey=now=>'15m#'+shelfSlot(now);
export function rollShelf(){
  const offers: string[]=[],used=new Set<string>();
  for(let i=0;i<6;i++){
    const cat=weighted(SHELF_WEIGHTS,Math.random);
    const pool=shelfKinds(cat as any),unused=pool.filter(k=>!used.has(k));
    // Reuse a kind once this tier has run out of distinct packs.
    const kind=pick(unused.length?unused:pool,Math.random);
    used.add(kind);
    offers.push(kind+':'+(cat==='normal'?(Math.random()<.5?3:5):cat==='blue'?3:kind==='mega'?10:1));
  }
  return offers;
}
export function restock(market){
  market.offers=rollShelf();market.claimed=[];
}

export function readGoldClaimLevel(m){
  if(Number.isSafeInteger(m.goldClaimLevel)&&m.goldClaimLevel>=0)return m.goldClaimLevel;
  return Number.isSafeInteger(m.goldClaims)&&m.goldClaims>=0?m.goldClaims*10:0;
}
export function goldNeed(m){
  // Continue above the last claimed milestone, including claims from the old schedule.
  return (Math.floor((m.goldClaimLevel??0)/10)+1)*10;
}
export const goldTaken=(m: MarketState, lv: number)=>lv<goldNeed(m);
// five basic packs, taken again five minutes after each claim
export const baseLeft=m=>Math.max(0,(m.baseAt??0)+BASE_CD-Date.now());


export function chestPack(){
  let x=Math.random()*100,cat='base';
  for(const [c,w] of CHEST_ODDS){if((x-=w)<0){cat=c;break;}}
  if(cat==='base')return 'base:1';
  const pool=shelfKinds(cat as any),kind=pool[Math.floor(Math.random()*pool.length)];
  return kind+':'+(cat==='normal'?(Math.random()<.5?3:5):cat==='blue'?3:kind==='mega'?10:1); // the same sizes the market shelves use
}
// the pack rises out of the chest, spins, and flies down to where it will wait; several can be in the air at once


const trophyMemo = new Map<string, any>();

export function computeTrophyStats(keys: string[]): TrophyStats {
  const s: TrophyStats = {
    tiers: [0, 0, 0, 0, 0],
    attr: [0, 0, 0, 0, 0, 0],
    famous: 0,
    old: 0,
    now: 0,
    elders: 0,
    century: 0,
    babies: 0,
    gifted: 0,
    genius: 0,
    peak: 0,
    hex: 0,
    total: 0,
    places: 0,
    placeMax: 0,
    eraMin: 0,
    roles: 0,
    talents: 0,
  };
  const places = new Map<string, number>();
  const roles = new Set<string>();
  const talents = new Set<number>();
  const eras = [0, 0, 0, 0, 0];
  for (const key of keys) {
    let m = trophyMemo.get(key);
    if (!m) {
      try {
        const p = loadPerson(key);
        m = {
          tier: p.tier,
          place: p.place,
          birth: p.birth,
          era: TROPHY_ERAS.filter(y => p.birth >= y).length,
          life: p.life,
          age: p.age,
          role: p.role,
          hist: !!p.historical,
          attr: p.attributes.map(a => a.tier),
          low: Math.min(...p.attributes.map(a => a.score)),
          tags: p.tags.map(t => [t.i, t.tier]),
        };
      } catch {
        m = { tier: 0, place: '', birth: 0, era: 2, life: 0, age: 999, role: '', hist: false, attr: [0, 0, 0, 0, 0, 0], low: 0, tags: [] };
      }
      trophyMemo.set(key, m);
    }
    s.tiers[m.tier]++;
    places.set(m.place, (places.get(m.place) ?? 0) + 1);
    eras[m.era]++;
    roles.add(m.role);
    if (m.hist) s.famous++;
    if (m.birth < -5000) s.old++;
    if (m.birth >= 1950) s.now++;
    if (m.life >= 960) s.elders++;
    if (m.life >= 1200) s.century++;
    if (m.age < 12) s.babies++;
    m.attr.forEach((t: number, i: number) => { if (t >= 1) s.attr[i]++; });
    if (m.attr.some((t: number) => t >= 3)) s.peak++;
    if (m.low >= 60) s.hex++;
    if (m.tags.length >= 3) s.gifted++;
    for (const [i, t] of m.tags) {
      talents.add(i);
      if (t >= 3) s.genius++;
    }
  }
  s.places = places.size;
  s.placeMax = Math.max(0, ...places.values());
  s.eraMin = Math.min(...eras);
  s.roles = roles.size;
  s.talents = talents.size;
  return s;
}

export function computeTrophyStates(save: SaveData, levelForTrophy: number): TrophyState[] {
  const stats = computeTrophyStats(save.keys);
  const ctx: TrophyEvalContext = {
    draws: save.draws,
    cardCount: save.keys.length,
    level: levelForTrophy,
    kindsCount: save.trophy?.kinds?.length ?? 0,
    favCount: save.favorites.length,
    pastCount: Object.keys(save.pastLives ?? {}).length,
    namesakeCount: Object.keys(save.nameOverrides ?? {}).length,
    rubbings: rubbingTotals(save.rubbings),
    n: (key: string) => save.trophy?.n?.[key] ?? 0,
  };
  const state = (trackDef: (typeof TROPHY_TRACKS)[number]): TrophyState | null => {
    let track = trackDef;
    const value = track.value(stats, ctx) || 0;
    const reached = track.steps.filter(([n]) => value >= n).length;
    if (track.retired) {
      if (!reached) return null;
      track = { ...track, steps: track.steps.slice(0, reached) };
    }
    const done = reached >= track.steps.length;
    const level = Math.min(reached, track.steps.length - 1);
    const target = stepGoal(track, level);
    return { track: track as any, value, reached, done, level, target, ratio: done ? 1 : Math.min(1, value / target) };
  };
  const rest = TROPHY_TRACKS.filter(t => t.id !== 'total').map(state).filter((x): x is TrophyState => x !== null);
  stats.total = rest.reduce((n, s) => n + s.reached, 0);
  const totalState = state(TROPHY_TRACKS.find(t => t.id === 'total')!)!;
  return [...rest, totalState];
}
