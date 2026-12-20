// Scoring engine: member categories, categorical score, similarity bonuses,
// semantic compatibility (embeddings port) and member/team fit.

import { parseToUtcOffset, timezoneCompatibility } from './timezone.js';

function mean(values) {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function intersectionSize(setA, setB) {
  let count = 0;
  for (const value of setA) if (setB.has(value)) count += 1;
  return count;
}

export function createScoringEngine({ tz, categoryMatcher, embedder, thresholds }) {
  const t = thresholds || {
    perfectMatchThreshold: 0.95,
    perfectMatchBonus: 0.25,
    midMatchThresholdLow: 0.4,
    midMatchThresholdHigh: 0.6,
    midMatchBonusIncrement: 0.01,
    midMatchBonusCap: 0.05,
  };

  function memberCategories(profileData) {
    if (profileData && typeof profileData === 'object' && profileData.category && typeof profileData.category === 'object') {
      const categorySet = new Set();
      let has = false;
      for (const [domain, subs] of Object.entries(profileData.category)) {
        for (const sub of subs || []) {
          categorySet.add(`${domain}:${sub}`);
          has = true;
        }
      }
      if (has) return categorySet;
    }
    // Fallback: scan goals then habits.
    const fallback = new Set();
    if (!profileData || typeof profileData !== 'object') return fallback;
    for (const itemType of ['goals', 'habits']) {
      for (const item of profileData[itemType] || []) {
        for (const [category] of categoryMatcher.getTopCategories(item, 2)) {
          fallback.add(category);
        }
      }
    }
    return fallback;
  }

  function categoricalScore(categories1, categories2) {
    if (!categories1 || !categories2 || categories1.size === 0 || categories2.size === 0) return 0;
    const domains1 = new Set();
    for (const category of categories1) domains1.add(category.split(':')[0]);
    const domains2 = new Set();
    for (const category of categories2) domains2.add(category.split(':')[0]);
    const sharedSub = intersectionSize(categories1, categories2) / Math.min(categories1.size, categories2.size);
    const sharedDomain = intersectionSize(domains1, domains2) / Math.min(domains1.size, domains2.size);
    return 0.6 * sharedSub + 0.4 * sharedDomain;
  }

  function applySimilarityBonuses(matrix) {
    if (!matrix || matrix.length === 0 || matrix[0].length === 0) return 0;
    let sum = 0;
    let count = 0;
    let perfectMatches = 0;
    let midMatches = 0;
    for (const row of matrix) {
      for (const value of row) {
        sum += value;
        count += 1;
        if (value >= t.perfectMatchThreshold) {
          perfectMatches += 1;
        } else if (value >= t.midMatchThresholdLow && value < t.midMatchThresholdHigh) {
          midMatches += 1;
        }
      }
    }
    const baseSimilarity = sum / count;
    let bonus = perfectMatches * t.perfectMatchBonus;
    bonus += Math.min(t.midMatchBonusCap, midMatches * t.midMatchBonusIncrement);
    return Math.min(1, baseSimilarity + bonus);
  }

  async function semanticCompatibility(profile1, profile2) {
    if (!profile1 || !profile2) return 0;
    const scores = [];
    const weights = [];
    for (const itemType of ['goals', 'habits']) {
      const list1 = profile1[itemType] || [];
      const list2 = profile2[itemType] || [];
      if (list1.length > 0 && list2.length > 0) {
        if (!embedder || typeof embedder.compare !== 'function') return 0;
        const matrix = await embedder.compare(list1, list2);
        scores.push(applySimilarityBonuses(matrix));
        weights.push(1);
      }
    }
    if (scores.length === 0) return 0;
    return mean(scores.map((score, index) => score * weights[index]));
  }

  async function seekerTeamFit(memberProfile, teamLeaderProfiles) {
    if (!teamLeaderProfiles || teamLeaderProfiles.length === 0) {
      return { tzScore: 0, catScore: 0 };
    }
    const memberTz = parseToUtcOffset(memberProfile && memberProfile.timezone);
    const memberCats = memberCategories(memberProfile);
    const tzScores = [];
    const catScores = [];
    for (const leaderProfile of teamLeaderProfiles) {
      const leaderTz = parseToUtcOffset(leaderProfile && leaderProfile.timezone);
      tzScores.push(timezoneCompatibility(memberTz, leaderTz));
      catScores.push(categoricalScore(memberCats, memberCategories(leaderProfile)));
    }
    return { tzScore: mean(tzScores), catScore: mean(catScores) };
  }

  function hasScorableProfile(profile) {
    return Boolean(profile) && typeof profile === 'object' && !Array.isArray(profile)
      && Object.keys(profile).length > 0;
  }

  // Seeker-side values are reusable across every team in one search, so they
  // are parsed/categorized once rather than once per team.
  function prepareMemberProfile(memberProfile) {
    const categories = memberCategories(memberProfile);
    const domains = new Set();
    for (const category of categories) domains.add(category.split(':')[0]);
    return {
      timezoneOffset: parseToUtcOffset(memberProfile && memberProfile.timezone),
      categories,
      domains,
    };
  }

  // Compact team-wide summary built in one pass over a team's members.
  // Built on demand from the team documents loaded for a search: no stored
  // denormalized field and no write-path invalidation to get wrong.
  function summarizeTeam(profiles = []) {
    const timezoneOffsetCounts = new Map();
    const categoryCounts = new Map();
    const domainCounts = new Map();
    let profileCount = 0;
    for (const profile of profiles) {
      if (!hasScorableProfile(profile)) continue;
      profileCount += 1;
      const offset = parseToUtcOffset(profile.timezone);
      if (offset !== null) {
        timezoneOffsetCounts.set(offset, (timezoneOffsetCounts.get(offset) || 0) + 1);
      }
      const categories = memberCategories(profile);
      if (categories.size === 0) continue;
      const domains = new Set();
      for (const category of categories) {
        categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
        domains.add(category.split(':')[0]);
      }
      for (const domain of domains) {
        domainCounts.set(domain, (domainCounts.get(domain) || 0) + 1);
      }
    }
    return { profileCount, timezoneOffsetCounts, categoryCounts, domainCounts };
  }

  // Whole-team fit: every scorable member contributes equally. Timezone is
  // the mean compatibility with the team's offset distribution. Categories
  // are the team's average coverage of the seeker's categories/domains
  // (0.6/0.4), which needs only the summary maps, not a member loop.
  function teamFit(memberProfileOrPrepared, teamSummary) {
    if (!teamSummary || teamSummary.profileCount === 0) return { tzScore: 0, catScore: 0 };
    const member = memberProfileOrPrepared && memberProfileOrPrepared.categories instanceof Set
      ? memberProfileOrPrepared
      : prepareMemberProfile(memberProfileOrPrepared);
    let tzSum = 0;
    if (member.timezoneOffset !== null && member.timezoneOffset !== undefined) {
      for (const [offset, count] of teamSummary.timezoneOffsetCounts) {
        tzSum += count * timezoneCompatibility(member.timezoneOffset, offset);
      }
    }
    const tzScore = tzSum / teamSummary.profileCount;

    let sharedSub = 0;
    if (member.categories.size > 0) {
      for (const category of member.categories) {
        sharedSub += teamSummary.categoryCounts.get(category) || 0;
      }
      sharedSub /= teamSummary.profileCount * member.categories.size;
    }
    let sharedDomain = 0;
    if (member.domains.size > 0) {
      for (const domain of member.domains) {
        sharedDomain += teamSummary.domainCounts.get(domain) || 0;
      }
      sharedDomain /= teamSummary.profileCount * member.domains.size;
    }
    const catScore = 0.6 * sharedSub + 0.4 * sharedDomain;
    return { tzScore, catScore };
  }

  return {
    memberCategories,
    categoricalScore,
    applySimilarityBonuses,
    semanticCompatibility,
    seekerTeamFit,
    prepareMemberProfile,
    summarizeTeam,
    teamFit,
  };
}
