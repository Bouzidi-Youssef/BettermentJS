// /setup result embed. Pure data; rendered by shared/discord/render.js.

const COLORS = {
  green: 0x57f287,
  orange: 0xe67e22,
};

function stateLabel(entry) {
  if (entry.created) return 'created';
  if (entry.permissionsUpdated) return 'reused · permissions updated';
  return 'reused';
}

function channelLine(entry) {
  const setting = entry.setting ? ` → \`${entry.setting}\`` : '';
  return `• <#${entry.id}> \`${entry.name}\` — ${stateLabel(entry)}${setting}`;
}

const PANEL_LABELS = {
  teams: 'Team management',
  teamManager: 'Team manager',
  embedBuilder: 'Embed Builder',
};

function panelLine(panel) {
  const label = PANEL_LABELS[panel.panelKey] || panel.panelKey;
  const channel = panel.channelId ? ` <#${panel.channelId}>` : '';
  const suffix = panel.reason || panel.error ? ` (${panel.reason || panel.error})` : '';
  return `• ${label} — ${panel.status}${channel}${suffix}`;
}

export function buildSetupResultEmbed({ report, guildName, userDisplayName } = {}) {
  const roles = report?.roles || [];
  const categories = report?.categories || [];
  const channels = report?.channels || [];
  const settings = report?.settings?.channels || {};
  const warnings = report?.warnings || [];
  const guildsCategory = report?.guildsCategory || {};

  const created = [
    ...categories.filter((entry) => entry.created).map(() => 'category'),
    ...channels.filter((entry) => entry.created).map(() => 'channel'),
    ...roles.filter((entry) => entry.created).map(() => 'role'),
  ];
  const summary = created.length
    ? `Created ${created.filter((x) => x === 'category').length} categories, ${created.filter((x) => x === 'channel').length} channels, and ${created.filter((x) => x === 'role').length} roles.`
    : 'All layout entries already existed; permissions and settings were refreshed.';

  const embed = {
    title: '⚒️ Server Setup Complete',
    description: `The realm of **${guildName || 'this server'}** has been provisioned.\n\n${summary}`,
    color: COLORS.green,
    fields: [],
  };

  embed.fields.push({
    name: 'Roles',
    value: roles.length
      ? roles.map((role) => `• \`${role.name}\` — ${role.created ? 'created' : 'reused'}`).join('\n')
      : '*No roles processed.*',
    inline: false,
  });

  embed.fields.push({
    name: 'Categories',
    value: categories.length
      ? categories.map((category) => `• \`${category.name}\` — ${stateLabel(category)}`).join('\n')
      : '*No categories processed.*',
    inline: false,
  });

  embed.fields.push({
    name: 'Channels',
    value: channels.length
      ? channels.map(channelLine).join('\n').slice(0, 1024)
      : '*No channels processed.*',
    inline: false,
  });

  const settingLines = Object.entries(settings).map(([key, id]) => `• \`${key}\` → <#${id}>`);
  embed.fields.push({
    name: 'Bot Settings',
    value: settingLines.length ? settingLines.join('\n').slice(0, 1024) : '*No channel settings were written.*',
    inline: false,
  });

  const panels = report?.panels || [];
  if (panels.length) {
    embed.fields.push({
      name: 'Panels',
      value: panels.map(panelLine).join('\n').slice(0, 1024),
      inline: false,
    });
  }

  embed.fields.push({
    name: 'Guilds Category',
    value: guildsCategory.linked
      ? `<#${guildsCategory.id}> linked as \`categories.marathon\`.`
      : '*Not created — it is managed by the teams panel and will be created automatically when the marathon starts.*',
    inline: false,
  });

  if (warnings.length) {
    embed.fields.push({
      name: '⚠️ Warnings',
      value: warnings.map((warning) => `• ${warning}`).join('\n').slice(0, 1024),
      inline: false,
    });
  }

  if (userDisplayName) embed.footer = { text: `Setup by ${userDisplayName}` };
  return embed;
}
