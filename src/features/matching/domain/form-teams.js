// Hierarchical team formation: timezone clustering, leader-centric category
// clustering, capacity-aware leader assignment, semantic trim of oversized
// teams, and tiered orphan reassignment.

import { parseToUtcOffset, timezoneCompatibility } from './timezone.js';
import { createScoringEngine } from './scoring.js';
import { createCategoryMatcher } from './category-matcher.js';
import { baseDomainKeywords } from '../data/domain-keywords.js';

const defaultCategoryMatcher = createCategoryMatcher(baseDomainKeywords);

function toMember(input) {
  return {
    userId: input.userId ?? input.user_id,
    displayName: input.displayName ?? input.display_name ?? '',
    isLeader: () => (input.roleTitle ?? input.role_title) === 'Team Leader',
    profile: input.profile ?? input.profile_data ?? {},
  };
}

function toPositiveInt(value, fallback) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(1, Math.floor(number));
}

function clampUnit(value, fallback) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(1, Math.max(0, number));
}

function hasProfileData(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return false;
  if (typeof profile.timezone === 'string' && profile.timezone.trim()) return true;
  for (const itemType of ['goals', 'habits']) {
    if (Array.isArray(profile[itemType]) && profile[itemType].length > 0) return true;
  }
  if (profile.category && typeof profile.category === 'object') {
    for (const subs of Object.values(profile.category)) {
      if (Array.isArray(subs) && subs.length > 0) return true;
    }
  }
  return false;
}

function dedupeMembers(members) {
  const seen = new Set();
  const result = [];
  for (const member of members) {
    const hasId = member.userId !== undefined && member.userId !== null;
    const key = hasId ? String(member.userId) : null;
    if (key !== null) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    result.push(member);
  }
  return result;
}

