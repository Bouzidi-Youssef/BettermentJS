// Discord adapter for /setup. Pure layout policy comes from domain/server-layout.js;
// this module is the only place that talks to discord.js for provisioning.

import { ChannelType, PermissionsBitField } from 'discord.js';
import { ROLE_NAMES } from '../../../config/constants.js';

const CHANNEL_TYPES = {
  text: ChannelType.GuildText,
  voice: ChannelType.GuildVoice,
  forum: ChannelType.GuildForum,
};

const PERMISSION_FLAGS = {
  view: PermissionsBitField.Flags.ViewChannel,
  read: PermissionsBitField.Flags.ReadMessageHistory,
  send: PermissionsBitField.Flags.SendMessages,
  sendInThreads: PermissionsBitField.Flags.SendMessagesInThreads,
  createThreads: PermissionsBitField.Flags.CreatePublicThreads,
  polls: PermissionsBitField.Flags.SendPolls,
  embed: PermissionsBitField.Flags.EmbedLinks,
  attach: PermissionsBitField.Flags.AttachFiles,
  connect: PermissionsBitField.Flags.Connect,
  speak: PermissionsBitField.Flags.Speak,
};

const OVERWRITE_TYPE = { role: 0, member: 1 };

function cacheValues(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (collection.cache && typeof collection.cache.values === 'function') return [...collection.cache.values()];
  if (typeof collection.values === 'function') return [...collection.values()];
  if (typeof collection === 'object') return Object.values(collection);
  return [];
}

function guildRoles(guild) {
  return cacheValues(guild?.roles);
}

function guildChannels(guild) {
  return cacheValues(guild?.channels);
}

function findRoleByName(guild, name) {
  return guildRoles(guild).find((role) => role && role.name === name) ?? null;
}

function findCategoryByName(guild, name) {
  return guildChannels(guild).find(
    (channel) => channel && channel.name === name && Number(channel.type) === Number(ChannelType.GuildCategory),
  ) ?? null;
}

function findChannelByName(guild, name, type) {
  return guildChannels(guild).find(
    (channel) => channel && channel.name === name && Number(channel.type) === Number(type),
  ) ?? null;
}

