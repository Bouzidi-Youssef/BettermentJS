// Remove members from a team use case. Removed members' profiles are
// moved to the roster pool, never erased.

import { NotFoundError } from '../../../shared/errors.js';
import { preserveProfileToRoster } from '../../../shared/roster/preserve-profile.js';

export async function removeMembersFromTeam({ guildId, teamNumber, userIds, deps }) {
  const { teamRepository, rosterRepository = null } = deps;
  const team = await teamRepository.findByNumber(guildId, teamNumber);
  if (!team) {
    throw new NotFoundError(`Team 'Team ${teamNumber}' not found.`);
  }
  const removed = [];
  const invalid = [];
  const removedEntries = new Map();
  for (const userId of userIds) {
    if (userId in team.members) {
      removedEntries.set(String(userId), team.members[userId]);
      delete team.members[userId];
      removed.push(userId);
    } else {
      invalid.push(userId);
    }
  }
  if (removed.length > 0) {
    await teamRepository.updateMembers(guildId, team.teamId, team.members);
    for (const userId of removed) {
      await preserveProfileToRoster({ guildId, userId, entry: removedEntries.get(String(userId)), rosterRepository });
    }
  }
  return { removed, invalid };
}
