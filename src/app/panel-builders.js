// Shared panel definitions for slash commands, /setup, and startup refresh.
// Each definition owns the settings channel that hosts the panel plus a pure
// builder returning { embed, components }.

import { toMessagePayload } from '../shared/discord/render.js';
import { buildTeamsPanelV2 } from '../features/teams/discord/panel.js';
import { buildTeamManagerEmbed, buildTeamManagerComponents } from '../features/roster/discord/panel.js';
import { buildRegistrationPanelEmbed, buildRegistrationPanelComponents } from '../features/roster/discord/registration-panel.js';
import { buildGuildHallPanelEmbed, buildGuildHallPanelComponents } from '../features/roster/discord/guild-hall-panel.js';
import { buildEmbedBuilderPanelEmbed, buildEmbedBuilderPanelComponents } from '../features/embed-builder/discord/panel.js';
import { buildMarathonPanelV2 } from '../features/marathon/discord/panel.js';
import { buildSettingsHomeV2 } from '../features/settings/discord/panel.js';
import { buildTempVoiceControlsEmbed, buildTempVoiceControlsComponents } from '../features/temp-voice/discord/panel.js';
import { listSettings } from '../features/settings/index.js';
import { readArchiveConfig } from '../shared/settings/archive-config.js';
import { readTeamLimits } from '../shared/settings/team-limits-config.js';

export const PANEL_KEYS = ['teams', 'teamManager', 'embedBuilder', 'registration', 'guildHall', 'marathon', 'settings', 'voiceControls'];

export const PANEL_DEFINITIONS = {
  teams: {
    channelSetting: 'teamManagement',
    alreadyMessage: 'ℹ️ Team panel already exists in this server.',
    createdMessage: '✅ Team management panel created!',
    async build({ container, guildId }) {
      const teams = await container.repositories.teams.find(guildId);
      const teamLimits = await readTeamLimits({
        guildId,
        settingsRepository: container.repositories.settings,
        env: container?.env?.team,
        maxTeams: container?.limits?.maxTeams,
      });
      return {
        container: buildTeamsPanelV2({ teams: teams || [], maxTeamSize: teamLimits.maxTeamSize }),
      };
    },
  },
  teamManager: {
    channelSetting: 'onlyLeaders',
    alreadyMessage: 'ℹ️ Team manager panel already exists in this server.',
    createdMessage: '✅ Team manager panel created!',
    async build({ container, guildId }) {
      const teamLimits = await readTeamLimits({
        guildId,
        settingsRepository: container.repositories.settings,
        env: container?.env?.team,
        maxTeams: container?.limits?.maxTeams,
      });
      return {
        embed: buildTeamManagerEmbed(teamLimits),
        components: buildTeamManagerComponents(),
      };
    },
  },
  embedBuilder: {
    channelSetting: 'embedBuilder',
    alreadyMessage: 'ℹ️ Embed Builder panel already exists in this server.',
    createdMessage: '✅ Embed Builder panel created!',
    async build() {
      return {
        embed: buildEmbedBuilderPanelEmbed(),
        components: buildEmbedBuilderPanelComponents(),
      };
    },
  },
  registration: {
    channelSetting: 'marathonRegistration',
    alreadyMessage: 'ℹ️ Registration panel already exists in this server.',
    createdMessage: '✅ Registration panel created!',
    async build({ container, guildId }) {
      const teamLimits = await readTeamLimits({
        guildId,
        settingsRepository: container.repositories.settings,
        env: container?.env?.team,
        maxTeams: container?.limits?.maxTeams,
      });
      return {
        embed: buildRegistrationPanelEmbed(teamLimits),
        components: buildRegistrationPanelComponents(),
      };
    },
  },
  guildHall: {
    channelSetting: 'guildHall',
    alreadyMessage: 'ℹ️ Teams panel already exists in this server.',
    createdMessage: '✅ Teams panel created!',
    async build() {
      return {
        embed: buildGuildHallPanelEmbed(),
        components: buildGuildHallPanelComponents(),
      };
    },
  },
  marathon: {
    channelSetting: 'marathonControl',
    alreadyMessage: 'ℹ️ Marathon control panel already exists in this server.',
    createdMessage: '✅ Marathon control panel created!',
    async build({ container, guildId }) {
      const marathon = await container.repositories.settings.getMarathon(guildId);
      return { container: buildMarathonPanelV2({ marathon }) };
    },
  },
  voiceControls: {
    channelSetting: 'voiceControls',
    alreadyMessage: 'ℹ️ Voice interface panel already exists in this server.',
    createdMessage: '✅ Voice interface panel created!',
    async build() {
      return {
        embed: buildTempVoiceControlsEmbed(),
        components: buildTempVoiceControlsComponents(),
      };
    },
  },
  settings: {
    channelSetting: 'settingsPanel',
    alreadyMessage: 'ℹ️ Settings panel already exists in this server.',
    createdMessage: '✅ Settings panel created!',
    async build({ container, guildId }) {
      const settingsRepository = container.repositories.settings;
      const entries = await listSettings({ guildId, settingsRepository });
      const valuesByKey = {};
      for (const e of entries) valuesByKey[`${e.type}:${e.name}`] = e.value ? String(e.value) : null;
      const aiModel = await settingsRepository.getAiModel(guildId);
      const archive = await readArchiveConfig({
        guildId,
        settingsRepository,
        env: container?.env?.archive,
      });
      const teamLimits = await readTeamLimits({
        guildId,
        settingsRepository,
        env: container?.env?.team,
        maxTeams: container?.limits?.maxTeams,
      });
      return {
        container: buildSettingsHomeV2({ guildName: 'this server', entries, valuesByKey, aiModel, archive, teamLimits }),
      };
    },
  },
};

export function getPanelDefinition(key) {
  return PANEL_DEFINITIONS[key] ?? null;
}

export function buildPanelPayload(built = {}) {
  return toMessagePayload({
    embed: built.embed,
    embeds: built.embeds,
    components: built.components,
    container: built.container,
    v2: built.v2,
  });
}

export function createPanelBuilders(container) {
  const builders = {};
  for (const key of PANEL_KEYS) {
    const definition = PANEL_DEFINITIONS[key];
    builders[key] = async (guildId) => definition.build({ container, guildId });
  }
  return builders;
}
