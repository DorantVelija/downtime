function levenshtein(a: string, b: string): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[a.length][b.length];
}

/** Finds the closest name match by edit distance, normalized by length so short and long
 * names use a comparable threshold. Returns null when nothing is close enough to trust. */
export function closestNameMatch<T extends { display_name: string }>(spokenName: string, candidates: T[]): T | null {
  const spoken = spokenName.trim().toLowerCase();
  if (!spoken) return null;

  const exact = candidates.find((c) => c.display_name.toLowerCase() === spoken);
  if (exact) return exact;

  const startsWith = candidates.find((c) => c.display_name.toLowerCase().startsWith(spoken) || spoken.startsWith(c.display_name.toLowerCase()));
  if (startsWith) return startsWith;

  let best: { candidate: T; distance: number } | null = null;
  for (const c of candidates) {
    const name = c.display_name.toLowerCase();
    const distance = levenshtein(spoken, name);
    const threshold = Math.max(1, Math.floor(Math.max(spoken.length, name.length) * 0.34));
    if (distance <= threshold && (!best || distance < best.distance)) {
      best = { candidate: c, distance };
    }
  }
  return best?.candidate ?? null;
}
