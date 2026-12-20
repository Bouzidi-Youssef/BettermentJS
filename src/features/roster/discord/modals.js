// Roster modal builders (discord.js) + modal submit handlers.

import { randomUUID } from 'node:crypto';
import { ActionRowBuilder, LabelBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder } from 'discord.js';
import { TEAM_LIMITS } from '../../../config/constants.js';
import { createTeam } from '../../teams/application/create-team.js';
import { getMemberRoleTitle } from '../../../shared/discord/member-gateway.js';
import { renameTeamChannel } from '../application/rename-team.js';
import { submitRemoval } from '../application/submit-removal.js';
import { buildRemovalRequestEmbed, buildRemovalRequestComponents, buildRemovalSuccessEmbed } from './panel.js';
import { buildLeaderInviteEmbed, buildGuildInviteDecisionComponents, guildHallSpots } from './guild-hall-panel.js';
import { trySendRemovalOutcomeDm } from './components.js';
import { normalizedMemberName } from '../../../shared/discord/display-name.js';
import { getSelectValues } from '../../../app/interaction-helpers.js';
import { isTeamLeader } from '../../../shared/permissions/permission-service.js';
import { toMessagePayload } from '../../../shared/discord/render.js';
import {
  reply, replyPlain, getGuildId, getModalValue,
  getMemberLookupForInteraction, getProvisionerForInteraction, refreshStoredTeamsPanel, deferEphemeral,
  resolveTeamLimitsForGuild,
} from '../../../app/interaction-helpers.js';

export function buildCreateTeamModal() {
  const modal = new ModalBuilder()
    .setCustomId('roster:modal:create_team')
    .setTitle('Create Team');
  const nameInput = new TextInputBuilder()
    .setCustomId('channel_name')
    .setLabel('Team Channel Name')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('e.g. night-owls (letters, numbers, hyphens)')
    .setMinLength(TEAM_LIMITS.channelNameMin)
    .setMaxLength(TEAM_LIMITS.channelNameMax)
    .setRequired(true);
  modal.addComponents(new ActionRowBuilder().addComponents(nameInput));
  return modal;
}

export function buildInviteMembersModal() {
  const modal = new ModalBuilder()
    .setCustomId('roster:modal:invite_members')
    .setTitle('Invite Seekers');
  const select = new UserSelectMenuBuilder()
    .setCustomId('invite_users')
    .setPlaceholder('Select members to invite...')
    .setMinValues(1)
    .setMaxValues(25);
  // A modal ActionRow may only contain a TextInput (type 4), so a select
  // menu in a modal must be wrapped in a Label component (type 18) instead.
  // Putting the UserSelect (type 5) in an ActionRow is rejected by Discord
  // with 50035 UNION_TYPE_CHOICES on components[0].components[0].type.
  const label = new LabelBuilder()
    .setLabel('Seekers to invite')
    .setUserSelectMenuComponent(select);
  modal.addComponents(label);
  return modal;
}

export function buildRenameChannelModal(team) {
  const modal = new ModalBuilder()
    .setCustomId(`roster:modal:rename_channel:${team.teamId}`)
    .setTitle('Rename Channel');
  const input = new TextInputBuilder()
    .setCustomId('new_name')
    .setLabel('New Channel Name')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('Enter a new name for your team channel...')
    .setRequired(true)
    .setMaxLength(50);
  if (team.channelName) input.setValue(String(team.channelName));
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}

export function buildRemovalReasonModal(teamId, userId) {
  const modal = new ModalBuilder()
    .setCustomId(`roster:modal:removal_reason:${teamId}:${userId}`)
    .setTitle('Request Member Removal');
  const input = new TextInputBuilder()
    .setCustomId('reason')
    .setLabel('Reason for Removal')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('Please provide a detailed reason for removing this member...\nThis will be reviewed by moderators.')
    .setRequired(true)
    .setMaxLength(500);
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}

function interactorId(interaction) {
  return String(interaction?.user?.id ?? interaction?.member?.id ?? '');
}

function collectModalSelectValues(components, customId, found) {
  if (!Array.isArray(components)) return;
  for (const component of components) {
    if (!component || typeof component !== 'object') continue;
    const id = component.customId ?? component.custom_id;
    if (id === customId && Array.isArray(component.values)) found.push(...component.values);
    if (Array.isArray(component.components)) collectModalSelectValues(component.components, customId, found);
    if (component.component) collectModalSelectValues([component.component], customId, found);
  }
}

