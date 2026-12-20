// Reflection report: empty/leaderless teams + unassigned roster members.
// Syncs the roster against Discord roles when a guildPort is available
// (parity with Python sync_unregistered_members).

import { normalizedMemberName, padToWidth } from '../../../shared/discord/display-name.js';
import { getMemberRoleTitle } from '../../../shared/discord/member-gateway.js';

// A roster record alone does not make someone marathon-registered: only
// holders of the Team Leader / Team Member Discord roles count as
// unassigned. Resolved Discord members carry roles; summary-shaped
// objects carry roleTitle directly.
function resolvedRoleTitle(member) {
  if (!member) return null;
  if (Array.isArray(member.roles) || member.roles?.cache) return getMemberRoleTitle(member);
  if (member.roleTitle) return member.roleTitle;
  return getMemberRoleTitle(member);
}

function formatUnassigned(index, entry) {
  const display = normalizedMemberName(entry, '');
  const roleTitle = entry.roleTitle || (entry.kind === 'leader' ? 'Team Leader' : 'Team Member');
  return `${String(index + 1).padEnd(2)} • ${padToWidth(display, 15)} • ${roleTitle}`;
}

export async function reflectTeams({ guildId, deps }) {
  const { teamRepository, rosterRepository, guildPort } = deps;
  const teams = (await teamRepository.find(guildId) || []).slice().sort((a, b) => a.teamNumber - b.teamNumber);
  const emptyTeams = [];
  const noLeaderTeams = [];
  const teamMemberIds = new Set();
  for (const team of teams) {
    const members = Object.values(team.members || {});
    for (const m of members) teamMemberIds.add(String(m.userId));
    if (members.length === 0) {
      emptyTeams.push(`Team ${team.teamNumber}`);
      continue;
    }
    if (!members.some((m) => m.roleTitle === 'Team Leader')) noLeaderTeams.push(`Team ${team.teamNumber}`);
  }

  // Roster <-> Discord sync (best effort, when port supports it).
  // Perf: resolving every pool member via the Discord API on a cache miss
  // made this take seconds (the pool accumulates preserved departed/fled
  // profiles). Standing is now sourced free first — role-holder summaries
  // and the local member cache cover most present members — teammates
  // never need resolving (excluded below regardless), and only true cache
  // misses fall back to API fetches, at bounded concurrency.
  let doc = await rosterRepository.get(guildId);
  const departedUserIds = new Set();
  const standingByUserId = new Map();
  if (guildPort && typeof guildPort.listMembersWithRoleNames === 'function' && typeof guildPort.resolveMember === 'function') {
    const roleMembers = await guildPort.listMembersWithRoleNames(['Team Leader', 'Team Member']).catch(() => []);
    for (const m of roleMembers || []) {
      if (!m || m.bot) continue;
      standingByUserId.set(String(m.userId), m.roleTitle || resolvedRoleTitle(m));
    }

    let upsertedAny = false;
    const snapshot = doc.members || {};
    for (const m of roleMembers || []) {
      if (!m || m.bot || teamMemberIds.has(String(m.userId))) continue;
      if (snapshot[String(m.userId)]) continue;
      await rosterRepository.upsertMember(guildId, String(m.userId), {
        username: m.username || '',
        displayName: m.displayName || m.username || String(m.userId),
        kind: m.roleTitle === 'Team Leader' ? 'leader' : 'member',
        roleTitle: m.roleTitle,
        profile: {},
      }).catch(() => {});
      upsertedAny = true;
    }
    if (upsertedAny) doc = await rosterRepository.get(guildId);

    const candidateIds = Object.keys(doc.members || {}).filter(
      (userId) => !teamMemberIds.has(String(userId)) && !standingByUserId.has(String(userId)),
    );
    const applyResolved = (userId, member) => {
      // Users who left the server keep their roster record (and profile)
      // so a rejoin restores it — they are only excluded from this
      // report's unassigned list below, never erased.
      if (!member) departedUserIds.add(String(userId));
      else standingByUserId.set(String(userId), resolvedRoleTitle(member));
    };
    const queue = [...candidateIds];
    const workers = Array.from({ length: Math.min(8, queue.length) }, async () => {
      while (queue.length) {
        const userId = queue.shift();
        const cached = typeof guildPort.getCachedMember === 'function'
          ? (() => { try { return guildPort.getCachedMember(userId); } catch { return null; } })()
          : null;
        if (cached) {
          applyResolved(userId, cached);
          continue;
        }
        const member = await guildPort.resolveMember(userId).catch(() => null);
        applyResolved(userId, member);
      }
    });
    await Promise.all(workers);
  }

  // Unassigned = marathon-registered (Team Leader/Team Member standing)
  // but not in any team. Unregistered roster records (fresh joiners who
  // never declared a standing, users who fled back to Unregistered) keep
  // their preserved profile record but are not counted or listed.
  const standingOf = (entry) => standingByUserId.get(String(entry.userId))
    || entry.roleTitle
    || (entry.kind === 'leader' ? 'Team Leader' : 'Team Member');
  const unassigned = Object.values(doc.members || {})
    .filter((entry) => !teamMemberIds.has(String(entry.userId))
      && !departedUserIds.has(String(entry.userId))
      && (standingOf(entry) === 'Team Leader' || standingOf(entry) === 'Team Member'))
    .map((entry) => ({ ...entry, roleTitle: standingOf(entry) }))
    .sort((a, b) => {
      const rank = (e) => (e.roleTitle === 'Team Leader' ? 0 : 1);
      return rank(a) - rank(b);
    });
  const unassignedMembers = unassigned.map((entry, i) => formatUnassigned(i, entry));
  return {
    emptyTeams,
    noLeaderTeams,
    unassignedMembers,
    unassigned,
    unassignedLeaderCount: unassigned.filter((e) => e.roleTitle === 'Team Leader').length,
    unassignedMemberCount: unassigned.filter((e) => e.roleTitle === 'Team Member').length,
  };
}
