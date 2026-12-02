import { TOTAL, TOTAL_BIG, clamp, inverseRankMultiplier } from '@/core/rng';
import { ABILITIES, ATTRIBUTES, RARITIES, TRAITS } from '@/data/abilities';
import { BIRTH_PERIODS } from '@/data/world';
import { ATTRIBUTE_QUANTILES, N_SCORE_X } from '@/data/reserves';

export const SCORE_A = 3415230401.7532887;
export const SCORE_Q = 0.632747328071192;
export const SCORE_B = SCORE_A * SCORE_Q;
export const TIER_X = [Infinity, SCORE_A, SCORE_A * SCORE_Q ** 2, SCORE_A * SCORE_Q ** 4, SCORE_A * SCORE_Q ** 6];
export const CARD_SCORE_THRESHOLDS = [0, 100, 120, 140, 160];

export const GOMPERTZ_B=.1,GOMPERTZ_MODE_SHIFT=5.5;
export function gompertzAge(mean,u){
  const c=Math.exp(-GOMPERTZ_B*(mean+GOMPERTZ_MODE_SHIFT));
  return Math.log(Math.exp(15*GOMPERTZ_B)-Math.log(u)/c)/GOMPERTZ_B;
}
export function gompertzSurvival(years,mean){
  if(years<=15)return 1;
  const c=Math.exp(-GOMPERTZ_B*(mean+GOMPERTZ_MODE_SHIFT));
  return Math.exp(-c*(Math.exp(GOMPERTZ_B*years)-Math.exp(15*GOMPERTZ_B)));
}

export const UNIFORM_12_COEFFICIENTS=[1,-12,66,-220,495,-792,924];
export function uniformSumCdf(x){
  if(x<=0)return 0;
  if(x>=12)return 1;
  if(x>6)return 1-uniformSumCdf(12-x);
  let sum=0;
  for(let k=0;k<=Math.floor(x);k++)sum+=UNIFORM_12_COEFFICIENTS[k]*(x-k)**12;
  return clamp(sum/479001600,0,1);
}
export function lifespanSurvival(months){
  if(months<1)return 1;
  if(months>=122*12)return 0;
  const underFive=1-Math.sqrt(Math.min(1,months/59));
  const youth=(clamp((months-59)/120,0,1));
  const young=1-(Math.sqrt(.64+.8*youth)-.8)/.4;
  const years=(months+.5)/12;
  let last=0,survival=0;
  for(const {epoch,last:end} of BIRTH_PERIODS as Array<{epoch: number[]; last: number}>){
    const [start,,,,,infantRate,youngRate,mean]=epoch;
    const spread=start>=1951?13:16;
    const adult=months<180?1:.491*gompertzSurvival(years,mean+1.8)+.509*gompertzSurvival(years,mean-1.8);
    survival+=(end-last)/TOTAL*(infantRate*underFive+youngRate*young+(1-infantRate-youngRate)*adult);
    last=end;
  }
  return clamp(survival,0,1);
}

const lifeRankCache = new Map<number, number>();
export function lifeRank(months: number): number {
  if (!lifeRankCache.has(months)) lifeRankCache.set(months, 1 + lifespanSurvival(months) * TOTAL);
  return lifeRankCache.get(months)!;
}

export function cardX(attributes,tags,life,historical=false){
  let sum=0,count=0;
  for(const item of attributes){sum+=Math.log(item.scoreRank??item.rank);count++;}
  if(!historical&&life!==null&&life!==undefined){sum+=Math.log(lifeRank(life));count++;} // famous people: lifespan left out
  for(const tag of tags)if(tag.tier>=1){sum+=Math.log(tag.rank);count++;}
  return Math.exp(sum/count);
}

