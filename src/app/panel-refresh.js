// Startup panel refresh: edit stored panel messages so old components are replaced.
// messagePort: { editMessage({channelId, messageId, embed, components}) -> boolean }

import { PANEL_KEYS } from './panel-builders.js';

export async function refreshPanelsOnStartup({ guildIds, settingsRepository, messagePort, panelBuilders, logger }) {
  const results = [];
  for (const guildId of guildIds || []) {
    for (const key of PANEL_KEYS) {
      const ref = await settingsRepository.getPanel(guildId, key);
      if (!ref) continue;
      const builder = panelBuilders?.[key];
      if (!builder) continue;
      try {
        const built = await builder(guildId);
        const ok = await messagePort.editMessage({
          guildId,
          channelId: ref.channelId,
          messageId: ref.messageId,
          embed: built.embed,
          components: built.components,
          container: built.container,
          v2: built.v2,
        });
        if (!ok) {
          await settingsRepository.clearPanel(guildId, key);
          results.push({ guildId, key, status: 'cleared' });
        } else {
          results.push({ guildId, key, status: 'refreshed' });
        }
      } catch (err) {
        logger?.warn?.(`Panel refresh failed for ${guildId}/${key}: ${err?.message || err}`);
        results.push({ guildId, key, status: 'error' });
      }
    }
  }
  return results;
}
