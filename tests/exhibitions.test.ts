import { describe, expect, it } from 'vitest';
import { century, weekOf, readGallery, mergeGallery } from '../src/core/exhibitions';
describe('exhibition archive', () => {
  it('rolls at Beijing Monday midnight, including across years', () => {
    expect(weekOf(Date.parse('2023-12-31T15:59:59Z'))).toBe('2023-12-25');
    expect(weekOf(Date.parse('2023-12-31T16:00:00Z'))).toBe('2024-01-01');
    expect([-100, -99, 0, 1, 100, 101].map(century)).toEqual([-2, -1, -1, 1, 1, 2]);
  });
  it('keeps cancellation, best streak and rejects duplicate people', () => {
    const old = readGallery({ target: 12, changed: 1, best: 3 }, []);
    const newer = readGallery(
      {
        target: null,
        changed: 2,
        shows: { bad: { week: '2024-01-01', cards: ['1:0', '1:2', '2:0'], updated: 1 } },
      },
      ['1:0', '1:2', '2:0'],
    );
    expect(mergeGallery(old, newer)).toMatchObject({ target: null, best: 3, shows: {} });
  });
});

import { bestPackMessage, mergePackHighlight } from '../src/ui/packMessage';
import type { CardHighlight } from '../src/ui/appContext';
import { workshopSources } from '../src/core/packSources';
import { HISTORICAL_TIERS } from '../src/core/person';
import { packKind } from '../src/data/packs';
it('recommends real workshop pools for a historical figure', () => {
  const who = HISTORICAL_TIERS[3][0][1].identity;
  const offers = workshopSources(who.id);
  expect(offers.length).toBeGreaterThan(0);
  expect(offers.length).toBeLessThanOrEqual(3);
  for (const offer of offers) {
    const filter = packKind(offer.packKey).filter;
    if (filter?.countries) expect(filter.countries).toContain(who.historical!.country);
    if (filter?.from != null) expect(who.birth).toBeGreaterThanOrEqual(filter.from);
    if (filter?.to != null) expect(who.birth).toBeLessThan(filter.to);
  }
});
it('prioritizes a stronger later discovery even on a repeated card', () => {
  const events = new Map<string, CardHighlight>();
  mergePackHighlight(events, 'a', { kind: 'famous', label: 'first' });
  mergePackHighlight(events, 'a', { kind: 'rubbing', label: 'star' });
  mergePackHighlight(events, 'b', { kind: 'rubbing', label: 'later star' });
  expect(bestPackMessage(events)).toBe('star');
  mergePackHighlight(events, 'c', { kind: 'tracked', label: 'found' });
  expect(bestPackMessage(events)).toBe('found');
});
