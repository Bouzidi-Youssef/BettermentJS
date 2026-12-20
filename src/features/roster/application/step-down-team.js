// Step-down use case: a leader demotes themselves to member while staying
// in the team. Succession mirrors forsake: a second leader automatically
// remains leader; otherwise the chosen regular member is promoted. The
// stepped-down leader keeps their place in the team (Team Member role),
// unlike forsaking which removes them from the team entirely. When the
// stepped-down leader is the owner, the successor becomes the new owner;
// a co-leader stepping down leaves ownership with the owner and may step
// down with the selector empty, promoting nobody.

import { ROLE_NAMES } from '../../../config/constants.js';
import { NotFoundError, ValidationError } from '../../../shared/errors.js';
import { memberEntries } from './forsake-team.js';
import { isTeamOwner, resolveTeamOwnerUserId } from '../../teams/domain/ownership.js';

export async function stepDownTeam({ guildId, teamId, userId, successorUserId = null, deps }) {
  const { teamRepository, provisioner } = deps;
  const team = await teamRepository.findByTeamId(guildId, teamId);
  if (!team) throw new NotFoundError('This team no longer exists.');

  const callerId = String(userId);
  const members = memberEntries(team);
  const caller = members.find((member) => member.userId === callerId);
  if (!caller || caller.roleTitle !== ROLE_NAMES.teamLeader) {
    throw new ValidationError('You are not a leader of this team.');
  }
  const callerIsOwner = isTeamOwner(team, callerId);

  const others = members.filter((member) => member.userId !== callerId);
  const secondLeader = others.find((member) => member.roleTitle === ROLE_NAMES.teamLeader) ?? null;

  // 'none' (or no successorUserId) means no explicit pick. The owner
  // must always have a successor (defaulting to the second leader); a
  // co-leader may step down with the selector empty and promote nobody
  // — the owner remains leader/owner of the team.
  const explicitSuccessorId = successorUserId && successorUserId !== 'none' ? String(successorUserId) : null;
  let successor = null;
  if (explicitSuccessorId) {
    successor = others.find((member) => member.userId === explicitSuccessorId) ?? null;
    if (!successor) throw new ValidationError('The selected successor is not a member of this team.');
  } else if (callerIsOwner) {
    successor = secondLeader;
    if (!successor) {
      throw new ValidationError('No successor is available. Choose a member to succeed you.');
    }
  }
  const promoted = successor ? successor.roleTitle !== ROLE_NAMES.teamLeader : false;

  const updated = {};
  for (const member of members) {
    if (member.userId === callerId) {
      updated[member.userId] = { ...member, roleTitle: ROLE_NAMES.teamMember };
    } else if (successor && member.userId === successor.userId) {
      updated[member.userId] = { ...member, roleTitle: ROLE_NAMES.teamLeader };
    } else {
      updated[member.userId] = member;
    }
  }
  await teamRepository.updateMembers(guildId, team.teamId, updated);
  if (callerIsOwner && successor && typeof teamRepository.setOwner === 'function') {
    await teamRepository.setOwner(guildId, team.teamId, successor.userId).catch(() => null);
  }

  if (provisioner) {
    if (typeof provisioner.stripMemberRoles === 'function') {
      await provisioner.stripMemberRoles({ userIds: [callerId], roleNames: [ROLE_NAMES.teamLeader] }).catch(() => null);
    }
    if (typeof provisioner.assignMemberRole === 'function') {
      await provisioner.assignMemberRole({ userId: callerId, roleName: ROLE_NAMES.teamMember }).catch(() => null);
      if (promoted) {
        await provisioner.assignMemberRole({ userId: successor.userId, roleName: ROLE_NAMES.teamLeader }).catch(() => null);
      }
    }
  }

  return {
    team: { ...team, members: updated, ownerUserId: callerIsOwner && successor ? successor.userId : resolveTeamOwnerUserId(team) },
    successor: successor ? { ...successor, roleTitle: ROLE_NAMES.teamLeader } : null,
    promoted,
    callerWasOwner: callerIsOwner,
  };
}