function sanitizeChannelName(displayName) {
  let base = String(displayName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (base.length < 3) base = `${base || 'team'}-team`;
  base = base.slice(0, 50).replace(/-+$/g, '');
  return base.length >= 3 ? base : 'team';
}

function makeUniqueName(base, used, maxLength = Infinity) {
  const clamp = (value) => {
    if (maxLength === Infinity) return value;
    return value.slice(0, maxLength).replace(/-+$/g, '');
  };
  let candidate = clamp(base);
  let counter = 2;
  while (used.has(candidate)) {
    const suffix = maxLength === Infinity ? ` ${counter}` : `-${counter}`;
    const room = maxLength === Infinity ? base.length : Math.max(0, maxLength - suffix.length);
    candidate = `${clamp(base.slice(0, room))}${suffix}`;
    counter += 1;
  }
  used.add(candidate);
  return candidate;
}

function selectPrimaryBest(candidates) {
  let best = candidates[0];
  for (const candidate of candidates) {
    if (candidate.catScore > best.catScore
      || (candidate.catScore === best.catScore && candidate.size < best.size)
      || (candidate.catScore === best.catScore && candidate.size === best.size && candidate.tzScore > best.tzScore)) {
      best = candidate;
    }
  }
  return best;
}

function selectGeneralBest(candidates) {
  let best = candidates[0];
  for (const candidate of candidates) {
    if (candidate.tzScore > best.tzScore
      || (candidate.tzScore === best.tzScore && candidate.catScore > best.catScore)
      || (candidate.tzScore === best.tzScore && candidate.catScore === best.catScore && candidate.size < best.size)) {
      best = candidate;
    }
  }
  return best;
}

function fitToPreparedLeaders(memberPrepared, leaderPreparedList, scoring) {
  if (!leaderPreparedList || leaderPreparedList.length === 0) {
    return { tzScore: 0, catScore: 0 };
  }
  let tzTotal = 0;
  let catTotal = 0;
  for (const leader of leaderPreparedList) {
    tzTotal += timezoneCompatibility(memberPrepared.timezoneOffset, leader.timezoneOffset);
    catTotal += scoring.categoricalScore(memberPrepared.categories, leader.categories);
  }
  const count = leaderPreparedList.length;
  return { tzScore: tzTotal / count, catScore: catTotal / count };
}

function hasSemanticItems(profile) {
  if (!profile || typeof profile !== 'object') return false;
  return (Array.isArray(profile.goals) && profile.goals.length > 0)
    || (Array.isArray(profile.habits) && profile.habits.length > 0);
}

async function optimizeOversizedTeam(team, cfg, scoring, embedder) {
  const members = [...team.members];
  const size = members.length;
  const prepared = members.map((member) => scoring.prepareMemberProfile(member.profile));
  const leaders = [];
  const nonLeaders = [];
  for (let i = 0; i < size; i += 1) {
    const entry = { member: members[i], prepared: prepared[i], index: i };
    if (members[i].isLeader()) leaders.push(entry);
    else nonLeaders.push(entry);
  }

  const semanticAvailable = Boolean(embedder && typeof embedder.compare === 'function');
  const semanticMatrix = semanticAvailable
    ? Array.from({ length: size }, () => new Array(size).fill(0))
    : null;
  if (semanticMatrix && size > 1) {
    for (let i = 0; i < size; i += 1) {
      if (!hasSemanticItems(members[i].profile)) continue;
      for (let j = i + 1; j < size; j += 1) {
        if (!hasSemanticItems(members[j].profile)) continue;
        const score = await scoring.semanticCompatibility(members[i].profile, members[j].profile);
        semanticMatrix[i][j] = score;
        semanticMatrix[j][i] = score;
      }
    }
  }

  const leaderPrepared = leaders.map((leader) => leader.prepared);
  const scored = nonLeaders.map((entry) => {
    const fit = fitToPreparedLeaders(entry.prepared, leaderPrepared, scoring);
    const fitScore = 0.7 * fit.catScore + 0.3 * fit.tzScore;
    let semanticAvg = 0;
    let semanticCount = 0;
    if (semanticMatrix && hasSemanticItems(entry.member.profile)) {
      for (let j = 0; j < size; j += 1) {
        if (j === entry.index || !hasSemanticItems(members[j].profile)) continue;
        semanticAvg += semanticMatrix[entry.index][j];
        semanticCount += 1;
      }
    }
    semanticAvg = semanticCount > 0 ? semanticAvg / semanticCount : 0;
    const score = semanticMatrix ? 0.75 * fitScore + 0.25 * semanticAvg : fitScore;
    return { ...entry, score, fitScore };
  });

  scored.sort((a, b) => b.score - a.score || b.fitScore - a.fitScore || a.index - b.index);
  const slots = Math.max(0, cfg.maxTeamSize - leaders.length);
  const keptNonLeaders = scored.slice(0, slots);
  const orphans = scored.slice(slots).map((entry) => entry.member);
  return {
    team: { ...team, members: [...leaders.map((entry) => entry.member), ...keptNonLeaders.map((entry) => entry.member)] },
    orphans,
  };
}

export async function formTeams({ leaders, members, config, embedder, categoryMatcher }) {
  const catMatcher = categoryMatcher || defaultCategoryMatcher;
  const rawConfig = config || {};
  const cfg = {
    maxTeamSize: toPositiveInt(rawConfig.maxTeamSize, 12),
    minCategoryScoreThreshold: clampUnit(rawConfig.minCategoryScoreThreshold, 0.1),
    minTimezoneScoreThreshold: clampUnit(rawConfig.minTimezoneScoreThreshold, 0.55),
  };
  const scoring = createScoringEngine({ categoryMatcher: catMatcher, embedder });

  const deduped = dedupeMembers([...(leaders || []), ...(members || [])].map(toMember));
  const allMembers = [];
  const unassigned = [];
  for (const member of deduped) {
    if (hasProfileData(member.profile)) allMembers.push(member);
    else unassigned.push(member);
  }

  const preparedByMember = new Map();
  for (const member of allMembers) {
    preparedByMember.set(member, scoring.prepareMemberProfile(member.profile));
  }

  // Phase 1: timezone clustering. Unknown timezone gets its own singleton
  // bucket instead of being treated as a shared timezone.
  const tzClusters = new Map();
  let unknownCounter = 0;
  for (const member of allMembers) {
    const offset = parseToUtcOffset(member.profile && member.profile.timezone);
    const key = offset === null ? `unknown:${unknownCounter++}` : offset;
    if (!tzClusters.has(key)) tzClusters.set(key, []);
    tzClusters.get(key).push(member);
  }

  // Phase 2: leader-centric category clustering within each timezone group.
  // An inverted category/domain index gives each member only the leaders that
  // can actually share a category with them, and capacity overflows fall
  // through to the next-best leader instead of becoming an orphan.
  const teams = [];
  const categoryOrphans = [];
  const usedTeamRoles = new Set();
  const usedChannelNames = new Set();
  for (const group of tzClusters.values()) {
    const groupLeaders = group.filter((m) => m.isLeader());
    if (groupLeaders.length === 0) {
      categoryOrphans.push(...group);
      continue;
    }
    const nonLeaders = group.filter((m) => !m.isLeader());
    const leaderStates = groupLeaders.map((leader, index) => ({
      leader,
      index,
      prepared: preparedByMember.get(leader),
      members: [leader],
    }));
    const categoryIndex = new Map();
    const domainIndex = new Map();
    const addToIndex = (index, key, leaderIndex) => {
      let set = index.get(key);
      if (!set) {
        set = new Set();
        index.set(key, set);
      }
      set.add(leaderIndex);
    };
    for (const state of leaderStates) {
      for (const category of state.prepared.categories) addToIndex(categoryIndex, category, state.index);
      for (const domain of state.prepared.domains) addToIndex(domainIndex, domain, state.index);
    }

    for (const member of nonLeaders) {
      const prepared = preparedByMember.get(member);
      let candidateIndices;
      if (cfg.minCategoryScoreThreshold <= 0) {
        candidateIndices = leaderStates.map((state) => state.index);
      } else {
        const candidates = new Set();
        for (const category of prepared.categories) {
          const leaderIndexes = categoryIndex.get(category);
          if (leaderIndexes) for (const index of leaderIndexes) candidates.add(index);
        }
        for (const domain of prepared.domains) {
          const leaderIndexes = domainIndex.get(domain);
          if (leaderIndexes) for (const index of leaderIndexes) candidates.add(index);
        }
        candidateIndices = [...candidates];
      }

      let bestState = null;
      let bestScore = -1;
      for (const stateIndex of candidateIndices) {
        const state = leaderStates[stateIndex];
        if (state.members.length >= cfg.maxTeamSize) continue;
        const score = scoring.categoricalScore(prepared.categories, state.prepared.categories);
        if (score < cfg.minCategoryScoreThreshold) continue;
        if (bestState === null
          || score > bestScore
          || (score === bestScore && (state.members.length < bestState.members.length
            || (state.members.length === bestState.members.length && state.index < bestState.index)))) {
          bestState = state;
          bestScore = score;
        }
      }
      if (bestState) bestState.members.push(member);
      else categoryOrphans.push(member);
    }

    for (const state of leaderStates) {
      const displayName = String(state.leader.displayName || '').trim().replace(/\s+/g, ' ')
        || String(state.leader.userId || 'Leader');
      const teamRole = makeUniqueName(`Team ${displayName}`, usedTeamRoles);
      const channelName = makeUniqueName(sanitizeChannelName(displayName), usedChannelNames, 50);
      teams.push({
        teamRole,
        channelName,
        members: state.members,
      });
    }
  }

  // Phase 3: fit-based trim of oversized teams.
  const finalTeams = [];
  const semanticOrphans = [];
  for (const team of teams) {
    if (team.members.length > cfg.maxTeamSize) {
      const optimized = await optimizeOversizedTeam(team, cfg, scoring, embedder);
      finalTeams.push(optimized.team);
      semanticOrphans.push(...optimized.orphans);
    } else {
      finalTeams.push(team);
    }
  }

  // Phase 4: tiered, timezone-first orphan reassignment. Candidate fits are
  // computed once per orphan, then the hardest-to-place orphans are assigned
  // first to reduce order dependence.
  const teamLeaderPrepared = new Map();
  for (const team of finalTeams) {
    const leaderProfiles = team.members
      .filter((member) => member.isLeader())
      .map((member) => preparedByMember.get(member) || scoring.prepareMemberProfile(member.profile));
    teamLeaderPrepared.set(team, leaderProfiles);
  }

  const orderedOrphans = [
    ...semanticOrphans.map((member) => ({ member, priority: 0 })),
    ...categoryOrphans.map((member) => ({ member, priority: 1 })),
  ];
  const orphanPlans = orderedOrphans.map(({ member, priority }, order) => {
    const prepared = preparedByMember.get(member);
    const candidates = [];
    for (const team of finalTeams) {
      if (team.members.length >= cfg.maxTeamSize) continue;
      const leaderProfiles = teamLeaderPrepared.get(team);
      if (!leaderProfiles || leaderProfiles.length === 0) continue;
      const fit = fitToPreparedLeaders(prepared, leaderProfiles, scoring);
      const eligible = fit.tzScore >= cfg.minTimezoneScoreThreshold
        || fit.catScore >= cfg.minCategoryScoreThreshold;
      if (!eligible) continue;
      candidates.push({ team, size: team.members.length, tzScore: fit.tzScore, catScore: fit.catScore });
    }
    return { member, priority, order, candidates };
  });
  orphanPlans.sort((a, b) => a.candidates.length - b.candidates.length
    || a.priority - b.priority
    || a.order - b.order);

  for (const plan of orphanPlans) {
    const available = plan.candidates.filter((candidate) => candidate.team.members.length < cfg.maxTeamSize);
    if (available.length === 0) {
      unassigned.push(plan.member);
      continue;
    }
    for (const candidate of available) candidate.size = candidate.team.members.length;
    const primary = available.filter((candidate) => candidate.tzScore >= cfg.minTimezoneScoreThreshold);
    const best = primary.length > 0 ? selectPrimaryBest(primary) : selectGeneralBest(available);
    best.team.members.push(plan.member);
  }

  return { teams: finalTeams, unassigned };
}

export async function findBestTeams({ memberProfile, teams, categoryMatcher, maxTeamSize = 12 }) {
  const catMatcher = categoryMatcher || defaultCategoryMatcher;
  const scoring = createScoringEngine({ categoryMatcher: catMatcher, embedder: null });
  const profileData = memberProfile && memberProfile.profile ? memberProfile.profile : memberProfile || {};
  const seeker = scoring.prepareMemberProfile(profileData);
  const candidates = [];
  for (const team of teams || []) {
    const members = team.members || [];
    if (members.length >= maxTeamSize) continue;
    // Whole-team scoring: every member's profile counts, leaderless teams
    // included. Members without a parsed profile are omitted from the
    // summary; teams with nobody scored are skipped.
    const profiles = members.map((member) => member.profile ?? member.profile_data ?? {});
    const summary = scoring.summarizeTeam(profiles);
    if (summary.profileCount === 0) continue;
    const fit = scoring.teamFit(seeker, summary);
    candidates.push({ teamName: team.teamRole, size: members.length, tzScore: fit.tzScore, catScore: fit.catScore });
  }
  candidates.sort((a, b) => {
    if (b.tzScore !== a.tzScore) return b.tzScore - a.tzScore;
    if (b.catScore !== a.catScore) return b.catScore - a.catScore;
    return a.size - b.size;
  });
  return candidates.map((c) => ({
    team_name: c.teamName,
    score: `TZ: ${c.tzScore.toFixed(2)}, Cat: ${c.catScore.toFixed(2)}`,
  }));
}
