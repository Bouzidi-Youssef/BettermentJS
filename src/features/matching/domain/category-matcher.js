// Category matching over the base domain keyword table.

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createCategoryMatcher(baseDomainKeywords) {
  const keywordMap = new Map(); // keyword (lower) -> Set<category>
  const specificityScores = new Map();
  const counts = new Map();

  for (const [domain, subCategories] of Object.entries(baseDomainKeywords || {})) {
    for (const [subCategory, keywords] of Object.entries(subCategories || {})) {
      const category = `${domain}:${subCategory}`;
      for (const keyword of keywords || []) {
        const key = keyword.toLowerCase();
        if (!keywordMap.has(key)) keywordMap.set(key, new Set());
        keywordMap.get(key).add(category);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
  }
  for (const [keyword, count] of counts) {
    specificityScores.set(keyword, 1 / count);
  }

  return {
    getScoredCategories(text) {
      if (!text || typeof text !== 'string') return new Map();
      const lower = text.toLowerCase();
      const matchedKeywords = new Set();
      for (const keyword of keywordMap.keys()) {
        if (new RegExp(`\\b${escapeRegex(keyword)}\\b`).test(lower)) matchedKeywords.add(keyword);
      }
      const scores = new Map();
      for (const keyword of matchedKeywords) {
        const specificity = specificityScores.get(keyword) || 0;
        for (const category of keywordMap.get(keyword) || []) {
          scores.set(category, (scores.get(category) || 0) + specificity);
        }
      }
      return scores;
    },
    getTopCategories(text, n = 2) {
      const scores = this.getScoredCategories(text);
      if (scores.size === 0) return [];
      const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1]);
      return sorted.slice(0, n);
    },
  };
}
