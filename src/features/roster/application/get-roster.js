// Leader-facing roster use case: fetch a team's members.

import { NotFoundError } from '../../../shared/errors.js';

export async function getRoster({ guildId, teamNumber, teamRepository }) {
  const team = await teamRepository.findByNumber(guildId, teamNumber);
  if (!team) {
    throw new NotFoundError(`Team 'Team ${teamNumber}' not found.`);
  }
  return { team, members: Object.values(team.members || {}) };
}