// A real ModalSubmitInteraction has no top-level `values` array (that is a
// message-component select shape): selections live in `fields`
// (getField/getSelectedUsers) and in the transformed `components` tree
// (Label -> select), or in raw API data under args.data / interaction.data.
function inviteSelectedUserIds(interaction, args) {
  const customId = 'invite_users';
  const found = [];
  collectModalSelectValues(interaction?.components, customId, found);
  collectModalSelectValues(args?.data?.components, customId, found);
  collectModalSelectValues(interaction?.data?.components, customId, found);
  if (found.length) return found.map(String);

  const fields = interaction?.fields;
  if (fields) {
    try {
      const field = typeof fields.getField === 'function' ? fields.getField(customId) : null;
      if (Array.isArray(field?.values)) return field.values.map(String);
    } catch { /* fall through */ }
    try {
      const users = typeof fields.getSelectedUsers === 'function' ? fields.getSelectedUsers(customId) : null;
      if (users) {
        if (typeof users.keys === 'function') return [...users.keys()].map(String);
        if (Array.isArray(users)) return users.map((u) => String(u?.id ?? u));
      }
    } catch { /* fall through */ }
    const fieldMap = fields.fields;
    const field = fieldMap && typeof fieldMap.get === 'function'
      ? fieldMap.get(customId)
      : fieldMap?.[customId];
    if (Array.isArray(field?.values)) return field.values.map(String);
  }

  return getSelectValues(interaction);
}
function leaderCheckMember(interaction) {
  return { id: interactorId(interaction) };
}

async function resolveChannelById(guild, channelId) {
  if (!guild || !channelId) return null;
  const id = String(channelId);
  const cached = guild.channels?.cache?.get?.(id) ?? null;
  if (cached) return cached;
  if (typeof guild.channels?.fetch === 'function') {
    try {
      return await guild.channels.fetch(id);
    } catch {
      return null;
    }
  }
  return null;
}

function nextTeamNumber(teams, maxTeams) {
  const used = new Set((teams || []).map((team) => team.teamNumber));
  for (let number = 1; number <= maxTeams; number += 1) {
    if (!used.has(number)) return number;
  }
  return null;
}

function ledTeamOf(teams, userId) {
  return (teams || []).find((team) => team.members && team.members[userId] && team.members[userId].roleTitle === 'Team Leader') ?? null;
}

