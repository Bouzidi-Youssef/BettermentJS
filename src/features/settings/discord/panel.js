// Settings panel (Components V2) — pure data builders.
// Main panel: Home overview only. Channels/AI open as ephemeral messages.

import { SETTINGS_SCHEMA, SETTINGS_DESCRIPTIONS } from '../../../shared/settings/settings-schema.js';
import { CUSTOM_EMOJIS } from '../../../shared/discord/emojis.js';
import { ARCHIVE_KEEP_MAX, ARCHIVE_KEEP_MIN, TEAM_LIMIT_BOUNDS } from '../../../config/constants.js';

export const SETTINGS_PANEL_COLOR = 0x242429;
const CHANNELS_PAGE_SIZE = 5;

function codeSafe(value) {
  return String(value ?? '').replaceAll('`', '');
}

function codeBlock(value) {
  return `\`\`\`\n${codeSafe(value)}\n\`\`\``;
}

function paginate(items, page, pageSize) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const start = safePage * pageSize;
  return { pageItems: items.slice(start, start + pageSize), page: safePage, totalPages };
}

function allSettingEntries() {
  const entries = [];
  for (const name of Object.keys(SETTINGS_SCHEMA.categories || {})) {
    entries.push({ type: 'category', name, description: SETTINGS_DESCRIPTIONS.categories?.[name] || '' });
  }
  for (const name of Object.keys(SETTINGS_SCHEMA.channels || {})) {
    entries.push({ type: 'channel', name, description: SETTINGS_DESCRIPTIONS.channels?.[name] || '' });
  }
  return entries;
}

function countBound(entries, valuesByKey) {
  return entries.filter((e) => valuesByKey[`${e.type}:${e.name}`]).length;
}

function archiveSummary(archive) {
  if (!archive) return 'Not configured';
  const state = archive.enabled ? 'Enabled' : 'Disabled';
  const count = Number(archive.keepMarathons) || 1;
  return `${state} · keep ${count} marathon${count === 1 ? '' : 's'} in Discord`;
}

function teamLimitsSummary(teamLimits) {
  if (!teamLimits) return 'Not configured';
  const size = Number(teamLimits.maxTeamSize) || 12;
  const leaders = Number(teamLimits.maxLeadersPerTeam) || 2;
  return `${size} members max · ${leaders} leader${leaders === 1 ? '' : 's'} max`;
}

export function buildSettingsHomeV2({ guildName = 'this server', entries = [], valuesByKey = {}, aiModel = '—', archive = null, teamLimits = null } = {}) {
  const channelEntries = entries.filter((e) => e.type === 'channel');
  const categoryEntries = entries.filter((e) => e.type === 'category');
  const channelsBound = countBound(channelEntries, valuesByKey);
  const categoriesBound = countBound(categoryEntries, valuesByKey);
  const missing = entries.filter((e) => !valuesByKey[`${e.type}:${e.name}`]).map((e) => e.name);
  void guildName;

  const editButton = (customId, label = 'Edit') => ({ type: 'button', customId, label, style: 'secondary' });

  const children = [
    { type: 'text', content: '## Server Settings' },
    { type: 'separator' },
    { type: 'section', texts: ['▸ Channels bound'], accessory: editButton('settings:panel:channels:0') },
    { type: 'text', content: codeBlock(`${channelsBound} / ${channelEntries.length}`) },
  ];

  if (categoryEntries.length) {
    children.push({ type: 'section', texts: ['▸ Categories bound'], accessory: editButton('settings:panel:channels:0') });
    children.push({ type: 'text', content: codeBlock(`${categoriesBound} / ${categoryEntries.length}`) });
  }

  children.push({ type: 'section', texts: ['▸ AI model'], accessory: editButton('settings:panel:ai') });
  children.push({ type: 'text', content: codeBlock(aiModel || '—') });
  children.push({ type: 'section', texts: ['▸ Marathon archive'], accessory: editButton('settings:panel:archive') });
  children.push({ type: 'text', content: codeBlock(archiveSummary(archive)) });
  children.push({ type: 'section', texts: ['▸ Team limits'], accessory: editButton('settings:panel:team_limits') });
  children.push({ type: 'text', content: codeBlock(teamLimitsSummary(teamLimits)) });

  if (missing.length) {
    const shown = missing.slice(0, 8);
    const more = missing.length > shown.length ? ` (+${missing.length - shown.length} more)` : '';
    children.push({ type: 'separator' });
    children.push({ type: 'text', content: `⚠️ Missing bindings\n${codeBlock(shown.join(', ') + more)}` });
  }

  children.push(
    { type: 'separator' },
    { type: 'text', content: '-# Marathon schedule is configured in ⏱️・marathon-control.' },
    {
      type: 'row',
      components: [
        { type: 'button', customId: 'settings:panel:home', label: 'Refresh', style: 'secondary' },
      ],
    },
  );

  return { type: 'container', accentColor: SETTINGS_PANEL_COLOR, children };
}

