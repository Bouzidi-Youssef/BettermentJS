import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setSetting, removeSetting } from '../../src/features/settings/application/set-setting.js';
import { listSettings } from '../../src/features/settings/application/list-settings.js';
import { changeAiModel } from '../../src/features/settings/application/change-ai-model.js';
import { ValidationError } from '../../src/shared/errors.js';

function makeSettingsRepo() {
  const channels = {};
  return {
    async setChannel(guildId, key, id) { channels[`${guildId}.${key}`] = id; },
    async getChannel(guildId, key) { return channels[`${guildId}.${key}`] ?? null; },
    async setCategory(guildId, key, id) { channels[`${guildId}.${key}`] = id; },
    async getCategory(guildId, key) { return channels[`${guildId}.${key}`] ?? null; },
    async setAiModel(guildId, model) { channels[`ai:${guildId}`] = model; },
    async getAiModel(guildId) { return channels[`ai:${guildId}`] ?? 'Assistant'; },
  };
}

test('setSetting stores channel values', async () => {
  const repo = makeSettingsRepo();
  await setSetting({ guildId: 'g1', type: 'channel', name: 'news', id: '123', settingsRepository: repo });
  assert.equal(await repo.getChannel('g1', 'news'), '123');
});

test('setSetting rejects unknown type or name', async () => {
  const repo = makeSettingsRepo();
  await assert.rejects(
    () => setSetting({ guildId: 'g1', type: 'channel', name: 'nope', id: '1', settingsRepository: repo }),
    ValidationError,
  );
  await assert.rejects(
    () => setSetting({ guildId: 'g1', type: 'nope', name: 'news', id: '1', settingsRepository: repo }),
    ValidationError,
  );
});

test('removeSetting clears a channel value', async () => {
  const repo = makeSettingsRepo();
  await setSetting({ guildId: 'g1', type: 'channel', name: 'news', id: '123', settingsRepository: repo });
  await removeSetting({ guildId: 'g1', type: 'channel', name: 'news', settingsRepository: repo });
  assert.equal(await repo.getChannel('g1', 'news'), null);
});

test('listSettings lists declared settings', async () => {
  const repo = makeSettingsRepo();
  const entries = await listSettings({ guildId: 'g1', settingsRepository: repo });
  assert.equal(entries.length, 18); // 18 channels, no user-configured categories
  assert.ok(entries.some((e) => e.type === 'channel' && e.name === 'guildHall'));
  assert.ok(entries.some((e) => e.type === 'channel' && e.name === 'questBoard'));
  assert.ok(entries.some((e) => e.type === 'channel' && e.name === 'marathonControl'));
  assert.ok(entries.some((e) => e.type === 'channel' && e.name === 'voiceControls'));
  assert.ok(entries.some((e) => e.type === 'channel' && e.name === 'voiceCreate'));
  assert.ok(entries.some((e) => e.type === 'channel' && e.name === 'teamVoiceLobby'));
  assert.equal(entries.some((e) => e.type === 'category' && e.name === 'marathon'), false);
});

test('changeAiModel validates the model', async () => {
  const repo = makeSettingsRepo();
  await changeAiModel({ guildId: 'g1', model: 'Assistant', settingsRepository: repo });
  assert.equal(await repo.getAiModel('g1'), 'Assistant');
  await assert.rejects(
    () => changeAiModel({ guildId: 'g1', model: 'bogus', settingsRepository: repo }),
  );
});
