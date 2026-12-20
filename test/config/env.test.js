import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadEnv, ConfigError } from '../../src/config/env.js';

test('loadEnv throws ConfigError when DISCORD_TOKEN is missing', () => {
  assert.throws(() => loadEnv({}), (error) => {
    assert.ok(error instanceof ConfigError);
    assert.equal(error.message, 'DISCORD_TOKEN is required.');
    return true;
  });
});

test('loadEnv throws ConfigError when MONGO_URI is missing', () => {
  assert.throws(() => loadEnv({ DISCORD_TOKEN: 'token' }), (error) => {
    assert.ok(error instanceof ConfigError);
    assert.equal(error.message, 'MONGO_URI is required.');
    return true;
  });
});

test('loadEnv parses lists, numbers and defaults', () => {
  const env = loadEnv({
    DISCORD_TOKEN: 'token',
    MONGO_URI: 'mongodb://localhost',
    DB_NAME: 'Test',
    MODERATOR_ROLES: 'Moderator, Admin ,',
    EXCLUDED_TEAM_ROLES: 'Bot',
    MAX_TEAM_SIZE: '5',
    AI_TIMEOUT: '10',
    LOG_LEVEL: 'debug',
  });
  assert.equal(env.discord.token, 'token');
  assert.equal(env.mongo.dbName, 'Test');
  assert.deepEqual(env.runtime.moderatorRoles, ['Moderator', 'Admin']);
  assert.deepEqual(env.runtime.excludedTeamRoles, ['Bot']);
  assert.equal(env.team.maxTeamSize, 5);
  assert.equal(env.ai.timeoutMs, 10000); // AI_TIMEOUT seconds -> ms
  assert.equal(env.runtime.logLevel, 'debug');
  assert.equal(env.ai.defaultModel, 'meta/muse-ember-1.1:free');
});

test('loadEnv rejects non-numeric env values', () => {
  assert.throws(() => loadEnv({
    DISCORD_TOKEN: 'token',
    MONGO_URI: 'uri',
    MAX_TEAM_SIZE: 'many',
  }), (error) => {
    assert.ok(error instanceof ConfigError);
    assert.match(error.message, /MAX_TEAM_SIZE/);
    return true;
  });
});
