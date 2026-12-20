// Discord embed sender: bot and webhook sends with rendered buttons.
// No sent-message logging (dropped subsystem); buttons work via the
// interaction router + button registry.

import { toMessagePayload, toEmbedBuilder } from '../../../shared/discord/render.js';
import { withEphemeral } from '../../../shared/discord/interaction-payload.js';

export function buttonsToComponents(buttons = []) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) {
    rows.push({
      type: 'row',
      components: buttons.slice(i, i + 5).map((b) => ({
        type: 'button',
        label: b.label,
        style: b.style || 'primary',
        emoji: b.emoji,
        customId: b.customId || b.custom_id,
        url: b.url,
        disabled: Boolean(b.disabled),
      })),
    });
  }
  return rows;
}

export function cleanEmbedConfig(config = {}) {
  const { buttons: _ignored, ...rest } = config || {};
  return rest;
}

export function createDiscordEmbedSender({ client } = {}) {
  async function resolveChannel(channelId) {
    if (!channelId) return null;
    try {
      return await client.channels.fetch(String(channelId));
    } catch {
      return client?.channels?.cache?.get?.(String(channelId)) || null;
    }
  }

  async function sendToChannel({ channel, embed, buttons }) {
    return channel.send(toMessagePayload({
      embed: cleanEmbedConfig(embed),
      components: buttonsToComponents(buttons),
      forceLegacy: true,
    }));
  }

  async function sendWithBot({ channelId, channel, embed, buttons }) {
    const target = channel || (await resolveChannel(channelId));
    if (!target || typeof target.send !== 'function') throw new Error(`Channel '${channelId}' not found.`);
    return sendToChannel({ channel: target, embed, buttons });
  }

  async function sendWithWebhook({ channel, embed, buttons, webhookName = 'EmbedSender', avatarBytes = null }) {
    if (!channel || typeof channel.createWebhook !== 'function') throw new Error('Channel does not support webhooks.');
    const webhook = await channel.createWebhook({ name: webhookName, avatar: avatarBytes, reason: 'Sending embed' });
    try {
      return await webhook.send({
        ...toMessagePayload({
          embed: cleanEmbedConfig(embed),
          components: buttonsToComponents(buttons),
          forceLegacy: true,
        }),
        username: webhookName,
        wait: true,
      });
    } finally {
      await webhook.delete('Cleanup after embed send').catch(() => {});
    }
  }

  async function send({ guildId, embedName, embed, buttons = [], channelId, ephemeral = true, interaction }) {
    const payload = toMessagePayload({
      embed: cleanEmbedConfig(embed),
      components: buttonsToComponents(buttons),
      forceLegacy: true,
    });
    if (interaction && ephemeral !== false) {
      const ephemeralPayload = withEphemeral(payload, true);
      if (typeof interaction.followUp === 'function') return interaction.followUp(ephemeralPayload);
      if (interaction.followup?.send) return interaction.followup.send(ephemeralPayload);
      if (typeof interaction.reply === 'function' && !interaction.replied && !interaction.deferred) {
        return interaction.reply(ephemeralPayload);
      }
      if (interaction.response?.sendMessage) return interaction.response.sendMessage(ephemeralPayload);
    }
    return sendWithBot({ channelId, embed, buttons });
  }

  function classifySendError(err, method) {
    const forbiddenCodes = [50001, 50013];
    if (err && (forbiddenCodes.includes(err.code) || err.status === 403)) {
      return method === 'webhook' ? 'forbidden (no webhook perms)' : 'forbidden';
    }
    if (err && err.status) return `http error: ${err.status}`;
    return `error: ${err?.message || String(err)}`;
  }

  async function sendToTargets({ targets = [], embed, buttons = [], method = 'bot', webhookName = 'EmbedSender', avatarBytes = null }) {
    const results = {};
    for (const target of targets) {
      const channelId = String(target.id ?? target.channel?.id ?? '');
      if (!target.channel) {
        results[channelId] = 'channel not found';
        continue;
      }
      try {
        const message = method === 'webhook'
          ? await sendWithWebhook({ channel: target.channel, embed, buttons, webhookName, avatarBytes })
          : await sendToChannel({ channel: target.channel, embed, buttons });
        results[channelId] = `sent (${message?.id ?? 'unknown'})`;
      } catch (err) {
        results[channelId] = classifySendError(err, method);
      }
    }
    return results;
  }

  return {
    send,
    sendToChannel,
    sendWithBot,
    sendWithWebhook,
    sendToTargets,
    toEmbedBuilder,
    buttonsToComponents,
  };
}
