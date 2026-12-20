// Settings component handlers: settings panel (V2) navigation + channel binding
// edits, and the AI model select.

import { PROVIDER_SPECS } from '../../profile-parsing/infrastructure/ai-client.js';
import { changeAiModel } from '../application/change-ai-model.js';
import { setSetting, removeSetting, listSettings } from '../index.js';
import { buildSettingsHomeV2, buildSettingsChannelsV2, buildSettingsAiV2, buildSettingsArchiveV2, buildSettingsTeamLimitsV2 } from './panel.js';
import {
  reply, replyPlain, requireModerator, getGuildId, getSelectValues,
  refreshStoredPanel, deferEphemeral,
} from '../../../app/interaction-helpers.js';
import { toMessagePayload } from '../../../shared/discord/render.js';
import { readArchiveConfig } from '../../../shared/settings/archive-config.js';
import { readTeamLimits } from '../../../shared/settings/team-limits-config.js';

export function buildAiModelSelect(currentModel) {
  const options = [];
  for (const spec of PROVIDER_SPECS) {
    for (const model of spec.models) {
      options.push({ label: model, description: spec.name, value: model, default: model === currentModel });
    }
  }
  return {
    type: 'row',
    components: [{
      type: 'select',
      customId: 'settings:ai:model_select',
      placeholder: 'Select an AI model...',
      minValues: 1,
      maxValues: 1,
      options,
    }],
  };
}

function buildAiModelOptions(currentModel) {
  const options = [];
  for (const spec of PROVIDER_SPECS) {
    for (const model of spec.models) {
      options.push({ label: model, description: spec.name, value: model, default: model === currentModel });
    }
  }
  return options;
}

async function loadPanelData(container, guildId) {
  const settingsRepository = container.repositories.settings;
  const entries = await listSettings({ guildId, settingsRepository });
  const valuesByKey = {};
  for (const e of entries) valuesByKey[`${e.type}:${e.name}`] = e.value ? String(e.value) : null;
  const aiModel = await settingsRepository.getAiModel(guildId);
  const archive = await loadArchiveConfig(container, guildId);
  const teamLimits = await loadTeamLimits(container, guildId);
  return { entries, valuesByKey, aiModel, archive, teamLimits };
}

async function loadArchiveConfig(container, guildId) {
  return readArchiveConfig({
    guildId,
    settingsRepository: container?.repositories?.settings,
    env: container?.env?.archive,
  });
}

async function loadTeamLimits(container, guildId) {
  return readTeamLimits({
    guildId,
    settingsRepository: container?.repositories?.settings,
    env: container?.env?.team,
    maxTeams: container?.limits?.maxTeams,
  });
}

async function ackUpdate(interaction) {
  if (typeof interaction.deferUpdate === 'function') {
    await interaction.deferUpdate().catch(() => {});
    return;
  }
  if (typeof interaction.update === 'function') {
    try { await interaction.update({}); } catch { /* fall through */ }
  }
}

async function editPanelMessage(interaction, containerSpec) {
  const payload = toMessagePayload({ container: containerSpec, v2: true });
  if (typeof interaction.editReply === 'function' && interaction.deferred) {
    await interaction.editReply(payload);
    return;
  }
  if (typeof interaction.update === 'function' && !interaction.deferred && !interaction.replied) {
    await interaction.update(payload);
    return;
  }
  if (typeof interaction.message?.edit === 'function') {
    await interaction.message.edit(payload);
    return;
  }
  await replyPlain(interaction, { ...payload, ephemeral: true });
}

async function updateEphemeral(interaction, containerSpec) {
  const payload = toMessagePayload({ container: containerSpec, v2: true });
  // V2-safe: deferUpdate() then editReply() (interaction.update() can break selects on V2 messages).
  if (!interaction.deferred && !interaction.replied && typeof interaction.deferUpdate === 'function') {
    await interaction.deferUpdate().catch(() => {});
  }
  if (typeof interaction.editReply === 'function' && (interaction.deferred || interaction.replied)) {
    await interaction.editReply(payload).catch(() => {});
    return;
  }
  if (typeof interaction.update === 'function' && !interaction.deferred && !interaction.replied) {
    await interaction.update(payload).catch(() => {});
    return;
  }
  if (typeof interaction.editReply === 'function') {
    await interaction.editReply(payload).catch(() => {});
    return;
  }
  await replyPlain(interaction, { ...payload, ephemeral: true });
}

