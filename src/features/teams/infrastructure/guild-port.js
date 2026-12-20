// Guild-structure port backed by a discord.js Guild (also tolerant of fakes).

import { getCachedGuildMember, getMemberRoleTitle, seekerSummary, resolveGuildMember } from '../../../shared/discord/member-gateway.js';

function cacheValues(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (collection.cache && typeof collection.cache.values === 'function') return [...collection.cache.values()];
  if (typeof collection.values === 'function') return [...collection.values()];
  if (typeof collection === 'object') return Object.values(collection);
  return [];
}

export function createGuildPort(guild, { excludedTeamRoles = [] } = {}) {
  const excluded = new Set(excludedTeamRoles || []);

  function roles() {
    return cacheValues(guild?.roles);
  }
  function channels() {
    return cacheValues(guild?.channels);
  }

  return {
    guild,
    async listTeamRoles() {
      return roles()
        .filter((role) => role && role.id !== guild?.id && /^Team\s+\d+$/.test(String(role.name || '').trim()) && !excluded.has(role.name))
        .map((role) => ({ id: String(role.id), name: role.name }));
    },
    async findPrivateTeamChannel({ roleId }) {
      const targetRoleId = String(roleId);
      for (const channel of channels()) {
        if (!channel) continue;
        const textBased = typeof channel.isTextBased === 'function' ? channel.isTextBased() : channel.type === 0 || channel.type === undefined;
        if (!textBased) continue;
        const overwrites = channel.permissionOverwrites?.cache || channel.permissionOverwrites;
        const getOw = (id) => (overwrites?.get ? overwrites.get(id) : overwrites?.[id]);
        const roleOw = getOw(targetRoleId);
        const everyoneOw = getOw(String(guild?.id));
        const roleAllows = roleOw?.allow?.has ? roleOw.allow.has('ViewChannel') : roleOw?.allow === true;
        const everyoneDenies = everyoneOw?.deny?.has ? everyoneOw.deny.has('ViewChannel') : everyoneOw?.deny === true;
        if (roleAllows && everyoneDenies) {
          return { id: String(channel.id), name: channel.name, isPrivateForRoleId: true };
        }
      }
      return null;
    },
    async listRoleMembers({ roleId }) {
      const role = guild?.roles?.cache?.get?.(String(roleId)) || roles().find((r) => String(r?.id) === String(roleId));
      let members = [];
      if (role && role.members) members = cacheValues(role.members);
      if (!members.length) {
        members = cacheValues(guild?.members).filter((member) => {
          const ids = Array.isArray(member?.roles) ? member.roles.map((r) => String(r?.id ?? r)) : [];
          const inCache = member?.roles?.cache?.has?.(String(roleId));
          return inCache || ids.includes(String(roleId));
        });
      }
      return members.map(seekerSummary).filter(Boolean);
    },
    async getRoleById(roleId) {
      const role = guild?.roles?.cache?.get?.(String(roleId)) || roles().find((r) => String(r?.id) === String(roleId));
      return role || null;
    },
    async listMembersWithRoleNames(names) {
      const wanted = new Set(names || []);
      const seen = new Set();
      const out = [];
      for (const member of cacheValues(guild?.members)) {
        const summary = seekerSummary(member);
        if (!summary || summary.bot || seen.has(summary.userId)) continue;
        if (!wanted.has(summary.roleTitle)) continue;
        seen.add(summary.userId);
        out.push(summary);
      }
      return out;
    },
    async resolveMember(userId) {
      return resolveGuildMember(guild, userId);
    },
    getCachedMember(userId) {
      return getCachedGuildMember(guild, userId);
    },
    getMemberRoleTitle,
  };
}
