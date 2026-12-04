import type { CardHighlight } from './appContext';

const priorities: CardHighlight['kind'][] = ['tracked', 'rubbing', 'milestone', 'famous'];

export function mergePackHighlight(
  highlights: Map<string, CardHighlight>,
  key: string,
  event: CardHighlight,
) {
  const previous = highlights.get(key);
  const rank = priorities.indexOf(event.kind);
  if (
    !previous ||
    (rank >= 0 && (priorities.indexOf(previous.kind) < 0 || rank < priorities.indexOf(previous.kind)))
  ) {
    highlights.delete(key);
    highlights.set(key, event);
  }
}
export function bestPackMessage(highlights: Map<string, CardHighlight>): string {
  const events = [...highlights.values()];
  for (const kind of priorities) {
    const found = events.find((event) => event.kind === kind);
    if (found) return found.label;
  }
  return '';
}
