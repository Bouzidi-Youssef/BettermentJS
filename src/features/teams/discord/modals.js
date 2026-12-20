// Teams modal builders (discord.js) + modal submit handlers.

import { ActionRowBuilder, LabelBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder } from 'discord.js';
import { createEmbeddingsAdapter } from '../../profile-parsing/infrastructure/embeddings.js';
import { renameTeamChannel } from '../../roster/application/rename-team.js';
import { removeMembersFromTeam } from '../application/remove-members.js';
import { addMembersToTeam } from '../application/add-members.js';
import { createTeam } from '../application/create-team.js';
import { formNewTeams } from '../application/form-new-teams.js';
import { buildProposedFormationEmbed, buildFormationConfirmComponents, teamDisplayName } from './panel.js';
import {
  reply, replyPlain, deferEphemeral, requireModerator, getGuildId, getModalValue,
  getMemberLookupForInteraction, getProvisionerForInteraction, refreshStoredTeamsPanel,
  getTeamLimitsForInteraction,
} from '../../../app/interaction-helpers.js';

// Raw snowflakes identify nobody; render result notes as mentions.
function mentionList(userIds) {
  return [...userIds].map((id) => `<@${id}>`).join(', ');
}

function textInput(customId, label, { style, placeholder, value, minLength, maxLength, required = true } = {}) {
  const input = new TextInputBuilder()
    .setCustomId(customId)
    .setLabel(label.slice(0, 45))
    .setStyle(style || TextInputStyle.Short)
    .setRequired(required);
  if (placeholder) input.setPlaceholder(String(placeholder).slice(0, 100));
  if (value !== undefined && value !== null && value !== '') input.setValue(String(value).slice(0, 4000));
  if (minLength !== undefined) input.setMinLength(minLength);
  if (maxLength !== undefined) input.setMaxLength(maxLength);
  return input;
}

export function buildEditChannelModal(team) {
  const modal = new ModalBuilder()
    .setCustomId(`teams:modal:edit_channel:${team.teamId}`)
    .setTitle('Edit Team Channel Name');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      textInput('new_name', 'New Channel Name', { placeholder: 'e.g., team-phoenix-crew', value: team.channelName, minLength: 3, maxLength: 50 }),
    ),
  );
  return modal;
}

export function buildRemoveMembersModal(teamId) {
  const modal = new ModalBuilder()
    .setCustomId(`teams:modal:remove_members:${teamId}`)
    .setTitle('Remove Member(s) from Team');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      textInput('member_numbers', 'Member Number(s)', { placeholder: 'Enter number(s), e.g., 2, 5', minLength: 1, maxLength: 100 }),
    ),
  );
  return modal;
}

export function buildFormationModal() {
  const modal = new ModalBuilder()
    .setCustomId('teams:modal:form_teams')
    .setTitle('Confirm New Team Formation');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      textInput('confirmation', 'Confirm Formation', { placeholder: "Type 'FORM' to confirm.", minLength: 4, maxLength: 4 }),
    ),
  );
  return modal;
}

export function buildCreateTeamModal() {
  const modal = new ModalBuilder()
    .setCustomId('teams:modal:create_team')
    .setTitle('Create Team');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      textInput('channel_name', 'Team Channel Name', { placeholder: 'e.g. night-owls (letters, numbers, hyphens)', minLength: 3, maxLength: 50 }),
    ),
  );
  const select = new UserSelectMenuBuilder()
    .setCustomId('members')
    .setPlaceholder('Select initial members…')
    .setMinValues(1)
    .setMaxValues(25);
  modal.addComponents(new LabelBuilder().setLabel('Members').setUserSelectMenuComponent(select));
  return modal;
}

export function buildAddMembersModal(teamId) {
  const modal = new ModalBuilder()
    .setCustomId(`teams:modal:add_members:${teamId}`)
    .setTitle('Add Member(s) to Team');
  const select = new UserSelectMenuBuilder()
    .setCustomId('members')
    .setPlaceholder('Select members to add…')
    .setMinValues(1)
    .setMaxValues(25);
  modal.addComponents(new LabelBuilder().setLabel('Members to add').setUserSelectMenuComponent(select));
  return modal;
}

export function buildEditProfileModal(teamId, userId, entry = {}) {
  const profile = entry.profile || {};
  const modal = new ModalBuilder()
    .setCustomId(`teams:modal:edit_profile:${teamId}:${userId}`)
    .setTitle('Edit Member Profile');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      textInput('timezone', 'TimeZone', { placeholder: 'e.g. CEST', value: profile.timezone || '', required: false, maxLength: 50 }),
    ),
    new ActionRowBuilder().addComponents(
      textInput('goals', 'Goals (comma-separated)', { style: TextInputStyle.Paragraph, value: Array.isArray(profile.goals) ? profile.goals.join(', ') : '', required: false, maxLength: 1000 }),
    ),
    new ActionRowBuilder().addComponents(
      textInput('habits', 'Habits (comma-separated)', { style: TextInputStyle.Paragraph, value: Array.isArray(profile.habits) ? profile.habits.join(', ') : '', required: false, maxLength: 1000 }),
    ),
  );
  return modal;
}

