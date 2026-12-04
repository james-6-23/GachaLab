export interface Exhibit {
  week: string;
  cards: string[];
  updated: number;
}
export interface Gallery {
  target: number | null;
  changed: number;
  best: number;
  draft: Exhibit | null;
  shows: Record<string, Exhibit>;
}
export const themes = ['同一世纪，三种人生', '跨洲相逢', '时代接力'];
const DAY = 86400000;
export function weekOf(now = Date.now()) {
  const day = Math.floor((now + 8 * 3600000) / DAY);
  return new Date((day - ((day + 3) % 7)) * DAY).toISOString().slice(0, 10);
}
export const themeOf = (week: string) => ((Math.floor(Date.parse(week) / (7 * DAY)) % 3) + 3) % 3;
export const century = (year: number) => (year > 0 ? Math.ceil(year / 100) : -Math.ceil((1 - year) / 100));
export function readGallery(raw: Partial<Gallery> | undefined, keys: string[]): Gallery {
  const owned = new Set(keys);
  function read(show: Exhibit | null | undefined, complete: boolean) {
    if (
      !show ||
      !/^\d{4}-\d\d-\d\d$/.test(show.week) ||
      !Number.isFinite(Date.parse(show.week)) ||
      weekOf(Date.parse(show.week)) !== show.week ||
      !Array.isArray(show.cards)
    )
      return null;
    const cards = show.cards.filter((key) => owned.has(key)).slice(0, 3);
    if (
      new Set(cards.map((key) => key.split(':')[0])).size !== cards.length ||
      (complete && cards.length !== 3)
    )
      return null;
    return { week: show.week, cards, updated: Number(show.updated) || 0 };
  }
  const shows: Record<string, Exhibit> = {};
  for (const item of Object.values(raw?.shows ?? {})) {
    const show = read(item, true);
    if (show) shows[show.week] = show;
  }
  const draft = read(raw?.draft, false);
  const target = Number(raw?.target);
  return {
    shows,
    draft: draft?.week === weekOf() ? draft : null,
    best: Math.max(0, Math.trunc(Number(raw?.best) || 0)),
    changed: Number(raw?.changed) || 0,
    target:
      Number.isSafeInteger(target) && target > 0 && !keys.some((k) => Number(k.split(':')[0]) === target)
        ? target
        : null,
  };
}
export function mergeGallery(a: Gallery, b: Gallery): Gallery {
  const shows = { ...a.shows };
  for (const [week, show] of Object.entries(b.shows))
    if (!shows[week] || show.updated >= shows[week].updated) shows[week] = show;
  return {
    ...(a.changed > b.changed ? a : b),
    shows,
    best: Math.max(a.best, b.best),
    draft: (a.draft?.updated ?? 0) > (b.draft?.updated ?? 0) ? a.draft : b.draft,
  };
}
