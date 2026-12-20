// End marathon: strip global team roles from members, move team channels
// into the archive category, export + remove the oldest archived marathon
// batches beyond the configured Discord retention, delete team roles,
// deactivate.

import { ARCHIVE_CATEGORY_NAME, GUILD_CATEGORY_NAME, ROLE_NAMES } from '../../../config/constants.js';
import { clampKeepMarathons } from '../../../shared/settings/archive-config.js';
import { nextMarathonStartAt } from '../domain/marathon-state.js';

function isValidTeamMember(member) {
  return Boolean(member) && !member.bot && (member.roleTitle ?? ROLE_NAMES.unregistered) !== ROLE_NAMES.unregistered;
}

function teamRoleName(team) {
  return `Team ${team.teamNumber}`;
}

async function mapLimit(items, limit, fn) {
  const list = Array.isArray(items) ? items : [];
  const out = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, list.length || 1)) }, async () => {
    while (next < list.length) {
      const index = next++;
      out[index] = await fn(list[index], index);
    }
  });
  await Promise.all(workers);
  return out;
}

function normalizeBatch(batch) {
  const channels = (Array.isArray(batch?.channels) ? batch.channels : [])
    .filter((entry) => entry?.channelId)
    .map((entry) => ({
      channelId: String(entry.channelId),
      channelName: entry.channelName ?? null,
      teamNumber: entry.teamNumber ?? null,
    }));
  return {
    id: batch?.id ? String(batch.id) : null,
    archivedAt: batch?.archivedAt ?? null,
    channels,
  };
}

async function ensureArchiveCategory({ guildId, settingsRepository, provisioner }) {
  let storedId = null;
  try {
    storedId = (await settingsRepository.getCategory?.(guildId, 'archive')) ?? null;
  } catch {
    storedId = null;
  }
  if (typeof provisioner?.ensureCategory === 'function') {
    const ensured = await provisioner.ensureCategory({ name: ARCHIVE_CATEGORY_NAME, staffOnly: true }).catch(() => null);
    if (ensured?.id) {
      const id = String(ensured.id);
      if (id !== storedId && typeof settingsRepository.setCategory === 'function') {
        await settingsRepository.setCategory(guildId, 'archive', id).catch(() => null);
      }
      return id;
    }
  }
  return storedId ? String(storedId) : null;
}

async function collectArchivedBatches({ guildId, settingsRepository, provisioner, archiveCategoryId }) {
  let stored = [];
  try {
    stored = (await settingsRepository.getArchivedBatches?.(guildId)) || [];
  } catch {
    stored = [];
  }
  const batches = stored.map(normalizeBatch).filter((batch) => batch.channels.length);
  if (!archiveCategoryId || typeof provisioner?.listCategoryChannels !== 'function') {
    return batches;
  }
  let listed = null;
  try {
    listed = await provisioner.listCategoryChannels({ categoryId: archiveCategoryId });
  } catch {
    listed = null;
  }
  if (!Array.isArray(listed)) return batches;
  // Existing archived channels from earlier runs may predate the staff-only
  // archive policy; reconcile their overwrites so moderators can view them.
  if (typeof provisioner?.restrictChannelToStaff === 'function') {
    await mapLimit(listed, 4, async (channel) => {
      await provisioner.restrictChannelToStaff({
        channelId: String(channel.id),
        channelName: channel.name ?? null,
      }).catch(() => null);
    });
  }
  const knownIds = new Set(batches.flatMap((batch) => batch.channels.map((entry) => entry.channelId)));
  const unmanaged = listed
    .filter((channel) => !knownIds.has(String(channel.id)))
    .map((channel) => ({
      channelId: String(channel.id),
      channelName: channel.name ?? null,
      teamNumber: null,
    }));
  // Channels that exist in the archive category but are missing from the
  // stored manifest (e.g. a write failed or the DB was reset) are treated as
  // the newest batch so they are retained rather than silently dropped.
  if (unmanaged.length) {
    batches.push({ id: 'unmanaged', archivedAt: null, channels: unmanaged });
  }
  return batches;
}

