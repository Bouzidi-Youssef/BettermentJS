// Slash command definitions (data only). Handlers are wired by feature slices.
// Option types use friendly names; command-registry converts them to
// discord.js SlashCommandBuilder calls (validated offline).

export const OPTION_TYPES = ['string', 'integer', 'boolean', 'user', 'channel', 'role'];

export const COMMAND_DEFINITIONS = [
  { name: 'setup', description: 'Sets up the server categories, channels, roles, and bot settings.', moderatorOnly: true },
  {
    name: 'wipe', description: 'Permanently deletes channels/categories in this server (optionally keep some).', moderatorOnly: true,
    options: [
      { name: 'confirm', description: 'Must be true to confirm the wipe.', type: 'boolean', required: true },
      { name: 'keep', description: 'Channels to keep (mention one or more, or paste IDs).', type: 'string', required: false },
    ],
  },
  { name: 'sync', description: 'Manually synchronizes the database with Discord.', moderatorOnly: true },
  {
    name: 'marathon_status', description: 'Shows the current marathon state and provides management options.', moderatorOnly: true,
    options: [
      { name: 'set_active', description: 'Optional: Set marathon state to active (True) or inactive (False)', type: 'boolean', required: false },
    ],
  },
];

export function moderatorOnlyCommandNames() {
  return new Set(COMMAND_DEFINITIONS.filter((c) => c.moderatorOnly).map((c) => c.name));
}
