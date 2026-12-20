// Temp voice control handlers (buttons/selects/modals in the controls
// channel). The clicker's record is resolved server-side: owners act on
// their own channel (found by owner), Claim acts on the channel the
// clicker is currently in.

import { toMessagePayload } from '../../../shared/discord/render.js';
import { normalizedMemberName } from '../../../shared/discord/display-name.js';
import {
  reply, replyPlain, deferEphemeral, getGuildId, getSelectValues, getModalValue,
  getProvisionerForInteraction, showModal,
} from '../../../app/interaction-helpers.js';
import {
  renameTempVoiceChannel, setTempVoiceUserLimit, setTempVoicePrivacyFlag,
  trustTempVoiceUser, untrustTempVoiceUser, blockTempVoiceUser, unblockTempVoiceUser,
  kickTempVoiceUser, claimTempVoiceChannel, transferTempVoiceOwnership,
} from '../application/temp-voice-service.js';
import { buildTempVoicePrivacyComponents, buildTempVoicePrivacyUpdatedContainer, buildTempVoiceFeedbackContainer, buildTeamVoiceActionsContainer } from './panel.js';
import { buildTempVoiceNameModal, buildTempVoiceLimitModal, buildTeamVoiceLimitModal } from './modals.js';
import {
  ensureTeamVoiceChannelForTeam,
  moveMemberToTeamVoice,
  setTeamVoiceUserLimit,
  setTeamVoiceLock,
  setTeamVoiceChatOpen,
  syncTeamVoiceName,
  syncTeamVoiceAccess,
} from '../application/team-voice-service.js';

const ACCENT = 0x242429;

function actorId(interaction) {
  return String(interaction?.user?.id ?? interaction?.member?.id ?? '');
}

function memberLabel(interaction, userId) {
  const id = String(userId);
  const member = interaction?.guild?.members?.cache?.get?.(id)
    ?? (actorId(interaction) === id ? interaction?.member : null);
  return normalizedMemberName(member || { userId: id }, id);
}

function v2Container(content, title = null) {
  const text = String(content || '');
  if (title) return buildTempVoiceFeedbackContainer({ title, body: text });
  // If content contains a "Title!\nBody" pattern, split into styled header/body.
  const idx = text.indexOf('\n');
  if (idx > 0 && idx < 60) {
    return buildTempVoiceFeedbackContainer({ title: text.slice(0, idx).trim(), body: text.slice(idx + 1).trim() });
  }
  return buildTempVoiceFeedbackContainer({ title: 'Voice Channel', body: text });
}

function v2Prompt({ title, body, customId, placeholder, minValues = 1, maxValues = 1, options }) {
  return {
    type: 'container',
    accentColor: ACCENT,
    children: [
      { type: 'text', content: `## ${title}\n${body}` },
      {
        type: 'row',
        components: [options
          ? {
              type: 'select',
              customId,
              placeholder,
              minValues,
              maxValues,
              options: options.slice(0, 25).map((o) => ({
                label: String(o.label || o.userId).slice(0, 100),
                ...(o.description ? { description: String(o.description).slice(0, 100) } : {}),
                value: String(o.userId),
              })),
            }
          : {
              type: 'user_select',
              customId,
              placeholder,
              minValues,
              maxValues,
            }],
      },
    ],
  };
}

