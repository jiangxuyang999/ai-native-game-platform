// In-view chapter cards, not another screen or a persisted tutorial milestone.
export function chapterBriefing(details: HTMLDetailsElement, summary: HTMLElement) {
  function reset() { details.dataset.reading = 'intro'; details.open = true; }
  function advance() {
    if (details.dataset.reading === 'intro') {
      details.open = false;
      details.dataset.reading = 'reference';
    }
  }
  summary.addEventListener('click', () => { details.dataset.reading = 'reference'; });
  reset();
  return { reset, advance };
}

export function briefingExcerpt(opening: string) {
  const limit = 68, characters = Array.from(opening);
  if (characters.length <= limit) return opening;
  const excerpt = characters.slice(0, limit).join('');
  const end = Math.max(excerpt.lastIndexOf('。'), excerpt.lastIndexOf('！'), excerpt.lastIndexOf('？'));
  return end >= 0 ? excerpt.slice(0, end + 1) : excerpt.trimEnd() + '…';
}
