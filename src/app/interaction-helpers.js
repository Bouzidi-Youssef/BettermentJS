// Shared interaction helpers for command/component/modal handlers.
// Works with discord.js interactions and the plain fakes used in tests.

import { MessageFlags } from 'discord.js';
import { isModerator } from '../shared/permissions/permission-service.js';
import { toMessagePayload, toMessagePayloadForMessage, isV2Message } from '../shared/discord/render.js';
import { withEphemeral, ephemeralDeferOptions } from '../shared/discord/interaction-payload.js';
import { createGuildMemberLookup } from '../shared/discord/member-gateway.js';
import { createGuildPort } from '../features/teams/infrastructure/guild-port.js';
import { createDiscordTeamProvisioner } from '../features/teams/infrastructure/discord-provisioner.js';
import { readArchiveConfig } from '../shared/settings/archive-config.js';
import { readTeamLimits } from '../shared/settings/team-limits-config.js';
import { createDiscordMessagePort } from '../shared/discord/message-port.js';
import { buildTeamsPanelV2 } from '../features/teams/discord/panel.js';
import { getPanelDefinition, buildPanelPayload } from './panel-builders.js';

export function moderatorRoleNamesOf(container) {
  return container?.env?.runtime?.moderatorRoles || container?.env?.discord?.moderatorRoleNames || [];
}

function isDeferredV2Edit(interaction) {
  return Boolean(
    interaction?.deferred && !interaction?.replied
      && isV2Message(interaction?.message)
      && (interaction.ephemeral === null || interaction.ephemeral === undefined),
  );
}

export async function reply(interaction, payload, { ephemeral = true, prebuilt = false } = {}) {
  const deferredV2Edit = isDeferredV2Edit(interaction);
  let normalized = payload;
  if (typeof normalized === 'string') {
    if (deferredV2Edit) normalized = toMessagePayload({ content: normalized, forceV2: true });
  } else if (!prebuilt && normalized && typeof normalized === 'object') {
    const alreadyV2 = isV2Message(normalized);
    if (!normalized.container && !normalized.v2 && !alreadyV2 && (normalized.embed || normalized.embeds)) {
      normalized = deferredV2Edit
        ? toMessagePayloadForMessage(interaction.message, normalized)
        : toMessagePayload(normalized);
    } else if (deferredV2Edit && !normalized.container && !normalized.v2 && !alreadyV2) {
      normalized = toMessagePayloadForMessage(interaction.message, normalized);
    }
  }
  const raw = typeof normalized === 'string' ? { content: normalized, ephemeral } : { ephemeral, ...normalized };
  const body = withEphemeral(raw, ephemeral);
  if (interaction?.deferred && !interaction?.replied && typeof interaction.editReply === 'function') {
    // The deferred response already carries its ephemeral state; Discord's
    // edit-webhook endpoint rejects the EPHEMERAL message flag on edits.
    // The IsComponentsV2 bit, however, must be preserved or V2 payloads
    // are rejected for missing the flag.
    const { flags, ...editBody } = body;
    const v2 = MessageFlags?.IsComponentsV2 ?? 32768;
    const keepV2 = Array.isArray(flags) ? flags.includes(v2) : (typeof flags === 'number' && (flags & v2) !== 0);
    return interaction.editReply(keepV2 ? { ...editBody, flags: v2 } : editBody);
  }
  if (interaction?.deferred || interaction?.replied) {
    if (typeof interaction.followUp === 'function') return interaction.followUp(body);
    if (interaction.followup?.send) return interaction.followup.send(body);
  }
  if (typeof interaction?.reply === 'function') return interaction.reply(body);
  if (interaction?.response?.sendMessage) return interaction.response.sendMessage(body);
  if (interaction?.response?.reply) return interaction.response.reply(body);
  if (interaction?.followup?.send) return interaction.followup.send(body);
  return Promise.resolve();
}