// Shared invite dispatch: sends leader invites to each eligible member
// (DM with Accept/Deny buttons + audience-chamber/team backup), skipping
// bots, unregistered users, users already in a team, and users with a
// pending invite. Used by the legacy invite modal and member search.
export async function sendLeaderInvites({ container, interaction, guildId, team, userId, selectedIds }) {
  const { teams: teamRepository, settings: settingsRepository } = container.repositories;
  const guild = interaction.guild;
  const joinRequests = container?.repositories?.joinRequests ?? null;
  const marathon = settingsRepository?.getMarathon ? await settingsRepository.getMarathon(guildId).catch(() => ({ active: false })) : { active: false };
  const teamLimits = await resolveTeamLimitsForGuild(container, guildId);
  const maxTeamSize = teamLimits.maxTeamSize;
  const inviterName = normalizedMemberName({
    displayName: interaction?.member?.displayName,
    username: interaction?.user?.username,
    userId,
  }, 'The team leader');

  let sent = 0;
  let passedOver = 0;
  for (const memberId of selectedIds) {
    let discordMember = null;
    try {
      discordMember = guild?.members?.fetch ? await guild.members.fetch(memberId).catch(() => null) : null;
    } catch {
      discordMember = null;
    }
    if (!discordMember || discordMember.user?.bot || discordMember.bot) { passedOver += 1; continue; }
    const title = getMemberRoleTitle(discordMember);
    if (title === 'Unregistered') { passedOver += 1; continue; }
    const existingTeam = await teamRepository.findByMember(guildId, memberId).catch(() => null);
    if (existingTeam) { passedOver += 1; continue; }
    const existingPending = joinRequests?.findPending
      ? await joinRequests.findPending(guildId, team.teamId, memberId).catch(() => null)
      : null;
    if (existingPending) { passedOver += 1; continue; }

    const memberName = normalizedMemberName({
      displayName: discordMember.displayName,
      username: discordMember.user?.username,
      userId: memberId,
    }, 'A member');
    const requestId = joinRequests ? randomUUID() : null;
    if (joinRequests && requestId) {
      await joinRequests.create({
        guildId: String(guildId),
        requestId,
        teamId: team.teamId,
        seekerUserId: String(memberId),
        memberName,
        seekerStanding: title === 'Team Leader' ? 'leader' : 'member',
        direction: 'invite',
        inviterUserId: String(userId),
        mode: 'direct',
        voterIds: [],
        votes: {},
        backupKind: marathon?.active && team.channelId ? 'team' : 'chamber',
        backupChannelId: null,
        backupMessageId: null,
        status: 'pending',
        createdAt: new Date(),
        resolvedAt: null,
        resolvedByUserId: null,
      }).catch(() => null);
    }
    const inviteEmbed = buildLeaderInviteEmbed({ inviterName, team, spotsRemaining: guildHallSpots(team, maxTeamSize) });
    const components = requestId ? buildGuildInviteDecisionComponents({ requestId }) : undefined;
    const payload = toMessagePayload({ embed: inviteEmbed, components });
    await trySendRemovalOutcomeDm(interaction, String(memberId), payload).catch(() => false);
    try {
      const backupChannelId = marathon?.active && team.channelId
        ? team.channelId
        : await settingsRepository?.getChannel(guildId, 'leadersChat').catch(() => null);
      const backup = backupChannelId ? await resolveChannelById(guild, backupChannelId) : null;
      if (backup && typeof backup.send === 'function') {
        // Backup copies ping the inviting leader in the chamber/team channel.
        const backupMessage = await backup.send(toMessagePayload({
          content: `<@${userId}>`,
          embed: inviteEmbed,
          components,
        })).catch(() => null);
        if (backupMessage?.id && joinRequests?.setBackupMessage && requestId) {
          await joinRequests.setBackupMessage(guildId, requestId, { channelId: backup.id, messageId: backupMessage.id }).catch(() => null);
        }
      }
    } catch (err) {
      container?.logger?.warn?.(`Invite backup failed for guild ${guildId}: ${err?.message || err}`);
    }
    sent += 1;
  }
  return { sent, passedOver };
}

