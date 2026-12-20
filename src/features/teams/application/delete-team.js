// Delete a team: remove the DB document, clean up Discord role/channel, then
// compact the remaining team numbers so no empty slots are left behind
// (deleting Team 1 turns Team 2 into Team 1). Discord `Team N` roles are
// renamed in place, so marathon members keep their (renamed) role.

import { NotFoundError, ConflictError } from '../../../shared/errors.js';
import { preserveProfileToRoster } from '../../../shared/roster/preserve-profile.js';

async function renumberTeams({ guildId, teamRepository, provisioner }) {
  if (typeof teamRepository.find !== 'function' || typeof teamRepository.setTeamNumber !== 'function') return [];
  const remaining = [...((await teamRepository.find(guildId)) || [])]
    .sort((a, b) => a.teamNumber - b.teamNumber);
  const renumbered = [];
  // Ascending order is collision-free: each target slot was just vacated by
  // the deletion or the previous rename, for both the DB (unique index on
  // guildId+teamNumber) and Discord role names. Marathon roles are renamed
  // by id, so members keep the same role object under its new name.
  for (let index = 0; index < remaining.length; index += 1) {
    const current = remaining[index];
    const target = index + 1;
    const from = current.teamNumber;
    if (from === target) continue;
    await teamRepository.setTeamNumber(guildId, current.teamId, target);
    let roleRenamed = false;
    if (provisioner && typeof provisioner.renameRole === 'function') {
      const renamed = await provisioner.renameRole({
        roleId: current.roleId ?? null,
        roleName: `Team ${from}`,
        newName: `Team ${target}`,
      }).catch(() => null);
      roleRenamed = Boolean(renamed);
    }
    renumbered.push({ teamId: current.teamId, from, to: target, roleRenamed });
  }
  return renumbered;
}

export async function deleteTeam({ guildId, teamNumber, teamId, deps }) {
  const { teamRepository, provisioner, rosterRepository = null } = deps;
  let team = null;
  if (teamId) team = await teamRepository.findByTeamId(guildId, teamId);
  else if (teamNumber !== undefined && teamNumber !== null) team = await teamRepository.findByNumber(guildId, teamNumber);
  if (!team) {
    throw new NotFoundError(teamId ? `Team '${teamId}' not found.` : `Team 'Team ${teamNumber}' not found.`);
  }
  // Deleting a team must not erase its members' profiles: move each one to
  // the roster pool before the team document goes away.
  if (rosterRepository) {
    for (const [memberId, entry] of Object.entries(team.members || {})) {
      await preserveProfileToRoster({ guildId, userId: memberId, entry, rosterRepository });
    }
  }
  const result = await teamRepository.delete(guildId, team.teamId);
  const deletedCount = result?.deletedCount;
  if (deletedCount === 0 || result?.acknowledged === false) {
    throw new ConflictError(`Failed to delete team 'Team ${team.teamNumber}' from the database.`);
  }
  if (provisioner) {
    if (typeof provisioner.deleteChannel === 'function') {
      await provisioner.deleteChannel({ channelName: team.channelName, channelId: team.channelId }).catch(() => null);
    }
    if (typeof provisioner.deleteRole === 'function') {
      await provisioner.deleteRole({ roleName: `Team ${team.teamNumber}`, roleId: team.roleId }).catch(() => null);
    }
  }
  const renumbered = await renumberTeams({ guildId, teamRepository, provisioner });
  return { deleted: true, team, renumbered };
}
