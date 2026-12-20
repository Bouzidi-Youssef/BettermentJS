// Temp voice application service: one temporary voice channel per user,
// created lazily the first time they enter the "➕・create-channel" lobby
// (and saved to the DB then — never pre-created). The channel (and its
// record) is deleted once it becomes empty; if the owner leaves while
// others remain, the channel persists and an occupant may claim it.

function asIdList(value) {
  return [...new Set((Array.isArray(value) ? value : []).map((v) => String(v)).filter(Boolean))];
}

function privacyArgs(record) {
  return {
    channelId: record.channelId,
    ownerUserId: record.ownerUserId,
    locked: Boolean(record.locked),
    visible: record.visible !== false,
    chatOpen: record.chatOpen !== false,
    trustedUserIds: asIdList(record.trustedUserIds),
    blockedUserIds: asIdList(record.blockedUserIds),
  };
}

async function applyPrivacy(record, deps) {
  if (!record?.channelId || typeof deps?.voicePort?.applyTempVoicePrivacy !== 'function') return record;
  await withTimeout(deps.voicePort.applyTempVoicePrivacy(privacyArgs(record)).catch(() => null), 2500, null);
  return record;
}

async function patchRecord(record, patch, deps) {
  const repo = deps?.tempVoiceRepository;
  let updated = null;
  if (record?.channelId) {
    updated = await repo?.update?.(record.guildId, record.channelId, patch).catch(() => null);
  }
  if (!updated && typeof repo?.updateByOwner === 'function') {
    updated = await repo.updateByOwner(record.guildId, record.ownerUserId, patch).catch(() => null);
  }
  return updated ? { ...record, ...updated } : { ...record, ...patch };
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

export function defaultTempVoiceName(displayName = '', username = '', userId = '') {
  const base = String(displayName || username || userId || 'User').trim() || 'User';
  return `${base}'s channel`.slice(0, 100);
}

export async function ensureTempVoiceChannelForUser({ guildId, userId, displayName = '', username = '', parentId = null, deps }) {
  const { tempVoiceRepository, voicePort } = deps || {};
  if (!tempVoiceRepository || !voicePort || typeof voicePort.createTempVoiceChannel !== 'function') {
    return { error: 'failed', message: 'Temp voice is not available.' };
  }
  const ownerId = String(userId);
  const defaultName = defaultTempVoiceName(displayName, username, ownerId);

  const existing = await tempVoiceRepository.findByOwner(guildId, ownerId).catch(() => null);
  if (existing?.channelId) {
    const channel = typeof voicePort.getVoiceChannel === 'function'
      ? await voicePort.getVoiceChannel({ channelId: existing.channelId }).catch(() => null)
      : null;
    if (channel) {
      if (typeof voicePort.moveMemberToVoiceChannel === 'function') {
        await voicePort.moveMemberToVoiceChannel({ userId: ownerId, channelId: existing.channelId }).catch(() => false);
      }
      return { record: existing, created: false };
    }
    // Stale Discord channel: keep the saved record/preferences and recreate below.
  }

  const saved = existing || {};
  const name = String(saved.name || defaultName).trim().slice(0, 100) || defaultName;
  const userLimit = Number.isInteger(saved.userLimit) ? saved.userLimit : 0;
  const locked = Boolean(saved.locked);
  const visible = saved.visible !== false;
  const chatOpen = saved.chatOpen !== false;
  const trustedUserIds = asIdList(saved.trustedUserIds);
  const blockedUserIds = asIdList(saved.blockedUserIds);

  const channel = await voicePort.createTempVoiceChannel({
    name,
    parentId,
    userLimit,
    ownerUserId: ownerId,
    locked,
    visible,
    chatOpen,
    trustedUserIds,
    blockedUserIds,
  }).catch(() => null);
  if (!channel?.id) {
    return { error: 'failed', message: 'Could not create your voice channel.' };
  }

  const recordData = {
    guildId: String(guildId),
    channelId: String(channel.id),
    ownerUserId: ownerId,
    name: String(channel.name || name),
    userLimit,
    locked,
    visible,
    chatOpen,
    trustedUserIds,
    blockedUserIds,
    active: true,
    updatedAt: new Date(),
  };

  let record;
  if (existing) {
    if (existing.channelId) {
      record = await tempVoiceRepository.update(guildId, existing.channelId, recordData).catch(() => null);
    }
    if (!record && typeof tempVoiceRepository.updateByOwner === 'function') {
      record = await tempVoiceRepository.updateByOwner(guildId, ownerId, recordData).catch(() => null);
    }
    if (!record) {
      record = await tempVoiceRepository.create({ ...recordData, createdAt: new Date() });
    }
  } else {
    record = await tempVoiceRepository.create({ ...recordData, createdAt: new Date() });
  }

  if (typeof voicePort.moveMemberToVoiceChannel === 'function') {
    const moved = await voicePort.moveMemberToVoiceChannel({ userId: ownerId, channelId: String(channel.id) }).catch(() => false);
    if (moved === false) {
      await voicePort.deleteTempVoiceChannel?.({ channelId: String(channel.id) }).catch(() => null);
      if (existing) {
        await tempVoiceRepository.update(guildId, String(channel.id), { channelId: null, active: false }).catch(() => null);
      } else {
        await tempVoiceRepository.remove(guildId, String(channel.id)).catch(() => false);
      }
      return { error: 'failed', message: 'Could not move you into your voice channel.' };
    }
  }
  return { record, created: true };
}

export async function handleTempVoiceChannelEmpty({ guildId, channelId, deps }) {
  const { tempVoiceRepository, voicePort } = deps || {};
  if (!tempVoiceRepository) return { record: null, deleted: false };
  const record = await tempVoiceRepository.findByChannelId(guildId, channelId).catch(() => null);
  if (!record) return { record: null, deleted: false };
  const occupants = typeof voicePort?.getVoiceChannelMemberIds === 'function'
    ? await voicePort.getVoiceChannelMemberIds({ channelId }).catch(() => [])
    : [];
  if ((occupants || []).length) return { record, deleted: false };
  if (typeof voicePort?.deleteTempVoiceChannel === 'function') {
    await voicePort.deleteTempVoiceChannel({ channelId }).catch(() => null);
  }
  // Keep the owner's saved settings/name; just deactivate the deleted channel.
  const updated = await tempVoiceRepository.update(guildId, channelId, { channelId: null, active: false }).catch(() => null);
  if (!updated && typeof tempVoiceRepository.remove === 'function') {
    // Fallback for older repo shapes.
    await tempVoiceRepository.remove(guildId, channelId).catch(() => false);
  }
  return { record: updated || { ...record, channelId: null, active: false }, deleted: true };
}

export async function renameTempVoiceChannel({ record, name, defaultName = '', deps }) {
  const trimmed = String(name || '').trim().slice(0, 100);
  const resolved = trimmed || String(defaultName || '').trim().slice(0, 100);
  if (!resolved) return { error: 'invalid', message: 'Channel name cannot be empty.' };
  if (record?.channelId && typeof deps?.voicePort?.renameVoiceChannel === 'function' && String(record.name || '') !== resolved) {
    await withTimeout(deps.voicePort.renameVoiceChannel({ channelId: record.channelId, name: resolved }).catch(() => null), 2500, null);
  }
  const updated = await patchRecord(record, { name: resolved }, deps);
  return { ok: true, record: updated };
}

export async function setTempVoiceUserLimit({ record, userLimit, deps }) {
  const raw = String(userLimit ?? '').trim();
  const limit = raw === '' ? 0 : Number(raw);
  if (!Number.isInteger(limit) || limit < 0 || limit > 99) {
    return { error: 'invalid', message: 'Limit must be a whole number between 1 and 99 (leave empty for unlimited).' };
  }
  if (record?.channelId && typeof deps?.voicePort?.setVoiceChannelUserLimit === 'function' && Number(record.userLimit ?? 0) !== limit) {
    await withTimeout(deps.voicePort.setVoiceChannelUserLimit({ channelId: record.channelId, userLimit: limit }).catch(() => null), 2500, null);
  }
  const updated = await patchRecord(record, { userLimit: limit }, deps);
  return { ok: true, record: updated };
}

export async function setTempVoicePrivacyFlag({ record, key, value, deps }) {
  if (!['locked', 'visible', 'chatOpen'].includes(key)) {
    return { error: 'invalid', message: 'Unknown privacy setting.' };
  }
  const updated = await patchRecord(record, { [key]: Boolean(value) }, deps);
  await applyPrivacy(updated, deps);
  return { ok: true, record: updated };
}

export async function trustTempVoiceUser({ record, targetUserId, deps }) {
  const target = String(targetUserId);
  if (target === String(record.ownerUserId)) return { record, error: 'invalid', message: 'The owner is already trusted.' };
  const updated = await patchRecord(record, {
    trustedUserIds: asIdList([...asIdList(record.trustedUserIds), target]),
    blockedUserIds: asIdList(record.blockedUserIds).filter((id) => id !== target),
  }, deps);
  await applyPrivacy(updated, deps);
  return { ok: true, record: updated };
}

export async function untrustTempVoiceUser({ record, targetUserId, deps }) {
  const target = String(targetUserId);
  const updated = await patchRecord(record, {
    trustedUserIds: asIdList(record.trustedUserIds).filter((id) => id !== target),
  }, deps);
  await applyPrivacy(updated, deps);
  return { ok: true, record: updated };
}

export async function blockTempVoiceUser({ record, targetUserId, deps }) {
  const target = String(targetUserId);
  if (target === String(record.ownerUserId)) return { record, error: 'invalid', message: 'The owner cannot be blocked.' };
  const updated = await patchRecord(record, {
    blockedUserIds: asIdList([...asIdList(record.blockedUserIds), target]),
    trustedUserIds: asIdList(record.trustedUserIds).filter((id) => id !== target),
  }, deps);
  await applyPrivacy(updated, deps);
  if (typeof deps?.voicePort?.disconnectVoiceMember === 'function') {
    await deps.voicePort.disconnectVoiceMember({ userId: target }).catch(() => false);
  }
  return { ok: true, record: updated };
}

export async function unblockTempVoiceUser({ record, targetUserId, deps }) {
  const target = String(targetUserId);
  const updated = await patchRecord(record, {
    blockedUserIds: asIdList(record.blockedUserIds).filter((id) => id !== target),
  }, deps);
  await applyPrivacy(updated, deps);
  return { ok: true, record: updated };
}

export async function kickTempVoiceUser({ record, targetUserId, deps }) {
  const target = String(targetUserId);
  if (target === String(record.ownerUserId)) return { record, error: 'invalid', message: 'The owner cannot be kicked.' };
  if (typeof deps?.voicePort?.disconnectVoiceMember === 'function') {
    await deps.voicePort.disconnectVoiceMember({ userId: target }).catch(() => false);
  }
  return { record };
}

async function channelOccupants(record, deps) {
  if (typeof deps?.voicePort?.getVoiceChannelMemberIds !== 'function') return [];
  return (await deps.voicePort.getVoiceChannelMemberIds({ channelId: record.channelId }).catch(() => [])) || [];
}

export async function claimTempVoiceChannel({ record, claimantUserId, deps }) {
  const claimant = String(claimantUserId);
  if (claimant === String(record.ownerUserId)) {
    return { record, error: 'invalid', message: 'You already own this channel.' };
  }
  const occupants = (await channelOccupants(record, deps)).map(String);
  if (!occupants.includes(claimant)) {
    return { record, error: 'invalid', message: 'You must be in the voice channel to claim it.' };
  }
  if (occupants.includes(String(record.ownerUserId))) {
    return { record, error: 'invalid', message: 'The channel owner is still here.' };
  }
  const updated = await patchRecord(record, {
    ownerUserId: claimant,
    trustedUserIds: asIdList(record.trustedUserIds).filter((id) => id !== claimant),
    blockedUserIds: asIdList(record.blockedUserIds).filter((id) => id !== claimant),
  }, deps);
  await applyPrivacy(updated, deps);
  return { ok: true, record: updated };
}

export async function transferTempVoiceOwnership({ record, fromUserId, toUserId, deps }) {
  const from = String(fromUserId);
  const to = String(toUserId);
  if (from !== String(record.ownerUserId)) {
    return { record, error: 'invalid', message: 'Only the channel owner can transfer ownership.' };
  }
  if (to === from) return { record, error: 'invalid', message: 'You already own this channel.' };
  const occupants = (await channelOccupants(record, deps)).map(String);
  if (!occupants.includes(to)) {
    return { record, error: 'invalid', message: 'That member is not in your voice channel.' };
  }
  const updated = await patchRecord(record, {
    ownerUserId: to,
    trustedUserIds: asIdList(record.trustedUserIds).filter((id) => id !== to),
    blockedUserIds: asIdList(record.blockedUserIds).filter((id) => id !== to),
  }, deps);
  await applyPrivacy(updated, deps);
  return { ok: true, record: updated };
}