export function createRosterModalHandler(container) {
  return async function handleRosterModal(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    // Leader flows are gated by team leadership below, not moderator status.
    const guildId = getGuildId(interaction);
    const { teams: teamRepository, roster: rosterRepository, settings: settingsRepository, removals: removalRepository } = container.repositories;

    if (customId === 'roster:modal:create_team') {
      await deferEphemeral(interaction);
      const userId = interactorId(interaction);
      // Re-check on submit: roles/teams may have changed since the modal opened.
      const teams = await teamRepository.find(guildId);
      const ledTeam = ledTeamOf(teams, userId);
      if (ledTeam) {
        await reply(interaction, `ℹ️ You already lead **Team ${ledTeam.teamNumber}** (\`#${ledTeam.channelName}\`). Use **View My Team** to manage it.`);
        return;
      }
      if (getMemberRoleTitle(interaction.member) !== 'Team Leader') {
        await reply(interaction, '❌ Only team leaders can create a team.');
        return;
      }
      const teamLimits = await resolveTeamLimitsForGuild(container, guildId);
      const maxTeams = teamLimits.maxTeams;
      const teamNumber = nextTeamNumber(teams, maxTeams);
      if (teamNumber === null) {
        await reply(interaction, '❌ No team slots are available right now. Please contact a moderator.');
        return;
      }
      try {
        const channelName = String(getModalValue(interaction, 'channel_name') || '').trim();
        const result = await createTeam({
          guildId,
          teamNumber,
          channelName,
          memberIds: [userId],
          deps: {
            teamRepository,
            settingsRepository,
            rosterRepository,
            memberLookup: getMemberLookupForInteraction(interaction),
            maxTeamSize: teamLimits.maxTeamSize,
            maxLeadersPerTeam: teamLimits.maxLeadersPerTeam,
            maxTeamNumber: maxTeams,
            provisioner: await getProvisionerForInteraction(container, interaction),
          },
        });
        await reply(interaction, `✅ **Team ${result.team.teamNumber}** (\`#${result.team.channelName}\`) created with you as its leader.`);
        await refreshStoredTeamsPanel(container, interaction);
        await container.services?.refreshBotPresence?.().catch(() => null);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    if (customId === 'roster:modal:invite_members') {
      await deferEphemeral(interaction);
      const userId = interactorId(interaction);
      const teams = await teamRepository.find(guildId);
      const team = (teams || []).find((t) => t.members && t.members[userId] && t.members[userId].roleTitle === 'Team Leader');
      if (!team) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      const selectedIds = [...new Set(inviteSelectedUserIds(interaction, args).map(String))].filter((id) => id && id !== userId);
      const { sent, passedOver } = await sendLeaderInvites({ container, interaction, guildId, team, userId, selectedIds });
      await reply(interaction, `✅ Invites sent to ${sent} member(s). ${passedOver} skipped (unregistered, already in a team, unreachable, or already invited).`);
      return;
    }

    const renameMatch = /^roster:modal:rename_channel:(.+)$/.exec(customId);
    if (renameMatch) {
      const team = await teamRepository.findByTeamId(guildId, renameMatch[1]);
      if (!team || !isTeamLeader(leaderCheckMember(interaction), team)) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      try {
        const newChannelName = String(getModalValue(interaction, 'new_name') || '').trim();
        if (!newChannelName) {
          await reply(interaction, '❌ Channel name cannot be empty.');
          return;
        }
        if (newChannelName === team.channelName) {
          await reply(interaction, '❌ New channel name is the same as the current name.');
          return;
        }
        const provisioner = interaction.provisioner || null;
        const result = await renameTeamChannel({
          guildId,
          teamNumber: team.teamNumber,
          newChannelName,
          deps: { teamRepository, settingsRepository, provisioner },
        });
        if (result.renameError) {
          await reply(interaction, '✅ Channel name updated in database, but failed to rename Discord channel: ' + result.renameError);
          return;
        }
        await reply(interaction, `✅ Channel renamed to: \`${result.team.channelName}\``);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    const removalMatch = /^roster:modal:removal_reason:([^:]+):(.+)$/.exec(customId);
    if (removalMatch) {
      await deferEphemeral(interaction);
      const [, teamId, userId] = removalMatch;
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team || !isTeamLeader(leaderCheckMember(interaction), team)) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      const member = team.members?.[userId];
      if (!member) {
        await reply(interaction, '❌ Invalid member selected.');
        return;
      }
      try {
        const channelId = await settingsRepository.getChannel(guildId, 'memberRemovalRequests');
        if (!channelId) {
          await reply(interaction, '❌ Member removal requests channel is not configured. Please contact moderators.');
          return;
        }
        let channel = interaction.guild?.channels?.cache?.get?.(String(channelId)) || null;
        if (!channel && typeof interaction.guild?.channels?.fetch === 'function') {
          channel = await interaction.guild.channels.fetch(String(channelId)).catch(() => null);
        }
        if (!channel) {
          await reply(interaction, '❌ Member removal requests channel not found. Please contact moderators.');
          return;
        }
        const reason = String(getModalValue(interaction, 'reason') || '');
        const request = await submitRemoval({
          guildId,
          teamNumber: team.teamNumber,
          userId,
          reason,
          requestedByUserId: interactorId(interaction),
          deps: { teamRepository, removalRepository, settingsRepository },
        });
        const requesterUser = interaction.user || interaction.member?.user || {};
        await channel.send(
          toMessagePayload({
            embed: buildRemovalRequestEmbed({
              team,
              member,
              reason,
              requester: {
                displayName: interaction.member?.displayName || requesterUser.displayName || requesterUser.globalName || requesterUser.username,
                username: requesterUser.username,
                avatarUrl: requesterUser.displayAvatarURL?.() || requesterUser.avatarURL?.() || undefined,
              },
            }),
            components: buildRemovalRequestComponents({ requestId: request.requestId }),
            forceLegacy: true,
          }),
        );
        await replyPlain(interaction, { embed: buildRemovalSuccessEmbed({ member }) });
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    await reply(interaction, 'This interaction is no longer available.');
  };
}
