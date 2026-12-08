import type { GameCard } from '@starport/contracts';

const tagCollator = new Intl.Collator('zh-CN');
const normalizeText = (text: string) => text.normalize('NFKC').toLowerCase();

export function catalogTags(games: readonly GameCard[]): string[] {
  const tags = new Set(games.flatMap(game => game.tags).filter(tag => tag.trim() !== ''));
  return [...tags].sort(tagCollator.compare);
}

export function filterCatalog(games: readonly GameCard[], query: string, activeTag: string): readonly GameCard[] {
  const terms = normalizeText(query).match(/\S+/gu) ?? [];
  if (!terms.length && !activeTag) return games;

  return games.filter(game => {
    if (activeTag && !game.tags.includes(activeTag)) return false;
    if (!terms.length) return true;
    const fields = [game.title, game.summary, game.author, ...game.tags].map(normalizeText);
    return terms.every(term => fields.some(field => field.includes(term)));
  });
}
