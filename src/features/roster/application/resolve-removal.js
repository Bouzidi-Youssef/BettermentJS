// Resolve a removal request: approve removes the member from the team
// (moving their profile to the roster pool, never erasing it); deny leaves
// the team unchanged. Only pending requests can be resolved.

import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors.js';
import { preserveProfileToRoster } from '../../../shared/roster/preserve-profile.js';

export async function resolveRemoval({ guildId, requestId, action, resolvedByUserId, deps }) {
  const { removalRepository, teamRepository, rosterRepository } = deps;
  const request = await removalRepository.findById(guildId, requestId);
  if (!request) {
    throw new NotFoundError(`Removal request '${requestId}' not found.`);
  }
  if (request.status !== 'pending') {
    throw new ConflictError(`Removal request '${requestId}' is already ${request.status}.`);
  }
  if (!resolvedByUserId) {
    throw new ValidationError('Resolver is required.');
  }
  if (action === 'approve') {
    const team = await teamRepository.findById(guildId, request.teamId);
    const removedEntry = team?.members?.[request.userId] ?? null;
    if (team && removedEntry) {
      delete team.members[request.userId];
      await teamRepository.updateMembers(guildId, team.teamId, team.members);
    }
    if (removedEntry) {
      await preserveProfileToRoster({ guildId, userId: request.userId, entry: removedEntry, rosterRepository });
    }
  }
  const status = action === 'approve' ? 'approved' : 'denied';
  const resolveResult = await removalRepository.resolve(guildId, requestId, {
    status,
    resolvedByUserId: String(resolvedByUserId),
  });
  if (!resolveResult || resolveResult.matchedCount === 0 || resolveResult.modifiedCount === 0) {
    throw new ConflictError(`Failed to resolve removal request '${requestId}'.`);
  }
  return { request: { ...request, status, resolvedAt: new Date(), resolvedByUserId: String(resolvedByUserId) } };
}
