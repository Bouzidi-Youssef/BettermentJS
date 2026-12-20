// Assign an unregistered (roster) member to an existing team.

import { serializeTeamMember } from './form-new-teams.js';

export async function assignMemberToTeam({ guildId, userId, teamId, teamNumber, deps }) {
  const { teamRepository, rosterRepository, settingsRepository, provisioner } = deps;
  let team = null;
  if (teamId) team = await teamRepository.findByTeamId(guildId, teamId);
  else if (teamNumber !== undefined && teamNumber !== null) team = await teamRepository.findByNumber(guildId, teamNumber);
  if (!team) {
    return { success: false, message: teamNumber ? `Team 'Team ${teamNumber}' could not be found.` : 'Team could not be found.' };
  }
  const record = await rosterRepository.findMember(guildId, userId);
  if (!record) {
    return { success: false, message: 'Could not find the profile for the unassigned member.' };
  }
  const members = { ...(team.members || {}) };
  members[String(userId)] = serializeTeamMember(record, userId);
  await teamRepository.updateMembers(guildId, team.teamId, members);
  await rosterRepository.removeMember(guildId, userId);
  if (provisioner && typeof provisioner.assignMemberRole === 'function') {
    await provisioner.assignMemberRole({ userId: String(userId), roleName: `Team ${team.teamNumber}` }).catch(() => {});
  }
  const marathon = settingsRepository ? await settingsRepository.getMarathon(guildId) : { active: false };
  const message = marathon.active
    ? `✅ Member assigned to \`Team ${team.teamNumber}\`.`
    : `✅ Member assigned to \`Team ${team.teamNumber}\` in database only (marathon inactive).`;
  return { success: true, message, team };
}
