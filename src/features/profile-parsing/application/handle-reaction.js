// Profile parsing from a reaction on a message, in two intentional modes:
// 📝 (REACTION_EMOJI, overwrite) replaces the whole profile with the parsed
// content of the reacted message; ➕ (ADD_REACTION_EMOJI, add) merges the
// parsed content into the existing profile — scalar fields are overwritten
// when present, list/category fields are unioned. Either emoji in the
// recruitment (communication) channel from the message author or a
// moderator triggers parsing (the author otherwise, a moderator also on
// others' messages). A non-moderator reacting either emoji to someone
// else's message is rejected — and their reaction stripped — before any
// AI request is made.
// Destination: the author's team document when they already belong to a
// team; otherwise the unregistered-members roster pool (whose profile is
// copied into the team document when the member is later assigned).
// Cleanup: after a successful save the trigger 📝 reactions are removed
// (the bot leaves 💾 instead).

import { createHash } from 'node:crypto';
import { getMemberRoleTitle } from '../../../shared/discord/member-gateway.js';
import { resolvePreservedProfile, findRosterMember } from '../../../shared/roster/preserve-profile.js';
import { resolveModelSpec } from '../infrastructure/ai-client.js';
import { parseProfile } from './parse-profile.js';

async function sendAutoDelete(channel, content, deleteAfterSeconds) {
  if (!channel || typeof channel.send !== 'function') return null;
  const sent = await channel.send(content);
  if (sent && typeof sent.delete === 'function' && deleteAfterSeconds) {
    const timer = setTimeout(() => { sent.delete().catch(() => {}); }, deleteAfterSeconds * 1000);
    if (typeof timer.unref === 'function') timer.unref();
  }
  return sent;
}

function mentionOf(author) {
  return author?.mention || (author?.id ? `<@${author.id}>` : 'user');
}

// Queue-full notices are public channel messages: during a long burst,
// at most one per guild+channel per throttle window, however many parse
// attempts overflow in between.
const QUEUE_FULL_NOTICE_THROTTLE_MS = 30_000;
const queueFullNoticeAt = new Map();

function shouldSendQueueFullNotice(key, now, throttleMs) {
  if (!throttleMs || throttleMs <= 0) return true;
  for (const [k, at] of queueFullNoticeAt) {
    if (now - at >= throttleMs) queueFullNoticeAt.delete(k);
  }
  const last = queueFullNoticeAt.get(key);
  if (last !== undefined && now - last < throttleMs) return false;
  queueFullNoticeAt.set(key, now);
  return true;
}

// ➕ merge semantics: fields present in the parsed content are added or
// edited, fields absent keep their existing values. Scalars overwrite,
// lists and category sub-domains union (case-insensitive dedupe for lists).
export function mergeParsedProfile(existing, parsed) {
  const base = existing && typeof existing === 'object' && !Array.isArray(existing) ? { ...existing } : {};
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;

  if (parsed.timezone) base.timezone = parsed.timezone;

  for (const key of ['habits', 'goals']) {
    if (!Array.isArray(parsed[key]) || parsed[key].length === 0) continue;
    const merged = Array.isArray(base[key]) ? [...base[key]] : [];
    const seen = new Set(merged.map((v) => String(v).trim().toLowerCase()));
    for (const item of parsed[key]) {
      const normalized = String(item).trim().toLowerCase();
      if (normalized && !seen.has(normalized)) {
        merged.push(item);
        seen.add(normalized);
      }
    }
    base[key] = merged;
  }

  if (parsed.category && typeof parsed.category === 'object' && !Array.isArray(parsed.category)) {
    const category = base.category && typeof base.category === 'object' && !Array.isArray(base.category)
      ? { ...base.category }
      : {};
    for (const [domain, subs] of Object.entries(parsed.category)) {
      if (!Array.isArray(subs)) continue;
      const merged = Array.isArray(category[domain]) ? [...category[domain]] : [];
      for (const sub of subs) if (!merged.includes(sub)) merged.push(sub);
      if (merged.length > 0) category[domain] = merged;
    }
    if (Object.keys(category).length > 0) base.category = category;
  }

  for (const [key, value] of Object.entries(parsed)) {
    if (key === 'timezone' || key === 'habits' || key === 'goals' || key === 'category') continue;
    if (value !== undefined && value !== null && value !== false && value !== '') base[key] = value;
  }

  return base;
}