async function pruneArchivedBatches({ batches, keepMarathons, provisioner }) {
  const keep = clampKeepMarathons(keepMarathons);
  const excess = Math.max(0, batches.length - keep);
  const evicted = batches.slice(0, excess);
  const retained = batches.slice(excess);
  const tasks = evicted.flatMap((batch) => batch.channels.map((entry) => ({ batch, entry })));

  const results = await mapLimit(tasks, 4, async ({ batch, entry }) => {
    const label = entry.teamNumber === null || entry.teamNumber === undefined
      ? entry.channelName
      : `Team ${entry.teamNumber}`;
    try {
      if (typeof provisioner?.deleteChannel === 'function') {
        await provisioner.deleteChannel({
          channelId: entry.channelId,
          channelName: entry.channelName,
        }).catch(() => null);
      }
      return { ok: true, batch, entry, label };
    } catch (err) {
      return { ok: false, batch, entry, label, error: err?.message || String(err) };
    }
  });

  const failedByBatch = new Map();
  for (const result of results) {
    if (result.ok) continue;
    if (!failedByBatch.has(result.batch)) failedByBatch.set(result.batch, []);
    failedByBatch.get(result.batch).push(result.entry);
  }
  const failedBatches = evicted
    .map((batch) => ({ ...batch, channels: failedByBatch.get(batch) || [] }))
    .filter((batch) => batch.channels.length);

  return {
    remainingBatches: [...failedBatches, ...retained],
    removed: results.filter((r) => r.ok).map(({ entry }) => entry.channelName),
    failed: results.filter((r) => !r.ok).map(({ label, entry, error, batch }) => ({
      teamName: label,
      channelName: entry.channelName,
      channelId: entry.channelId,
      error,
      archivedAt: batch?.archivedAt ?? null,
    })),
  };
}