export function createTempVoiceHandlers(container) {
  const repo = () => container?.repositories?.tempVoice ?? null;
  const log = container?.logger ?? null;
  const info = (msg) => { try { log?.info?.(`[temp-voice] ${msg}`); } catch {} };
  const warn = (msg) => { try { log?.warn?.(`[temp-voice] ${msg}`); } catch {} };
  const error = (msg) => { try { log?.error?.(`[temp-voice] ${msg}`); } catch {} };

  async function voicePortFor(interaction) {
    if (interaction?.voicePort) return interaction.voicePort;
    try {
      return await getProvisionerForInteraction(container, interaction);
    } catch {
      return null;
    }
  }

  async function depsFor(interaction) {
    return { tempVoiceRepository: repo(), voicePort: await voicePortFor(interaction) };
  }

  async function ownedRecord(interaction) {
    const repository = repo();
    if (!repository?.findByOwner) return null;
    return repository.findByOwner(getGuildId(interaction), actorId(interaction)).catch(() => null);
  }

  async function requireOwnedRecord(interaction) {
    const record = await ownedRecord(interaction);
    if (!record) {
      await replyPlain(interaction, { container: v2Container('You do not have a temporary voice channel. Join ➕・create-channel first.'), v2: true });
      return null;
    }
    return record;
  }

  async function recordForSelect(interaction, channelId) {
    const repository = repo();
    const guildId = getGuildId(interaction);
    const userId = actorId(interaction);
    let record = null;
    if (channelId && channelId !== 'saved' && repository?.findByChannelId) {
      record = await repository.findByChannelId(guildId, channelId).catch(() => null);
      info(`recordForSelect byChannel channelId=${channelId} found=${Boolean(record)} userId=${userId}`);
    }
    if (!record && repository?.findByOwner) {
      record = await repository.findByOwner(guildId, userId).catch(() => null);
      info(`recordForSelect byOwner found=${Boolean(record)} userId=${userId} activeChannelId=${String(record?.channelId ?? '')}`);
    }
    if (!record || String(record.ownerUserId) !== userId) {
      warn(`recordForSelect denied channelId=${channelId} userId=${userId} recordOwner=${String(record?.ownerUserId ?? '')}`);
      await replyPlain(interaction, { container: v2Container('Only the channel owner can do that.'), v2: true });
      return null;
    }
    return record;
  }

  function idOptions(interaction, userIds) {
    return (userIds || []).map((userId) => ({ userId: String(userId), label: memberLabel(interaction, userId) }));
  }

  async function tryDmUser(interaction, userId, payload) {
    const client = interaction?.client;
    if (!client?.users || !userId) return false;
    let user = client.users.cache?.get?.(String(userId)) ?? null;
    if (!user && typeof client.users.fetch === 'function') {
      user = await client.users.fetch(String(userId)).catch(() => null);
    }
    if (!user || typeof user.send !== 'function') return false;
    try {
      await user.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  function teamVoiceRepo() { return container?.repositories?.teamVoice ?? null; }
  function teamsRepo() { return container?.repositories?.teams ?? null; }

  async function requireTeamForUser(interaction) {
    const repoTeams = teamsRepo();
    if (!repoTeams?.findByMember) {
      await replyPlain(interaction, { container: v2Container('Team data is not available.'), v2: true });
      return null;
    }
    const team = await repoTeams.findByMember(getGuildId(interaction), actorId(interaction)).catch(() => null);
    if (!team) {
      await replyPlain(interaction, { container: v2Container('You are not in a team.'), v2: true });
      return null;
    }
    return team;
  }

  async function ensureTeamVoiceRecord(interaction, team) {
    const deps = await depsFor(interaction);
    deps.teamVoiceRepository = teamVoiceRepo();
    deps.teamsRepository = teamsRepo();
    const ensured = await ensureTeamVoiceChannelForTeam({
      guildId: getGuildId(interaction),
      team,
      parentId: null,
      deps,
    });
    if (ensured?.error) {
      await replyPlain(interaction, { container: v2Container(ensured.message || 'Could not prepare the team voice channel.'), v2: true });
      return null;
    }
    return ensured.record;
  }

  async function handleComponent(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    const guildId = getGuildId(interaction);
    const userId = actorId(interaction);
    const repository = repo();
    const deps = async () => depsFor(interaction);
    info(`component start customId=${customId} guildId=${guildId} userId=${userId}`);

    if (customId === 'voice:controls:name' || customId === 'voice:controls:limit') {
      const record = await requireOwnedRecord(interaction);
      if (!record) return;
      const target = { ...record, channelId: record.channelId || 'saved' };
      info(`component opening modal customId=${customId} userId=${userId} recordChannelId=${String(record.channelId)} targetChannelId=${String(target.channelId)}`);
      if (customId.endsWith(':name')) await showModal(interaction, buildTempVoiceNameModal(target));
      else await showModal(interaction, buildTempVoiceLimitModal(target));
      info(`component modal shown customId=${customId} userId=${userId}`);
      return;
    }

    if (customId === 'voice:controls:privacy') {
      const record = await requireOwnedRecord(interaction);
      if (!record) return;
      await replyPlain(interaction, {
        content: 'Select a Privacy option:',
        components: buildTempVoicePrivacyComponents(record),
      });
      return;
    }

    const privacySelect = /^voice:privacy:select:(.+)$/.exec(customId);
    if (privacySelect) {
      await deferEphemeral(interaction);
      const record = await recordForSelect(interaction, privacySelect[1]);
      if (!record) return;
      const [selected] = getSelectValues(interaction);
      const mapping = {
        lock: { key: 'locked', value: true },
        unlock: { key: 'locked', value: false },
        invisible: { key: 'visible', value: false },
        visible: { key: 'visible', value: true },
        close_chat: { key: 'chatOpen', value: false },
        open_chat: { key: 'chatOpen', value: true },
      };
      const choice = mapping[selected];
      if (!choice) {
        await replyPlain(interaction, { container: v2Container('Invalid privacy option.'), v2: true });
        return;
      }
      const result = await setTempVoicePrivacyFlag({ record, key: choice.key, value: choice.value, deps: await deps() });
      if (result?.error) {
        await replyPlain(interaction, { container: v2Container(result.message || 'please try again later'), v2: true });
        return;
      }
      const updatedContainer = buildTempVoicePrivacyUpdatedContainer(result.record?.name || record.name, selected);
      await replyPlain(interaction, { container: updatedContainer, v2: true });
      return;
    }

    // Team voice controls
    if (customId === 'voice:controls:team') {
      const team = await requireTeamForUser(interaction);
      if (!team) return;
      const record = await teamVoiceRepo()?.findByTeamId?.(getGuildId(interaction), String(team.teamId)).catch(() => null);
      await replyPlain(interaction, { container: buildTeamVoiceActionsContainer(team, record), v2: true });
      return;
    }

    const teamAction = /^voice:team:(limit|lock|chat|sync|refresh|invite):(.+)$/.exec(customId);
    if (teamAction) {
      const [, action, teamId] = teamAction;
      const team = await requireTeamForUser(interaction);
      if (!team || String(team.teamId) !== String(teamId)) {
        await replyPlain(interaction, { container: v2Container('This team voice action is no longer available.'), v2: true });
        return;
      }
      if (action === 'limit') {
        const record = await teamVoiceRepo()?.findByTeamId?.(getGuildId(interaction), String(team.teamId)).catch(() => null);
        await showModal(interaction, buildTeamVoiceLimitModal(team, record));
        return;
      }
      if (action === 'invite') {
        await replyPlain(interaction, {
          container: v2Prompt({
            title: 'Invite to Team Voice',
            body: `Select users to invite to **${String(team.channelName || 'your team')}** voice channel.\nYou can invite up to 25 users.`,
            customId: `voice:team:invite:users:${team.teamId}`,
            placeholder: 'Select users to invite...',
            minValues: 1,
            maxValues: 25,
          }),
          v2: true,
        });
        return;
      }
      await deferEphemeral(interaction);
      const deps = await depsFor(interaction);
      deps.teamVoiceRepository = teamVoiceRepo();
      deps.teamsRepository = teamsRepo();
      const ensured = await ensureTeamVoiceChannelForTeam({ guildId: getGuildId(interaction), team, parentId: null, deps });
      if (ensured?.error) {
        await replyPlain(interaction, { container: v2Container(ensured.message || 'Could not prepare the team voice channel.'), v2: true });
        return;
      }
      const record = ensured.record;
      let result = { ok: true, record };
      let message = 'Updated!';
      if (action === 'lock') {
        result = await setTeamVoiceLock({ record, locked: !Boolean(record.locked), team, deps });
        message = result.record?.locked ? 'Locked!\nYour team voice channel is now locked.' : 'Unlocked!\nYour team voice channel is now unlocked.';
      } else if (action === 'chat') {
        result = await setTeamVoiceChatOpen({ record, chatOpen: !Boolean(record.chatOpen !== false), team, deps });
        message = result.record?.chatOpen ? 'Opened!\nTeam voice chat is now open.' : 'Closed!\nTeam voice chat is now closed.';
      } else if (action === 'sync') {
        result = await syncTeamVoiceName({ record, team, deps });
        message = result.unchanged
          ? `Already synced!\nTeam voice channel name is already **${result.record?.name || ''}**.`
          : `Synced!\nTeam voice channel name is now **${result.record?.name || ''}**.`;
      } else if (action === 'refresh') {
        result = await syncTeamVoiceAccess({ record, team, deps });
        message = 'Refreshed!\nTeam voice channel access has been synced to current team members.';
      }
      if (result?.error) {
        await replyPlain(interaction, { container: v2Container(result.message || 'please try again later'), v2: true });
        return;
      }
      await replyPlain(interaction, { container: v2Container(message), v2: true });
      return;
    }

    // User-selector actions (pick users from Discord user selector).
    const userSelectPrompts = {
      trust: {
        title: 'Trust User',
        body: 'Trusted users get permitted to join your locked or invisible temporary channels.\nYou can trust up to 25 users.',
        placeholder: 'Select users to trust...',
        minValues: 1, maxValues: 25,
      },
      invite: {
        title: 'Invite User',
        body: 'Select users to invite to your temporary voice channel.\nYou can invite up to 25 users.',
        placeholder: 'Select users to invite...',
        minValues: 1, maxValues: 25,
      },
      kick: {
        title: 'Kick User',
        body: 'Select users to disconnect from your temporary voice channel.\nYou can select up to 25 users.',
        placeholder: 'Select users to kick...',
        minValues: 1, maxValues: 25,
      },
      block: {
        title: 'Block User',
        body: 'Blocked users cannot join your temporary voice channel.\nYou can block up to 25 users.',
        placeholder: 'Select users to block...',
        minValues: 1, maxValues: 25,
      },
      transfer: {
        title: 'Transfer Ownership',
        body: 'Select a user to transfer ownership of your temporary voice channel to.',
        placeholder: 'Select a user to transfer to...',
        minValues: 1, maxValues: 1,
      },
    };

    for (const [action, cfg] of Object.entries(userSelectPrompts)) {
      if (customId === `voice:controls:${action}`) {
        const record = await requireOwnedRecord(interaction);
        if (!record) return;
        await replyPlain(interaction, {
          container: v2Prompt({
            title: cfg.title,
            body: cfg.body,
            customId: `voice:${action}:users:${record.channelId}`,
            placeholder: cfg.placeholder,
            minValues: cfg.minValues,
            maxValues: cfg.maxValues,
          }),
          v2: true,
        });
        return;
      }
    }

    // String-selector actions (pick from saved/stored lists).
    if (customId === 'voice:controls:untrust' || customId === 'voice:controls:unblock') {
      const record = await requireOwnedRecord(interaction);
      if (!record) return;
      const isUntrust = customId.endsWith(':untrust');
      const options = idOptions(interaction, isUntrust ? record.trustedUserIds : record.blockedUserIds);
      if (!options.length) {
        await replyPlain(interaction, { container: v2Container(isUntrust ? 'No trusted members to remove.' : 'No blocked members to unblock.'), v2: true });
        return;
      }
      await replyPlain(interaction, {
        container: v2Prompt({
          title: isUntrust ? 'Untrust User' : 'Unblock User',
          body: isUntrust
            ? 'Select a trusted user to remove from your trusted list.'
            : 'Select a blocked user to unblock.',
          customId: `voice:${isUntrust ? 'untrust' : 'unblock'}:select:${record.channelId}`,
          placeholder: isUntrust ? 'Select a member to untrust...' : 'Select a member to unblock...',
          minValues: 1,
          maxValues: 1,
          options,
        }),
        v2: true,
      });
      return;
    }

    if (customId === 'voice:controls:claim') {
      await deferEphemeral(interaction);
      const voiceChannelId = interaction?.member?.voice?.channelId
        ?? interaction?.member?.voice?.channel?.id ?? null;
      const record = voiceChannelId && repository?.findByChannelId
        ? await repository.findByChannelId(guildId, voiceChannelId).catch(() => null)
        : null;
      if (!record) {
        await replyPlain(interaction, { container: v2Container('Join a temporary voice channel first, then claim it if its owner has left.'), v2: true });
        return;
      }
      const result = await claimTempVoiceChannel({ record, claimantUserId: actorId(interaction), deps: await deps() });
      if (result?.error) {
        await replyPlain(interaction, { container: v2Container(result.message || 'please try again later'), v2: true });
        return;
      }
      await replyPlain(interaction, { container: v2Container('Claimed!\nYou now own this voice channel.'), v2: true });
      return;
    }

    // Team voice invite user-select
    const teamInviteMatch = /^voice:team:invite:users:(.+)$/.exec(customId);
    if (teamInviteMatch) {
      await deferEphemeral(interaction);
      const team = await requireTeamForUser(interaction);
      const teamId = teamInviteMatch[1];
      if (!team || String(team.teamId) !== String(teamId)) {
        await replyPlain(interaction, { container: v2Container('This team voice action is no longer available.'), v2: true });
        return;
      }
      const deps = await depsFor(interaction);
      deps.teamVoiceRepository = teamVoiceRepo();
      deps.teamsRepository = teamsRepo();
      const ensured = await ensureTeamVoiceChannelForTeam({ guildId: getGuildId(interaction), team, parentId: null, deps });
      if (ensured?.error) {
        await replyPlain(interaction, { container: v2Container(ensured.message || 'Could not prepare the team voice channel.'), v2: true });
        return;
      }
      const selectedIds = getSelectValues(interaction).map(String).filter(Boolean).slice(0, 25);
      let sent = 0;
      for (const targetUserId of selectedIds) {
        const payload = toMessagePayload({ content: `<@${actorId(interaction)}> invited you to join the team voice channel: <#${ensured.record.channelId}>` });
        const ok = await tryDmUser(interaction, targetUserId, payload);
        if (ok) sent += 1;
      }
      await replyPlain(interaction, { container: v2Container(sent > 0 ? `Invited!\\nSent ${sent} invite${sent === 1 ? '' : 's'} to your team voice channel.` : 'Could not DM the selected user(s). They may have DMs disabled.'), v2: true });
      return;
    }

    // User-select submissions (Discord user_select).
    const userSelectMatch = /^voice:(trust|invite|kick|block|transfer):users:(.+)$/.exec(customId);
    if (userSelectMatch) {
      await deferEphemeral(interaction);
      const [, action, channelId] = userSelectMatch;
      const record = await recordForSelect(interaction, channelId);
      if (!record) return;
      const selectedIds = getSelectValues(interaction).map(String).filter(Boolean).slice(0, 25);
      if (!selectedIds.length) {
        await replyPlain(interaction, { container: v2Container('No users selected.'), v2: true });
        return;
      }

      if (action === 'transfer') {
        const [targetUserId] = selectedIds;
        const result = await transferTempVoiceOwnership({ record, fromUserId: actorId(interaction), toUserId: targetUserId, deps: await deps() });
        if (result?.error) {
          await replyPlain(interaction, { container: v2Container(result.message || 'please try again later'), v2: true });
          return;
        }
        await replyPlain(interaction, { container: v2Container(`Transferred!\n${memberLabel(interaction, targetUserId)} now owns this voice channel.`), v2: true });
        return;
      }

      if (action === 'invite') {
        let sent = 0;
        for (const targetUserId of selectedIds) {
          const payload = toMessagePayload({
            content: `<@${actorId(interaction)}> invited you to join their voice channel: <#${record.channelId}>`,
          });
          const ok = await tryDmUser(interaction, targetUserId, payload);
          if (ok) sent += 1;
        }
        await replyPlain(interaction, {
          container: v2Container(sent > 0
            ? `Invited!\nSent ${sent} invite${sent === 1 ? '' : 's'} to your temporary voice channel.`
            : 'Could not DM the selected user(s). They may have DMs disabled.'),
          v2: true,
        });
        return;
      }

      let current = record;
      let changed = 0;
      for (const targetUserId of selectedIds) {
        if (String(targetUserId) === String(record.ownerUserId)) continue;
        let result;
        if (action === 'trust') result = await trustTempVoiceUser({ record: current, targetUserId, deps: await deps() });
        else if (action === 'block') result = await blockTempVoiceUser({ record: current, targetUserId, deps: await deps() });
        else if (action === 'kick') result = await kickTempVoiceUser({ record: current, targetUserId, deps: await deps() });
        if (result?.record) current = result.record;
        if (!result?.error) changed += 1;
      }

      const messages = {
        trust: `Trusted!\nSelected users are now trusted in your temporary voice channels.`,
        block: `Blocked!\nSelected users are now blocked from your temporary voice channel.`,
        kick: `Kicked!\nSelected users were disconnected from your temporary voice channel.`,
      };
      await replyPlain(interaction, { container: v2Container(changed > 0 ? messages[action] : 'No changes were applied.'), v2: true });
      return;
    }

    // String-select submissions (stored-list selectors).
    const selectActions = {
      untrust: { run: untrustTempVoiceUser, done: (label) => `Untrusted!\n${label} is no longer trusted in your temporary voice channel.` },
      unblock: { run: unblockTempVoiceUser, done: (label) => `Unblocked!\n${label} is no longer blocked from your temporary voice channel.` },
    };
    const selectMatch = /^voice:(untrust|unblock):select:(.+)$/.exec(customId);
    if (selectMatch) {
      await deferEphemeral(interaction);
      const [, action, channelId] = selectMatch;
      const record = await recordForSelect(interaction, channelId);
      if (!record) return;
      const [targetUserId] = getSelectValues(interaction);
      if (!targetUserId) {
        await replyPlain(interaction, { container: v2Container('Invalid member selected.'), v2: true });
        return;
      }
      const label = memberLabel(interaction, targetUserId);
      const spec = selectActions[action];
      const result = await spec.run({ record, targetUserId, deps: await deps() });
      if (result?.error) {
        await replyPlain(interaction, { container: v2Container(result.message || 'please try again later'), v2: true });
        return;
      }
      await replyPlain(interaction, { container: v2Container(spec.done(label)), v2: true });
      return;
    }

    // Backward-compat: old transfer/trust/kick/block/unblock/invite string-select IDs
    const legacyMatch = /^voice:(trust|kick|block|transfer):select:(.+)$/.exec(customId);
    if (legacyMatch) {
      await deferEphemeral(interaction);
      const [, action, channelId] = legacyMatch;
      const record = await recordForSelect(interaction, channelId);
      if (!record) return;
      const [targetUserId] = getSelectValues(interaction);
      if (!targetUserId) {
        await replyPlain(interaction, { container: v2Container('Invalid member selected.'), v2: true });
        return;
      }
      const label = memberLabel(interaction, targetUserId);
      if (action === 'transfer') {
        const result = await transferTempVoiceOwnership({ record, fromUserId: actorId(interaction), toUserId: targetUserId, deps: await deps() });
        if (result?.error) { await replyPlain(interaction, { container: v2Container(result.message || 'please try again later'), v2: true }); return; }
        await replyPlain(interaction, { container: v2Container(`Transferred!\n${label} now owns this voice channel.`), v2: true });
        return;
      }
      const fn = action === 'trust' ? trustTempVoiceUser : action === 'block' ? blockTempVoiceUser : kickTempVoiceUser;
      const result = await fn({ record, targetUserId, deps: await deps() });
      if (result?.error) { await replyPlain(interaction, { container: v2Container(result.message || 'please try again later'), v2: true }); return; }
      await replyPlain(interaction, { container: v2Container('Updated!\nYour temporary voice channel settings were updated.'), v2: true });
      return;
    }

    await replyPlain(interaction, { container: v2Container('This interaction is no longer available.'), v2: true });
  }

  async function handleModal(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    const guildId = getGuildId(interaction);
    const userId = actorId(interaction);
    info(`modal start customId=${customId} guildId=${guildId} userId=${userId}`);
    await deferEphemeral(interaction);
    info(`modal deferred customId=${customId} userId=${userId}`);

    const nameMatch = /^voice:modal:name:(.+)$/.exec(customId);
    if (nameMatch) {
      const record = await recordForSelect(interaction, nameMatch[1]);
      if (!record) return;
      const name = String(getModalValue(interaction, 'channel_name') || '').trim();
      const ownerId = String(record.ownerUserId);
      const ownerMember = interaction?.guild?.members?.cache?.get?.(ownerId) ?? interaction?.member;
      const defaultName = `${String(ownerMember?.displayName || ownerMember?.user?.username || ownerId).trim() || ownerId}'s channel`;
      const result = await renameTempVoiceChannel({ record, name, defaultName, deps: record?.channelId ? await depsFor(interaction) : { tempVoiceRepository: repo(), voicePort: null } });
      if (result?.error) {
        await replyPlain(interaction, { container: v2Container(result.message || 'please try again later'), v2: true });
        return;
      }
      const ch = result.record?.channelId ? `<#${result.record.channelId}>` : 'Your voice channel';
      await replyPlain(interaction, { container: v2Container(`Updated!\n${ch} name is now **${result.record.name}**.`), v2: true });
      return;
    }

    const limitMatch = /^voice:modal:limit:(.+)$/.exec(customId);
    if (limitMatch) {
      const record = await recordForSelect(interaction, limitMatch[1]);
      if (!record) return;
      const raw = getModalValue(interaction, 'user_limit');
      const userLimit = String(raw ?? '').trim() === '' ? 0 : raw;
      info(`modal limit submit userId=${userId} raw="${String(raw ?? '')}" parsed=${String(userLimit)} activeChannelId=${String(record.channelId ?? '')}`);
      const result = await setTempVoiceUserLimit({ record, userLimit, deps: record?.channelId ? await depsFor(interaction) : { tempVoiceRepository: repo(), voicePort: null } });
      if (result?.error) {
        warn(`modal limit failed userId=${userId} error=${result.error} message=${result.message || ''}`);
        await replyPlain(interaction, { container: v2Container(result.message || 'please try again later'), v2: true });
        return;
      }
      info(`modal limit success userId=${userId} limit=${result.record?.userLimit}`);
      const ch = result.record?.channelId ? `<#${result.record.channelId}>` : 'Your voice channel';
      await replyPlain(interaction, {
        container: v2Container(result.record.userLimit === 0
          ? `Updated!\n${ch} user limit has been removed.`
          : `Updated!\n${ch} user limit is now **${result.record.userLimit}**.`),
        v2: true,
      });
      return;
    }

    const teamLimitMatch = /^voice:team:modal:limit:(.+)$/.exec(customId);
    if (teamLimitMatch) {
      const team = await requireTeamForUser(interaction);
      const teamId = teamLimitMatch[1];
      if (!team || String(team.teamId) !== String(teamId)) {
        await replyPlain(interaction, { container: v2Container('This team voice action is no longer available.'), v2: true });
        return;
      }
      const deps = await depsFor(interaction);
      deps.teamVoiceRepository = teamVoiceRepo();
      deps.teamsRepository = teamsRepo();
      const ensured = await ensureTeamVoiceChannelForTeam({ guildId: getGuildId(interaction), team, parentId: null, deps });
      if (ensured?.error) {
        await replyPlain(interaction, { container: v2Container(ensured.message || 'Could not prepare the team voice channel.'), v2: true });
        return;
      }
      const raw = getModalValue(interaction, 'user_limit');
      const userLimit = String(raw ?? '').trim() === '' ? 0 : raw;
      const result = await setTeamVoiceUserLimit({ record: ensured.record, userLimit, team, deps });
      if (result?.error) {
        await replyPlain(interaction, { container: v2Container(result.message || 'please try again later'), v2: true });
        return;
      }
      const ch = result.record?.channelId ? `<#${result.record.channelId}>` : 'Your team voice channel';
      await replyPlain(interaction, { container: v2Container(result.record.userLimit === 0 ? `Updated!\\n${ch} user limit has been removed.` : `Updated!\\n${ch} user limit is now **${result.record.userLimit}**.`), v2: true });
      return;
    }

    // Legacy invite modal (kept for safety)
    const inviteMatch = /^voice:modal:invite:(.+)$/.exec(customId);
    if (inviteMatch) {
      const record = await recordForSelect(interaction, inviteMatch[1]);
      if (!record) return;
      const targetUserId = String(getModalValue(interaction, 'user_id') || '').trim();
      if (!targetUserId) {
        await replyPlain(interaction, { container: v2Container('Enter a user ID to invite.'), v2: true });
        return;
      }
      const payload = toMessagePayload({
        content: `<@${actorId(interaction)}> invited you to join their voice channel: <#${record.channelId}>`,
      });
      const sent = await tryDmUser(interaction, targetUserId, payload);
      await replyPlain(interaction, { container: v2Container(sent ? `Invited!\\nInvite sent to ${memberLabel(interaction, targetUserId)}.` : 'Could not DM that user. They may have DMs disabled or the user ID may be wrong.'), v2: true });
      return;
    }

    await replyPlain(interaction, { container: v2Container('This interaction is no longer available.'), v2: true });
  }

  return { handleComponent, handleModal };
}
