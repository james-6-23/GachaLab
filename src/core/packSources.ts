import { CHRONICLE_WORKSHOP } from './gameplay';
import { famousPackPool, filterAccepts } from './gacha';
import { HISTORICAL_TIERS, identityOf } from './person';
import { packKind } from '@/data/packs';
export function workshopSources(id: number) {
  const who = identityOf(id);
  if (!who.historical) return [];
  return CHRONICLE_WORKSHOP.filter((item) => {
    const kind = packKind(item.packKey);
    if (kind.famous)
      return famousPackPool([...kind.famous.regularTiers, 4], kind.groups).some(
        (e) => e.identity.id === who.id,
      );
    const f = kind.filter;
    if (!f || f.test || f.age) return false;
    const fits = f.countries ? f.countries.includes(who.historical!.country) : filterAccepts(f, who);
    return (
      fits &&
      [3, 4].some((t) => kind.weights?.[t] && HISTORICAL_TIERS[t].some(([, e]) => e.identity.id === who.id))
    );
  }).slice(0, 3);
}
