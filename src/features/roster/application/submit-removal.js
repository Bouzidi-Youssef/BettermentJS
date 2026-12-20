// Submit a removal request for a team member (regular members only).

import { randomUUID } from 'node:crypto';
import { ValidationError, NotFoundError, ConflictError } from '../../../shared/errors.js';

export async function submitRemoval({ guildId, teamNumber, userId, reason, requestedByUserId, deps }) {
  const { teamRepository, removalRepository, settingsRepository } = deps;
  const team = await teamRepository.findByNumber(guildId, teamNumber);
  if (!team) {
    throw new NotFoundError(`Team 'Team ${teamNumber}' not found.`);
  }
  if (!team.members || !(userId in team.members)) {
    throw new NotFoundError(`Member '${userId}' is not in team 'Team ${teamNumber}'.`);
  }
  if (team.members[userId].roleTitle === 'Team Leader') {
    throw new ValidationError('Leaders cannot be removed.');
  }
  if (!reason || typeof reason !== 'string' || reason.trim() === '') {
    throw new ValidationError('A reason is required.');
  }
  if (!requestedByUserId) {
    throw new ValidationError('Requester is required.');
  }
  const channelId = await settingsRepository.getChannel(guildId, 'memberRemovalRequests');
  const request = {
    guildId: String(guildId),
    requestId: randomUUID(),
    teamId: team.teamId,
    userId: String(userId),
    requestedByUserId: String(requestedByUserId),
    reason: reason.trim(),
    status: 'pending',
    channelId: channelId ? String(channelId) : null,
    messageId: null,
    createdAt: new Date(),
    resolvedAt: null,
    resolvedByUserId: null,
  };
  await removalRepository.create(request);
  return request;
}
