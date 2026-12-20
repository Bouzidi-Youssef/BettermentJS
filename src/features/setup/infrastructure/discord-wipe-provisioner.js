// Discord adapter for /wipe. Lists every guild channel (threads are removed
// with their parent channels) and deletes them by id.

import { ChannelType } from 'discord.js';

const THREAD_TYPES = new Set([
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
  ChannelType.AnnouncementThread,
]);

function collectionValues(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (typeof collection.values === 'function') return [...collection.values()];
  return Object.values(collection);
}

export function createDiscordWipeProvisioner({ guild } = {}) {
  if (!guild) throw new Error('A Discord guild is required for wipe.');
  const knownChannels = new Map();

  return {
    async listChannels() {
      let collection = guild.channels?.cache ?? null;
      if (typeof guild.channels?.fetch === 'function') {
        try {
          collection = await guild.channels.fetch();
        } catch {
          // Fall back to the cache if the full fetch fails.
        }
      }

      knownChannels.clear();
      const channels = [];
      for (const channel of collectionValues(collection)) {
        if (!channel || channel.id === null || channel.id === undefined) continue;
        if (THREAD_TYPES.has(Number(channel.type))) continue;
        const id = String(channel.id);
        knownChannels.set(id, channel);
        channels.push({
          id,
          name: channel.name ?? id,
          isCategory: Number(channel.type) === Number(ChannelType.GuildCategory),
        });
      }
      return channels;
    },

    async deleteChannel(channelId) {
      const id = String(channelId);
      let channel = knownChannels.get(id) ?? null;
      if (!channel && typeof guild.channels?.fetch === 'function') {
        try {
          channel = await guild.channels.fetch(id);
        } catch {
          channel = null;
        }
      }
      if (!channel) return false;
      if (typeof channel.delete !== 'function') {
        throw new Error(`Channel '${id}' does not support deletion.`);
      }
      await channel.delete('Betterment server wipe');
      return true;
    },
  };
}
