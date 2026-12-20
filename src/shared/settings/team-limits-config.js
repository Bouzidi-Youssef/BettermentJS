// Team limit resolution. Stored per-guild settings win over environment
// defaults; runtime enforcement and the settings panel use this so they agree.

import { TEAM_LIMITS, TEAM_LIMIT_BOUNDS } from '../../config/constants.js';

function clampInt(value, { min, max, fallback }) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function resolveLimit(field, storedValue, envValue) {
  const bounds = TEAM_LIMIT_BOUNDS[field];
  const fallback = TEAM_LIMITS[field];
  const base = envValue ?? fallback;
  const chosen = storedValue ?? base;
  return clampInt(chosen, { ...bounds, fallback: clampInt(base, { ...bounds, fallback }) });
}

export function resolveTeamLimits({ stored = null, env = null, maxTeams = null } = {}) {
  const storedConfig = stored || {};
  const envConfig = env || {};
  return {
    maxTeamSize: resolveLimit('maxTeamSize', storedConfig.maxTeamSize, envConfig.maxTeamSize),
    maxLeadersPerTeam: resolveLimit('maxLeadersPerTeam', storedConfig.maxLeadersPerTeam, envConfig.maxLeadersPerTeam),
    maxTeams: maxTeams ?? envConfig.maxTeams ?? TEAM_LIMITS.maxTeams,
  };
}

export async function readTeamLimits({ guildId, settingsRepository, env = null, maxTeams = null } = {}) {
  let stored = null;
  try {
    stored = await settingsRepository?.getTeamLimits?.(guildId);
  } catch {
    stored = null;
  }
  return resolveTeamLimits({ stored, env, maxTeams });
}
