// Archive configuration resolution. Stored per-guild settings win over the
// environment defaults; the settings panel and the marathon lifecycle both
// use this so they always agree.

import { ARCHIVE_DEFAULTS, ARCHIVE_KEEP_MAX, ARCHIVE_KEEP_MIN } from '../../config/constants.js';

export function clampKeepMarathons(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return ARCHIVE_DEFAULTS.keepMarathons;
  return Math.min(ARCHIVE_KEEP_MAX, Math.max(ARCHIVE_KEEP_MIN, Math.trunc(number)));
}

function boolOr(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

export function resolveArchiveConfig({ stored = null, env = null } = {}) {
  const storedConfig = stored || {};
  const envConfig = env || {};
  return {
    enabled: boolOr(storedConfig.enabled, boolOr(envConfig.enabled, ARCHIVE_DEFAULTS.enabled)),
    keepMarathons: clampKeepMarathons(
      storedConfig.keepMarathons ?? envConfig.keepMarathons ?? ARCHIVE_DEFAULTS.keepMarathons,
    ),
  };
}

export async function readArchiveConfig({ guildId, settingsRepository, env = null } = {}) {
  let stored = null;
  try {
    stored = await settingsRepository?.getArchiveConfig?.(guildId);
  } catch {
    stored = null;
  }
  return resolveArchiveConfig({ stored, env });
}
