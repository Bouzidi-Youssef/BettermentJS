// Pure migration transforms: legacy snake_case / nested shapes -> target schema.
// No Mongo I/O here; the CLI orchestrates reads/writes.

import { randomUUID } from 'node:crypto';
import { DEFAULT_AI_MODEL } from '../../src/config/constants.js';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function isTargetShape(kind, doc) {
  if (!doc || !isPlainObject(doc)) return false;
  switch (kind) {
    case 'settings':
      return typeof doc.guildId === 'string' && 'panels' in doc && 'channels' in doc;
    case 'teams':
      return typeof doc.teamId === 'string' && isPlainObject(doc.members);
    case 'roster':
      return 'guildId' in doc && isPlainObject(doc.members)
        && Object.values(doc.members).every((m) => isPlainObject(m) && 'kind' in m);
    case 'embeds':
      return typeof doc.name === 'string' && !('embeds' in doc);
    default:
      return false;
  }
}

function pickString(value) {
  return value === undefined || value === null ? null : String(value);
}

function toDate(value) {
  if (value instanceof Date) return value;
  if (value === undefined || value === null || value === '') return null;
  return new Date(value);
}

function channelIdOrNull(value) {
  return value === undefined || value === null ? null : String(value);
}

// ---------- settings ----------

export function createDefaultSettingsDoc() {
  return {
    guildId: null,
    aiModel: DEFAULT_AI_MODEL,
    channels: {
      communication: null,
      news: null,
      heroes: null,
      onlyLeaders: null,
      leadersChat: null,
      marathonRegistration: null,
      memberRemovalRequests: null,
    },
    categories: { marathon: null },
    marathon: { active: false, startedAt: null, endedAt: null },
    panels: { teams: null, embedBuilder: null },
    createdAt: null,
    updatedAt: null,
  };
}

export function mapLegacyPanel(panel) {
  if (!isPlainObject(panel)) return null;
  return {
    channelId: channelIdOrNull(panel.channel_id),
    messageId: channelIdOrNull(panel.message_id),
  };
}

export function migrateSettingsDoc(doc) {
  if (isTargetShape('settings', doc)) return null;
  if (!isPlainObject(doc) || doc.guild_id === undefined) return null;

  const channelSource = isPlainObject(doc.channel) ? doc.channel : {};
  const categorySource = isPlainObject(doc.category) ? doc.category : {};
  const marathonState = isPlainObject(doc.marathon_state) ? doc.marathon_state : {};
  const active = Boolean(marathonState.is_active);
  const now = new Date();

  return {
    guildId: String(doc.guild_id),
    aiModel: pickString(doc.ai_model) || DEFAULT_AI_MODEL,
    channels: {
      communication: channelIdOrNull(channelSource.communication_channel) ?? channelIdOrNull(channelSource.profile_parsing_channel),
      news: channelIdOrNull(channelSource.news_channel),
      heroes: channelIdOrNull(channelSource.heroes_channel),
      onlyLeaders: channelIdOrNull(channelSource.only_leaders_channel),
      leadersChat: channelIdOrNull(channelSource.leaders_chat),
      marathonRegistration: channelIdOrNull(channelSource.marathon_registration_channel),
      memberRemovalRequests: channelIdOrNull(channelSource.member_removal_requests),
    },
    categories: { marathon: channelIdOrNull(categorySource.marathon_category) },
    marathon: {
      active,
      startedAt: active ? toDate(marathonState.last_changed) : null,
      endedAt: active ? null : toDate(marathonState.last_changed),
    },
    panels: {
      teams: mapLegacyPanel(doc.team_panel),
      embedBuilder: mapLegacyPanel(doc.embed_manager_panel),
    },
    createdAt: toDate(doc.created_at) || now,
    updatedAt: toDate(doc.updated_at) || now,
  };
}

// ---------- teams ----------

