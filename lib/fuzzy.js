/**
 * Lightweight fuzzy search scoring for bookmarks.
 *
 * Score semantics (lower = better match):
 *   0          – exact match
 *   < 1        – prefix match
 *   1 – 2      – strong substring / consecutive match
 *   > 2        – scattered character match
 *   Infinity   – no match
 */

/**
 * Compute a fuzzy match score for `query` against `text`.
 * Returns { score: number, indices: number[] } or null if no match.
 */
function fuzzyScore(query, text) {
  const q = query.toLowerCase();
  const t = text.toLowerCase();

  if (q.length === 0) return { score: 0, indices: [] };
  if (q.length > t.length) return null;

  // Exact match
  if (t === q) return { score: 0, indices: [...Array(t.length).keys()] };

  // Prefix match
  if (t.startsWith(q)) {
    return { score: 0.5, indices: [...Array(q.length).keys()] };
  }

  // Substring match
  const subIdx = t.indexOf(q);
  if (subIdx !== -1) {
    const indices = [];
    for (let i = 0; i < q.length; i++) indices.push(subIdx + i);
    return { score: 1.0 + subIdx * 0.01, indices };
  }

  // Fuzzy character-by-character match
  let qi = 0;
  let consecutiveBonus = 0;
  let totalGap = 0;
  let lastMatchIdx = -1;
  const indices = [];

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      indices.push(ti);
      if (lastMatchIdx !== -1) {
        const gap = ti - lastMatchIdx - 1;
        if (gap === 0) {
          consecutiveBonus += 1;
        } else {
          totalGap += gap;
        }
      }
      lastMatchIdx = ti;
      qi++;
    }
  }

  if (qi < q.length) return null; // not all chars matched

  // Score: penalise gaps, reward consecutive runs, penalise long targets
  const score =
    2.0 +
    totalGap * 0.3 -
    consecutiveBonus * 0.4 +
    (t.length - q.length) * 0.05;

  return { score: Math.max(0.01, score), indices };
}

/**
 * Score a multi-word query against text.
 * Splits query into words and matches each independently (order-insensitive).
 * All words must match. Combined score is the sum of individual word scores.
 * Returns { score, indices } or null.
 */
function fuzzyScoreMultiWord(query, text) {
  const words = query.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return fuzzyScore(query, text);

  let totalScore = 0;
  const allIndices = new Set();

  for (const word of words) {
    const match = fuzzyScore(word, text);
    if (!match) return null; // every word must match
    totalScore += match.score;
    for (const idx of match.indices) allIndices.add(idx);
  }

  return { score: totalScore / words.length, indices: [...allIndices].sort((a, b) => a - b) };
}

/**
 * Match a multi-word query across multiple fields (title, folder, url).
 * Each word can match in any field; all words must match somewhere.
 * Returns { score, titleIndices, urlIndices, folderIndices } or null.
 */
function crossFieldMatch(query, title, url, folderPath) {
  const words = query.split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;

  let totalScore = 0;
  const titleIdx = new Set();
  const urlIdx = new Set();
  const folderIdx = new Set();

  for (const word of words) {
    // Try each field, pick best match for this word
    const tMatch = fuzzyScore(word, title);
    const uMatch = fuzzyScore(word, url);
    const fMatch = folderPath ? fuzzyScore(word, folderPath) : null;

    let best = null;
    let bestField = null;
    let bestScore = Infinity;

    if (tMatch && tMatch.score < bestScore) { best = tMatch; bestField = 'title'; bestScore = tMatch.score; }
    if (uMatch && uMatch.score < bestScore) { best = uMatch; bestField = 'url'; bestScore = uMatch.score; }
    if (fMatch && (fMatch.score + 0.3) < bestScore) { best = fMatch; bestField = 'folder'; bestScore = fMatch.score + 0.3; }

    if (!best) return null; // word didn't match anywhere

    totalScore += bestScore;
    const targetSet = bestField === 'title' ? titleIdx : bestField === 'url' ? urlIdx : folderIdx;
    for (const idx of best.indices) targetSet.add(idx);
  }

  return {
    score: totalScore / words.length,
    titleIndices: [...titleIdx].sort((a, b) => a - b),
    urlIndices: [...urlIdx].sort((a, b) => a - b),
    folderIndices: [...folderIdx].sort((a, b) => a - b),
  };
}

/**
 * Search `bookmarks` with `query`.
 * Each bookmark must have { id, title, url, parentTitle?, folderPath? }.
 * `usageCounts` is an optional { [url]: count } map for frecency boosting.
 * Returns top `limit` results sorted best-first: { bookmark, score, titleIndices, urlIndices, folderIndices }.
 */
function fuzzySearch(bookmarks, query, limit = 20, usageCounts = {}) {
  if (!query || query.trim().length === 0) {
    return bookmarks.slice(0, limit).map((b) => ({
      bookmark: b,
      score: 0,
      titleIndices: [],
      urlIndices: [],
      folderIndices: [],
    }));
  }

  const results = [];

  for (const bm of bookmarks) {
    const title = bm.title || '';
    const url = bm.url || '';
    const folder = bm.folderPath || '';

    // Try single-field matches first (faster, better scores for single-field hits)
    const titleMatch = fuzzyScoreMultiWord(query, title);
    const urlMatch = fuzzyScoreMultiWord(query, url);
    const folderMatch = folder ? fuzzyScoreMultiWord(query, folder) : null;

    let bestScore = Infinity;
    let titleIndices = [];
    let urlIndices = [];
    let folderIndices = [];

    if (titleMatch) {
      bestScore = titleMatch.score;
      titleIndices = titleMatch.indices;
    }
    if (urlMatch && urlMatch.score < bestScore) {
      bestScore = urlMatch.score;
      titleIndices = [];
      urlIndices = urlMatch.indices;
    }
    if (folderMatch && (folderMatch.score + 0.5) < bestScore) {
      bestScore = folderMatch.score + 0.5;
      titleIndices = [];
      urlIndices = [];
      folderIndices = folderMatch.indices;
    }

    // Cross-field match: words can span title + folder + url
    const cross = crossFieldMatch(query, title, url, folder);
    if (cross && (cross.score + 0.2) < bestScore) {
      bestScore = cross.score + 0.2; // small penalty vs single-field
      titleIndices = cross.titleIndices;
      urlIndices = cross.urlIndices;
      folderIndices = cross.folderIndices;
    }

    if (bestScore < Infinity) {
      // Frecency boost: reduce score for frequently used bookmarks
      const count = usageCounts[bm.url] || 0;
      if (count > 0) {
        bestScore *= 1 / (1 + Math.log2(count + 1));
      }
      results.push({ bookmark: bm, score: bestScore, titleIndices, urlIndices, folderIndices });
    }
  }

  results.sort((a, b) => a.score - b.score);
  return results.slice(0, limit);
}

// Export for use in different contexts
if (typeof globalThis !== 'undefined') {
  globalThis.fuzzySearch = fuzzySearch;
  globalThis.fuzzyScore = fuzzyScore;
  globalThis.fuzzyScoreMultiWord = fuzzyScoreMultiWord;
  globalThis.crossFieldMatch = crossFieldMatch;
}
