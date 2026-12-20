// Declarative settings schema and default document factory.
// One repository (shared/settings) owns the `settings` collection.

import { DEFAULT_AI_MODEL } from '../../config/constants.js';

export const SETTINGS_SCHEMA = {
  channels: {
    news: 'channel',
    heroes: 'channel',
    marathonRegistration: 'channel',
    communication: 'channel',
    guildHall: 'channel',
    questBoard: 'channel',
    onlyLeaders: 'channel',
    parley: 'channel',
    circles: 'channel',
    leadersChat: 'channel',
    marathonControl: 'channel',
    voiceControls: 'channel',
    voiceCreate: 'channel',
    teamVoiceLobby: 'channel',
    teamManagement: 'channel',
    embedBuilder: 'channel',
    memberRemovalRequests: 'channel',
    settingsPanel: 'channel',
  },
  categories: {},
};

export const SETTINGS_GROUP_NAMES = {
  channels: 'Channels',
  categories: 'Categories',
};

// Human-readable descriptions (parity with the Python SETTING_TYPES).
export const SETTINGS_DESCRIPTIONS = {
  channels: {
    news: 'The announcements channel.',
    heroes: 'The heroes channel.',
    marathonRegistration: 'The marathon registration channel.',
    communication: 'The recruitment/communication channel.',
    guildHall: 'The team directory channel.',
    questBoard: 'The challenges forum.',
    onlyLeaders: 'The leaders-only channel.',
    parley: 'The discussion channel.',
    circles: 'The clubs forum.',
    leadersChat: 'The leader chat (leaders/moderators) channel.',
    marathonControl: 'The marathon control panel channel.',
    voiceControls: 'The temp voice interface channel.',
    voiceCreate: 'The + Create Channel voice lobby.',
    teamVoiceLobby: 'The team voice lobby channel.',
    teamManagement: 'The team management panel channel.',
    embedBuilder: 'The embed builder channel.',
    memberRemovalRequests: 'The member removal requests channel.',
    settingsPanel: 'The settings panel channel.',
  },
  categories: {},
};

export function createDefaultSettingsDocument(guildId) {
  return {
    guildId: guildId === undefined ? null : String(guildId),
    aiModel: DEFAULT_AI_MODEL,
    channels: {
      news: null,
      heroes: null,
      marathonRegistration: null,
      communication: null,
      guildHall: null,
      questBoard: null,
      onlyLeaders: null,
      parley: null,
      circles: null,
      leadersChat: null,
      marathonControl: null,
      voiceControls: null,
      voiceCreate: null,
      teamVoiceLobby: null,
      teamManagement: null,
      embedBuilder: null,
      memberRemovalRequests: null,
      settingsPanel: null,
    },
    // marathon/archive categories are internal (used by marathon start/end),
    // not user-configured.
    categories: { marathon: null, archive: null },
    // null means "inherit the environment default"; the Settings panel writes
    // explicit values once a moderator changes them.
    archive: { enabled: null, keepMarathons: null },
    team: { maxTeamSize: null, maxLeadersPerTeam: null },
    // Archived marathon batches kept in Discord (oldest first).
    archivedBatches: [],
    // Legacy flat manifest, still read once and then superseded by batches.
    archivedChannels: [],
    marathon: { active: false, startedAt: null, endedAt: null },
    panels: { teams: null, teamManager: null, embedBuilder: null, registration: null, guildHall: null, marathon: null, settings: null },
    createdAt: null,
    updatedAt: null,
  };
}

export function createEmptySettingsDocument() {
  return createDefaultSettingsDocument();
}
