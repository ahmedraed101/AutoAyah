/** Phrase breaks with word `w` toggled. Word 0 always starts a phrase and is left alone. */
export function toggleBreak(breaks: number[], w: number, wordCount: number): number[] {
  if (w < 1 || w >= wordCount) return [...breaks];
  return breaks.includes(w) ? breaks.filter((b) => b !== w) : [...breaks, w].sort((a, b) => a - b);
}

/**
 * Moves the break nearest to translation word `w` onto `w`, so a phrase starts there. `index` is the moved break.
 * Null when there are no breaks, or the move would empty a phrase or break the order.
 */
export function moveTranslationBreak(
  breaks: number[],
  w: number,
  translationWords: number,
): { breaks: number[]; index: number } | null {
  if (!breaks.length || w < 1 || w >= translationWords) return null;
  let index = 0;
  for (let i = 1; i < breaks.length; i++) {
    if (Math.abs(breaks[i]! - w) < Math.abs(breaks[index]! - w)) index = i;
  }
  const prev = index > 0 ? breaks[index - 1]! : 0;
  const next = index < breaks.length - 1 ? breaks[index + 1]! : translationWords;
  if (w <= prev || w >= next) return null;
  const moved = [...breaks];
  moved[index] = w;
  return { breaks: moved, index };
}
