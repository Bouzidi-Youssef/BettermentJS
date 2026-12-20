// Registration standing use case: a member declares themselves a leader, a
// member, or flees back to Unregistered. Updates Discord roles (grant the
// chosen standing, revoke the others), the team document when they belong
// to a team (respecting the leaders-per-team cap, when their team entry's
// roleTitle actually changes), and the roster record (kind updated; the
// team profile is mirrored into the roster pool, never erased).
// Fleeing to Unregistered quits the marathon only: the team entry —
// roleTitle included — is left fully unchanged, so the member is not
// removed from their team (leaving the team itself is the Team Directory
// Leave Team flow). They can re-register in place later.
// Pre-team switches are free; the team owner inside their team may
// neither step down to member nor flee to Unregistered here — both are
// refused and guided to forsake properly instead (they must pass
// ownership to a successor). A co-leader is free here like a member:
// downgrading or quitting the marathon leaves ownership with the owner.

import { ROLE_NAMES } from '../../../config/constants.js';
import { resolvePreservedProfile } from '../../../shared/roster/preserve-profile.js';
import { isTeamOwner } from '../../teams/domain/ownership.js';

const STANDING_ROLES = {
  leader: ROLE_NAMES.teamLeader,
  member: ROLE_NAMES.teamMember,
  unregistered: ROLE_NAMES.unregistered,
};

export async function registerStanding({ guildId, userId, standing, username = '', displayName = '', deps }) {
  const { rosterRepository, teamRepository, rolePort, provisioner, currentRoleNames = null, maxLeadersPerTeam = 2 } = deps || {};
  const result = {
    standing,
    userId: String(userId),
    inTeam: null,
    leaderlessTeam: null,
    deletedTeam: false,
    renumbered: [],
  };
  const targetRole = STANDING_ROLES[standing] ?? ROLE_NAMES.teamMember;
  const revokeRoles = [ROLE_NAMES.teamLeader, ROLE_NAMES.teamMember, ROLE_NAMES.unregistered]
    .filter((roleName) => roleName !== targetRole);

  const team = teamRepository && typeof teamRepository.findByMember === 'function'
    ? await teamRepository.findByMember(guildId, userId).catch(() => null)
    : null;

  // Already Unregistered with no team standing: nothing to flee.
  if (standing === 'unregistered' && !team && Array.isArray(currentRoleNames)
    && !currentRoleNames.includes(ROLE_NAMES.teamLeader)
    && !currentRoleNames.includes(ROLE_NAMES.teamMember)) {
    return { ...result, error: 'already-unregistered' };
  }

  const teamEntrySnapshot = team?.members?.[String(userId)] ?? null;

  if (team) {
    result.inTeam = team.teamNumber;
    const current = team.members?.[String(userId)] ?? null;
    // The team owner may never downgrade or flee via this panel:
    // stepping down to member or fleeing to Unregistered both require
    // forsaking properly (succession/disassembly) in leader-hub.
    // Co-leaders (later leaders) are not redirected: they leave or
    // downgrade here like any member, ownership stays with the owner.
    if (current?.roleTitle === ROLE_NAMES.teamLeader && isTeamOwner(team, userId) && standing !== 'leader') {
      return { ...result, error: 'leader-must-forsake-redirect' };
    }
    // Standing 'unregistered' intentionally does not touch the team
    // entry at all here (no removal, no Team N role strip): quitting the
    // marathon is not leaving the team. The standing roles and roster
    // record below are the only changes.
    if (current && standing !== 'unregistered' && current.roleTitle !== targetRole) {
      // (Owner -> member/unregistered already redirected above; a
      // co-leader reaching here downgrades/promotes like any member.)
      if (standing === 'leader') {
        const leaderCount = Object.values(team.members || {}).filter((m) => m.roleTitle === ROLE_NAMES.teamLeader).length;
        if (leaderCount >= maxLeadersPerTeam) {
          return { ...result, error: 'team-leader-cap' };
        }
      }
      const hadLeader = Object.values(team.members || {}).some((m) => m.roleTitle === ROLE_NAMES.teamLeader);
      const updated = { ...(team.members || {}), [String(userId)]: { ...current, roleTitle: targetRole } };
      await teamRepository.updateMembers(guildId, team.teamId, updated);
      // The first leader of a leaderless team becomes its owner.
      if (standing === 'leader' && !hadLeader && typeof teamRepository.setOwner === 'function') {
        await teamRepository.setOwner(guildId, team.teamId, String(userId)).catch(() => null);
      }
    }
  }

  if (rolePort) {
    if (typeof rolePort.grant === 'function') {
      await rolePort.grant(String(userId), targetRole).catch(() => null);
    }
    if (typeof rolePort.revoke === 'function') {
      await rolePort.revoke(String(userId), revokeRoles).catch(() => null);
    }
  }

  // The roster record is never deleted on a standing change: fleeing (to
  // Unregistered) mirrors the team profile into the roster pool instead
  // of erasing it (the team entry itself keeps its copy, unchanged).
  if (rosterRepository && typeof rosterRepository.upsertMember === 'function') {
    const existing = typeof rosterRepository.findMember === 'function'
      ? await rosterRepository.findMember(guildId, userId).catch(() => null)
      : null;
    await rosterRepository.upsertMember(guildId, userId, {
      username: username || teamEntrySnapshot?.username || existing?.username || '',
      displayName: displayName || teamEntrySnapshot?.displayName || existing?.displayName || '',
      kind: standing === 'unregistered' ? 'member' : standing,
      roleTitle: standing === 'leader' ? ROLE_NAMES.teamLeader : standing === 'member' ? ROLE_NAMES.teamMember : ROLE_NAMES.unregistered,
      profile: resolvePreservedProfile(teamEntrySnapshot?.profile, existing?.profile),
    }).catch(() => null);
    result.profilePreserved = true;
  }

  return result;
}
