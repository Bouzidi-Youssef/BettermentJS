// Discord-backed provisioner adapter (thin). Methods are no-ops when the
// guild/role/channel cannot be resolved; callers own error reporting.

import { ChannelType, PermissionsBitField } from 'discord.js';
import { ROLE_NAMES } from '../../../config/constants.js';
import { resolveGuildMember } from '../../../shared/discord/member-gateway.js';

function cacheValues(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (collection.cache && typeof collection.cache.values === 'function') return [...collection.cache.values()];
  if (typeof collection.values === 'function') return [...collection.values()];
  if (typeof collection === 'object') return Object.values(collection);
  return [];
}

function findRole(guild, name) {
  if (!guild || !guild.roles) return null;
  return cacheValues(guild.roles).find((r) => r && r.name === name) ?? null;
}
function findRoleById(guild, id) {
  if (!guild || id === null || id === undefined) return null;
  return guild.roles?.cache?.get?.(String(id)) || cacheValues(guild.roles).find((r) => String(r?.id) === String(id)) || null;
}
function channelParentId(channel) {
  return String(channel?.parentId ?? channel?.parent?.id ?? '');
}
function findChannel(guild, name, categoryId = null) {
  if (!guild || !guild.channels) return null;
  const wanted = String(name).toLowerCase();
  const parent = categoryId === null || categoryId === undefined ? null : String(categoryId);
  return cacheValues(guild.channels).find((c) => {
    if (!c || c.name !== wanted) return false;
    if (parent && channelParentId(c) !== parent) return false;
    return true;
  }) ?? null;
}
function findCategory(guild, name) {
  if (!guild || !guild.channels) return null;
  return cacheValues(guild.channels).find(
    (c) => c && c.name === String(name) && Number(c.type) === Number(ChannelType.GuildCategory),
  ) ?? null;
}
function findCategoryById(guild, id) {
  if (!guild || id === null || id === undefined) return null;
  const direct = findChannelById(guild, id);
  if (direct && Number(direct.type) === Number(ChannelType.GuildCategory)) return direct;
  return cacheValues(guild.channels).find(
    (c) => c && String(c.id) === String(id) && Number(c.type) === Number(ChannelType.GuildCategory),
  ) ?? null;
}
function findChannelById(guild, id) {
  if (!guild || id === null || id === undefined) return null;
  if (guild.channels?.cache?.get) {
    const hit = guild.channels.cache.get(String(id));
    if (hit) return hit;
  }
  return cacheValues(guild.channels).find((c) => String(c?.id) === String(id)) ?? null;
}

