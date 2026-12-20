// Resolve embed send targets: explicitly attached channels, or the current
// interaction channel when none are attached.

function normalizeChannelIds(channels) {
  if (!Array.isArray(channels)) return [];
  return channels
    .map((id) => (id == null ? '' : String(id).trim()))
    .filter(Boolean);
}

function currentChannelId(interaction) {
  const id = interaction?.channelId
    ?? interaction?.channel?.id
    ?? interaction?.message?.channelId
    ?? interaction?.message?.channel?.id
    ?? '';
  return id ? String(id) : '';
}

export async function resolveSendTargets(interaction, doc, { client } = {}) {
  const attached = normalizeChannelIds(doc?.channels);
  const fallbackId = currentChannelId(interaction);
  const ids = attached.length ? attached : (fallbackId ? [fallbackId] : []);
  const guild = interaction?.guild;
  const targets = [];

  for (const id of ids) {
    let channel = null;
    if (String(interaction?.channel?.id) === id) channel = interaction.channel;
    if (!channel && String(interaction?.message?.channel?.id) === id) channel = interaction.message.channel;
    if (!channel) channel = guild?.channels?.cache?.get?.(id) || null;
    if (!channel && typeof guild?.channels?.fetch === 'function') {
      channel = await guild.channels.fetch(id).catch(() => null);
    }
    if (!channel && typeof client?.channels?.fetch === 'function') {
      channel = await client.channels.fetch(id).catch(() => null);
    }
    targets.push({ id, channel });
  }

  return targets;
}
