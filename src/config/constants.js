// Platform constants shared across slices.
// Collection names are configuration, not business rules; these are the defaults.

export const DEFAULT_COLLECTIONS = {
  settings: 'settings',
  teams: 'teams',
  unregistered_members: 'unregistered_members',
  embeds: 'embeds',
  removal_requests: 'removal_requests',
  join_requests: 'join_requests',
  temp_voice_channels: 'temp_voice_channels',
  team_voice_channels: 'team_voice_channels',
};

export const TEAM_LIMITS = {
  maxTeamSize: 12,
  maxLeadersPerTeam: 2,
  maxTeams: 100,
  channelNameMin: 3,
  channelNameMax: 50,
};

export const TEAM_LIMIT_BOUNDS = {
  maxTeamSize: { min: 2, max: 25 },
  maxLeadersPerTeam: { min: 1, max: 5 },
};

export const SCORING_DEFAULTS = {
  perfectMatchThreshold: 0.95,
  perfectMatchBonus: 0.25,
  midMatchThresholdLow: 0.4,
  midMatchThresholdHigh: 0.6,
  midMatchBonusIncrement: 0.01,
  midMatchBonusCap: 0.05,
  minCategoryScoreThreshold: 0.1,
  minTimezoneScoreThreshold: 0.55,
};

export const ROLE_NAMES = {
  teamLeader: 'Team Leader',
  teamMember: 'Team Member',
  unregistered: 'Unregistered',
};

// Category that owns marathon team channels. Created by the marathon/teams
// provisioner on first start; /setup links it when it already exists.
export const GUILD_CATEGORY_NAME = '⪻ ······ teams ······ ⪼';

// Setup category holding the public marathon channels; the guilds category
// is positioned directly below it.
export const MARATHON_CATEGORY_NAME = '⪻ ······ marathon ······ ⪼';

// Category that holds the most recently ended marathon's team channels until
// the next marathon ends and exports them to disk.
export const ARCHIVE_CATEGORY_NAME = '⪻ ······ archive ······ ⪼';

// Archive defaults and the realistic retention range exposed in Settings.
// One marathon batch can be large (up to TEAM_LIMITS.maxTeams channels), so
// keep the Discord-side retention deliberately small.
export const ARCHIVE_DEFAULTS = {
  enabled: true,
  keepMarathons: 1,
};
export const ARCHIVE_KEEP_MIN = 1;
export const ARCHIVE_KEEP_MAX = 10;

export const MAX_EMBEDS_PER_MESSAGE = 10;
export const MAX_BUTTONS_PER_MESSAGE = 25;
export const MAX_EMBED_FIELDS = 25;
export const MAX_SELECT_OPTIONS = 25;

// Interaction router reserved customId prefixes.
export const RESERVED_ID_PREFIXES = ['teams:', 'roster:', 'marathon:', 'settings:', 'embed-builder:'];

export const DEFAULT_AI_MODEL = 'meta/muse-ember-1.1:free';
