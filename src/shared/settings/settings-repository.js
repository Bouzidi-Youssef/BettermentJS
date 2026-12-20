// Settings repository: the single owner of the `settings` collection.
// Documents use the target schema (camelCase, string IDs).

import { createDefaultSettingsDocument } from './settings-schema.js';
import { DEFAULT_AI_MODEL, TEAM_LIMIT_BOUNDS, TEAM_LIMITS } from '../../config/constants.js';
import { clampKeepMarathons } from './archive-config.js';

function clampInt(value, { min, max, fallback }) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function clampTeamLimit(field, value) {
  const bounds = TEAM_LIMIT_BOUNDS[field];
  const fallback = TEAM_LIMITS[field];
  if (!bounds) return fallback;
  return clampInt(value, { ...bounds, fallback });
}

function asStringId(value) {
  return value === null || value === undefined ? null : String(value);
}

function normalizeArchivedChannel(entry) {
  return {
    channelId: asStringId(entry?.channelId),
    teamNumber: entry?.teamNumber ?? null,
    channelName: entry?.channelName ?? null,
  };
}

function normalizeArchivedBatch(batch) {
  const channels = (Array.isArray(batch?.channels) ? batch.channels : [])
    .map(normalizeArchivedChannel)
    .filter((entry) => entry.channelId);
  return {
    id: batch?.id ? String(batch.id) : null,
    archivedAt: batch?.archivedAt ?? null,
    channels,
  };
}

function legacyBatches(entries) {
  const groups = new Map();
  for (const raw of Array.isArray(entries) ? entries : []) {
    const entry = normalizeArchivedChannel(raw);
    if (!entry.channelId) continue;
    const key = raw?.archivedAt ? String(raw.archivedAt) : 'legacy';
    if (!groups.has(key)) {
      groups.set(key, { id: key, archivedAt: raw?.archivedAt ?? null, channels: [] });
    }
    groups.get(key).channels.push(entry);
  }
  return [...groups.values()].sort((a, b) => String(a.archivedAt || '').localeCompare(String(b.archivedAt || '')));
}

