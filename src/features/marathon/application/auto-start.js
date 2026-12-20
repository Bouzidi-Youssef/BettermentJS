// Automatic marathon start: when enabled and a scheduled start date has
// been reached, provision and activate the marathon (consuming the
// schedule as startedAt). Called on startup and hourly from the client,
// before the auto-end check so a just-started marathon is not immediately
// ended in the same tick.

import { startMarathon } from './start-marathon.js';
import { nextMarathonStartAt } from '../domain/marathon-state.js';

export async function checkMarathonAutoStart({ guildId, now = new Date(), deps }) {
  const { settingsRepository, teamRepository } = deps;
  const marathon = await settingsRepository.getMarathon(guildId).catch(() => null);
  if (!marathon || marathon.active || !marathon.autoStart) return { started: false };
  // Legacy marathons ended before break-scheduling existed have no stored
  // schedule: derive it (endedAt + break) and persist it before starting,
  // so startMarathon consumes the correct startedAt.
  let scheduledStartAt = marathon.scheduledStartAt || null;
  if (!scheduledStartAt && marathon.endedAt) {
    const derived = nextMarathonStartAt(marathon.endedAt, marathon.breakDays);
    if (derived) {
      scheduledStartAt = derived;
      if (typeof settingsRepository.updateMarathon === 'function') {
        await settingsRepository.updateMarathon(guildId, { scheduledStartAt: derived }).catch(() => null);
      }
    }
  }
  if (!scheduledStartAt) return { started: false };
  const scheduled = new Date(scheduledStartAt);
  if (!Number.isFinite(scheduled.getTime()) || now.getTime() < scheduled.getTime()) return { started: false };

  const getTeams = deps.getTeams || (async (gid) => teamRepository.find(gid));
  const report = await startMarathon({ guildId, deps: { ...deps, getTeams } });
  return { started: !report.error, report, marathon };
}
