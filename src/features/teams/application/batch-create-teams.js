// Batch-create proposed teams (formation confirm), mirroring Python
// batch_create_teams: sequential team numbers, channel `team-<n>`,
// roster cleanup, marathon provisioning when active.

import { randomUUID } from 'node:crypto';
import { TeamMember } from '../domain/team-member.js';
import { firstLeaderUserId } from '../domain/ownership.js';

export async function batchCreateTeams({ guildId, proposedTeams, deps }) {
  const { teamRepository, rosterRepository, settingsRepository, provisioner } = deps;
  const existing = await teamRepository.find(guildId);
  let nextNumber = (existing || []).reduce((max, t) => Math.max(max, t.teamNumber || 0), 0) + 1;
  const marathon = settingsRepository ? await settingsRepository.getMarathon(guildId) : { active: false };
  const created = [];
  const failed = [];
  const teams = [];

  for (let i = 0; i < (proposedTeams || []).length; i += 1) {
    const proposed = proposedTeams[i];
    const label = `Proposed Team ${i + 1}`;
    try {
      const members = {};
      for (const m of proposed.members || []) {
        members[String(m.userId)] = new TeamMember({
          userId: String(m.userId),
          username: m.username || '',
          displayName: m.displayName || '',
          roleTitle: m.roleTitle === 'Team Leader' ? 'Team Leader' : 'Team Member',
          profile: m.profile || {},
        }).toDict();
      }
      const doc = {
        guildId: String(guildId),
        teamId: randomUUID(),
        teamNumber: nextNumber,
        channelName: `team-${nextNumber}`,
        roleId: null,
        channelId: null,
        members,
        ownerUserId: firstLeaderUserId(members),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const insertResult = await teamRepository.insert(doc);
      if (!insertResult || insertResult.insertedCount === 0 || insertResult.acknowledged === false) {
        throw new Error(`Failed to insert ${label}.`);
      }
      if (marathon.active && provisioner) {
        const teamRole = `Team ${nextNumber}`;
        const role = await provisioner.ensureTeamRole({ name: teamRole });
        const channel = await provisioner.ensurePrivateTeamChannel({ channelName: doc.channelName, teamRole });
        for (const userId of Object.keys(members)) {
          await provisioner.assignMemberRole({ userId, roleName: teamRole });
        }
        await teamRepository.setDiscordRefs(guildId, doc.teamId, {
          roleId: role ? String(role.id) : null,
          channelId: channel ? String(channel.id) : null,
        });
      }
      if (rosterRepository) {
        for (const userId of Object.keys(members)) {
          await rosterRepository.removeMember(guildId, userId).catch(() => {});
        }
      }
      created.push(doc.teamId);
      teams.push(doc);
      nextNumber += 1;
    } catch (err) {
      failed.push(label);
    }
  }
  return { created: created.length, failed, teams };
}