// Selected user ids from a modal UserSelect, across real discord.js shapes
// (fields.getSelectedUsers / getField) and the plain fakes used in tests.
export function modalSelectedUserIds(interaction, fieldId = 'members') {
  const fields = interaction?.fields;
  if (fields) {
    try {
      const users = typeof fields.getSelectedUsers === 'function' ? fields.getSelectedUsers(fieldId) : null;
      if (users) {
        if (typeof users.keys === 'function') return [...users.keys()].map(String);
        if (Array.isArray(users)) return users.map((u) => String(u?.id ?? u));
        if (typeof users.values === 'function') return [...users.values()].map((u) => String(u?.id ?? u));
      }
    } catch { /* fall through */ }
    try {
      const field = typeof fields.getField === 'function' ? fields.getField(fieldId) : null;
      if (Array.isArray(field?.values)) return field.values.map(String);
    } catch { /* fall through */ }
  }
  const values = interaction?.values;
  if (Array.isArray(values)) return values.map((v) => String(v?.id ?? v));
  return [];
}

export function createTeamsModalHandler(container, pendingFormations = new Map()) {
  return async function handleTeamsModal(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    if (!customId.startsWith('teams:modal:')) {
      await reply(interaction, 'This interaction is no longer available.');
      return;
    }
    if (!(await requireModerator(interaction, container))) return;
    const guildId = getGuildId(interaction);
    const { teams: teamRepository, roster: rosterRepository, settings: settingsRepository } = container.repositories;

    if (customId.startsWith('teams:modal:edit_channel:')) {
      const teamId = customId.slice('teams:modal:edit_channel:'.length);
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team) {
        await reply(interaction, `❌ Team \`${teamId}\` no longer exists.`);
        return;
      }
      await deferEphemeral(interaction);
      try {
        const provisioner = await getProvisionerForInteraction(container, interaction);
        const result = await renameTeamChannel({
          guildId,
          teamNumber: team.teamNumber,
          newChannelName: getModalValue(interaction, 'new_name'),
          deps: { teamRepository, settingsRepository, provisioner },
        });
        const base = `✅ Channel name updated to \`${result.team.channelName}\`.`;
        await reply(interaction, result.renameError ? `${base}\n⚠️ Discord channel could not be renamed: ${result.renameError}` : base);
        await refreshStoredTeamsPanel(container, interaction);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    if (customId.startsWith('teams:modal:remove_members:')) {
      const teamId = customId.slice('teams:modal:remove_members:'.length);
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team) {
        await reply(interaction, `❌ Team \`${teamId}\` no longer exists.`);
        return;
      }
      await deferEphemeral(interaction);
      const raw = String(getModalValue(interaction, 'member_numbers') || '');
      const parts = raw.split(',').map((n) => n.trim()).filter((n) => n !== '');
      if (!parts.every((n) => /^\d+$/.test(n))) {
        await reply(interaction, '❌ Please enter valid numbers only.');
        return;
      }
      const membersList = Object.entries(team.members || {});
      const idsToRemove = new Set();
      const invalidNumbers = [];
      for (const part of parts) {
        const idx = Number(part) - 1;
        if (idx >= 0 && idx < membersList.length) idsToRemove.add(membersList[idx][0]);
        else invalidNumbers.push(part);
      }
      if (idsToRemove.size === 0) {
        await reply(interaction, '❌ No valid numbers provided.');
        return;
      }
      try {
        const result = await removeMembersFromTeam({ guildId, teamNumber: team.teamNumber, userIds: [...idsToRemove], deps: { teamRepository, rosterRepository } });
        if (result.removed.length) {
          const provisioner = await getProvisionerForInteraction(container, interaction).catch(() => null);
          if (provisioner?.stripMemberRoles) {
            await provisioner.stripMemberRoles({ userIds: result.removed.map(String), roleNames: [teamDisplayName(team)] }).catch(() => null);
          }
        }
        const lines = [`**Results for ${teamDisplayName(team)}:**`];
        if (result.removed.length) lines.push(`✅ Removed ${result.removed.length} member(s).`);
        if (invalidNumbers.length) lines.push(`⚠️ Invalid numbers: ${invalidNumbers.join(', ')}.`);
        if (result.invalid.length) lines.push(`⚠️ ${result.invalid.length} member(s) were not in the team.`);
        await reply(interaction, lines.join('\n'));
        await refreshStoredTeamsPanel(container, interaction);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    if (customId === 'teams:modal:create_team') {
      await deferEphemeral(interaction);
      const channelName = getModalValue(interaction, 'channel_name');
      const memberIds = modalSelectedUserIds(interaction, 'members');
      const teams = await teamRepository.find(guildId).catch(() => []);
      const nextNumber = (teams || []).reduce((max, t) => Math.max(max, Number(t.teamNumber) || 0), 0) + 1;
      try {
        const teamLimits = await getTeamLimitsForInteraction(container, interaction);
        const result = await createTeam({
          guildId, teamNumber: nextNumber, channelName, memberIds,
          deps: {
            teamRepository, settingsRepository, rosterRepository,
            memberLookup: getMemberLookupForInteraction(interaction),
            maxTeamSize: teamLimits.maxTeamSize,
            maxLeadersPerTeam: teamLimits.maxLeadersPerTeam,
            maxTeamNumber: teamLimits.maxTeams,
            provisioner: await getProvisionerForInteraction(container, interaction),
          },
        });
        const skipped = result.skipped?.length ? `\n⚠️ Skipped (invalid or already in a team): ${mentionList(result.skipped)}` : '';
        await reply(interaction, `✅ \`${teamDisplayName(result.team)}\` (#${result.team.channelName}) created with ${Object.keys(result.team.members || {}).length} member(s).${skipped}`);
        await refreshStoredTeamsPanel(container, interaction);
        await container.services?.refreshBotPresence?.().catch(() => null);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    if (customId.startsWith('teams:modal:add_members:')) {
      const teamId = customId.slice('teams:modal:add_members:'.length);
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team) {
        await reply(interaction, `❌ Team \`${teamId}\` no longer exists.`);
        return;
      }
      await deferEphemeral(interaction);
      try {
        const teamLimits = await getTeamLimitsForInteraction(container, interaction);
        const result = await addMembersToTeam({
          guildId, teamNumber: team.teamNumber,
          memberIds: modalSelectedUserIds(interaction, 'members'),
          deps: {
            teamRepository, settingsRepository, rosterRepository,
            memberLookup: getMemberLookupForInteraction(interaction),
            maxTeamSize: teamLimits.maxTeamSize,
            maxLeadersPerTeam: teamLimits.maxLeadersPerTeam,
          },
        });
        const notes = [];
        if (result.alreadyInTeam?.length) notes.push(`already in this team: ${mentionList(result.alreadyInTeam)}`);
        const invalid = [...(result.invalid instanceof Set ? result.invalid : result.invalid || []), ...(result.inOtherTeams || [])];
        if (invalid.length) notes.push(`not added (invalid or in another team): ${mentionList(invalid)}`);
        await reply(interaction, `✅ Added ${result.added.length} member(s) to \`${teamDisplayName(team)}\`.${notes.length ? `\n⚠️ ${notes.join('; ')}` : ''}`);
        await refreshStoredTeamsPanel(container, interaction);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    if (customId.startsWith('teams:modal:edit_profile:')) {
      const [, , , teamId, userId] = customId.split(':');
      const team = await teamRepository.findByTeamId(guildId, teamId);
      const entry = team?.members?.[userId];
      if (!team || !entry) {
        await reply(interaction, `❌ Member \`${userId}\` is no longer in team \`${teamId}\`.`);
        return;
      }
      await deferEphemeral(interaction);
      const profile = { ...(entry.profile || {}) };
      const timezone = String(getModalValue(interaction, 'timezone') || '').trim();
      const goalsRaw = String(getModalValue(interaction, 'goals') || '').trim();
      const habitsRaw = String(getModalValue(interaction, 'habits') || '').trim();
      if (timezone) profile.timezone = timezone;
      if (goalsRaw) profile.goals = goalsRaw.split(',').map((g) => g.trim()).filter(Boolean);
      if (habitsRaw) profile.habits = habitsRaw.split(',').map((h) => h.trim()).filter(Boolean);
      if (!timezone && !goalsRaw && !habitsRaw) {
        await reply(interaction, '❌ No profile fields provided to save.');
        return;
      }
      await teamRepository.updateMembers(guildId, team.teamId, {
        ...team.members,
        [userId]: { ...entry, profile },
      });
      await refreshStoredTeamsPanel(container, interaction).catch(() => false);
      await reply(interaction, `✅ Profile saved for ${entry.displayName || userId} in \`${teamDisplayName(team)}\`.`);
      return;
    }

    if (customId === 'teams:modal:form_teams') {
      const confirmation = String(getModalValue(interaction, 'confirmation') || '');
      if (confirmation.toUpperCase() !== 'FORM') {
        await reply(interaction, '❌ Confirmation text mismatch.');
        return;
      }
      await deferEphemeral(interaction);
      try {
        const teamLimits = await getTeamLimitsForInteraction(container, interaction);
        const result = await formNewTeams({
          guildId,
          deps: {
            rosterRepository,
            embedder: interaction.embedder || createEmbeddingsAdapter(),
            limits: teamLimits,
            scoring: container.env?.scoring,
          },
        });
        if (!result.teams.length) {
          await reply(interaction, 'ℹ️ Could not form teams with current members.');
          return;
        }
        const userId = String(interaction.user?.id || interaction.member?.id || '');
        pendingFormations.set(`${guildId}:${userId}`, result.teams);
        await replyPlain(interaction, {
          embed: buildProposedFormationEmbed({ proposedTeams: result.teams }),
          components: buildFormationConfirmComponents({ count: result.teams.length }),
        });
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    await reply(interaction, 'This interaction is no longer available.');
  };
}
