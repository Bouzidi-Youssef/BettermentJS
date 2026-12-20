// discord.js adapter for the guildMemberAdd event. Normalizes the member and
// roles, then delegates to the roster application handler. Best-effort: the
// Unregistered role is created by /setup; if it does not exist yet, the join
// is simply logged and /setup can be rerun.

import { handleMemberJoined } from '../application/member-joined.js';

function roleNamesOf(member) {
  const cache = member?.roles?.cache;
  if (cache && typeof cache.values === 'function') {
    return [...cache.values()].map((role) => role?.name).filter(Boolean);
  }
  return (Array.isArray(member?.roles) ? member.roles : [])
    .map((role) => (typeof role === 'string' ? role : role?.name))
    .filter(Boolean);
}

function roleIdsOf(member) {
  try {
    const cache = member?.roles?.cache;
    if (cache && typeof cache.keys === 'function') return [...cache.keys()].map(String);
  } catch {
    // Fall through to role objects.
  }
  return (Array.isArray(member?.roles) ? member.roles : [])
    .map((role) => (typeof role === 'string' ? role : role?.id))
    .filter(Boolean)
    .map(String);
}

function rolesOf(guild) {
  const cache = guild?.roles?.cache;
  if (cache && typeof cache.values === 'function') {
    return [...cache.values()].map((role) => ({ id: String(role.id), name: role.name }));
  }
  return [];
}

export function createGuildMemberAddHandler({ logger, rosterRepository = null }) {
  return async function handleGuildMemberAdd(member) {
    try {
      const normalized = {
        userId: String(member?.id ?? member?.user?.id ?? ''),
        guildId: String(member?.guildId ?? member?.guild?.id ?? ''),
        username: member?.user?.username ?? member?.username ?? '',
        displayName: member?.displayName || member?.user?.globalName || member?.user?.username || '',
        bot: Boolean(member?.user?.bot ?? member?.bot),
        roleNames: roleNamesOf(member),
        roleIds: roleIdsOf(member),
        async addRole(roleId, reason) {
          if (typeof member?.roles?.add !== 'function') return false;
          const guild = member.guild;
          let role = guild?.roles?.cache?.get?.(String(roleId)) ?? null;
          if (!role && typeof guild?.roles?.fetch === 'function') {
            try {
              role = await guild.roles.fetch(String(roleId));
            } catch {
              role = null;
            }
          }
          if (!role) return false;
          await member.roles.add(role, reason);
          return true;
        },
      };

      return await handleMemberJoined({
        member: normalized,
        roles: rolesOf(member?.guild),
        guildName: member?.guild?.name,
        logger,
        rosterRepository,
      });
    } catch (error) {
      logger?.warn?.(`Unregistered role assignment failed on join: ${error?.message || error}`);
      return { assignedRoleId: null, registered: false };
    }
  };
}
