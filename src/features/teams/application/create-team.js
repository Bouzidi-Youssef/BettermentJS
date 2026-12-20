// Create team use case: validate, filter members, persist, provision when marathon is active.

import { randomUUID } from 'node:crypto';
import { ValidationError, ConflictError } from '../../../shared/errors.js';
import { formatAndValidateChannelName, validateTeamNumber } from '../domain/validation.js';
import { TeamMember } from '../domain/team-member.js';
import { firstLeaderUserId } from '../domain/ownership.js';
import { classifyMembers } from './member-filters.js';

function serializeMembers(members) {
  const out = {};
  for (const [userId, member] of Object.entries(members)) {
    out[userId] = typeof member.toDict === 'function' ? member.toDict() : member;
  }
  return out;
}

export async function createTeam({ guildId, teamNumber, channelName, memberIds, deps }) {
  const { teamRepository, settingsRepository, memberLookup, rosterRepository = null } = deps;
  validateTeamNumber(teamNumber, deps.maxTeamNumber ?? 100);
  const existing = await teamRepository.findByNumber(guildId, teamNumber);
  if (existing) {
    throw new ConflictError(`Team 'Team ${teamNumber}' already exists.`);
  }
  const formattedChannel = formatAndValidateChannelName(channelName);
  if (!Array.isArray(memberIds) || memberIds.length === 0) {
    throw new ValidationError('You must mention at least one member.');
  }
  if (memberIds.length > deps.maxTeamSize) {
    throw new ValidationError(`Adding these members would exceed the max team size of ${deps.maxTeamSize}.`);
  }
  const marathon = await settingsRepository.getMarathon(guildId);
  const { valid, invalid, inOtherTeams } = await classifyMembers({
    guildId,
    memberIds,
    teamRepository,
    memberLookup,
    allowUnregistered: !marathon.active,
  });
  if (valid.size === 0) {
    throw new ValidationError('No valid members were provided for the new team.');
  }
  // Carry roster-staged profiles into the new team entries.
  if (rosterRepository && typeof rosterRepository.findMember === 'function') {
    for (const [userId, member] of valid) {
      if (member.profile && typeof member.profile === 'object' && Object.keys(member.profile).length > 0) continue;
      const record = await rosterRepository.findMember(guildId, userId).catch(() => null);
      if (record?.profile && Object.keys(record.profile).length > 0) {
        valid.set(userId, { ...member, profile: record.profile });
      }
    }
  }
  const members = {};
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
  if (leaderCount > deps.maxLeadersPerTeam) {
    throw new ValidationError(`A team can have at most ${deps.maxLeadersPerTeam} leaders.`);
  }
  const serializedMembers = serializeMembers(members);
  const doc = {
    guildId: String(guildId),
    teamId: randomUUID(),
    teamNumber,
    channelName: formattedChannel,
    roleId: null,
    channelId: null,
    members: serializedMembers,
    // The creator is the first leader supplied; they own the team until
    // they pass ownership to a successor.
    ownerUserId: firstLeaderUserId(serializedMembers),
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const insertResult = await teamRepository.insert(doc);
  if (!insertResult || insertResult.insertedCount === 0 || insertResult.acknowledged === false) {
    throw new ConflictError(`Failed to create team 'Team ${teamNumber}'.`);
  }
  if (marathon.active && deps.provisioner) {
    const teamRole = `Team ${teamNumber}`;
    const role = await deps.provisioner.ensureTeamRole({ name: teamRole });
    const channel = await deps.provisioner.ensurePrivateTeamChannel({ channelName: doc.channelName, teamRole });
    for (const userId of Object.keys(doc.members)) {
      await deps.provisioner.assignMemberRole({ userId, roleName: teamRole });
    }
    await teamRepository.setDiscordRefs(guildId, doc.teamId, {
      roleId: role ? String(role.id) : null,
      channelId: channel ? String(channel.id) : null,
    });
  }
  if (rosterRepository && typeof rosterRepository.removeMember === 'function') {
    for (const userId of Object.keys(doc.members)) {
      await rosterRepository.removeMember(guildId, userId).catch(() => null);
    }
  }
  return { team: doc, skipped: [...invalid, ...inOtherTeams.keys()] };
}
