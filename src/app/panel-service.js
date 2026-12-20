// Summon stored panels: send the panel in its configured channel, or refresh
// the previously stored message instead of duplicating it.

import { PANEL_KEYS, getPanelDefinition, buildPanelPayload } from './panel-builders.js';
import { toEmbedBuilder, toMessagePayloadForMessage } from '../shared/discord/render.js';
import { RULES_EMBEDS } from '../features/setup/discord/rules-embeds.js';
import { CHANNEL_INFO_EMBEDS } from '../features/setup/discord/channel-embeds.js';

async function resolveChannel(guild, channelId) {
  if (!guild || !channelId) return null;
  const id = String(channelId);
  const cached = guild.channels?.cache?.get?.(id);
  if (cached) return cached;
  if (typeof guild.channels?.fetch === 'function') {
    try {
      return await guild.channels.fetch(id);
    } catch {
      return null;
    }
  }
  return null;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    if (typeof value.toJSON === 'function') return canonicalize(value.toJSON());
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

function messageMatchesPayload(message, payload) {
  try {
    const existing = canonicalize({
      embeds: (message.embeds || []).map((e) => e?.data ?? e),
      components: message.components || [],
    });
    const desired = canonicalize({
      embeds: payload.embeds || [],
      components: payload.components || [],
    });
    return JSON.stringify(existing) === JSON.stringify(desired);
  } catch {
    return false;
  }
}

async function editStoredMessage(channel, messageId, payload) {
  try {
    if (typeof channel?.messages?.fetch !== 'function') return false;
    const message = await channel.messages.fetch(String(messageId));
    if (!message || typeof message.edit !== 'function') return false;
    const finalPayload = toMessagePayloadForMessage(message, payload);
    // Steady-state reruns: skip the edit API call when the stored panel
    // already renders exactly this payload.
    if (messageMatchesPayload(message, finalPayload)) return true;
    await message.edit(finalPayload);
    return true;
  } catch {
    return false;
  }
}

async function deleteStoredMessage(guild, panelRef) {
  try {
    const channel = await resolveChannel(guild, panelRef?.channelId);
    if (!channel || typeof channel.messages?.fetch !== 'function') return;
    const message = await channel.messages.fetch(String(panelRef.messageId));
    if (message && typeof message.delete === 'function') await message.delete();
  } catch {
    // Best effort: an old panel left behind is harmless.
  }
}

export async function summonPanel({ panelKey, guild, guildId, container, channel = null }) {
  const definition = getPanelDefinition(panelKey);
  if (!definition) return { panelKey, status: 'skipped', reason: 'unknown panel' };

  const settings = container?.repositories?.settings;
  if (!settings) return { panelKey, status: 'skipped', reason: 'settings repository unavailable' };

  let targetChannel = channel;
  let channelId = targetChannel?.id ? String(targetChannel.id) : null;

  if (!targetChannel) {
    const configuredChannelId = await settings.getChannel(guildId, definition.channelSetting);
    if (!configuredChannelId) return { panelKey, status: 'skipped', reason: 'channel not configured' };
    channelId = String(configuredChannelId);
    targetChannel = await resolveChannel(guild, channelId);
  }

  if (!targetChannel || typeof targetChannel.send !== 'function') {
    return { panelKey, status: 'skipped', reason: 'channel unavailable' };
  }
  channelId = String(targetChannel.id ?? channelId ?? '');

  const built = await definition.build({ container, guildId });
  const payload = buildPanelPayload(built);
  const existing = await settings.getPanel(guildId, panelKey);

  if (existing && String(existing.channelId) === channelId) {
    const refreshed = await editStoredMessage(targetChannel, existing.messageId, payload);
    if (refreshed) {
      return { panelKey, status: 'refreshed', channelId, messageId: String(existing.messageId) };
    }
  }

  if (existing) {
    await deleteStoredMessage(guild, existing);
    await settings.clearPanel(guildId, panelKey);
  }

  const message = await targetChannel.send(payload);
  const messageId = message?.id ? String(message.id) : null;
  if (messageId) await settings.setPanel(guildId, panelKey, { channelId, messageId });
  return { panelKey, status: 'created', channelId, messageId };
}

export async function summonSetupPanels({ guild, guildId, container, logger }) {
  // Panels live in independent channels: summon them concurrently
  // (results stay in PANEL_KEYS order). Each failure is still isolated.
  return Promise.all(PANEL_KEYS.map(async (panelKey) => {
    try {
      return await summonPanel({ panelKey, guild, guildId, container });
    } catch (err) {
      logger?.warn?.(`Panel '${panelKey}' could not be summoned during setup: ${err?.message || err}`);
      return { panelKey, status: 'error', error: err?.message || String(err) };
    }
  }));
}

function rulesEmbedSignature(embedData) {
  if (!embedData) return null;
  return `${embedData.title ?? ''}\n${embedData.description ?? ''}\n${embedData.color ?? ''}`;
}

function componentJson(component) {
  if (!component) return null;
  if (typeof component.toJSON === 'function') return component.toJSON();
  return component;
}

function collectTextContents(component, out = []) {
  const json = componentJson(component);
  if (!json) return out;
  if (Array.isArray(json)) {
    for (const child of json) collectTextContents(child, out);
    return out;
  }
  if (json.type === 10 && typeof json.content === 'string') out.push(json.content);
  if (Array.isArray(json.components)) {
    for (const child of json.components) collectTextContents(child, out);
  }
  return out;
}

function v2ContainerMarker(message) {
  const components = Array.isArray(message?.components) ? message.components : [];
  for (const component of components) {
    const json = componentJson(component);
    if (json && json.type === 17) {
      return {
        accentColor: json.accent_color ?? null,
        text: collectTextContents(component).join('\n'),
      };
    }
  }
  return null;
}

function matchesV2Marker(marker, embedData) {
  if (!marker) return false;
  const color = embedData?.color;
  if (color !== undefined && color !== null && marker.accentColor !== null && marker.accentColor !== undefined
    && Number(marker.accentColor) !== Number(color)) {
    return false;
  }
  if (embedData?.title && !marker.text.includes(String(embedData.title))) return false;
  if (embedData?.description && !marker.text.includes(String(embedData.description))) return false;
  return true;
}

// Post embeds to a channel, skipping any already present among its
// recent bot messages (idempotent /setup runs and self-healing after
// manual deletions). Best effort per embed.
async function announceEmbedEntries({ guild, channelId, entries, logger, unavailableReason }) {
  const channel = await resolveChannel(guild, channelId);
  if (!channel || typeof channel.send !== 'function') {
    return entries.map((entry) => ({ name: entry.name, status: 'skipped', reason: unavailableReason }));
  }

  const present = [];
  try {
    if (typeof channel.messages?.fetch === 'function') {
      const fetched = await channel.messages.fetch({ limit: 10 });
      const list = fetched && typeof fetched.values === 'function'
        ? [...fetched.values()]
        : Array.isArray(fetched) ? fetched : [];
      for (const message of list) {
        if (!message?.author?.bot) continue;
        const signature = rulesEmbedSignature(message.embeds?.[0]);
        if (signature) present.push({ type: 'legacy', signature });
        const marker = v2ContainerMarker(message);
        if (marker) present.push({ type: 'v2', marker });
      }
    }
  } catch { /* history is best-effort; posting proceeds */ }

  const results = [];
  for (const entry of entries) {
    const embedData = toEmbedBuilder(entry.embed).data;
    const signature = rulesEmbedSignature(embedData);
    const alreadyPresent = present.some((item) => (
      item.type === 'legacy' ? item.signature === signature : matchesV2Marker(item.marker, embedData)
    ));
    if (alreadyPresent) {
      results.push({ name: entry.name, status: 'already-present' });
      continue;
    }
    try {
      await channel.send(buildPanelPayload({ embed: entry.embed }));
      present.push({ type: 'legacy', signature });
      results.push({ name: entry.name, status: 'posted' });
    } catch (err) {
      logger?.warn?.(`Setup embed ${entry.name} could not be posted: ${err?.message || err}`);
      results.push({ name: entry.name, status: 'error', error: err?.message || String(err) });
    }
  }
  return results;
}

export async function announceSetupRules({ guild, channelId, logger }) {
  return announceEmbedEntries({
    guild,
    channelId,
    entries: RULES_EMBEDS,
    logger,
    unavailableReason: 'rules channel unavailable',
  });
}

// Post each channel-info embed to its own channel (from the setup report
// when available, else the stored channel setting), idempotently.
export async function announceSetupChannelEmbeds({ guild, guildId, container, channels = [], logger, channelKeys = null }) {
  const settings = container?.repositories?.settings;
  const entries = channelKeys
    ? CHANNEL_INFO_EMBEDS.filter((e) => channelKeys.includes(e.channelKey))
    : CHANNEL_INFO_EMBEDS;
  // Independent channels: check/post concurrently (order preserved).
  return Promise.all(entries.map(async (entry) => {
    let channelId = (channels || []).find((c) => c.key === entry.channelKey)?.id ?? null;
    if (!channelId && settings?.getChannel) {
      channelId = await settings.getChannel(guildId, entry.setting).catch(() => null);
    }
    const posted = await announceEmbedEntries({
      guild,
      channelId,
      entries: [entry],
      logger,
      unavailableReason: `${entry.name} channel unavailable`,
    });
    return { ...posted[0], channelKey: entry.channelKey };
  }));
}
