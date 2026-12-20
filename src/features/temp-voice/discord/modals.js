// Temp voice modal builders (discord.js), mirroring the roster modals.

import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';

export function buildTempVoiceNameModal(record) {
  const modal = new ModalBuilder()
    .setCustomId(`voice:modal:name:${record.channelId}`)
    .setTitle('Choose a name for your voice channel');
  const input = new TextInputBuilder()
    .setCustomId('channel_name')
    .setLabel('Channel Name')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('Leave blank to reset the name')
    .setRequired(false)
    .setMaxLength(100);
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}

export function buildTempVoiceLimitModal(record) {
  const modal = new ModalBuilder()
    .setCustomId(`voice:modal:limit:${record.channelId}`)
    .setTitle('Choose a limit for your voice channel');
  const input = new TextInputBuilder()
    .setCustomId('user_limit')
    .setLabel('User Limit')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('Leave blank to reset limit')
    .setRequired(false)
    .setMaxLength(2);
  const current = Number(record.userLimit ?? 0);
  if (current > 0) input.setValue(String(current));
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}

export function buildTempVoiceInviteModal(record) {
  const modal = new ModalBuilder()
    .setCustomId(`voice:modal:invite:${record.channelId}`)
    .setTitle('Invite to Channel');
  const input = new TextInputBuilder()
    .setCustomId('user_id')
    .setLabel('User ID to Invite')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('Enter the user ID to invite...')
    .setRequired(true);
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}

export function buildTeamVoiceLimitModal(team, record) {
  const modal = new ModalBuilder()
    .setCustomId(`voice:team:modal:limit:${team.teamId}`)
    .setTitle('Choose a limit for your voice channel');
  const input = new TextInputBuilder()
    .setCustomId('user_limit')
    .setLabel('User Limit')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('Leave blank to reset limit')
    .setRequired(false)
    .setMaxLength(2);
  const current = Number(record?.userLimit ?? 0);
  if (current > 0) input.setValue(String(current));
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}
