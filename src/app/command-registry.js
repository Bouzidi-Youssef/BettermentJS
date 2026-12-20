// Command registry helpers. Converts plain definitions into validated
// discord.js slash-command JSON via SlashCommandBuilder (offline-safe).

import { SlashCommandBuilder } from 'discord.js';

const ADD_METHOD = {
  string: 'addStringOption',
  integer: 'addIntegerOption',
  boolean: 'addBooleanOption',
  user: 'addUserOption',
  channel: 'addChannelOption',
  role: 'addRoleOption',
};

function applyOption(builder, option) {
  const method = ADD_METHOD[option.type] || 'addStringOption';
  builder[method]((opt) => {
    opt.setName(option.name).setDescription(option.description.slice(0, 100));
    if (option.required) opt.setRequired(true);
    if (option.minValue !== undefined && typeof opt.setMinValue === 'function') opt.setMinValue(Number(option.minValue));
    if (option.maxValue !== undefined && typeof opt.setMaxValue === 'function') opt.setMaxValue(Number(option.maxValue));
    if (option.minLength !== undefined && typeof opt.setMinLength === 'function') opt.setMinLength(Number(option.minLength));
    if (option.maxLength !== undefined && typeof opt.setMaxLength === 'function') opt.setMaxLength(Number(option.maxLength));
    if (option.choices) opt.addChoices(option.choices);
    return opt;
  });
  return builder;
}

export function buildSlashCommand(definition) {
  const builder = new SlashCommandBuilder()
    .setName(definition.name)
    .setDescription(String(definition.description || definition.name).slice(0, 100));
  if (Array.isArray(definition.subcommands) && definition.subcommands.length > 0) {
    for (const sub of definition.subcommands) {
      builder.addSubcommand((subBuilder) => {
        subBuilder.setName(sub.name).setDescription(String(sub.description).slice(0, 100));
        for (const option of sub.options || []) applyOption(subBuilder, option);
        return subBuilder;
      });
    }
  } else {
    for (const option of definition.options || []) applyOption(builder, option);
  }
  return builder.toJSON();
}

export function collectCommandData(commands) {
  return (commands || []).map((command) => buildSlashCommand(command));
}

export function findCommand(commands, name) {
  return (commands || []).find((command) => command.name === name) || null;
}

export async function syncCommands(client, commands, { guildId, logger } = {}) {
  let set;
  if (guildId) {
    const guild = await client.guilds.fetch(guildId);
    set = guild.commands.set.bind(guild.commands);
  } else {
    set = client.application.commands.set.bind(client.application.commands);
  }
  await set(commands || []);
  if (logger) logger.info(`Synced ${(commands || []).length} command(s).`);
}
