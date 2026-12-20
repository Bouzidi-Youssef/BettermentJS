// Add members to an existing team use case.

import { ValidationError, NotFoundError } from '../../../shared/errors.js';
import { TeamMember } from '../domain/team-member.js';
import { classifyMembers } from './member-filters.js';

function serializeMembers(members) {
  const out = {};
  for (const [userId, member] of Object.entries(members)) {
    out[userId] = typeof member.toDict === 'function' ? member.toDict() : member;
  }
  return out;
}

export async function addMembersToTeam({ guildId, teamNumber, memberIds, deps }) {
  const { teamRepository, settingsRepository, memberLookup, rosterRepository = null } = deps;
  const team = await teamRepository.findByNumber(guildId, teamNumber);
  if (!team) {
    throw new NotFoundError(`Team 'Team ${teamNumber}' not found.`);
  }
  if (!Array.isArray(memberIds) || memberIds.length === 0) {
    throw new ValidationError('You must mention at least one member.');
  }
  if (Object.keys(team.members || {}).length + memberIds.length > deps.maxTeamSize) {
    throw new ValidationError(`Adding these members would exceed the max team size of ${deps.maxTeamSize}.`);
  }
  const marathon = await settingsRepository.getMarathon(guildId);
  const { valid, invalid, inOtherTeams, alreadyInTeam } = await classifyMembers({
    guildId,
    memberIds,
    teamRepository,
    memberLookup,
    targetTeam: team,
    allowUnregistered: !marathon.active,
  });
  // Carry any profile staged in the roster pool (or supplied by the
  // lookup, e.g. captured from a previous team on transfer) into the team
  // entry instead of starting from an empty profile.
  if (rosterRepository && typeof rosterRepository.findMember === 'function') {
    for (const [userId, member] of valid) {
      if (member.profile && typeof member.profile === 'object' && Object.keys(member.profile).length > 0) continue;
      const record = await rosterRepository.findMember(guildId, userId).catch(() => null);
      if (record?.profile && Object.keys(record.profile).length > 0) {
        valid.set(userId, { ...member, profile: record.profile });
      }
    }
  }
  const members = { ...team.members };
  let leaderCount = 0;
  for (const [userId, member] of valid) {
    if ((member.roleTitle ?? 'Unregistered') === 'Team Leader') leaderCount += 1;
    members[userId] = new TeamMember({
      userId,
      username: member.username,
      displayName: member.displayName,
      roleTitle: member.roleTitle ?? 'Unregistered',
      profile: member.profile || {},
    });
  }
  const currentLeaders = Object.values(team.members).filter((m) => m.roleTitle === 'Team Leader').length;
  if (currentLeaders + leaderCount > deps.maxLeadersPerTeam) {
    throw new ValidationError(`A team can have at most ${deps.maxLeadersPerTeam} leaders.`);
  }
  const serialized = serializeMembers(members);
  await teamRepository.updateMembers(guildId, team.teamId, serialized);
  // Profiles now live on the team entries: drop the roster pool copies.
  if (rosterRepository && typeof rosterRepository.removeMember === 'function') {
    for (const userId of valid.keys()) {
      await rosterRepository.removeMember(guildId, userId).catch(() => null);
    }
  }
  return { added: [...valid.keys()], alreadyInTeam, invalid, inOtherTeams: [...inOtherTeams.keys()] };
}
