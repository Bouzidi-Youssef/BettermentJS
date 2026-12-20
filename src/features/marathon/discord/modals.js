// Marathon settings modals (discord.js builders). Selects sit inside
// Label components (type 18): a select inside a modal ActionRow is
// rejected by Discord (only TextInputs, type 4, may live there). The
// Label carries the visible label — a TextInput inside a Label must NOT
// also set its own label (Discord 50035 TEXT_INPUT_COMPONENT_LABEL_IN_LABEL_COMPONENT).

import { LabelBuilder, ModalBuilder, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';

export const MARATHON_DURATION_WEEKS = [1, 2, 3, 4, 6, 8];
export const MARATHON_BREAK_WEEKS = [1, 2, 3, 4];

export function buildMarathonNameModal(currentName = '') {
  const input = new TextInputBuilder()
    .setCustomId('marathon_name')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('e.g. Spring Marathon')
    .setRequired(true)
    .setMaxLength(80);
  if (currentName) input.setValue(String(currentName).slice(0, 80));
  return new ModalBuilder()
    .setCustomId('marathon:modal:name')
    .setTitle('Marathon Name')
    .addComponents(new LabelBuilder().setLabel('Marathon Name').setTextInputComponent(input));
}

export function buildMarathonDurationModal(currentDurationDays = 21) {
  const currentWeeks = Math.round((Number(currentDurationDays) || 21) / 7);
  const select = new StringSelectMenuBuilder()
    .setCustomId('duration_weeks')
    .setPlaceholder('Select marathon duration...')
    .setRequired(true)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(MARATHON_DURATION_WEEKS.map((weeks) => new StringSelectMenuOptionBuilder()
      .setLabel(`${weeks} week${weeks === 1 ? '' : 's'}`)
      .setValue(String(weeks))
      .setDefault(weeks === currentWeeks)));
  return new ModalBuilder()
    .setCustomId('marathon:modal:duration')
    .setTitle('Marathon Duration')
    .addComponents(new LabelBuilder().setLabel('Duration').setStringSelectMenuComponent(select));
}

export function buildMarathonStartDateModal(currentStartAt = null) {
  const input = new TextInputBuilder()
    .setCustomId('start_date')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('2026-12-20 · 20/12/2026 · tomorrow · in 3 days · Friday')
    .setRequired(true)
    .setMaxLength(40);
  if (currentStartAt) input.setValue(new Date(currentStartAt).toISOString().slice(0, 10));
  return new ModalBuilder()
    .setCustomId('marathon:modal:start_date')
    .setTitle('Marathon Start Date')
    .addComponents(new LabelBuilder().setLabel('Start Date').setTextInputComponent(input));
}

export function buildMarathonBreakDurationModal(currentBreakDays = 7) {
  const currentWeeks = Math.round((Number(currentBreakDays) || 7) / 7);
  const select = new StringSelectMenuBuilder()
    .setCustomId('break_weeks')
    .setPlaceholder('Select break duration...')
    .setRequired(true)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(MARATHON_BREAK_WEEKS.map((weeks) => new StringSelectMenuOptionBuilder()
      .setLabel(`${weeks} week${weeks === 1 ? '' : 's'}`)
      .setValue(String(weeks))
      .setDefault(weeks === currentWeeks)));
  return new ModalBuilder()
    .setCustomId('marathon:modal:break_duration')
    .setTitle('Break Duration')
    .addComponents(new LabelBuilder().setLabel('Break between marathons').setStringSelectMenuComponent(select));
}

export function buildMarathonWinnerRoleModal(currentName = '') {
  const input = new TextInputBuilder()
    .setCustomId('winner_role_name')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('e.g. Marathon Champion')
    .setRequired(false)
    .setMaxLength(100);
  if (currentName) input.setValue(String(currentName).slice(0, 100));
  return new ModalBuilder()
    .setCustomId('marathon:modal:winner_role')
    .setTitle('Winner Role')
    .addComponents(new LabelBuilder().setLabel('Winner role name (text only)').setTextInputComponent(input));
}