// Best-effort removal of one user's trigger reaction. Supports the discord
// adapter's removeReaction(emoji, userId) hook as well as raw
// message.reactions caches (Map/Collection keyed by emoji identifier).
async function removeUserReaction(message, emoji, userId) {
  try {
    if (!message || !userId) return;
    if (typeof message.removeReaction === 'function') {
      await message.removeReaction(emoji, userId);
      return;
    }
    const cache = message.reactions?.cache;
    const candidates = [];
    const seen = new Set();
    const push = (r) => { if (r && !seen.has(r)) { seen.add(r); candidates.push(r); } };
    if (cache && typeof cache.get === 'function') push(cache.get(emoji));
    if (cache && typeof cache.values === 'function') {
      for (const r of cache.values()) {
        if (String(r?.emoji?.name || r?.emoji || '') === String(emoji)) push(r);
      }
    }
    for (const rxn of candidates) {
      if (typeof rxn?.users?.remove === 'function') { await rxn.users.remove(userId); return; }
    }
    for (const rxn of candidates) {
      if (typeof rxn?.remove === 'function') { await rxn.remove(); return; }
    }
  } catch { /* best effort: missing ManageMessages etc. must not fail saving */ }
}

export async function handleProfileParsing({
  guildId,
  channelId,
  emoji,
  message,
  authorMember,
  reactorId,
  reactorUserId,
  reactor,
  userId,
  reactorIsAuthor,
  reactorIsModerator = false,
  deps,
}) {
  const {
    settingsRepository,
    rosterRepository,
    teamRepository = null,
    reactionEmoji = '📝',
    addReactionEmoji = '➕',
    fetchImpl = globalThis.fetch,
    timeoutMs,
    apiKeyForModel = () => null,
    parseProfileFn = parseProfile,
    parseQueue = null,
    queueFullNoticeThrottleMs = QUEUE_FULL_NOTICE_THROTTLE_MS,
    nowImpl = Date.now,
    logger,
  } = deps;

  const triggerEmoji = String(emoji);
  const mode = triggerEmoji === String(reactionEmoji)
    ? 'overwrite'
    : triggerEmoji === String(addReactionEmoji)
      ? 'add'
      : null;
  if (!mode) return { handled: false, reason: 'emoji' };
  const communicationChannelId = await settingsRepository.getChannel(guildId, 'communication');
  if (!communicationChannelId) return { handled: false, reason: 'no-communication-channel' };
  if (String(channelId) !== String(communicationChannelId)) return { handled: false, reason: 'wrong-channel' };

  const author = message?.author;
  if (!author) return { handled: false, reason: 'no-message' };
  if (author.bot) return { handled: false, reason: 'bot-author' };

  // Author self-reaction, or a moderator parsing someone else's profile.
  // Anyone else reacting the trigger emoji to another person's message is
  // rejected immediately, before any AI request, and the stray reaction
  // (whichever trigger emoji was used) is stripped.
  const resolvedReactorId = String(reactorId ?? reactorUserId ?? userId ?? reactor?.id ?? '');
  const isSelfReaction = reactorIsAuthor === true
    || (resolvedReactorId !== '' && resolvedReactorId === String(author.id));
  if (!isSelfReaction && reactorIsModerator !== true) {
    if (resolvedReactorId) {
      await removeUserReaction(message, triggerEmoji, resolvedReactorId);
    }
    return { handled: false, reason: 'not-author' };
  }

  const channel = message.channel;
  try {
    const model = await settingsRepository.getAiModel(guildId);
    let apiKey = null;
    try {
      const spec = resolveModelSpec(model);
      apiKey = apiKeyForModel(spec.name, model);
    } catch { apiKey = null; }
    const runParse = () => parseProfileFn({
      text: message.content || '',
      model,
      provider: null,
      fetchImpl,
      apiKey,
      apiKeyForModel,
      timeoutMs,
      // ➕ follow-ups are often short fragments ("CEST"); 📝 profiles keep
      // the usual minimum-length guard against trivial messages.
      minTextLength: mode === 'add' ? 0 : undefined,
      logger,
      maxAttempts: 2,
      maxTotalAttempts: 6,
    });
    // Burst control: bounded concurrency, per-author serialization, and
    // coalescing/caching of identical texts via the shared parse queue.
    const extracted = parseQueue
      ? await parseQueue.enqueue(
        `${guildId}:${mode}:${createHash('sha256').update(String(message.content || '')).digest('hex')}`,
        `${guildId}:${author.id}`,
        runParse,
      )
      : await runParse();
    if (!extracted) {
      await sendAutoDelete(channel, '❌ AI failed to extract data.', 5);
      return { handled: true, saved: false, reason: 'extraction-failed' };
    }
    const roleTitle = getMemberRoleTitle(authorMember || author);
    if (roleTitle === 'Unregistered') {
      await sendAutoDelete(channel, `⚠️ ${mentionOf(author)} needs a team role.`, 15);
      return { handled: true, saved: false, reason: 'unregistered' };
    }
    const memberRecord = authorMember || author;
    const authorId = String(author.id);
    const displayName = memberRecord.displayName || author.displayName || author.globalName || author.username || authorId;

    const team = teamRepository && typeof teamRepository.findByMember === 'function'
      ? await teamRepository.findByMember(guildId, authorId).catch(() => null)
      : null;
    const teamEntry = team?.members?.[authorId] ?? null;

    let destination = 'roster';
    let finalProfile = extracted;
    if (team && teamEntry && typeof teamRepository.updateMembers === 'function') {
      // Already in a team: the profile belongs on their team member entry,
      // not in the unassigned roster pool.
      if (mode === 'add') {
        const rosterExisting = await findRosterMember(rosterRepository, guildId, authorId);
        finalProfile = mergeParsedProfile(
          resolvePreservedProfile(teamEntry.profile, rosterExisting?.profile),
          extracted,
        );
      }
      const updatedEntry = { ...teamEntry, userId: teamEntry.userId || authorId, profile: finalProfile };
      if (author.username || memberRecord.username) updatedEntry.username = author.username || memberRecord.username;
      if (displayName) updatedEntry.displayName = displayName;
      await teamRepository.updateMembers(guildId, team.teamId, { ...team.members, [authorId]: updatedEntry });
      if (typeof rosterRepository.removeMember === 'function') {
        await rosterRepository.removeMember(guildId, authorId).catch(() => null);
      }
      destination = 'team';
    } else {
      if (mode === 'add') {
        const rosterExisting = await findRosterMember(rosterRepository, guildId, authorId);
        finalProfile = mergeParsedProfile(rosterExisting?.profile || {}, extracted);
      }
      await rosterRepository.upsertMember(guildId, authorId, {
        username: author.username || memberRecord.username || '',
        displayName,
        kind: roleTitle === 'Team Leader' ? 'leader' : 'member',
        profile: finalProfile,
      });
    }
    const react = message.react || message.addReaction;
    if (typeof react === 'function') {
      await react.call(message, '💾').catch?.(() => {});
    }
    // Saved: the trigger emoji (📝 or ➕) has done its job — remove it
    // (the reactor's, and the author's when a moderator triggered it) so
    // only 💾 remains.
    if (resolvedReactorId && resolvedReactorId !== authorId) {
      await removeUserReaction(message, triggerEmoji, resolvedReactorId);
    }
    await removeUserReaction(message, triggerEmoji, authorId);
    logger?.info?.(`Profile data saved for ${mentionOf(author)}`);
    return {
      handled: true,
      saved: true,
      profile: finalProfile,
      mode,
      destination,
      ...(destination === 'team' ? { teamId: team.teamId, teamNumber: team.teamNumber } : {}),
    };
  } catch (err) {
    if (err?.code === 'QUEUE_FULL') {
      const noticeKey = `${guildId}:${channelId}`;
      if (shouldSendQueueFullNotice(noticeKey, nowImpl(), queueFullNoticeThrottleMs)) {
        const waiting = parseQueue?.stats?.()?.waiting;
        const text = Number.isFinite(waiting)
          ? `⏳ AI is busy right now (${waiting} queued) — please react 📝 again in a moment.`
          : '⏳ AI is busy right now — please react 📝 again in a moment.';
        await sendAutoDelete(channel, text, 6).catch(() => {});
      }
      return { handled: true, saved: false, reason: 'queue-full', error: err };
    }
    const messageText = err?.message || String(err);
    if (/is not set|not configured|Failed to parse|Profile extraction failed/.test(messageText)) {
      await sendAutoDelete(channel, `❌ AI Error: ${messageText}`, 5).catch(() => {});
    } else {
      logger?.error?.(`Error in profile parsing: ${err?.stack || err}`);
      await sendAutoDelete(channel, '❌ An unexpected error occurred.', 5).catch(() => {});
    }
    return { handled: true, saved: false, reason: 'error', error: err };
  }
}