export async function endMarathon({ guildId, deps }) {
  const { settingsRepository, provisioner, teamRepository } = deps;
  const marathon = await settingsRepository.getMarathon(guildId);
  if (!marathon.active) {
    return { error: 'No active marathon found for this server' };
  }
  const teams = await deps.getTeams(guildId);
  const endedAt = new Date();
  const archiveEnabled = Boolean(deps.archive?.enabled);
  const report = {
    removedChannels: [], archivedChannels: [], removedRoles: [], processedTeams: [],
    removedCategory: null, recreatedCycleChannels: [], cycleResetErrors: [],
    archivePruneFailed: [],
    archiveCategoryId: null,
  };

  // Create/reuse the archive category only when archiving is enabled. The
  // current team channels are moved here as the newest marathon batch; the
  // oldest batches beyond the configured retention are deleted from Discord.
  let archiveCategoryId = null;
  if (archiveEnabled) {
    archiveCategoryId = await ensureArchiveCategory({ guildId, settingsRepository, provisioner });
    report.archiveCategoryId = archiveCategoryId;
  }
  const previousBatches = archiveEnabled
    ? await collectArchivedBatches({ guildId, settingsRepository, provisioner, archiveCategoryId })
    : [];

  const teamResults = await mapLimit(teams || [], 4, async (team) => {
    const userIds = Object.values(team.members || {}).filter((m) => isValidTeamMember(m)).map((m) => m.userId);
    if (userIds.length > 0) {
      await provisioner.stripMemberRoles({ userIds, roleNames: [teamRoleName(team), ROLE_NAMES.teamLeader, ROLE_NAMES.teamMember] });
      if (typeof provisioner.assignMemberRole === 'function') {
        await mapLimit(userIds, 6, async (userId) => {
          await provisioner.assignMemberRole({ userId, roleName: ROLE_NAMES.unregistered }).catch(() => null);
        });
      }
    }
    const role = typeof provisioner.deleteRole === 'function'
      ? await provisioner.deleteRole({ roleName: teamRoleName(team) }).catch(() => null)
      : null;

    let archivedChannel = null;
    let moved = false;
    if (archiveEnabled && archiveCategoryId && typeof provisioner.moveChannel === 'function') {
      archivedChannel = await provisioner.moveChannel({
        channelId: team.channelId ?? null,
        channelName: team.channelName,
        categoryId: archiveCategoryId,
        staffOnly: true,
      }).catch(() => null);
      moved = Boolean(archivedChannel);
    }
    if (!moved && typeof provisioner.deleteChannel === 'function') {
      // Fallback when archiving is disabled, the archive category/move is
      // unavailable, or the move failed: delete the channel as before so
      // teardown never leaves orphaned team channels.
      archivedChannel = await provisioner.deleteChannel({
        channelName: team.channelName,
        channelId: team.channelId ?? null,
      }).catch(() => null);
    }
    await teamRepository.setDiscordRefs(guildId, team.teamId, { roleId: null, channelId: null }).catch(() => null);
    return {
      teamName: teamRoleName(team),
      teamNumber: team.teamNumber,
      channelName: archivedChannel ? (archivedChannel.name || team.channelName) : null,
      channelId: archivedChannel?.id ? String(archivedChannel.id) : (team.channelId ? String(team.channelId) : null),
      moved,
      roleName: role ? (role.name || teamRoleName(team)) : null,
    };
  });

  const currentChannels = [];
  for (const result of teamResults) {
    report.processedTeams.push(result.teamName);
    if (result.roleName) report.removedRoles.push(result.roleName);
    if (!result.channelName) continue;
    if (result.moved) {
      report.archivedChannels.push(result.channelName);
      if (result.channelId) {
        currentChannels.push({
          channelId: result.channelId,
          teamNumber: result.teamNumber,
          channelName: result.channelName,
        });
      }
    } else {
      report.removedChannels.push(result.channelName);
    }
  }

  if (archiveEnabled) {
    const currentBatch = {
      id: endedAt.toISOString(),
      archivedAt: endedAt.toISOString(),
      channels: currentChannels,
    };
    const batches = currentChannels.length ? [...previousBatches, currentBatch] : previousBatches;
    const archiveReport = await pruneArchivedBatches({
      batches,
      keepMarathons: deps.archive?.keepMarathons,
      provisioner,
    });
    report.archivePruneFailed = archiveReport.failed;
    report.removedChannels.push(...archiveReport.removed);
    if (typeof settingsRepository.setArchivedBatches === 'function') {
      await settingsRepository.setArchivedBatches(guildId, archiveReport.remainingBatches).catch(() => null);
    }
  }

  // The guilds category is marathon-owned: delete it with the marathon and
  // clear the stored reference (the next start recreates + repositions it).
  if (provisioner && typeof provisioner.deleteChannel === 'function') {
    let categoryId = null;
    try {
      categoryId = await settingsRepository.getCategory?.(guildId, 'marathon');
    } catch {
      categoryId = null;
    }
    const deletedCategory = await provisioner.deleteChannel({
      channelName: GUILD_CATEGORY_NAME,
      channelId: categoryId ?? null,
    }).catch(() => null);
    if (deletedCategory) report.removedCategory = deletedCategory.name || GUILD_CATEGORY_NAME;
    if (categoryId !== null && categoryId !== undefined && typeof settingsRepository.setCategory === 'function') {
      await settingsRepository.setCategory(guildId, 'marathon', null).catch(() => null);
    }
  }
  // Cycle reset: recruitment/parley/audience-chamber are per-cycle halls.
  // Delete them and recreate them fresh (unlike team channels/category,
  // which stay deleted until the next start); the caller re-posts each
  // channel's purpose embed into the recreated channels. Best-effort per
  // channel: a failure here must never fail the teardown itself.
  const cycleReset = deps.cycleReset || null;
  if (cycleReset?.provisioner && Array.isArray(cycleReset.channels) && cycleReset.channels.length && provisioner) {
    const cycleResults = await mapLimit(cycleReset.channels, 3, async (spec) => {
      try {
        await provisioner.deleteChannel({ channelName: spec.name, channelId: spec.channelId ?? null }).catch(() => null);
        const category = await cycleReset.provisioner.ensureCategory({
          name: spec.categoryName,
          policy: spec.categoryPolicy || [],
        });
        const created = await cycleReset.provisioner.ensureChannel({
          name: spec.name,
          type: spec.type || 'text',
          parentId: category?.id ?? null,
          policy: spec.policy || [],
          position: spec.position ?? null,
        });
        const newId = created?.id ? String(created.id) : null;
        if (!newId) throw new Error(`could not recreate ${spec.name}`);
        if (spec.setting && typeof settingsRepository.setChannel === 'function') {
          await settingsRepository.setChannel(guildId, spec.setting, newId).catch(() => null);
        }
        return { ok: true, channel: { key: spec.key, id: newId, name: created.name || spec.name } };
      } catch (err) {
        return { ok: false, error: { key: spec.key, error: err?.message || String(err) } };
      }
    });
    for (const result of cycleResults) {
      if (result.ok) report.recreatedCycleChannels.push(result.channel);
      else report.cycleResetErrors.push(result.error);
    }
  }

  // With Auto-Start on, the next marathon is already scheduled: exactly
  // one configured break after this one ended, so leaving Auto-Start/Auto-End
  // on runs the cycle forever.
  const nextScheduledStartAt = marathon.autoStart ? nextMarathonStartAt(endedAt, marathon.breakDays) : null;
  await settingsRepository.setMarathon(guildId, {
    active: false,
    startedAt: null,
    scheduledStartAt: nextScheduledStartAt ? nextScheduledStartAt.toISOString() : null,
    endedAt: endedAt.toISOString(),
  });
  return {
    ...report,
    marathon_state: 'deactivated',
    nextScheduledStartAt: nextScheduledStartAt ? nextScheduledStartAt.toISOString() : null,
  };
}
