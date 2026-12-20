// Automatic marathon end: when enabled and the configured duration has
// elapsed, tear the marathon down (without a winner award — nobody is
// present to pick one). Called on startup and hourly from the client.

import { marathonEndsAt } from '../domain/marathon-state.js';
import { endMarathon } from './end-marathon.js';

export async function checkMarathonAutoEnd({ guildId, now = new Date(), deps }) {
  const { settingsRepository, teamRepository } = deps;
  const marathon = await settingsRepository.getMarathon(guildId).catch(() => null);
  if (!marathon?.active || !marathon.autoEnd) return { ended: false };
  const endsAt = marathonEndsAt(marathon);
  if (!endsAt || now.getTime() < endsAt.getTime()) return { ended: false };

  const getTeams = deps.getTeams || (async (gid) => teamRepository.find(gid));
  const report = await endMarathon({ guildId, deps: { ...deps, getTeams } });
  return { ended: !report.error, report, marathon };
}