export function createSettingsComponentHandler(container) {
  return async function handleSettingsComponent(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    if (!customId.startsWith('settings:')) {
      await reply(interaction, 'This interaction is no longer available.');
      return;
    }
    if (!(await requireModerator(interaction, container))) return;
    const guildId = getGuildId(interaction);
    const settingsRepository = container.repositories.settings;

    // AI model select (used by /setting command and by the AI panel window).
    if (customId === 'settings:ai:model_select') {
      const [model] = getSelectValues(interaction);
      if (!model) {
        await reply(interaction, 'No model selected.');
        return;
      }
      try {
        await changeAiModel({ guildId, model, settingsRepository });
        await refreshStoredPanel(container, interaction, 'settings').catch(() => false);
        await reply(interaction, `✅ AI model changed to \`${model}\`.`);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    // Home: refresh the main panel in place.
    if (customId === 'settings:panel:home') {
      await ackUpdate(interaction);
      const { entries, valuesByKey, aiModel, archive, teamLimits } = await loadPanelData(container, guildId);
      await editPanelMessage(interaction, buildSettingsHomeV2({
        guildName: interaction.guild?.name || 'this server',
        entries, valuesByKey, aiModel, archive, teamLimits,
      }));
      return;
    }

    // Channels: open as ephemeral (do NOT edit main panel).
    const channelsMatch = /^settings:panel:channels:(-?\d+)$/.exec(customId);
    if (channelsMatch) {
      const page = Number(channelsMatch[1]);
      // If this comes from a button inside the ephemeral itself (Prev/Next), update it.
      // If it comes from the main panel, reply ephemerally.
      const fromEphemeral = Boolean(interaction.message?.flags && (Number(interaction.message.flags) & 64));
      const isEphemeral = interaction.ephemeral === true || fromEphemeral;
      if (!isEphemeral) await deferEphemeral(interaction);
      const { entries, valuesByKey } = await loadPanelData(container, guildId);
      const containerSpec = buildSettingsChannelsV2({ entries, valuesByKey, page });
      if (isEphemeral) {
        await updateEphemeral(interaction, containerSpec);
      } else {
        const payload = toMessagePayload({ container: containerSpec, v2: true });
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply(payload);
        } else {
          await interaction.reply({ ...payload, flags: 64 });
        }
      }
      return;
    }

    // Archive: open as ephemeral (do NOT edit main panel).
    if (customId === 'settings:panel:archive') {
      await deferEphemeral(interaction);
      const archive = await loadArchiveConfig(container, guildId);
      const payload = toMessagePayload({
        container: buildSettingsArchiveV2({ archive }),
        v2: true,
      });
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(payload);
      } else {
        await interaction.reply({ ...payload, flags: 64 });
      }
      return;
    }

    // Team limits: open as ephemeral (do NOT edit main panel).
    if (customId === 'settings:panel:team_limits') {
      await deferEphemeral(interaction);
      const teamLimits = await loadTeamLimits(container, guildId);
      const payload = toMessagePayload({
        container: buildSettingsTeamLimitsV2({ teamLimits }),
        v2: true,
      });
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(payload);
      } else {
        await interaction.reply({ ...payload, flags: 64 });
      }
      return;
    }

    // Archive toggle: enable/disable archiving.
    const archiveToggle = /^settings:archive:toggle:(enabled)$/.exec(customId);
    if (archiveToggle) {
      try {
        const current = await loadArchiveConfig(container, guildId);
        await settingsRepository.setArchiveConfig(guildId, { enabled: !current.enabled });
        await refreshStoredPanel(container, interaction, 'settings').catch(() => false);
        const archive = await loadArchiveConfig(container, guildId);
        await updateEphemeral(interaction, buildSettingsArchiveV2({ archive }));
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    // Archive retention: how many marathon batches stay in Discord.
    if (customId === 'settings:archive:keep') {
      const [raw] = getSelectValues(interaction);
      const keepMarathons = Number(raw);
      if (!Number.isFinite(keepMarathons)) {
        await reply(interaction, 'No retention value selected.');
        return;
      }
      try {
        await settingsRepository.setArchiveConfig(guildId, { keepMarathons });
        await refreshStoredPanel(container, interaction, 'settings').catch(() => false);
        const archive = await loadArchiveConfig(container, guildId);
        await updateEphemeral(interaction, buildSettingsArchiveV2({ archive }));
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    // Team limits selects: update stored limits and the ephemeral window.
    const teamLimitMatch = /^settings:team_limits:(maxTeamSize|maxLeadersPerTeam)$/.exec(customId);
    if (teamLimitMatch) {
      const field = teamLimitMatch[1];
      const [raw] = getSelectValues(interaction);
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        await reply(interaction, 'No value selected.');
        return;
      }
      try {
        await settingsRepository.setTeamLimits(guildId, { [field]: value });
        await refreshStoredPanel(container, interaction, 'settings').catch(() => false);
        await refreshStoredPanel(container, interaction, 'teams').catch(() => false);
        await refreshStoredPanel(container, interaction, 'teamManager').catch(() => false);
        await refreshStoredPanel(container, interaction, 'registration').catch(() => false);
        const teamLimits = await loadTeamLimits(container, guildId);
        await updateEphemeral(interaction, buildSettingsTeamLimitsV2({ teamLimits }));
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    // AI model: open as ephemeral (do NOT edit main panel).
    if (customId === 'settings:panel:ai') {
      await deferEphemeral(interaction);
      const aiModel = await settingsRepository.getAiModel(guildId);
      const payload = toMessagePayload({
        container: buildSettingsAiV2({ aiModel, modelOptions: buildAiModelOptions(aiModel) }),
        v2: true,
      });
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(payload);
      } else {
        await interaction.reply({ ...payload, flags: 64 });
      }
      return;
    }


    // Channel/category select: bind or clear (empty selection = unbind).
    const setMatch = /^settings:panel:set:(channel|category):([^:]+):(-?\d+)$/.exec(customId);
    if (setMatch) {
      const [, type, name, pageRaw] = setMatch;
      const page = Number(pageRaw);
      const values = getSelectValues(interaction);
      const id = values[0] || null;
      try {
        if (id) {
          // Upsert: panel selection should overwrite existing bindings.
          await setSetting({ guildId, type, name, id: String(id), settingsRepository });
        } else {
          // minValues 0 allows clearing by deselecting.
          await removeSetting({ guildId, type, name, settingsRepository });
        }
        await refreshStoredPanel(container, interaction, 'settings').catch(() => false);
        const { entries, valuesByKey } = await loadPanelData(container, guildId);
        await updateEphemeral(interaction, buildSettingsChannelsV2({ entries, valuesByKey, page }));
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    await reply(interaction, 'This interaction is no longer available.');
  };
}