export async function replyPlain(interaction, plain, opts) {
  const payload = isDeferredV2Edit(interaction)
    ? toMessagePayloadForMessage(interaction.message, plain)
    : toMessagePayload(plain);
  return reply(interaction, payload, { ...(opts || {}), prebuilt: true });
}

export async function deferEphemeral(interaction) {
  if (interaction && typeof interaction.deferReply === 'function' && !interaction.deferred && !interaction.replied) {
    try { await interaction.deferReply(ephemeralDeferOptions()); } catch { /* fakes / already acked */ }
  }
}

// Acknowledge and silently remove a deferred ephemeral response when the
// action already updated the panel and needs no confirmation message.
export async function dismissReply(interaction) {
  if (!interaction || (!interaction.deferred && !interaction.replied)) return;
  if (typeof interaction.deleteReply !== 'function') return;
  try { await interaction.deleteReply(); } catch { /* already gone */ }
}

export async function requireModerator(interaction, container) {
  const service = container?.services?.permissions;
  const allowed = service && typeof service.isModerator === 'function'
    ? service.isModerator(interaction.member)
    : isModerator(interaction.member, { moderatorRoleNames: moderatorRoleNamesOf(container) });
  if (!allowed) {
    await reply(interaction, '❌ You need moderator privileges.');
    return false;
  }
  return true;
}

export async function showModal(interaction, modal) {
  if (typeof interaction?.showModal === 'function') return interaction.showModal(modal);
  if (typeof interaction?.response?.showModal === 'function') return interaction.response.showModal(modal);
  if (typeof interaction?.response?.sendModal === 'function') return interaction.response.sendModal(modal);
  return reply(interaction, 'This interaction is no longer available.');
}

export function getGuildId(interaction) {
  return String(interaction?.guildId ?? interaction?.guild?.id ?? '');
}

function optValue(interaction, name) {
  const opts = interaction?.options;
  if (!opts) return null;
  if (typeof opts.get === 'function') {
    const v = opts.get(name);
    if (v !== undefined && v !== null) return v.value ?? v;
  }
  if (typeof opts[name] !== 'undefined') return opts[name];
  return null;
}

export function getString(interaction, name) {
  const opts = interaction?.options;
  if (opts && typeof opts.getString === 'function') {
    const v = opts.getString(name);
    if (v !== null && v !== undefined) return v;
  }
  const v = optValue(interaction, name);
  return v == null ? null : String(v);
}
export function getInteger(interaction, name) {
  const opts = interaction?.options;
  if (opts && typeof opts.getInteger === 'function') {
    const v = opts.getInteger(name);
    if (v !== null && v !== undefined) return v;
  }
  const v = optValue(interaction, name);
  return v == null ? null : Number(v);
}
export function getBoolean(interaction, name) {
  const opts = interaction?.options;
  if (opts && typeof opts.getBoolean === 'function') {
    const v = opts.getBoolean(name);
    if (v !== null && v !== undefined) return v;
  }
  const v = optValue(interaction, name);
  return v == null ? null : Boolean(v);
}
export function getUser(interaction, name) {
  const opts = interaction?.options;
  if (opts && typeof opts.getUser === 'function') {
    const v = opts.getUser(name);
    if (v) return v;
  }
  return optValue(interaction, name);
}
export function getSubcommand(interaction) {
  const opts = interaction?.options;
  if (opts && typeof opts.getSubcommand === 'function') {
    try { return opts.getSubcommand(); } catch { return null; }
  }
  return null;
}

export function getSelectValues(interaction) {
  const raw = Array.isArray(interaction?.values) ? interaction.values
    : Array.isArray(interaction?.data?.values) ? interaction.data.values
    : [];
  return raw.map((v) => (typeof v === 'string' ? v : String(v?.id ?? v)));
}

export async function updateInteractionMessage(interaction, plainPayload) {
  const payload = toMessagePayloadForMessage(interaction?.message, plainPayload);
  if (typeof interaction?.update === 'function') return interaction.update(payload);
  if (interaction?.message && typeof interaction.message.edit === 'function') return interaction.message.edit(payload);
  if (interaction?.response?.editMessage) return interaction.response.editMessage(payload);
  return reply(interaction, payload, { prebuilt: true });
}

