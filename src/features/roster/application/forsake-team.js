// Forsake use case: a leader leaves their team. Their second-in-command (if
// any) automatically succeeds them; otherwise a chosen member is promoted.
// The forsaking leader steps down to the Unregistered Discord role (like
// fleeing via registration) and their profile moves to the roster pool,
// never erased. Disassembly deletes the team outright (reuses the teams
// delete flow, which preserves every member's profile to the roster pool).
// Ownership: only the team owner may disassemble, and when the owner
// leaves, their successor becomes the new owner. A co-leader leaving this
// way (panel without Disband) leaves ownership with the owner, and may
// leave the selector empty to leave without any successor at all.

import { ROLE_NAMES } from '../../../config/constants.js';
import { NotFoundError, ValidationError } from '../../../shared/errors.js';
import { deleteTeam } from '../../teams/application/delete-team.js';
import { preserveProfileToRoster } from '../../../shared/roster/preserve-profile.js';
import { isTeamOwner, resolveTeamOwnerUserId } from '../../teams/domain/ownership.js';

export function memberEntries(team) {
  return Object.entries(team.members || {}).map(([id, member]) => ({
    userId: String(member.userId ?? id),
    ...member,
  }));
}

export async function forsakeTeam({ guildId, teamId, userId, successorUserId = null, disassemble = false, deps }) {
  const { teamRepository, provisioner, rosterRepository = null } = deps;
  const team = await teamRepository.findByTeamId(guildId, teamId);
  if (!team) throw new NotFoundError('This team no longer exists.');

  const callerId = String(userId);
  const members = memberEntries(team);
  const caller = members.find((member) => member.userId === callerId);
  if (!caller || caller.roleTitle !== ROLE_NAMES.teamLeader) {
    throw new ValidationError('You are not a leader of this team.');
  }
  const callerIsOwner = isTeamOwner(team, callerId);

  if (disassemble) {
    if (!callerIsOwner) {
      throw new ValidationError('Only the team owner can disband the team.');
    }
    const result = await deleteTeam({ guildId, teamId: team.teamId, deps: { teamRepository, provisioner, rosterRepository } });
    if (provisioner) {
      if (typeof provisioner.stripMemberRoles === 'function') {
        await provisioner.stripMemberRoles({ userIds: [callerId], roleNames: [ROLE_NAMES.teamLeader] }).catch(() => null);
      }
      if (typeof provisioner.assignMemberRole === 'function') {
        await provisioner.assignMemberRole({ userId: callerId, roleName: ROLE_NAMES.unregistered }).catch(() => null);
      }
    }
    const profilePreserved = await preserveProfileToRoster({
      guildId, userId: callerId, entry: caller, rosterRepository,
      kind: 'member', roleTitle: ROLE_NAMES.unregistered,
    });
    return { disassembled: true, team: result.team, renumbered: result.renumbered || [], profilePreserved };
  }

  const others = members.filter((member) => member.userId !== callerId);
  const secondLeader = others.find((member) => member.roleTitle === ROLE_NAMES.teamLeader) ?? null;

  // 'none' (or no successorUserId) means no explicit pick. The owner
  // must always have a successor (defaulting to the second leader); a
  // co-leader may leave the selector empty and leave with no successor
  // at all — the owner remains leader/owner of the team.
  const explicitSuccessorId = successorUserId && successorUserId !== 'none' ? String(successorUserId) : null;
  let successor = null;
  if (explicitSuccessorId) {
    successor = others.find((member) => member.userId === explicitSuccessorId) ?? null;
    if (!successor) throw new ValidationError('The selected successor is not a member of this team.');
  } else if (callerIsOwner) {
    successor = secondLeader;
    if (!successor) {
      throw new ValidationError('No successor is available. Choose a member to succeed you, or disassemble the team.');
    }
  }
  const promoted = successor ? successor.roleTitle !== ROLE_NAMES.teamLeader : false;

  const updated = {};
  for (const member of others) {
    updated[member.userId] = successor && member.userId === successor.userId
      ? { ...member, roleTitle: ROLE_NAMES.teamLeader }
      : member;
  }
  await teamRepository.updateMembers(guildId, team.teamId, updated);
  // Succession: the successor becomes the new owner — but only when the
  // departing leader was the owner. A co-leader leaving keeps ownership
  // with the owner who stays.
  if (callerIsOwner && successor && typeof teamRepository.setOwner === 'function') {
    await teamRepository.setOwner(guildId, team.teamId, successor.userId).catch(() => null);
  }
  const profilePreserved = await preserveProfileToRoster({
    guildId, userId: callerId, entry: caller, rosterRepository,
    kind: 'member', roleTitle: ROLE_NAMES.unregistered,
  });

  if (provisioner) {
    if (typeof provisioner.stripMemberRoles === 'function') {
      await provisioner.stripMemberRoles({
        userIds: [callerId],
        roleNames: [ROLE_NAMES.teamLeader, `Team ${team.teamNumber}`],
      }).catch(() => null);
    }
    if (typeof provisioner.assignMemberRole === 'function') {
      // Leaving the team steps the forsaking leader down to Unregistered,
      // the same standing a member gets when fleeing via registration.
      await provisioner.assignMemberRole({ userId: callerId, roleName: ROLE_NAMES.unregistered }).catch(() => null);
      if (promoted) {
        await provisioner.assignMemberRole({ userId: successor.userId, roleName: ROLE_NAMES.teamLeader }).catch(() => null);
      }
    }
  }

  return {
    disassembled: false,
    team: { ...team, members: updated, ownerUserId: callerIsOwner && successor ? successor.userId : resolveTeamOwnerUserId(team) },
    successor: successor ? { ...successor, roleTitle: ROLE_NAMES.teamLeader } : null,
    promoted,
    callerWasOwner: callerIsOwner,
    profilePreserved,
  };
}
