// Import existing Team N roles/channels from a guild into the DB.
// Pure application logic given guild-structure ports (no discord.js import).

import { randomUUID } from 'node:crypto';
import { TeamMember } from '../domain/team-member.js';
import { UNREGISTERED_ROLE_TITLE } from '../domain/team-member.js';
import { firstLeaderUserId } from '../domain/ownership.js';

function extractTeamNumber(roleName) {
  const match = /^Team\s+(\d+)$/.exec(String(roleName || '').trim());
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

function isPrivateChannel(channel, roleId) {
  // A "private" team channel: everyone overwrite denies view, team role allows view.
  // Port provides booleans; we trust the port.
  return Boolean(channel && channel.isPrivateForRoleId === true);
}

export async function fetchServerTeams({ guildId, deps }) {
  const { teamRepository, guildPort, rosterRepository = null } = deps;
  const report = { registered: 0, skipped: 0, details: [] };
  const existing = await teamRepository.find(guildId);
  const existingNumbers = new Set(existing.map((t) => t.teamNumber));
  const existingRoleIds = new Set(existing.map((t) => t.roleId).filter(Boolean));

  const roles = await guildPort.listTeamRoles();
  for (const role of roles) {
    const teamNumber = extractTeamNumber(role.name);
    if (teamNumber === null) {
      report.skipped += 1;
      report.details.push({ role: role.name, reason: 'invalid name format' });
      continue;
    }
    if (existingNumbers.has(teamNumber) || existingRoleIds.has(String(role.id))) {
      report.skipped += 1;
      report.details.push({ role: role.name, reason: 'already registered' });
      continue;
    }
    const channel = await guildPort.findPrivateTeamChannel({ roleId: String(role.id) });
    if (!channel) {
      report.skipped += 1;
      report.details.push({ role: role.name, reason: 'no private channel' });
      continue;
    }
    const membersRaw = await guildPort.listRoleMembers({ roleId: String(role.id) });
    const members = {};
    for (const m of membersRaw) {
      if (!m || m.bot) continue;
      const roleTitle = m.roleTitle === 'Team Leader' ? 'Team Leader' : (m.roleTitle === 'Team Member' ? 'Team Member' : UNREGISTERED_ROLE_TITLE);
      if (roleTitle === UNREGISTERED_ROLE_TITLE) continue;
      let profile = m.profile || {};
      if (!Object.keys(profile).length && rosterRepository && typeof rosterRepository.findMember === 'function') {
        const record = await rosterRepository.findMember(guildId, String(m.userId)).catch(() => null);
        if (record?.profile) profile = record.profile;
      }
      members[String(m.userId)] = new TeamMember({
        userId: String(m.userId),
        username: m.username || '',
        displayName: m.displayName || m.username || String(m.userId),
        roleTitle,
        profile,
      }).toDict();
    }
    if (Object.keys(members).length === 0) {
      report.skipped += 1;
      report.details.push({ role: role.name, reason: 'no valid members' });
      continue;
    }
    const doc = {
      guildId: String(guildId),
      teamId: randomUUID(),
      teamNumber,
      channelName: channel.name,
      roleId: String(role.id),
      channelId: String(channel.id),
      members,
      // Imported teams have no recorded creator; the first leader found
      // is the best available owner signal (same fallback as legacy teams).
      ownerUserId: firstLeaderUserId(members),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await teamRepository.insert(doc);
    existingNumbers.add(teamNumber);
    existingRoleIds.add(String(role.id));
    report.registered += 1;
    report.details.push({ role: role.name, reason: 'registered' });
  }
  return report;
}
