// Leave-team use case: a member quits their team while staying in the
// server and keeping their standing (Team Member role stays). Their
// profile moves from the team entry to the roster pool — never erased.
// Only the team owner is refused — they must forsake properly
// (succession) instead. Co-leaders leave like any member here.
// An emptied team is deleted via the teams delete flow (renumbering
// included); during an active marathon the leaver's `Team N` role is
// stripped — leaving the team is never just a DB edit.

import { ROLE_NAMES } from '../../../config/constants.js';
import { deleteTeam } from '../../teams/application/delete-team.js';
import { preserveProfileToRoster } from '../../../shared/roster/preserve-profile.js';
import { isTeamOwner } from '../../teams/domain/ownership.js';

export async function leaveTeam({ guildId, userId, deps }) {
  const { teamRepository, settingsRepository, provisioner, rosterRepository = null } = deps || {};
  const result = {
    userId: String(userId),
    inTeam: null,
    deletedTeam: false,
    renumbered: [],
    wasLeader: false,
  };

  const team = teamRepository && typeof teamRepository.findByMember === 'function'
    ? await teamRepository.findByMember(guildId, userId).catch(() => null)
    : null;
  if (!team) return { ...result, error: 'not-in-team' };

  result.inTeam = team.teamNumber;
  result.wasLeader = team.members?.[String(userId)]?.roleTitle === ROLE_NAMES.teamLeader;
  result.wasOwner = result.wasLeader && isTeamOwner(team, userId);
  if (result.wasOwner) return { ...result, error: 'leader-must-forsake' };

  const departingEntry = team.members?.[String(userId)] ?? null;
  const remaining = Object.values(team.members || {}).filter((m) => String(m.userId) !== String(userId));
  if (remaining.length === 0) {
    const deleted = await deleteTeam({ guildId, teamId: team.teamId, deps: { teamRepository, provisioner, rosterRepository } }).catch(() => null);
    result.deletedTeam = Boolean(deleted?.deleted);
    result.renumbered = deleted?.renumbered || [];
  } else {
    const updated = {};
    for (const remainingMember of remaining) updated[String(remainingMember.userId)] = remainingMember;
    await teamRepository.updateMembers(guildId, team.teamId, updated);
  }
  result.profilePreserved = await preserveProfileToRoster({
    guildId, userId, entry: departingEntry, rosterRepository,
  });

  const marathon = settingsRepository?.getMarathon
    ? await settingsRepository.getMarathon(guildId).catch(() => ({ active: false }))
    : { active: false };
  if (marathon?.active && provisioner && typeof provisioner.stripMemberRoles === 'function') {
    await provisioner.stripMemberRoles({
      userIds: [String(userId)],
      roleNames: [`Team ${team.teamNumber}`],
    }).catch(() => null);
  }

  return result;
}
