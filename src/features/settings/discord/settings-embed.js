// Settings response embeds (parity with the original Settings cog embeds).

const COLORS = {
  green: 0x57f287,
  blue: 0x3498db,
  orange: 0xe67e22,
  darkGray: 0x36393f,
};

function valueText({ type, value, resolveMention }) {
  if (!value) return '*Not Set*';
  const mention = resolveMention ? resolveMention(type, String(value)) : null;
  return mention ? `${mention} (\`${value}\`)` : `**ID:** \`${value}\` (Not Found)`;
}

export function buildSettingsListEmbed({ guildName, entries = [], resolveMention }) {
  const embed = {
    title: `⚙️ Settings for ${guildName || 'this server'}`,
    description: 'Below are all available settings and their current configuration.',
    color: COLORS.darkGray,
    fields: [],
  };
  // Original order: Categories first, then Channels.
  const groups = [
    { type: 'category', label: 'Categories' },
    { type: 'channel', label: 'Channels' },
  ];
  for (const { type, label } of groups) {
    const groupEntries = entries.filter((e) => e.type === type);
    if (!groupEntries.length) continue;
    const lines = groupEntries.map((entry) => {
      const valueStr = valueText({ type, value: entry.value, resolveMention });
      const description = entry.description ? `\n*↳ ${entry.description}*` : '';
      return `**\`${entry.name}\`**: ${valueStr}${description}`;
    });
    embed.fields.push({ name: `--- ${label} ---`, value: lines.join('\n'), inline: false });
  }
  if (!embed.fields.length) {
    embed.description = 'There are no settings available to configure yet.';
  }
  return embed;
}

export function buildSettingAddedEmbed({ type, name, id, mention, userDisplayName }) {
  return {
    title: '✅ Setting Added',
    description: `Successfully configured \`${name}\`.`,
    color: COLORS.green,
    fields: [
      { name: 'Type', value: `\`${type}\``, inline: true },
      { name: 'Name', value: `\`${name}\``, inline: true },
      { name: 'Value', value: mention ? `${mention}\n\`${id}\`` : `\`${id}\``, inline: true },
    ],
    footer: userDisplayName ? { text: `Set by ${userDisplayName}` } : undefined,
  };
}

export function buildSettingModifiedEmbed({ type, name, previous, id, mention, userDisplayName }) {
  return {
    title: '🔄 Setting Modified',
    description: `Successfully updated \`${name}\`.`,
    color: COLORS.blue,
    fields: [
      { name: 'Type', value: `\`${type}\``, inline: true },
      { name: 'Name', value: `\`${name}\``, inline: true },
      { name: 'Previous Value', value: `\`${previous ?? ''}\``, inline: false },
      { name: 'New Value', value: mention ? `${mention}\n\`${id}\`` : `\`${id}\``, inline: false },
    ],
    footer: userDisplayName ? { text: `Modified by ${userDisplayName}` } : undefined,
  };
}

export function buildSettingRemovedEmbed({ type, name, previous, userDisplayName }) {
  return {
    title: '🗑️ Setting Removed',
    description: `Successfully removed the configuration for \`${type}.${name}\`.`,
    color: COLORS.orange,
    fields: [
      { name: 'Removed Setting', value: `\`${name}\``, inline: true },
      { name: 'Previous Value', value: `\`${previous ?? ''}\``, inline: true },
    ],
    footer: userDisplayName ? { text: `Removed by ${userDisplayName}` } : undefined,
  };
}
