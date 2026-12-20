// Typed env loading. No dotenv import here: callers use `import 'dotenv/config'`.

import { DEFAULT_AI_MODEL } from './constants.js';

export class ConfigError extends Error {
  constructor(message, options) {
    super(message);
    this.name = 'ConfigError';
    if (options && options.cause) this.cause = options.cause;
  }
}

function requireString(source, key) {
  const value = source[key];
  if (value === undefined || value === null || String(value).trim() === '') {
    throw new ConfigError(`${key} is required.`);
  }
  return String(value).trim();
}

function parseList(value) {
  return String(value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parseNumber(value, key, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new ConfigError(`${key} must be a number, got ${JSON.stringify(value)}.`);
  }
  return parsed;
}

function parseFloat(value, key, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new ConfigError(`${key} must be a number, got ${JSON.stringify(value)}.`);
  }
  return parsed;
}

function parseBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

export function loadEnv(source = process.env) {
  const discordToken = requireString(source, 'DISCORD_TOKEN');
  const mongoUri = requireString(source, 'MONGO_URI');

  return {
    discord: { token: discordToken },
    mongo: {
      uri: mongoUri,
      dbName: source.DB_NAME || 'Betterment',
    },
    collections: {
      settings: source.SETTINGS_COLLECTION || 'settings',
      teams: source.TEAMS_COLLECTION || 'teams',
      unregistered_members: source.UNREGISTERED_MEMBERS_COLLECTION || 'unregistered_members',
      embeds: source.EMBEDS_COLLECTION || 'embeds',
      removal_requests: source.REMOVAL_REQUESTS_COLLECTION || 'removal_requests',
      join_requests: source.JOIN_REQUESTS_COLLECTION || 'join_requests',
    },
    ai: {
      poeKey: source.POE_API_KEY ?? null,
      openRouterKey: source.OPENROUTER_API_KEY ?? null,
      defaultModel: source.DEFAULT_AI_MODEL || DEFAULT_AI_MODEL,
      timeoutMs: parseNumber(source.AI_TIMEOUT, 'AI_TIMEOUT', 30) * 1000,
    },
    team: {
      maxTeamSize: parseNumber(source.MAX_TEAM_SIZE, 'MAX_TEAM_SIZE', 12),
      maxLeadersPerTeam: parseNumber(source.MAX_LEADERS_PER_TEAM, 'MAX_LEADERS_PER_TEAM', 2),
    },
    scoring: {
      perfectMatchThreshold: parseFloat(source.PERFECT_MATCH_THRESHOLD, 'PERFECT_MATCH_THRESHOLD', 0.95),
      perfectMatchBonus: parseFloat(source.PERFECT_MATCH_BONUS, 'PERFECT_MATCH_BONUS', 0.25),
      midMatchThresholdLow: parseFloat(source.MID_MATCH_THRESHOLD_LOW, 'MID_MATCH_THRESHOLD_LOW', 0.4),
      midMatchThresholdHigh: parseFloat(source.MID_MATCH_THRESHOLD_HIGH, 'MID_MATCH_THRESHOLD_HIGH', 0.6),
      midMatchBonusIncrement: parseFloat(source.MID_MATCH_BONUS_INCREMENT, 'MID_MATCH_BONUS_INCREMENT', 0.01),
      midMatchBonusCap: parseFloat(source.MID_MATCH_BONUS_CAP, 'MID_MATCH_BONUS_CAP', 0.05),
      minCategoryScoreThreshold: parseFloat(source.MIN_CATEGORY_SCORE_THRESHOLD, 'MIN_CATEGORY_SCORE_THRESHOLD', 0.1),
      minTimezoneScoreThreshold: parseFloat(source.MIN_TIMEZONE_SCORE_THRESHOLD, 'MIN_TIMEZONE_SCORE_THRESHOLD', 0.55),
    },
    archive: {
      enabled: parseBool(source.ARCHIVE_TRANSCRIPTS, true),
    },
    runtime: {
      reactionEmoji: source.REACTION_EMOJI || '📝',
      addReactionEmoji: source.ADD_REACTION_EMOJI || '➕',
      parseConcurrency: parseNumber(source.AI_PARSE_CONCURRENCY, 'AI_PARSE_CONCURRENCY', 2),
      parseQueueMax: parseNumber(source.AI_PARSE_QUEUE_MAX, 'AI_PARSE_QUEUE_MAX', 100),
      moderatorRoles: parseList(source.MODERATOR_ROLES),
      excludedTeamRoles: parseList(source.EXCLUDED_TEAM_ROLES),
      logLevel: source.LOG_LEVEL || 'info',
    },
  };
}