export function createSettingsRepository({ db, collectionName }) {
  const collection = db.collection(collectionName || 'settings');

  async function findDoc(guildId) {
    return collection.findOne({ guildId: String(guildId) });
  }

  async function upsert(guildId, update) {
    await collection.updateOne({ guildId: String(guildId) }, { $set: update }, { upsert: true });
  }

  async function get(guildId) {
    const doc = await findDoc(guildId);
    if (!doc) return createDefaultSettingsDocument(guildId);
    return doc;
  }

  return {
    get,
    async setChannel(guildId, key, id) {
      await upsert(guildId, { [`channels.${key}`]: asStringId(id) });
    },
    async getChannel(guildId, key) {
      const doc = await get(guildId);
      return asStringId(doc.channels?.[key]);
    },
    async setCategory(guildId, key, id) {
      await upsert(guildId, { [`categories.${key}`]: asStringId(id) });
    },
    async getCategory(guildId, key) {
      const doc = await get(guildId);
      return asStringId(doc.categories?.[key]);
    },
    async setArchiveConfig(guildId, patch = {}) {
      const update = {};
      if (typeof patch.enabled === 'boolean') update['archive.enabled'] = patch.enabled;
      if (patch.keepMarathons !== undefined && patch.keepMarathons !== null) {
        update['archive.keepMarathons'] = clampKeepMarathons(patch.keepMarathons);
      }
      if (Object.keys(update).length) await upsert(guildId, update);
    },
    async getArchiveConfig(guildId) {
      const doc = await get(guildId);
      const stored = doc.archive || {};
      return {
        enabled: typeof stored.enabled === 'boolean' ? stored.enabled : null,
        keepMarathons: Number.isFinite(Number(stored.keepMarathons)) && stored.keepMarathons !== null
          ? clampKeepMarathons(stored.keepMarathons)
          : null,
      };
    },
    async setTeamLimits(guildId, patch = {}) {
      const update = {};
      if (patch.maxTeamSize !== undefined && patch.maxTeamSize !== null) {
        update['team.maxTeamSize'] = clampTeamLimit('maxTeamSize', patch.maxTeamSize);
      }
      if (patch.maxLeadersPerTeam !== undefined && patch.maxLeadersPerTeam !== null) {
        update['team.maxLeadersPerTeam'] = clampTeamLimit('maxLeadersPerTeam', patch.maxLeadersPerTeam);
      }
      if (Object.keys(update).length) await upsert(guildId, update);
    },
    async getTeamLimits(guildId) {
      const doc = await get(guildId);
      const stored = doc.team || {};
      const asLimit = (field) => {
        const value = stored[field];
        return Number.isFinite(Number(value)) && value !== null
          ? clampTeamLimit(field, value)
          : null;
      };
      return {
        maxTeamSize: asLimit('maxTeamSize'),
        maxLeadersPerTeam: asLimit('maxLeadersPerTeam'),
      };
    },
    async setTeamLimits(guildId, patch = {}) {
      const update = {};
      if (patch.maxTeamSize !== undefined && patch.maxTeamSize !== null) {
        update['team.maxTeamSize'] = clampTeamLimit('maxTeamSize', patch.maxTeamSize);
      }
      if (patch.maxLeadersPerTeam !== undefined && patch.maxLeadersPerTeam !== null) {
        update['team.maxLeadersPerTeam'] = clampTeamLimit('maxLeadersPerTeam', patch.maxLeadersPerTeam);
      }
      if (Object.keys(update).length) await upsert(guildId, update);
    },
    async getTeamLimits(guildId) {
      const doc = await get(guildId);
      const stored = doc.team || {};
      const asLimit = (field) => {
        const value = stored[field];
        return Number.isFinite(Number(value)) && value !== null
          ? clampTeamLimit(field, value)
          : null;
      };
      return {
        maxTeamSize: asLimit('maxTeamSize'),
        maxLeadersPerTeam: asLimit('maxLeadersPerTeam'),
      };
    },
    async setArchivedBatches(guildId, batches) {
      const normalized = (Array.isArray(batches) ? batches : [])
        .map(normalizeArchivedBatch)
        .filter((batch) => batch.channels.length);
      // Keep the legacy flat field in sync so an older build can still read
      // the same archive state after a rollback.
      const flat = normalized.flatMap((batch) => batch.channels.map((channel) => ({
        ...channel,
        archivedAt: batch.archivedAt ?? null,
      })));
      await upsert(guildId, { archivedBatches: normalized, archivedChannels: flat });
    },
    async getArchivedBatches(guildId) {
      const doc = await get(guildId);
      if (Array.isArray(doc.archivedBatches)) {
        return doc.archivedBatches.map(normalizeArchivedBatch).filter((batch) => batch.channels.length);
      }
      return legacyBatches(doc.archivedChannels);
    },
    async setArchivedChannels(guildId, entries) {
      const normalized = (entries || []).map((entry) => ({
        channelId: asStringId(entry?.channelId),
        teamNumber: entry?.teamNumber ?? null,
        channelName: entry?.channelName ?? null,
        archivedAt: entry?.archivedAt ?? null,
      }));
      await upsert(guildId, { archivedChannels: normalized });
    },
    async getArchivedChannels(guildId) {
      const doc = await get(guildId);
      return Array.isArray(doc.archivedChannels) ? doc.archivedChannels : [];
    },
    async setAiModel(guildId, model) {
      await upsert(guildId, { aiModel: model });
    },
    async getAiModel(guildId) {
      const doc = await get(guildId);
      return doc.aiModel || DEFAULT_AI_MODEL;
    },
    async setMarathon(guildId, state) {
      const patch = {
        'marathon.active': Boolean(state.active),
        'marathon.startedAt': state.startedAt ?? null,
        'marathon.endedAt': state.endedAt ?? null,
      };
      // Config fields are only written when explicitly provided, so
      // lifecycle transitions never clobber name/duration/winner setup.
      for (const field of ['name', 'durationDays', 'breakDays', 'autoStart', 'autoEnd', 'winnerRoleId', 'winnerRoleName', 'lastWinnerTeamId', 'lastWinnerTeamName', 'scheduledStartAt']) {
        if (state[field] !== undefined) patch[`marathon.${field}`] = state[field];
      }
      await upsert(guildId, patch);
    },
    async updateMarathon(guildId, patch = {}) {
      const fields = ['name', 'durationDays', 'breakDays', 'autoStart', 'autoEnd', 'winnerRoleId', 'winnerRoleName', 'lastWinnerTeamId', 'lastWinnerTeamName', 'active', 'startedAt', 'scheduledStartAt', 'endedAt'];
      const update = {};
      for (const field of fields) {
        if (patch[field] !== undefined) update[`marathon.${field}`] = patch[field];
      }
      if (Object.keys(update).length) await upsert(guildId, update);
      return this.getMarathon(guildId);
    },
    async getMarathon(guildId) {
      const doc = await get(guildId);
      const stored = doc.marathon || {};
      return {
        active: Boolean(stored.active),
        startedAt: stored.startedAt ?? null,
        scheduledStartAt: stored.scheduledStartAt ?? null,
        endedAt: stored.endedAt ?? null,
        name: stored.name || 'Marathon',
        durationDays: Number.isFinite(Number(stored.durationDays)) && Number(stored.durationDays) > 0
          ? Number(stored.durationDays)
          : 21,
        breakDays: Number.isFinite(Number(stored.breakDays)) && Number(stored.breakDays) > 0
          ? Number(stored.breakDays)
          : 7,
        autoStart: Boolean(stored.autoStart),
        autoEnd: Boolean(stored.autoEnd),
        winnerRoleId: stored.winnerRoleId || null,
        winnerRoleName: stored.winnerRoleName || null,
        lastWinnerTeamId: stored.lastWinnerTeamId || null,
        lastWinnerTeamName: stored.lastWinnerTeamName || null,
      };
    },
    async setPanel(guildId, key, panel) {
      if (panel === null || panel === undefined) {
        await upsert(guildId, { [`panels.${key}`]: null });
        return;
      }
      await upsert(guildId, { [`panels.${key}`]: { channelId: String(panel.channelId), messageId: String(panel.messageId) } });
    },
    async getPanel(guildId, key) {
      const doc = await get(guildId);
      return doc.panels?.[key] ?? null;
    },
    async clearPanel(guildId, key) {
      await this.setPanel(guildId, key, null);
    },
  };
}