export function getModalValue(interaction, fieldId) {
  const fields = interaction?.fields;
  if (fields && typeof fields.getTextInputValue === 'function') {
    try { return fields.getTextInputValue(fieldId); } catch { /* fall through */ }
  }
  if (fields && fields.values && typeof fields.values === 'object') {
    const v = fields.values[fieldId];
    if (v !== undefined) return typeof v === 'string' ? v : v?.value ?? v;
  }
  if (interaction?.values && typeof interaction.values === 'object' && !Array.isArray(interaction.values)) {
    const v = interaction.values[fieldId];
    if (v !== undefined) return typeof v === 'string' ? v : v?.value ?? v;
  }
  return null;
}

export function getGuildPortForInteraction(container, interaction) {
  if (interaction?.guildPort) return interaction.guildPort;
  if (interaction?.guild) {
    return createGuildPort(interaction.guild, { excludedTeamRoles: container?.env?.runtime?.excludedTeamRoles || [] });
  }
  return null;
}

export function getMemberLookupForInteraction(interaction) {
  if (typeof interaction?.memberLookup === 'function') return interaction.memberLookup;
  if (interaction?.guild) return createGuildMemberLookup(interaction.guild);
  return async () => null;
}

export async function getProvisionerForInteraction(container, interaction) {
  if (interaction?.provisioner) return interaction.provisioner;
  if (interaction?.guild) {
    let categoryId = null;
    try { categoryId = await container.repositories.settings.getCategory(getGuildId(interaction), 'marathon'); } catch { categoryId = null; }
    return createDiscordTeamProvisioner({
      guild: interaction.guild,
      categoryId,
      moderatorRoleNames: moderatorRoleNamesOf(container),
      botUserId: interaction.guild?.members?.me?.id || interaction.client?.user?.id || null,
    });
  }
  return null;
}


export async function resolveTeamLimitsForGuild(container, guildId) {
  return readTeamLimits({
    guildId,
    settingsRepository: container?.repositories?.settings,
    env: container?.env?.team,
    maxTeams: container?.limits?.maxTeams,
  });
}

export async function getTeamLimitsForInteraction(container, interaction) {
  return resolveTeamLimitsForGuild(container, getGuildId(interaction));
}

export async function panelMessageExists(interaction, panelRef) {
  if (!panelRef) return false;
  try {
    const channelId = String(panelRef.channelId);
    let channel = interaction?.guild?.channels?.cache?.get?.(channelId) || interaction?.channel;
    if (channel && String(channel.id) !== channelId) channel = null;
    if (!channel && typeof interaction?.guild?.channels?.fetch === 'function') channel = await interaction.guild.channels.fetch(channelId);
    if (!channel && typeof interaction?.client?.channels?.fetch === 'function') channel = await interaction.client.channels.fetch(channelId);
    if (!channel || typeof channel.messages?.fetch !== 'function') return false;
    const msg = await channel.messages.fetch(String(panelRef.messageId));
    return Boolean(msg);
  } catch {
    return false;
  }
}

export async function refreshStoredPanel(container, interaction, panelKey) {
  try {
    const settings = container?.repositories?.settings;
    if (!settings || !interaction?.client) return false;
    const guildId = getGuildId(interaction);
    const ref = await settings.getPanel(guildId, panelKey);
    if (!ref) return false;
    const definition = getPanelDefinition(panelKey);
    if (!definition) return false;
    const built = await definition.build({ container, guildId });
    const payload = buildPanelPayload(built);
    const port = createDiscordMessagePort({ client: interaction.client });
    return await port.editMessage({ channelId: ref.channelId, messageId: ref.messageId, ...payload });
  } catch {
    return false;
  }
}

export async function refreshStoredTeamsPanel(container, interaction) {
  return refreshStoredPanel(container, interaction, 'teams');
}
