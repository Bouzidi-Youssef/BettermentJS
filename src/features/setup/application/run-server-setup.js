// /setup use case: ensure the server layout, then wire channel/category IDs
// into the settings repository. Idempotent: existing names are reused.

import { SERVER_LAYOUT, SETUP_ROLES, GUILD_CATEGORY_NAME } from '../domain/server-layout.js';

function asId(value) {
  return value === null || value === undefined ? null : String(value);
}

export async function runServerSetup({ guildId, adapter, settingsRepository, logger }) {
  if (!adapter) throw new Error('A Discord setup adapter is required.');
  if (!settingsRepository) throw new Error('The settings repository is required.');

  const report = {
    guildId: String(guildId),
    community: null,
    roles: [],
    categories: [],
    channels: [],
    settings: { channels: {}, categories: {} },
    guildsCategory: { name: GUILD_CATEGORY_NAME, found: false, linked: false, id: null },
    warnings: [],
  };

  // Read the stored channel/category wiring once so steady-state reruns
  // skip redundant settings writes (the repository otherwise re-reads the
  // whole document per key).
  let existingSettings = {};
  try {
    existingSettings = (await settingsRepository.get?.(guildId)) || {};
  } catch { existingSettings = {}; }
  const existingChannels = existingSettings.channels || {};
  const existingCategories = existingSettings.categories || {};

  // Community features gate Forum channels; enable before creating any
  // channel (adapters without the capability are assumed handled outside).
  let communityFailed = false;
  if (typeof adapter.ensureCommunityFeatures === 'function') {
    try {
      const community = await adapter.ensureCommunityFeatures();
      report.community = { enabled: Boolean(community?.enabled), created: Boolean(community?.created) };
      communityFailed = !report.community.enabled;
    } catch (err) {
      communityFailed = true;
      report.community = { enabled: false, created: false };
      report.warnings.push(`Could not enable Community features (required for Forum channels): ${err?.message || String(err)}. Enable Community in Server Settings (requires Administrator), then run /setup again; Forum channels were skipped this run.`);
    }
  }

  // Roles first: channel overwrites need Team Leader / Team Member / Unregistered.
  for (const roleSpec of SETUP_ROLES) {
    const role = await adapter.ensureRole(roleSpec);
    report.roles.push({
      name: roleSpec.name,
      id: asId(role?.id),
      created: Boolean(role?.created),
    });
  }

  for (const categorySpec of SERVER_LAYOUT) {
    const category = await adapter.ensureCategory({
      name: categorySpec.name,
      policy: categorySpec.policy || [],
    });
    const categoryId = asId(category.id);
    report.categories.push({
      key: categorySpec.key,
      name: categorySpec.name,
      id: categoryId,
      created: Boolean(category.created),
      permissionsUpdated: Boolean(category.permissionsUpdated),
    });

    for (const channelSpec of categorySpec.channels || []) {
      if (communityFailed && channelSpec.type === 'forum') {
        report.channels.push({
          key: channelSpec.key,
          name: channelSpec.name,
          id: null,
          parent: categorySpec.name,
          setting: channelSpec.setting || null,
          created: false,
          skipped: true,
        });
        continue;
      }
      const channel = await adapter.ensureChannel({
        name: channelSpec.name,
        type: channelSpec.type || 'text',
        parentId: categoryId,
        policy: channelSpec.policy || [],
        position: channelSpec.position ?? null,
      });
      const channelId = asId(channel.id);
      report.channels.push({
        key: channelSpec.key,
        name: channelSpec.name,
        id: channelId,
        parent: categorySpec.name,
        setting: channelSpec.setting || null,
        created: Boolean(channel.created),
        permissionsUpdated: Boolean(channel.permissionsUpdated),
      });
      if (channelSpec.setting) {
        report.settings.channels[channelSpec.setting] = channelId;
        if (String(existingChannels[channelSpec.setting] ?? '') !== String(channelId)) {
          await settingsRepository.setChannel(guildId, channelSpec.setting, channelId);
        }
      }
    }
  }

  // The guilds category is owned by the teams/marathon feature. Never create
  // it here; link it only when it already exists.
  if (typeof adapter.findCategory === 'function') {
    const guildsCategory = await adapter.findCategory({ name: GUILD_CATEGORY_NAME });
    if (guildsCategory) {
      const categoryId = asId(guildsCategory.id);
      report.guildsCategory.found = true;
      report.guildsCategory.id = categoryId;
      report.settings.categories.marathon = categoryId;
      if (String(existingCategories.marathon ?? '') !== String(categoryId)) {
        await settingsRepository.setCategory(guildId, 'marathon', categoryId);
      }
      report.guildsCategory.linked = true;
    }
  }

  if (typeof adapter.getWarnings === 'function') {
    const adapterWarnings = adapter.getWarnings() || [];
    if (adapterWarnings.length) report.warnings = [...report.warnings, ...adapterWarnings];
  }

  logger?.info?.(
    `Server setup for ${guildId}: roles=${report.roles.length} ` +
    `categories=${report.categories.length} channels=${report.channels.length} ` +
    `settings=${Object.keys(report.settings.channels).length}`,
  );
  return report;
}