export function createDiscordSetupProvisioner({ guild, moderatorRoleNames = [], botUserId = null } = {}) {
  if (!guild) throw new Error('A Discord guild is required for setup.');

  const everyoneId = String(guild.roles?.everyone?.id ?? guild.id);
  const resolvedBotId = botUserId ? String(botUserId) : (guild.members?.me?.id ? String(guild.members.me.id) : (guild.client?.user?.id ? String(guild.client.user.id) : null));

  function staffRoles() {
    const ids = new Set();
    return guildRoles(guild).filter((role) => {
      if (!role || !role.name || !moderatorRoleNames.includes(role.name)) return false;
      if (String(role.id) === everyoneId) return false;
      if (ids.has(String(role.id))) return false;
      ids.add(String(role.id));
      return true;
    });
  }

  function targetsFor(roleKey) {
    switch (roleKey) {
      case 'everyone':
        return [{ id: everyoneId, type: OVERWRITE_TYPE.role }];
      case 'staff':
        return staffRoles().map((role) => ({ id: String(role.id), type: OVERWRITE_TYPE.role }));
      case 'teamLeader': {
        const role = findRoleByName(guild, ROLE_NAMES.teamLeader);
        return role ? [{ id: String(role.id), type: OVERWRITE_TYPE.role }] : [];
      }
      case 'teamMember': {
        const role = findRoleByName(guild, ROLE_NAMES.teamMember);
        return role ? [{ id: String(role.id), type: OVERWRITE_TYPE.role }] : [];
      }
      case 'unregistered': {
        const role = findRoleByName(guild, ROLE_NAMES.unregistered);
        return role ? [{ id: String(role.id), type: OVERWRITE_TYPE.role }] : [];
      }
      case 'bot':
        return resolvedBotId ? [{ id: resolvedBotId, type: OVERWRITE_TYPE.member }] : [];
      default:
        return [];
    }
  }

  function resolveOverwrites(policy = []) {
    const merged = new Map();
    for (const rule of policy) {
      const targets = targetsFor(rule.role);
      if (!targets.length) continue;
      for (const target of targets) {
        const key = `${target.type}:${target.id}`;
        const entry = merged.get(key) || {
          id: target.id,
          type: target.type,
          allow: new Set(),
          deny: new Set(),
        };
        for (const permission of rule.allow || []) {
          const flags = PERMISSION_FLAGS[permission];
          for (const flag of Array.isArray(flags) ? flags : [flags]) {
            if (flag === undefined) continue;
            entry.allow.add(flag);
            entry.deny.delete(flag);
          }
        }
        for (const permission of rule.deny || []) {
          const flags = PERMISSION_FLAGS[permission];
          for (const flag of Array.isArray(flags) ? flags : [flags]) {
            if (flag === undefined) continue;
            entry.deny.add(flag);
            entry.allow.delete(flag);
          }
        }
        merged.set(key, entry);
      }
    }
    return [...merged.values()].map((entry) => ({
      id: entry.id,
      type: entry.type,
      allow: [...entry.allow],
      deny: [...entry.deny],
    }));
  }

  function allKnownFlags() {
    return Object.values(PERMISSION_FLAGS).flatMap((flag) => Array.isArray(flag) ? flag : [flag]);
  }

  function permissionBits(value) {
    if (value === null || value === undefined) return 0n;
    if (typeof value === 'bigint') return value;
    if (typeof value === 'number') return BigInt(value);
    if (Array.isArray(value)) return value.reduce((acc, flag) => acc | BigInt(flag), 0n);
    if (typeof value.bitfield === 'bigint') return value.bitfield;
    if (typeof value.bitfield === 'number') return BigInt(value.bitfield);
    if (typeof value.has === 'function') {
      let bits = 0n;
      for (const flag of allKnownFlags()) {
        try { if (value.has(flag)) bits |= BigInt(flag); } catch { /* ignore */ }
      }
      return bits;
    }
    return 0n;
  }

  function normalizedOverwrites(list) {
    return (list || []).filter(Boolean).map((entry) => ({
      id: String(entry.id),
      type: Number(entry.type),
      allow: permissionBits(entry.allow),
      deny: permissionBits(entry.deny),
    }));
  }

  function existingOverwrites(channel) {
    const ow = channel?.permissionOverwrites;
    if (!ow) return [];
    const list = Array.isArray(ow)
      ? ow
      : ow.cache
        ? [...ow.cache.values()]
        : typeof ow.values === 'function'
          ? [...ow.values()]
          : Object.values(ow);
    return normalizedOverwrites(list);
  }

  function overwritesMatch(desired, existing) {
    if (desired.length !== existing.length) return false;
    const byKey = new Map(existing.map((e) => [`${e.type}:${e.id}`, e]));
    return desired.every((d) => {
      const e = byKey.get(`${d.type}:${d.id}`);
      return e && e.allow === d.allow && e.deny === d.deny;
    });
  }

  async function editPermissions(channel, policy) {
    const overwrites = resolveOverwrites(policy);
    if (!overwrites.length || typeof channel.edit !== 'function') return false;
    // Steady-state reruns: skip the API edit entirely when the channel
    // already carries exactly the desired overwrites.
    const desired = normalizedOverwrites(overwrites);
    if (overwritesMatch(desired, existingOverwrites(channel))) return false;
    await channel.edit({ permissionOverwrites: overwrites, reason: 'Betterment server setup' });
    return true;
  }

  return {
    // Forum channels require the COMMUNITY guild feature. Discord makes
    // COMMUNITY a mutable feature gated on ADMINISTRATOR (Modify Guild
    // `features`), so an admin bot enables it itself — preserving every
    // feature the guild already has, since the patch replaces the set.
    async ensureCommunityFeatures() {
      const current = guild.features ? [...guild.features] : [];
      if (current.includes('COMMUNITY')) return { enabled: true, created: false };
      if (typeof guild.edit !== 'function') throw new Error('Cannot enable Community features: guild.edit is unavailable.');
      await guild.edit({ features: [...current, 'COMMUNITY'] }, 'Betterment server setup');
      return { enabled: true, created: true };
    },

    async ensureRole({ name, color = 0, hoist = false, mentionable = false }) {
      const existing = findRoleByName(guild, name);
      if (existing) return { id: String(existing.id), name: existing.name, created: false };
      if (typeof guild.roles?.create !== 'function') {
        throw new Error(`Cannot create role '${name}'.`);
      }
      const created = await guild.roles.create({
        name,
        color,
        hoist: Boolean(hoist),
        mentionable: Boolean(mentionable),
        reason: 'Betterment server setup',
      });
      if (!created) throw new Error(`Failed to create role '${name}'.`);
      return { id: String(created.id), name: created.name || name, created: true };
    },

    async ensureCategory({ name, policy = [] }) {
      const existing = findCategoryByName(guild, name);
      if (existing) {
        const permissionsUpdated = await editPermissions(existing, policy);
        return { id: String(existing.id), name: existing.name || name, created: false, permissionsUpdated };
      }
      if (typeof guild.channels?.create !== 'function') {
        throw new Error(`Cannot create category '${name}'.`);
      }
      const options = {
        name,
        type: ChannelType.GuildCategory,
        reason: 'Betterment server setup',
      };
      const overwrites = resolveOverwrites(policy);
      if (overwrites.length) options.permissionOverwrites = overwrites;
      const created = await guild.channels.create(options);
      if (!created) throw new Error(`Failed to create category '${name}'.`);
      return { id: String(created.id), name: created.name || name, created: true, permissionsUpdated: false };
    },

    async ensureChannel({ name, type = 'text', parentId = null, policy = [], position = null }) {
      const discordType = CHANNEL_TYPES[type] ?? ChannelType.GuildText;
      const existing = findChannelByName(guild, name, discordType);
      let channel = existing;
      let created = false;
      let permissionsUpdated = false;
      let moved = false;
      if (existing) {
        // Reparent when the declared category differs (e.g. a channel moved
        // between categories in layout). Do this before permission/position
        // work so sibling positioning sees the right parent.
        const currentParentId = existing.parentId ?? existing.parent?.id ?? existing.parent ?? '';
        if (parentId && String(currentParentId) !== String(parentId) && typeof existing.edit === 'function') {
          try {
            await existing.edit({ parent: String(parentId), reason: 'Betterment server setup' });
            existing.parentId = String(parentId);
            channel = existing;
            moved = true;
          } catch { /* best effort */ }
        }
        permissionsUpdated = await editPermissions(existing, policy);
      } else {
        if (typeof guild.channels?.create !== 'function') {
          throw new Error(`Cannot create channel '${name}'.`);
        }
        const options = {
          name,
          type: discordType,
          reason: 'Betterment server setup',
        };
        if (parentId) options.parent = String(parentId);
        const overwrites = resolveOverwrites(policy);
        if (overwrites.length) options.permissionOverwrites = overwrites;
        channel = await guild.channels.create(options);
        if (!channel) throw new Error(`Failed to create channel '${name}'.`);
        created = true;
      }
      // Optional sibling position (number index, or 'last' for the end).
      // Best effort: creation order alone does not guarantee it on
      // pre-existing servers where channels already sit elsewhere.
      if (position !== null && position !== undefined && parentId && typeof guild.channels?.setPosition === 'function') {
        try {
          const siblings = guildChannels(guild)
            .filter((c) => c && String(c.parentId ?? c.parent?.id ?? c.parent ?? '') === String(parentId))
            .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
          const index = siblings.findIndex((c) => String(c.id) === String(channel.id));
          const target = position === 'last'
            ? (index === -1 ? siblings.length : siblings.length - 1)
            : position;
          if (index !== target) {
            await guild.channels.setPosition(channel, target).catch(() => null);
          }
        } catch { /* best effort */ }
      }
      return { id: String(channel.id), name: channel.name || name, created, permissionsUpdated, moved };
    },

    async findCategory({ name }) {
      const category = findCategoryByName(guild, name);
      return category ? { id: String(category.id), name: category.name } : null;
    },

    getWarnings() {
      const warnings = [];
      if (moderatorRoleNames.length && staffRoles().length === 0) {
        warnings.push(`No roles matching MODERATOR_ROLES (${moderatorRoleNames.join(', ')}) were found. Staff-only channels are visible to administrators only until those roles exist; create them and run /setup again.`);
      }
      if (!resolvedBotId) {
        warnings.push('Could not resolve the bot member; bot-specific channel overwrites were skipped.');
      }
      return warnings;
    },
  };
}
