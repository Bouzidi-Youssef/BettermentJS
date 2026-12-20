// Form new teams from unregistered (roster) members using the matching domain.

import { formTeams, findBestTeams } from '../../matching/index.js';
import { TeamMember } from '../domain/team-member.js';

function normalizeMatchingMember(input) {
  return {
    userId: input.userId ?? input.user_id,
    roleTitle: input.roleTitle ?? input.role_title ?? 'Team Member',
    displayName: input.displayName ?? input.display_name ?? '',
    username: input.username ?? '',
    profile: input.profile ?? input.profile_data ?? {},
  };
}

export async function formNewTeams({ guildId, deps }) {
  const { rosterRepository, embedder, limits, scoring } = deps;
  const doc = await rosterRepository.get(guildId);
  const entries = Object.values(doc.members || {});
  const leaders = [];
  const members = [];
  for (const entry of entries) {
    const normalized = {
      userId: String(entry.userId),
      username: entry.username || '',
      displayName: entry.displayName || entry.username || String(entry.userId),
      roleTitle: entry.kind === 'leader' ? 'Team Leader' : (entry.roleTitle || 'Team Member'),
      profile: entry.profile || {},
    };
    if (normalized.roleTitle === 'Team Leader') leaders.push(normalized);
    else members.push(normalized);
  }
  if (leaders.length === 0 && members.length === 0) {
    return { teams: [], unassigned: [] };
  }
  const result = await formTeams({
    leaders,
    members,
    config: {
      maxTeamSize: limits?.maxTeamSize ?? 12,
      minCategoryScoreThreshold: scoring?.minCategoryScoreThreshold ?? 0.1,
      minTimezoneScoreThreshold: scoring?.minTimezoneScoreThreshold ?? 0.55,
    },
    embedder: embedder || null,
  });
  const teams = result.teams.map((team) => ({
    proposedName: team.teamRole,
    channelName: team.channelName,
    members: team.members.map((m) => ({
      userId: String(m.userId),
      username: m.username || '',
      displayName: m.displayName || '',
      roleTitle: typeof m.isLeader === 'function' && m.isLeader() ? 'Team Leader' : (m.roleTitle || 'Team Member'),
      profile: m.profile || {},
    })),
  }));
  return { teams, unassigned: (result.unassigned || []).map((m) => String(m.userId)) };
}

export async function findBestTeamsForMember({ guildId, userId, deps }) {
  const { rosterRepository, teamRepository } = deps;
  const record = await rosterRepository.findMember(guildId, userId);
  if (!record) return null;
  const teams = await teamRepository.find(guildId);
  const adapted = (teams || []).map((team) => ({
    teamRole: `Team ${team.teamNumber}`,
    teamId: team.teamId,
    teamNumber: team.teamNumber,
    members: Object.values(team.members || {}).map((m) => ({
      ...m,
      isLeader: () => m.roleTitle === 'Team Leader',
    })),
  }));
  const recommendations = await findBestTeams({ memberProfile: record.profile || {}, teams: adapted });
  const byName = new Map(adapted.map((t) => [t.teamRole, t]));
  return recommendations
    .map((rec) => {
      const team = byName.get(rec.team_name);
      return team ? { teamId: team.teamId, teamNumber: team.teamNumber, teamName: rec.team_name, score: rec.score } : null;
    })
    .filter(Boolean);
}

export function serializeTeamMember(record, userId) {
  return new TeamMember({
    userId: String(userId),
    username: record.username || '',
    displayName: record.displayName || record.username || String(userId),
    roleTitle: record.roleTitle || (record.kind === 'leader' ? 'Team Leader' : 'Team Member'),
    profile: record.profile || {},
  }).toDict();
}