function resolveTeamNumber(doc) {
  const explicit = doc.team_number ?? doc._team_number;
  if (explicit !== undefined && explicit !== null) {
    const parsed = Number(explicit);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (typeof doc.team_role === 'string') {
    const match = /(\d+)/.exec(doc.team_role);
    if (match) return Number(match[1]);
  }
  return null;
}

export function migrateTeamDoc(doc) {
  if (isTargetShape('teams', doc)) return null;
  if (!isPlainObject(doc) || doc.guild_id === undefined) return null;

  const members = {};
  if (isPlainObject(doc.members)) {
    for (const userId of Object.keys(doc.members)) {
      const raw = doc.members[userId];
      if (!isPlainObject(raw)) continue;
      members[String(userId)] = {
        userId: String(userId),
        username: raw.username ?? '',
        displayName: raw.display_name ?? raw.username ?? '',
        roleTitle: raw.role_title ?? 'Unregistered',
        profile: isPlainObject(raw.profile_data) ? raw.profile_data : {},
      };
    }
  }

  const now = new Date();
  return {
    guildId: String(doc.guild_id),
    teamId: typeof doc.teamId === 'string' ? doc.teamId : randomUUID(),
    teamNumber: resolveTeamNumber(doc),
    channelName: typeof doc.channel_name === 'string' ? doc.channel_name : '',
    roleId: channelIdOrNull(doc.role_id),
    channelId: channelIdOrNull(doc.channel_id),
    members,
    createdAt: toDate(doc.created_at) || now,
    updatedAt: toDate(doc.updated_at) || now,
  };
}

// ---------- roster (unregistered members) ----------

export function migrateRosterDoc(doc) {
  if (isTargetShape('roster', doc)) return null;
  if (!isPlainObject(doc) || doc.guild_id === undefined) return null;

  const members = {};
  for (const mapKey of ['leaders', 'members']) {
    const map = isPlainObject(doc[mapKey]) ? doc[mapKey] : {};
    for (const userId of Object.keys(map)) {
      if (Object.prototype.hasOwnProperty.call(members, String(userId))) continue; // leader wins
      const raw = map[userId];
      if (!isPlainObject(raw)) continue;
      members[String(userId)] = {
        userId: String(userId),
        username: raw.username ?? '',
        displayName: raw.display_name ?? raw.username ?? '',
        kind: mapKey === 'leaders' ? 'leader' : 'member',
        profile: isPlainObject(raw.profile_data) ? raw.profile_data : {},
        updatedAt: toDate(raw.updated_at) || new Date(),
      };
    }
  }

  return {
    guildId: String(doc.guild_id),
    members,
    updatedAt: toDate(doc.updated_at) || new Date(),
  };
}

// ---------- embeds ----------

function normalizeEmbedConfig(config) {
  const source = isPlainObject(config) ? config : {};
  const result = {
    title: typeof source.title === 'string' ? source.title : '',
    description: typeof source.description === 'string' ? source.description : '',
    color: Number.isInteger(source.color) ? source.color : null,
  };
  for (const key of ['url', 'timestamp']) {
    if (source[key] !== undefined && source[key] !== null) result[key] = source[key];
  }
  if (Array.isArray(source.fields)) {
    result.fields = source.fields
      .filter((f) => isPlainObject(f) && typeof f.name === 'string')
      .map((f) => ({ name: f.name, value: f.value, inline: f.inline !== false }));
  } else {
    result.fields = [];
  }
  if (isPlainObject(source.author)) {
    result.author = {};
    for (const key of ['name', 'url']) {
      if (source.author[key] !== undefined && source.author[key] !== null) result.author[key] = source.author[key];
    }
    if (source.author.icon_url !== undefined && source.author.icon_url !== null) result.author.iconUrl = source.author.icon_url;
  }
  if (isPlainObject(source.footer)) {
    result.footer = {};
    if (source.footer.text !== undefined && source.footer.text !== null) result.footer.text = source.footer.text;
    if (source.footer.icon_url !== undefined && source.footer.icon_url !== null) result.footer.iconUrl = source.footer.icon_url;
  }
  if (isPlainObject(source.thumbnail) && source.thumbnail.url !== undefined) result.thumbnail = { url: source.thumbnail.url };
  if (isPlainObject(source.image) && source.image.url !== undefined) result.image = { url: source.image.url };
  return result;
}

function splitRoleIds(values) {
  if (!Array.isArray(values)) return [];
  const seen = new Set();
  const result = [];
  for (const entry of values) {
    let id = null;
    const raw = typeof entry === 'string' ? entry : (entry && typeof entry.toString === 'function' ? entry.toString() : '');
    if (raw.startsWith('<@&')) {
      const match = /(\d+)/.exec(raw);
      if (match) id = match[1];
    } else if (/^\d+$/.test(raw)) {
      id = raw;
    }
    if (id !== null && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function normalizeActions(rawActions) {
  if (!Array.isArray(rawActions)) return [];
  const result = [];
  for (const action of rawActions) {
    if (!isPlainObject(action) || action.type === undefined) continue;
    switch (action.type) {
      case 'add_roles':
        result.push({ type: 'roles', operation: 'add', roleIds: splitRoleIds(action.role_ids) });
        break;
      case 'remove_roles':
        result.push({ type: 'roles', operation: 'remove', roleIds: splitRoleIds(action.role_ids) });
        break;
      case 'send_embed':
        result.push({
          type: 'sendEmbeds',
          embedNames: Array.isArray(action.embed_names) ? action.embed_names.filter((n) => typeof n === 'string') : [],
          ephemeral: action.ephemeral !== false,
        });
        break;
      case 'edit_embed':
        if (typeof action.embed_name === 'string') {
          result.push({ type: 'editEmbed', embedName: action.embed_name });
        }
        break;
      default:
        // Unknown action types are dropped.
        break;
    }
  }
  return result;
}

function normalizeButtons(rawButtons) {
  if (!Array.isArray(rawButtons)) return [];
  const result = [];
  for (const button of rawButtons) {
    if (!isPlainObject(button)) continue;
    const style = typeof button.style === 'string' ? button.style : 'primary';
    const isLink = style === 'link';
    const customId = typeof button.custom_id === 'string' ? button.custom_id : null;
    const url = typeof button.url === 'string' ? button.url : null;
    if (isLink && !url) continue; // link buttons must have a URL
    if (!isLink && !customId) continue; // non-link buttons must have a customId
    const row = Number.isInteger(button.row) ? button.row : null;
    result.push({
      buttonId: typeof button.buttonId === 'string' ? button.buttonId : randomUUID(),
      label: typeof button.label === 'string' ? button.label : '',
      style,
      emoji: typeof button.emoji === 'string' ? button.emoji : null,
      customId: isLink ? null : customId,
      url: isLink ? url : null,
      row,
      actions: normalizeActions(button.actions),
    });
  }
  return result;
}

export function migrateEmbedDoc(doc) {
  if (isTargetShape('embeds', doc)) return null;
  if (!isPlainObject(doc) || !isPlainObject(doc.embeds)) return [];

  const guildId = String(doc.guild_id);
  const targetDocs = [];
  for (const name of Object.keys(doc.embeds)) {
    const entry = doc.embeds[name];
    if (!isPlainObject(entry)) continue;
    const config = isPlainObject(entry.config) ? entry.config : {};
    targetDocs.push({
      guildId,
      name,
      config: normalizeEmbedConfig(config),
      buttons: normalizeButtons(config.buttons),
      channels: Array.isArray(entry.channels) ? entry.channels.map((c) => String(c)) : [],
      createdAt: toDate(doc.created_at) || new Date(),
      updatedAt: toDate(doc.updated_at) || new Date(),
    });
  }
  return targetDocs;
}

// Ensure customId uniqueness per guild (first wins).
export function dedupeEmbedButtonIds(targetDocs) {
  const seen = new Set();
  for (const doc of targetDocs) {
    for (const button of doc.buttons || []) {
      if (!button.customId) continue;
      if (seen.has(button.customId)) {
        button.customId = randomUUID();
      }
      seen.add(button.customId);
    }
  }
  return targetDocs;
}
