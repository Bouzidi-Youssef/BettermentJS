// Team voice service: one shared voice channel per team, created lazily
// when a team member joins the ☕・team-voice lobby. Access is granted by
// explicit member user overwrites (not team role), so it works even when
// the marathon is not active.

function teamVoiceName(team) {
  const base = String(team?.channelName || `team-${team?.teamNumber ?? ''}` || 'team').trim();
  return `🔊・${base}`.slice(0, 100);
}

function memberUserIdsOf(team) {
  return Object.keys(team?.members || {}).map(String).filter(Boolean);
}

async function withTimeout(promise, ms, fallback = null) {
  let timer = null;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function applyAccess(record, team, deps) {
  if (!record?.channelId || typeof deps?.voicePort?.applyTeamVoiceAccess !== 'function') return record;
  await withTimeout(
    deps.voicePort.applyTeamVoiceAccess({
      channelId: record.channelId,
      memberUserIds: memberUserIdsOf(team),
      locked: Boolean(record.locked),
      chatOpen: record.chatOpen !== false,
    }).catch(() => null),
    2500,
    null,
  );
  return record;
}

async function patchRecord(record, patch, deps) {
  const repo = deps?.teamVoiceRepository;
  let updated = null;
  if (record?.channelId) {
    updated = await repo?.update?.(record.guildId, record.channelId, patch).catch(() => null);
  }
  if (!updated && typeof repo?.updateByTeamId === 'function') {
    updated = await repo.updateByTeamId(record.guildId, record.teamId, patch).catch(() => null);
  }
  return updated ? { ...record, ...updated } : { ...record, ...patch };
}

export function teamVoiceChannelName(team) {
  return teamVoiceName(team);
}

export async function ensureTeamVoiceChannelForTeam({ guildId, team, parentId = null, deps }) {
  const { teamVoiceRepository, voicePort } = deps || {};
  if (!teamVoiceRepository || !voicePort || typeof voicePort.createTeamVoiceChannel !== 'function') {
    return { error: 'failed', message: 'Team voice is not available.' };
  }
  if (!team?.teamId) return { error: 'invalid', message: 'Team not found.' };

  const teamId = String(team.teamId);
  const expectedName = teamVoiceName(team);
  const memberIds = memberUserIdsOf(team);
  const existing = await teamVoiceRepository.findByTeamId(guildId, teamId).catch(() => null);

  if (existing?.channelId) {
    const channel = typeof voicePort.getVoiceChannel === 'function'
      ? await voicePort.getVoiceChannel({ channelId: existing.channelId }).catch(() => null)
      : null;
    if (channel) {
      let record = existing;
      // Keep name/access in sync on reuse.
      if (String(existing.name || '') !== expectedName && typeof voicePort.renameVoiceChannel === 'function') {
        await withTimeout(voicePort.renameVoiceChannel({ channelId: existing.channelId, name: expectedName }).catch(() => null), 2500, null);
        record = await patchRecord(record, { name: expectedName }, deps);
      }
      await applyAccess(record, team, deps);
      return { record, created: false };
    }
    // stale channel; recreate below using saved settings
  }

  const saved = existing || {};
  const recordData = {
    guildId: String(guildId),
    teamId,
    channelId: null,
    name: expectedName,
    userLimit: Number.isInteger(saved.userLimit) ? saved.userLimit : 0,
    locked: Boolean(saved.locked),
    chatOpen: saved.chatOpen !== false,
    active: true,
    updatedAt: new Date(),
  };

  const channel = await voicePort.createTeamVoiceChannel({
    name: expectedName,
    parentId,
    userLimit: recordData.userLimit,
    memberUserIds: memberIds,
    locked: recordData.locked,
    chatOpen: recordData.chatOpen,
  }).catch(() => null);
  if (!channel?.id) return { error: 'failed', message: 'Could not create the team voice channel.' };

  recordData.channelId = String(channel.id);
  let record;
  if (existing) {
    record = await teamVoiceRepository.updateByTeamId(guildId, teamId, recordData).catch(() => null);
    if (!record) record = await teamVoiceRepository.create({ ...recordData, createdAt: new Date() });
  } else {
    record = await teamVoiceRepository.create({ ...recordData, createdAt: new Date() });
  }
  return { record, created: true };
}

export async function moveMemberToTeamVoice({ userId, channelId, deps }) {
  if (!channelId || typeof deps?.voicePort?.moveMemberToVoiceChannel !== 'function') return false;
  return withTimeout(
    deps.voicePort.moveMemberToVoiceChannel({ userId: String(userId), channelId: String(channelId) }).catch(() => false),
    2500,
    false,
  );
}

export async function syncTeamVoiceAccess({ record, team, deps }) {
  if (!record || !team) return { error: 'invalid', message: 'Team voice channel not found.' };
  await applyAccess(record, team, deps);
  const updated = await patchRecord(record, { name: teamVoiceName(team) }, deps);
  return { ok: true, record: updated };
}

export async function setTeamVoiceUserLimit({ record, userLimit, team, deps }) {
  const raw = String(userLimit ?? '').trim();
  const limit = raw === '' ? 0 : Number(raw);
  if (!Number.isInteger(limit) || limit < 0 || limit > 99) {
    return { error: 'invalid', message: 'Limit must be a whole number between 1 and 99 (leave empty for unlimited).' };
  }
  if (record?.channelId && typeof deps?.voicePort?.setVoiceChannelUserLimit === 'function' && Number(record.userLimit ?? 0) !== limit) {
    await withTimeout(deps.voicePort.setVoiceChannelUserLimit({ channelId: record.channelId, userLimit: limit }).catch(() => null), 2500, null);
  }
  const updated = await patchRecord(record, { userLimit: limit }, deps);
  return { ok: true, record: updated, team };
}

export async function setTeamVoiceLock({ record, locked, team, deps }) {
  const updated = await patchRecord(record, { locked: Boolean(locked) }, deps);
  await applyAccess(updated, team, deps);
  return { ok: true, record: updated };
}

export async function setTeamVoiceChatOpen({ record, chatOpen, team, deps }) {
  const updated = await patchRecord(record, { chatOpen: Boolean(chatOpen) }, deps);
  await applyAccess(updated, team, deps);
  return { ok: true, record: updated };
}

export async function syncTeamVoiceName({ record, team, deps }) {
  const name = teamVoiceName(team);
  if (String(record?.name || '') === name) {
    return { ok: true, record, unchanged: true };
  }
  if (record?.channelId && typeof deps?.voicePort?.renameVoiceChannel === 'function') {
    await withTimeout(deps.voicePort.renameVoiceChannel({ channelId: record.channelId, name }).catch(() => null), 2500, null);
  }
  const updated = await patchRecord(record, { name }, deps);
  return { ok: true, record: updated, unchanged: false };
}

export async function handleTeamVoiceChannelEmpty({ guildId, channelId, deps }) {
  const { teamVoiceRepository, voicePort } = deps || {};
  if (!teamVoiceRepository) return { record: null, deleted: false };
  const record = await teamVoiceRepository.findByChannelId(guildId, channelId).catch(() => null);
  if (!record) return { record: null, deleted: false };
  const occupants = typeof voicePort?.getVoiceChannelMemberIds === 'function'
    ? await voicePort.getVoiceChannelMemberIds({ channelId }).catch(() => [])
    : [];
  if ((occupants || []).length) return { record, deleted: false };
  if (typeof voicePort?.deleteTempVoiceChannel === 'function') {
    await withTimeout(voicePort.deleteTempVoiceChannel({ channelId }).catch(() => null), 2500, null);
  }
  const updated = await teamVoiceRepository.update(guildId, channelId, { channelId: null, active: false }).catch(() => null);
  return { record: updated || { ...record, channelId: null, active: false }, deleted: true };
}
