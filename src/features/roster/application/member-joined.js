// Member-joined handler: assign the setup's Unregistered role to newcomers
// and register them in the roster. Pure application logic — Discord shapes
// are normalized by the adapter. Both steps are best-effort and independent:
// registration happens even when no role could be assigned.

import { ROLE_NAMES } from '../../../config/constants.js';

/**
 * Returns the role id to add for a newly joined member, or null when no role
 * should be added. A role is added when the guild has a role named
 * ROLE_NAMES.unregistered and the member does not already hold it (or a
 * team role that implies membership).
 */
export function unregisteredRoleIdFor(member, roles) {
  if (!member) return null;

  const unregisteredRole = (roles || []).find((role) => role && role.name === ROLE_NAMES.unregistered);
  if (!unregisteredRole || !unregisteredRole.id) return null;

  const roleNames = member.roleNames || [];
  const roleIds = new Set((member.roleIds || []).map(String));

  if (roleNames.includes(ROLE_NAMES.teamLeader) || roleNames.includes(ROLE_NAMES.teamMember)) {
    return null;
  }
  if (roleIds.has(String(unregisteredRole.id))) return null;
  return String(unregisteredRole.id);
}

export async function handleMemberJoined({ member, roles, guildName, logger, rosterRepository = null }) {
  if (!member || member.bot) return { assignedRoleId: null, assigned: false, registered: false };
  const roleId = unregisteredRoleIdFor(member, roles);
  let assigned = false;
  if (roleId) {
    assigned = Boolean(await member.addRole(roleId, 'Betterment new-member registration'));
    if (assigned) {
      logger?.info?.(
        `Assigned ${ROLE_NAMES.unregistered} role to ${member.userId} in ${guildName || member.guildId}.`,
      );
    }
  }

  let registered = false;
  if (rosterRepository && member?.userId) {
    try {
      const existing = typeof rosterRepository.findMember === 'function'
        ? await rosterRepository.findMember(member.guildId, member.userId).catch(() => null)
        : null;
      await rosterRepository.upsertMember(member.guildId, member.userId, {
        username: member.username ?? existing?.username ?? '',
        displayName: member.displayName ?? existing?.displayName ?? '',
        kind: (member.roleNames || []).includes(ROLE_NAMES.teamLeader) ? 'leader' : 'member',
        roleTitle: (member.roleNames || []).includes(ROLE_NAMES.teamLeader)
          ? ROLE_NAMES.teamLeader
          : (member.roleNames || []).includes(ROLE_NAMES.teamMember)
            ? ROLE_NAMES.teamMember
            : ROLE_NAMES.unregistered,
        profile: existing?.profile || {},
      });
      registered = true;
      logger?.info?.(
        `Registered member ${member.userId} in the roster for guild ${member.guildId}.`,
      );
    } catch (err) {
      logger?.warn?.(`New-member roster registration failed: ${err?.message || err}`);
    }
  }

  return { assignedRoleId: roleId, assigned, registered };
}
