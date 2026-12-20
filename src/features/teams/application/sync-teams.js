// Sync DB teams with Discord role membership.
// Reports empty teams, leaderless teams, and unassigned (have team role but not in DB team).

import { UNREGISTERED_ROLE_TITLE } from '../domain/team-member.js';
import { preserveProfileToRoster, resolvePreservedProfile } from '../../../shared/roster/preserve-profile.js';

export async function syncTeams({ guildId, deps }) {
  const { teamRepository, guildPort, rosterRepository = null } = deps;
  const teams = await teamRepository.find(guildId);
  const report = {
    emptyTeams: [],
    leaderlessTeams: [],
    unassignedMembers: [],
    updatedTeams: 0,
  };

  // Cached live summaries (no REST fetches) used to refresh stored
  // nicknames on teams without a bound Discord roleId as well — sync
  // must not leave a renamed member stale just because their team is
  // DB-only.
  const cachedNameByUserId = new Map();
  if (guildPort && typeof guildPort.listMembersWithRoleNames === 'function') {
    const summaries = await guildPort.listMembersWithRoleNames(['Team Leader', 'Team Member']).catch(() => []);
    for (const s of summaries || []) {
      if (s && !s.bot && s.userId) cachedNameByUserId.set(String(s.userId), s);
    }
  }

  for (const team of teams) {
    const roleId = team.roleId ? String(team.roleId) : null;
    let discordMembers = [];
    if (roleId && guildPort && typeof guildPort.listRoleMembers === 'function') {
      discordMembers = await guildPort.listRoleMembers({ roleId });
    }
    const members = { ...(team.members || {}) };

    // Remove members no longer in the Discord role (only when we have a
    // roleId), moving their profiles to the roster pool first.
    const droppedEntries = new Map();
    if (roleId) {
      const discordIds = new Set(discordMembers.filter((m) => m && !m.bot).map((m) => String(m.userId)));
      for (const userId of Object.keys(members)) {
        if (!discordIds.has(String(userId))) {
          droppedEntries.set(String(userId), members[userId]);
          delete members[userId];
        }
      }
      // Refresh stored names from Discord (nicknames change outside the
      // bot; stored displayName would otherwise go stale forever — the
      // copy-replacement keeps team.members pristine for the change
      // detection below).
      for (const m of discordMembers) {
        if (!m || m.bot) continue;
        const userId = String(m.userId);
        const entry = members[userId];
        if (!entry) continue;
        const liveName = m.displayName || m.username;
        const next = { ...entry };
        let changed = false;
        if (liveName && entry.displayName !== liveName) { next.displayName = liveName; changed = true; }
        if (m.username && entry.username !== m.username) { next.username = m.username; changed = true; }
        if (changed) members[userId] = next;
      }
      // Add missing role members that are not in any other team (caller ensures uniqueness by pre-scan).
      for (const m of discordMembers) {
        if (!m || m.bot) continue;
        const userId = String(m.userId);
        if (members[userId]) continue;
        // only add if not in another team
        const other = await teamRepository.findByMember(guildId, userId);
        if (other && other.teamId !== team.teamId) continue;
        const roleTitle = m.roleTitle === 'Team Leader' ? 'Team Leader' : (m.roleTitle === 'Team Member' ? 'Team Member' : UNREGISTERED_ROLE_TITLE);
        if (roleTitle === UNREGISTERED_ROLE_TITLE) continue;
        const rosterEntry = rosterRepository && typeof rosterRepository.findMember === 'function'
          ? await rosterRepository.findMember(guildId, userId).catch(() => null)
          : null;
        members[userId] = {
          userId,
          username: m.username || rosterEntry?.username || '',
          displayName: m.displayName || rosterEntry?.displayName || m.username || userId,
          roleTitle,
          profile: resolvePreservedProfile(team.members?.[userId]?.profile, rosterEntry?.profile),
        };
        if (rosterEntry && typeof rosterRepository.removeMember === 'function') {
          await rosterRepository.removeMember(guildId, userId).catch(() => null);
        }
      }
    } else if (cachedNameByUserId.size) {
      // DB-only team (no roleId): still refresh stored nicknames from
      // cached live summaries so the directory leader lines stay current.
      for (const userId of Object.keys(members)) {
        const summary = cachedNameByUserId.get(String(userId));
        if (!summary) continue;
        const entry = members[userId];
        const liveName = summary.displayName || summary.username;
        const next = { ...entry };
        let changed = false;
        if (liveName && entry.displayName !== liveName) { next.displayName = liveName; changed = true; }
        if (summary.username && entry.username !== summary.username) { next.username = summary.username; changed = true; }
        if (changed) members[userId] = next;
      }
    }

    const memberList = Object.values(members);
    if (memberList.length === 0) report.emptyTeams.push(`Team ${team.teamNumber}`);
    const hasLeader = memberList.some((m) => m.roleTitle === 'Team Leader');
    if (memberList.length > 0 && !hasLeader) report.leaderlessTeams.push(`Team ${team.teamNumber}`);

    // Persist if changed.
    const before = JSON.stringify(team.members || {});
    const after = JSON.stringify(members);
    if (before !== after) {
      await teamRepository.updateMembers(guildId, team.teamId, members);
      report.updatedTeams += 1;
      for (const [droppedId, droppedEntry] of droppedEntries) {
        if (members[droppedId]) continue;
        await preserveProfileToRoster({ guildId, userId: droppedId, entry: droppedEntry, rosterRepository });
      }
    }
  }

  // Unassigned: members holding any Team N role but not present in any DB team.
  if (guildPort && typeof guildPort.listTeamRoles === 'function') {
    const roles = await guildPort.listTeamRoles();
    const seen = new Set();
    for (const role of roles) {
      const roleMembers = await guildPort.listRoleMembers({ roleId: String(role.id) });
      for (const m of roleMembers) {
        if (!m || m.bot) continue;
        const userId = String(m.userId);
        if (seen.has(userId)) continue;
        seen.add(userId);
        const team = await teamRepository.findByMember(guildId, userId);
        if (!team) report.unassignedMembers.push({ userId, username: m.username || '', displayName: m.displayName || '', roleTitle: m.roleTitle || '' });
      }
    }
  }

  return report;
}