export function buildSettingsChannelsV2({ entries = [], valuesByKey = {}, page = 0 } = {}) {
  const { pageItems, page: safePage, totalPages } = paginate(entries, page, CHANNELS_PAGE_SIZE);
  const bound = countBound(entries, valuesByKey);

  const children = [
    { type: 'text', content: `## Channel Bindings\n\`\`\`\n${bound} / ${entries.length} configured\n\`\`\`\n-# Pick a channel to bind it. Clear the selection to unbind.` },
    { type: 'separator' },
  ];

  for (const entry of pageItems) {
    const value = valuesByKey[`${entry.type}:${entry.name}`];
    const desc = entry.description ? `\n-# ${codeSafe(entry.description)}` : '';
    const status = value ? ` — <#${value}>` : ' — `Not set`';
    children.push({ type: 'text', content: `**\`${entry.name}\`**${status}${desc}` });
    children.push({
      type: 'row',
      components: [
        {
          type: 'channel_select',
          customId: `settings:panel:set:${entry.type}:${entry.name}:${safePage}`,
          placeholder: `Bind ${entry.name}...`,
          minValues: 0,
          maxValues: 1,
          ...(value ? { defaultValues: [String(value)] } : {}),
          ...(entry.type === 'category' ? { channelTypes: [4] } : { channelTypes: [0, 2, 5, 10, 11, 12, 13, 15, 16] }),
        },
      ],
    });
  }

  if (totalPages > 1) {
    children.push({ type: 'separator' });
    children.push({
      type: 'row',
      components: [
        { type: 'button', customId: `settings:panel:channels:${safePage - 1}`, label: 'Prev', style: 'secondary', emoji: CUSTOM_EMOJIS.chevron_left, disabled: safePage === 0 },
        { type: 'button', customId: `settings:panel:channels:${safePage + 1}`, label: 'Next', style: 'secondary', emoji: CUSTOM_EMOJIS.chevron_right, disabled: safePage >= totalPages - 1 },
      ],
    });
    children.push({ type: 'text', content: `-# Page ${safePage + 1} of ${totalPages}` });
  }

  return { type: 'container', accentColor: SETTINGS_PANEL_COLOR, children };
}

export function buildSettingsTeamLimitsV2({ teamLimits = {} } = {}) {
  const maxTeamSize = Number(teamLimits.maxTeamSize) || 12;
  const maxLeadersPerTeam = Number(teamLimits.maxLeadersPerTeam) || 2;
  const sizeOptions = [];
  for (let n = TEAM_LIMIT_BOUNDS.maxTeamSize.min; n <= TEAM_LIMIT_BOUNDS.maxTeamSize.max; n += 1) {
    sizeOptions.push({ label: `${n} members`, value: String(n), default: n === maxTeamSize });
  }
  const leaderOptions = [];
  for (let n = TEAM_LIMIT_BOUNDS.maxLeadersPerTeam.min; n <= TEAM_LIMIT_BOUNDS.maxLeadersPerTeam.max; n += 1) {
    leaderOptions.push({ label: `${n} leader${n === 1 ? '' : 's'}`, value: String(n), default: n === maxLeadersPerTeam });
  }

  return {
    type: 'container',
    accentColor: SETTINGS_PANEL_COLOR,
    children: [
      { type: 'text', content: '## Team Limits' },
      { type: 'separator' },
      { type: 'text', content: '▸ Max team size' },
      {
        type: 'row',
        components: [{
          type: 'select',
          customId: 'settings:team_limits:maxTeamSize',
          placeholder: 'Max members per team...',
          minValues: 1,
          maxValues: 1,
          options: sizeOptions,
        }],
      },
      { type: 'text', content: '▸ Max leaders per team' },
      {
        type: 'row',
        components: [{
          type: 'select',
          customId: 'settings:team_limits:maxLeadersPerTeam',
          placeholder: 'Max leaders per team...',
          minValues: 1,
          maxValues: 1,
          options: leaderOptions,
        }],
      },
      { type: 'separator' },
      { type: 'text', content: '-# Used when creating teams, adding members, registration, and team matching.' },
    ],
  };
}

export function buildSettingsArchiveV2({ archive = {} } = {}) {
  const enabled = Boolean(archive.enabled);
  const keepMarathons = Number(archive.keepMarathons) || 1;
  const toggleButton = (customId, on) => ({
    type: 'button', customId, label: on ? 'On' : 'Off', style: on ? 'success' : 'secondary',
  });
  const keepOptions = Array.from(
    { length: ARCHIVE_KEEP_MAX - ARCHIVE_KEEP_MIN + 1 },
    (_, index) => {
      const count = ARCHIVE_KEEP_MIN + index;
      return {
        label: `${count} marathon${count === 1 ? '' : 's'}`,
        value: String(count),
        default: count === keepMarathons,
      };
    },
  );

  const children = [
    { type: 'text', content: '## Marathon Archive' },
    { type: 'separator' },
    {
      type: 'section',
      texts: ['⇢ Archive team channels in Discord'],
      accessory: toggleButton('settings:archive:toggle:enabled', enabled),
    },
    { type: 'text', content: '▸ Marathons kept in Discord' },
    {
      type: 'row',
      components: [{
        type: 'select',
        customId: 'settings:archive:keep',
        placeholder: 'Marathons kept in Discord...',
        minValues: 1,
        maxValues: 1,
        options: keepOptions,
      }],
    },
    { type: 'separator' },
    { type: 'text', content: '-# When a marathon ends its team channels move to the archive category.\n-# Oldest archived marathons beyond this limit are removed at the\n-# next marathon end.\n-# Disabling stops new archives; existing archived channels stay in Discord.' },
  ];

  return { type: 'container', accentColor: SETTINGS_PANEL_COLOR, children };
}

export function buildSettingsAiV2({ aiModel = '—', modelOptions = [] } = {}) {
  const children = [
    { type: 'text', content: '## AI Model' },
    { type: 'text', content: `▸ Current Model\n${codeBlock(aiModel || '—')}` },
    { type: 'separator' },
    { type: 'text', content: '-# Used for profile parsing and AI-powered features.' },
  ];

  if (modelOptions.length) {
    children.push({
      type: 'row',
      components: [{
        type: 'select',
        customId: 'settings:ai:model_select',
        placeholder: 'Select an AI model...',
        minValues: 1,
        maxValues: 1,
        options: modelOptions.slice(0, 25),
      }],
    });
  }

  return { type: 'container', accentColor: SETTINGS_PANEL_COLOR, children };
}

export { allSettingEntries };
