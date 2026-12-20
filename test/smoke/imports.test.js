import { test } from 'node:test';
import assert from 'node:assert/strict';

test('platform modules import cleanly', async () => {
  const constants = await import('../../src/config/constants.js');
  assert.equal(constants.DEFAULT_COLLECTIONS.settings, 'settings');
  assert.equal(constants.TEAM_LIMITS.maxTeamSize, 12);

  const errors = await import('../../src/shared/errors.js');
  assert.ok(errors.isAppError(new errors.NotFoundError('x')));

  const loggerModule = await import('../../src/shared/logger.js');
  const logger = loggerModule.createLogger('test', { level: 'debug' });
  assert.equal(typeof logger.info, 'function');

  const containerModule = await import('../../src/app/container.js');
  const container = containerModule.createContainer({ env: {}, db: null, logger: null });
  assert.deepEqual(Object.keys(container), ['env', 'db', 'logger', 'collections', 'limits', 'roleNames', 'repositories', 'adapters', 'services', 'useCases']);
  assert.equal(typeof container.services.permissions.isModerator, 'function');

  const featuresModule = await import('../../src/app/features.js');
  const features = featuresModule.createFeatures(container);
  assert.deepEqual(Object.keys(features), ['commands', 'components', 'modals', 'events', 'features']);
  assert.equal(features.features.length, 9);
  assert.deepEqual(features.commands.map((c) => c.name).sort(), ['marathon_status', 'setup', 'sync', 'wipe']);
  assert.ok(features.commands.find((c) => c.name === 'setup'));
  assert.equal(typeof features.features[0].createTeam, 'function');
  assert.equal(typeof features.features[1].getRoster, 'function');
  assert.equal(typeof features.features[2].startMarathon, 'function');
  assert.equal(typeof features.features[3].setSetting, 'function');
  assert.equal(typeof features.features[4].createEmbed, 'function');
  assert.equal(typeof features.features[5].formTeams, 'function');
  assert.equal(typeof features.features[6].parseProfile, 'function');
  assert.equal(typeof features.features[7].runServerSetup, 'function');
  assert.equal(typeof features.features[8].createTempVoiceHandlers, 'function');
});