export function scoreForX(x){
  // 10 points per order of magnitude above the R line, like the attributes: each rarity spans 20.
  if(x<=SCORE_A)return Math.floor(100+10*Math.log(x/SCORE_A)/Math.log(SCORE_Q)+1e-9);
  let score=0;
  while(score<98&&score<N_SCORE_X.length&&x<N_SCORE_X[score])score++;
  return score;
}
export const tierForX=x=>TIER_X.findLastIndex(limit=>x<=limit);
export function cardScore(attributes,tags,life){return scoreForX(cardX(attributes,tags,life));}
export const cardTier=score=>CARD_SCORE_THRESHOLDS.findLastIndex(threshold=>score>=threshold);
// Whole-year lifetime bands, separate from the rank of an attribute or ability.
export function lifespanTier(months){
  if(months===null)return 0;
  return [94,115,120,122].filter(years=>months>=years*12).length;
}

export const naturalRankAt = (attribute: { multiplier: bigint; offset: bigint }, index: bigint): number =>
  Number((attribute.multiplier * index + attribute.offset) % TOTAL_BIG) + 1;

export const GIFT_MULT = 2654435761n;
export const GIFT_OFFSET = 7919n;
export const GIFT_BLOCKS: Array<[number, number, number]> = [
  [4, 0, 2000],
  [3, 2000, 300000],
  [2, 302000, 20000000],
  [1, 20302000, 200000000],
  [4, 220302000, 1892],
];
export const GIFT_INVERSE = inverseRankMultiplier(GIFT_MULT);
export const giftId = (slot: number): number =>
  Number((((BigInt(slot) - GIFT_OFFSET + TOTAL_BIG) % TOTAL_BIG) * GIFT_INVERSE) % TOTAL_BIG) + 1;

export function giftSlotAt(tier: number, u: number): number {
  const blocks = GIFT_BLOCKS.filter(([t]) => t === tier);
  const total = blocks.reduce((s, b) => s + b[2], 0);
  let k = Math.floor(u * total);
  for (const [, first, count] of blocks) {
    if (k < count) return first + k;
    k -= count;
  }
  return blocks[0][1];
}

export const giftSlot = (index: bigint): number =>
  Number((GIFT_MULT * index + GIFT_OFFSET) % TOTAL_BIG);

export function giftTierOf(index: bigint): number {
  const k = giftSlot(index);
  for (const [tier, first, count] of GIFT_BLOCKS) {
    if (k >= first && k < first + count) return tier;
  }
  return 0;
}

export function scoreForRank(rank: number): number {
  const cutoff = RARITIES[1].threshold;
  if (rank >= cutoff) return Math.floor((TOTAL - rank) / cutoff);
  return Math.floor(99 + 10 * Math.log10(cutoff / rank) + 1e-10);
}

export const percentileOfRank = (rank: number): number => ((TOTAL - rank) * 100) / TOTAL;
export const rankForPercentile = (pct: number): number => clamp(Math.round(TOTAL * (1 - pct / 100)), 1, TOTAL);
export const tierForRank = (rank: number): number => RARITIES.findLastIndex(rarity => rank <= rarity.threshold);

export function rankForScore(score: number): number {
  if (score < 99) return rankForPercentile(score + 0.25);
  return Math.max(1, Math.floor(RARITIES[1].threshold * 10 ** ((99 - score) / 10)));
}

export function attributePercentile(axis,score){
  const quantiles=ATTRIBUTE_QUANTILES[axis];
  if(!quantiles.length)return clamp(score,0,98.9);
  let low=0,high=quantiles.length-1;
  if(score<=quantiles[low])return 0;
  if(score>=quantiles[high])return 100;
  while(high-low>1){
    const middle=(low+high)>>1;
    if(quantiles[middle]<=score)low=middle;
    else high=middle;
  }
  const start=quantiles[low],end=quantiles[high];
  return 100*(low+(score-start)/Math.max(.000001,end-start))/(quantiles.length-1);
}

export const exceededPercent = (rank: number): string => (((TOTAL - rank) * 100) / TOTAL).toFixed(2);

export const RANK_SOURCES = (ABILITIES as Array<{ offset: bigint; multiplier: bigint }>)
  .concat(ATTRIBUTES)
  .map(entry => ({
    offset: entry.offset,
    inverse: inverseRankMultiplier(entry.multiplier),
  }));
export const INNATE_RANK_SOURCES = RANK_SOURCES.slice(0, TRAITS.length);