export function createDiscordTeamProvisioner({
  guild,
  categoryId = null,
  moderatorRoleNames = [],
  botUserId = null,
} = {}) {
  const everyoneId = String(guild?.roles?.everyone?.id ?? guild?.id ?? '');
  const resolvedBotId = botUserId
    ? String(botUserId)
    : (guild?.members?.me?.id ? String(guild.members.me.id) : (guild?.client?.user?.id ? String(guild.client.user.id) : null));

  function staffRoles() {
    const ids = new Set();
    return cacheValues(guild?.roles).filter((role) => {
      if (!role || !role.name || !moderatorRoleNames.includes(role.name)) return false;
      if (String(role.id) === everyoneId) return false;
      if (ids.has(String(role.id))) return false;
      ids.add(String(role.id));
      return true;
    });
  }

  // Temp voice channel overwrites, derived from the stored privacy
  // flags + trust/block lists: @everyone follows locked/visible/chat
  // flags, the owner and trusted members keep explicit allows (which win
  // over the @everyone denies), blocked members are denied outright.
  function tempVoiceOverwrites({ ownerUserId = null, locked = false, visible = true, chatOpen = true, trustedUserIds = [], blockedUserIds = [] } = {}) {
    const f = PermissionsBitField.Flags;
    const everyoneAllow = [f.ReadMessageHistory, f.Speak];
    const everyoneDeny = [];
    if (visible) everyoneAllow.push(f.ViewChannel); else everyoneDeny.push(f.ViewChannel);
    if (locked) everyoneDeny.push(f.Connect); else everyoneAllow.push(f.Connect);
    if (chatOpen) everyoneAllow.push(f.SendMessages); else everyoneDeny.push(f.SendMessages);
    const overwrites = [{ id: everyoneId, type: 0, allow: everyoneAllow, deny: everyoneDeny }];
    const ownerId = ownerUserId != null ? String(ownerUserId) : null;
    const seen = new Set();
    const pushMember = (userId, allow, deny) => {
      const id = String(userId);
      if (!id || id === everyoneId || seen.has(id)) return;
      seen.add(id);
      overwrites.push({ id, type: 1, allow, deny });
    };
    if (ownerId) pushMember(ownerId, [f.ViewChannel, f.ReadMessageHistory, f.Connect, f.Speak, f.SendMessages, f.MoveMembers], []);
    if (resolvedBotId) pushMember(resolvedBotId, [f.ViewChannel, f.ReadMessageHistory, f.Connect, f.Speak, f.SendMessages], []);
    for (const userId of trustedUserIds || []) {
      pushMember(userId, [f.ViewChannel, f.ReadMessageHistory, f.Connect, f.Speak, f.SendMessages], []);
    }
    for (const userId of blockedUserIds || []) {
      pushMember(userId, [], [f.ViewChannel, f.Connect, f.Speak, f.SendMessages]);
    }
    return overwrites;
  }

  async function fetchChannelById(channelId) {
    const cached = findChannelById(guild, channelId);
    if (cached) return cached;
    if (guild && typeof guild.channels?.fetch === 'function') {
      try { return await guild.channels.fetch(String(channelId)); } catch { return null; }
    }
    return null;
  }

  // Archive category/channels are staff-only and read-only: @everyone is
  // denied view, moderators get view/history, and the bot can still manage
  // and export them. Applied explicitly to the category and moved channels
  // so archived chats are hidden from members.
  function archiveOverwrites() {
    const flags = PermissionsBitField.Flags;
    const overwrites = [{
      id: everyoneId,
      type: 0,
      allow: [],
      deny: [
        flags.ViewChannel,
        flags.ReadMessageHistory,
        flags.SendMessages,
        flags.EmbedLinks,
        flags.AttachFiles,
      ],
    }];
    for (const role of staffRoles()) {
      overwrites.push({
        id: String(role.id),
        type: 0,
        allow: [flags.ViewChannel, flags.ReadMessageHistory],
        deny: [flags.SendMessages, flags.EmbedLinks, flags.AttachFiles],
      });
    }
    if (resolvedBotId) {
      overwrites.push({
        id: resolvedBotId,
        type: 1,
        allow: [
          flags.ViewChannel,
          flags.ReadMessageHistory,
          flags.SendMessages,
          flags.EmbedLinks,
          flags.AttachFiles,
        ],
        deny: [],
      });
    }
    return overwrites;
  }

  async function applyArchiveOverwrites(channel) {
    const overwrites = archiveOverwrites();
    try {
      if (typeof channel.edit === 'function') {
        await channel.edit({
          permissionOverwrites: overwrites,
          reason: 'Marathon archive permissions',
        });
        return true;
      }
      if (typeof channel.permissionOverwrites?.set === 'function') {
        await channel.permissionOverwrites.set(overwrites, 'Marathon archive permissions');
        return true;
      }
    } catch { /* keep existing @everyone-deny overwrites if this fails */ }
    return false;
  }

  return {
    async ensureTeamRole({ name }) {
      const existing = findRole(guild, name);
      if (existing) return existing;
      if (!guild || typeof guild.roles?.create !== 'function') return null;
      return guild.roles.create({ name, reason: `Marathon start for ${name}` });
    },
    async ensureCategory({ name, belowName = null, staffOnly = false }) {
      let category = findCategory(guild, name);
      if (!category) {
        if (!guild || typeof guild.channels?.create !== 'function') return null;
        const options = {
          name,
          type: ChannelType.GuildCategory,
          reason: staffOnly ? 'Marathon archive category' : 'Marathon team channels',
        };
        if (staffOnly) options.permissionOverwrites = archiveOverwrites();
        category = await guild.channels.create(options);
        if (!category) return null;
      } else if (staffOnly && typeof category.edit === 'function') {
        await category.edit({
          permissionOverwrites: archiveOverwrites(),
          reason: 'Marathon archive permissions',
        });
      }
      // Keep the category directly below `belowName` (the guilds category
      // sits under the marathon category in the setup layout). Positioning
      // is best-effort and must never fail marathon start.
      if (belowName && typeof guild?.channels?.setPosition === 'function') {
        try {
          const below = findCategory(guild, belowName);
          if (below && String(below.id) !== String(category.id)) {
            const categories = cacheValues(guild.channels)
              .filter((c) => c && Number(c.type) === Number(ChannelType.GuildCategory))
              .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
            const categoryIndex = categories.findIndex((c) => String(c.id) === String(category.id));
            const belowIndex = categories.findIndex((c) => String(c.id) === String(below.id));
            if (belowIndex !== -1 && categoryIndex !== belowIndex + 1) {
              await guild.channels.setPosition(category, (below.position ?? belowIndex) + 1).catch(() => null);
            }
          }
        } catch { /* best effort */ }
      }
      return category;
    },
    async ensurePrivateTeamChannel({ channelName, teamRole, categoryId: perCallCategoryId = null }) {
      const resolvedCategoryId = perCallCategoryId ?? categoryId;
      // Only reuse a channel inside the active marathon category: archived
      // team channels from the previous marathon may share the same name.
      const existing = findChannel(guild, channelName, resolvedCategoryId);
      if (existing) return existing;
      if (!guild || typeof guild.channels?.create !== 'function') return null;
      const role = findRole(guild, teamRole);
      const overwrites = [
        { id: guild.roles?.everyone?.id ?? guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
      ];
      if (role) overwrites.push({ id: role.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] });
      const options = { name: channelName, type: ChannelType.GuildText, permissionOverwrites: overwrites, reason: `Marathon channel for ${teamRole}` };
      if (resolvedCategoryId) options.parent = String(resolvedCategoryId);
      return guild.channels.create(options);
    },
    async assignMemberRole({ userId, roleName, roleId }) {
      const member = await resolveGuildMember(guild, userId);
      if (!member) return false;
      const role = (roleId ? findRoleById(guild, roleId) : null) || findRole(guild, roleName || ROLE_NAMES.teamMember);
      if (!role) return false;
      if (member.roles?.cache?.has?.(role.id)) return false;
      if (typeof member.roles?.add === 'function') {
        await member.roles.add(role, 'Marathon team assignment');
        return true;
      }
      return false;
    },
    async stripMemberRoles({ userIds, roleNames, roleIds }) {
      const names = roleNames && roleNames.length ? roleNames : [ROLE_NAMES.teamLeader, ROLE_NAMES.teamMember];
      const rolesToRemove = (roleIds || []).map((id) => findRoleById(guild, id)).filter(Boolean);
      for (const name of names) {
        const role = findRole(guild, name);
        if (role && !rolesToRemove.includes(role)) rolesToRemove.push(role);
      }
      const ids = Array.isArray(userIds) ? userIds : [];
      let next = 0;
      const workers = Array.from({ length: Math.max(1, Math.min(6, ids.length || 1)) }, async () => {
        while (next < ids.length) {
          const userId = ids[next++];
          const member = await resolveGuildMember(guild, userId);
          if (!member) continue;
          for (const role of rolesToRemove) {
            if (member.roles?.cache?.has?.(role.id) && typeof member.roles?.remove === 'function') {
              await member.roles.remove(role, 'Marathon end').catch(() => {});
            }
          }
        }
      });
      await Promise.all(workers);
    },
    async moveChannel({ channelId, channelName, categoryId, categoryName = null, staffOnly = false }) {
      const category = (categoryId ? findCategoryById(guild, categoryId) : null)
        || (categoryName ? findCategory(guild, categoryName) : null);
      const targetId = category?.id ?? categoryId ?? null;
      if (!targetId) return null;
      const channel = (channelId ? findChannelById(guild, channelId) : null) || findChannel(guild, channelName);
      if (!channel) return null;
      try {
        if (typeof channel.setParent === 'function') {
          await channel.setParent(String(targetId), { lockPermissions: false });
        } else if (typeof channel.edit === 'function') {
          await channel.edit({ parent: String(targetId) });
        }
        if (staffOnly) await applyArchiveOverwrites(channel);
      } catch {
        return null;
      }
      return channel;
    },
    async restrictChannelToStaff({ channelId = null, channelName = null } = {}) {
      const channel = (channelId ? findChannelById(guild, channelId) : null) || findChannel(guild, channelName);
      if (!channel) return null;
      const applied = await applyArchiveOverwrites(channel);
      return applied ? channel : null;
    },
    async listCategoryChannels({ categoryId = null, categoryName = null } = {}) {
      const category = (categoryId ? findCategoryById(guild, categoryId) : null)
        || (categoryName ? findCategory(guild, categoryName) : null);
      const targetId = category?.id ? String(category.id) : (categoryId ? String(categoryId) : null);
      if (!targetId) return [];
      return cacheValues(guild.channels)
        .filter((c) => c && channelParentId(c) === targetId)
        .map((c) => ({ id: String(c.id), name: c.name }));
    },
    async deleteChannel({ channelName, channelId }) {
      const channel = (channelId ? findChannelById(guild, channelId) : null) || (channelName ? findChannel(guild, channelName) : null);
      if (!channel) return null;
      if (typeof channel.delete === 'function') await channel.delete('Marathon end').catch(() => null);
      return channel;
    },
    async deleteRole({ roleName, roleId }) {
      const role = (roleId ? findRoleById(guild, roleId) : null) || findRole(guild, roleName);
      if (!role) return null;
      if (typeof role.delete === 'function') await role.delete('Marathon end').catch(() => null);
      return role;
    },
    async renameRole({ roleId, roleName, newName }) {
      const role = (roleId ? findRoleById(guild, roleId) : null) || findRole(guild, roleName);
      if (!role) return null;
      if (!newName || role.name === newName) return role;
      if (typeof role.edit !== 'function') return null;
      await role.edit({ name: newName }).catch(() => null);
      return role;
    },
    async renameChannel({ channelId, channelName, newName }) {
      const channel = (channelId ? findChannelById(guild, channelId) : null) || (channelName ? findChannel(guild, channelName) : null);
      if (!channel || typeof channel.edit !== 'function') return null;
      await channel.edit({ name: newName });
      return channel;
    },
    async getVoiceChannel({ channelId }) {
      return fetchChannelById(channelId);
    },
    async createTempVoiceChannel({ name, parentId = null, userLimit = 0, ownerUserId = null, locked = false, visible = true, chatOpen = true, trustedUserIds = [], blockedUserIds = [] }) {
      if (!guild || typeof guild.channels?.create !== 'function') return null;
      const options = {
        name,
        type: ChannelType.GuildVoice,
        userLimit: Number(userLimit) || 0,
        permissionOverwrites: tempVoiceOverwrites({ ownerUserId, locked, visible, chatOpen, trustedUserIds, blockedUserIds }),
        reason: 'Temp voice channel',
      };
      if (parentId) options.parent = String(parentId);
      try {
        return await guild.channels.create(options);
      } catch {
        return null;
      }
    },
    async deleteTempVoiceChannel({ channelId }) {
      const channel = await fetchChannelById(channelId);
      if (!channel) return null;
      if (typeof channel.delete === 'function') await channel.delete('Temp voice channel ended').catch(() => null);
      return channel;
    },
    async moveMemberToVoiceChannel({ userId, channelId }) {
      const member = await resolveGuildMember(guild, userId).catch(() => null);
      const channel = await fetchChannelById(channelId);
      if (!member || !channel || typeof member.voice?.setChannel !== 'function') return false;
      await member.voice.setChannel(channel);
      return true;
    },
    async disconnectVoiceMember({ userId }) {
      const member = await resolveGuildMember(guild, userId).catch(() => null);
      if (!member || typeof member.voice?.disconnect !== 'function') return false;
      await member.voice.disconnect();
      return true;
    },
    async renameVoiceChannel({ channelId, name }) {
      const channel = await fetchChannelById(channelId);
      if (!channel) return null;
      if (typeof channel.setName === 'function') await channel.setName(name);
      else if (typeof channel.edit === 'function') await channel.edit({ name });
      else return null;
      return channel;
    },
    async setVoiceChannelUserLimit({ channelId, userLimit }) {
      const channel = await fetchChannelById(channelId);
      if (!channel) return null;
      if (typeof channel.setUserLimit === 'function') await channel.setUserLimit(Number(userLimit) || 0);
      else if (typeof channel.edit === 'function') await channel.edit({ userLimit: Number(userLimit) || 0 });
      else return null;
      return channel;
    },
    async applyTempVoicePrivacy({ channelId, ownerUserId = null, locked = false, visible = true, chatOpen = true, trustedUserIds = [], blockedUserIds = [] }) {
      const channel = await fetchChannelById(channelId);
      if (!channel) return null;
      const overwrites = tempVoiceOverwrites({ ownerUserId, locked, visible, chatOpen, trustedUserIds, blockedUserIds });
      if (typeof channel.permissionOverwrites?.set === 'function') {
        await channel.permissionOverwrites.set(overwrites, 'Temp voice privacy');
      } else if (typeof channel.edit === 'function') {
        await channel.edit({ permissionOverwrites: overwrites, reason: 'Temp voice privacy' });
      } else {
        return null;
      }
      return channel;
    },
    async createTeamVoiceChannel({ name, parentId = null, userLimit = 0, memberUserIds = [], locked = false, chatOpen = true }) {
      if (!guild || typeof guild.channels?.create !== 'function') return null;
      const f = PermissionsBitField.Flags;
      const overwrites = [{
        id: everyoneId,
        type: 0,
        allow: [],
        deny: [f.ViewChannel, f.Connect, f.SendMessages, f.Speak],
      }];
      for (const role of staffRoles()) {
        overwrites.push({ id: String(role.id), type: 0, allow: [f.ViewChannel, f.Connect, f.Speak, f.SendMessages, f.ReadMessageHistory], deny: [] });
      }
      if (resolvedBotId) {
        overwrites.push({ id: String(resolvedBotId), type: 1, allow: [f.ViewChannel, f.Connect, f.Speak, f.SendMessages, f.ReadMessageHistory, f.ManageChannels, f.MoveMembers], deny: [] });
      }
      for (const userId of [...new Set((memberUserIds || []).map(String).filter(Boolean))]) {
        const allow = [f.ViewChannel, f.ReadMessageHistory, f.Speak];
        if (!locked) allow.push(f.Connect);
        if (chatOpen) allow.push(f.SendMessages);
        const deny = [];
        if (locked) deny.push(f.Connect);
        if (!chatOpen) deny.push(f.SendMessages);
        overwrites.push({ id: String(userId), type: 1, allow, deny });
      }
      const options = {
        name,
        type: ChannelType.GuildVoice,
        userLimit: Number(userLimit) || 0,
        permissionOverwrites: overwrites,
        reason: 'Team voice channel',
      };
      if (parentId) options.parent = String(parentId);
      try { return await guild.channels.create(options); } catch { return null; }
    },
    async applyTeamVoiceAccess({ channelId, memberUserIds = [], locked = false, chatOpen = true }) {
      const channel = await fetchChannelById(channelId);
      if (!channel) return null;
      const f = PermissionsBitField.Flags;
      const overwrites = [{
        id: everyoneId,
        type: 0,
        allow: [],
        deny: [f.ViewChannel, f.Connect, f.SendMessages, f.Speak],
      }];
      for (const role of staffRoles()) {
        overwrites.push({ id: String(role.id), type: 0, allow: [f.ViewChannel, f.Connect, f.Speak, f.SendMessages, f.ReadMessageHistory], deny: [] });
      }
      if (resolvedBotId) {
        overwrites.push({ id: String(resolvedBotId), type: 1, allow: [f.ViewChannel, f.Connect, f.Speak, f.SendMessages, f.ReadMessageHistory, f.ManageChannels, f.MoveMembers], deny: [] });
      }
      for (const userId of [...new Set((memberUserIds || []).map(String).filter(Boolean))]) {
        const allow = [f.ViewChannel, f.ReadMessageHistory, f.Speak];
        if (!locked) allow.push(f.Connect);
        if (chatOpen) allow.push(f.SendMessages);
        const deny = [];
        if (locked) deny.push(f.Connect);
        if (!chatOpen) deny.push(f.SendMessages);
        overwrites.push({ id: String(userId), type: 1, allow, deny });
      }
      if (typeof channel.permissionOverwrites?.set === 'function') {
        await channel.permissionOverwrites.set(overwrites, 'Team voice access sync');
      } else if (typeof channel.edit === 'function') {
        await channel.edit({ permissionOverwrites: overwrites, reason: 'Team voice access sync' });
      } else {
        return null;
      }
      return channel;
    },
    async getVoiceChannelMemberIds({ channelId }) {
      const channel = await fetchChannelById(channelId);
      if (!channel) return [];
      const members = channel.members;
      if (!members) return [];
      const values = typeof members.values === 'function' ? [...members.values()] : Array.isArray(members) ? members : Object.values(members);
      return values.map((m) => String(m?.id ?? m?.userId ?? '')).filter(Boolean);
    },
  };
}
