// Minimal Discord message port for panel refresh / embed edits.

import { toMessagePayloadForMessage } from './render.js';

export function createDiscordMessagePort({ client }) {
  return {
    async editMessage({ channelId, messageId, embed, embeds, components, container, v2 }) {
      try {
        const channel = await client.channels.fetch(String(channelId));
        if (!channel || typeof channel.messages?.fetch !== 'function') return false;
        const message = await channel.messages.fetch(String(messageId));
        if (!message) return false;
        await message.edit(toMessagePayloadForMessage(message, { embed, embeds, components, container, v2 }));
        return true;
      } catch {
        return false;
      }
    },
    async fetchMessage({ channelId, messageId }) {
      const channel = await client.channels.fetch(String(channelId));
      if (!channel || typeof channel.messages?.fetch !== 'function') return null;
      return channel.messages.fetch(String(messageId));
    },
  };
}
