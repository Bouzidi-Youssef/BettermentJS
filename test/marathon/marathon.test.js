import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startMarathon, endMarathon } from '../../src/features/marathon/index.js';
import { ARCHIVE_CATEGORY_NAME } from '../../src/config/constants.js';

function makeDeps({ teams, marathon = { active: false }, categoryId = null }) {
  const calls = { roles: [], categories: [], categoryOptions: [], channels: [], channelCategories: [], categoryWrites: [], roleAssignments: [], stripped: [], channelDeletes: [], roleDeletes: [], refWrites: [], stateWrites: [] };
  const settingsRepo = {
    async getMarathon() { return marathon; },
    async setMarathon(guildId, state) { calls.stateWrites.push(state); marathon.active = state.active; },
    async getCategory() { return categoryId; },
    async setCategory(guildId, key, id) { calls.categoryWrites.push({ key, id }); categoryId = id; },
  };
  const provisioner = {
    async ensureTeamRole({ name }) { calls.roles.push(name); return { id: `role-${name}`, name }; },
    async ensureCategory(options) { calls.categories.push({ name: options.name, belowName: options.belowName }); calls.categoryOptions.push(options); return { id: categoryId ?? 'category-guilds', name: options.name }; },
    async ensurePrivateTeamChannel({ channelName, categoryId: channelCategoryId }) {
      calls.channels.push(channelName);
      calls.channelCategories.push(channelCategoryId ?? null);
      return { id: `channel-${channelName}`, name: channelName };
    },
    async assignMemberRole({ userId }) { calls.roleAssignments.push(userId); },
    async stripMemberRoles({ userIds }) { calls.stripped.push(userIds); },
    async deleteChannel({ channelName }) { calls.channelDeletes.push(channelName); return { id: `ch-${channelName}`, name: channelName }; },
    async deleteRole({ roleName }) { calls.roleDeletes.push(roleName); return { id: `role-${roleName}`, name: roleName }; },
  };
  const teamRepo = {
    async setDiscordRefs(guildId, teamId, refs) { calls.refWrites.push({ teamId, refs }); },
  };
  const deps = { settingsRepository: settingsRepo, provisioner, teamRepository: teamRepo, getTeams: async () => teams };
  return { deps, calls };
}

const teams = [
  { teamId: 't1', teamNumber: 1, channelName: 'team-one', members: [
    { userId: 'u1', roleTitle: 'Team Leader' },
    { userId: 'u2', roleTitle: 'Team Member' },
  ] },
  { teamId: 't2', teamNumber: 2, channelName: 'team-two', members: [{ userId: 'u9', roleTitle: 'Team Member' }] },
];

test('startMarathon skips invalid teams, provisions valid ones and activates', async () => {
  const { deps, calls } = makeDeps({ teams });
  const report = await startMarathon({ guildId: 'g1', deps });
  assert.deepEqual(report.skippedTeams, ['Team 2 (No valid leader or members)']);
  assert.deepEqual(calls.roles, ['Team 1']);
  assert.deepEqual(calls.categories, [{ name: '⪻ ······ teams ······ ⪼', belowName: '⪻ ······ marathon ······ ⪼' }]);
  assert.deepEqual(calls.categoryWrites, [{ key: 'marathon', id: 'category-guilds' }]);
  assert.deepEqual(calls.channels, ['team-one']);
  assert.deepEqual(calls.channelCategories, ['category-guilds']);
  assert.equal(report.categoryId, 'category-guilds');
  assert.deepEqual(calls.roleAssignments, ['u1', 'u2']);
  assert.equal(calls.stateWrites.length, 1);
  assert.equal(calls.stateWrites[0].active, true);
  assert.equal(report.marathon_state, 'activated');
});

test('startMarathon reuses an existing guilds category setting (still ensured for positioning)', async () => {
  const { deps, calls } = makeDeps({ teams: [teams[0]], categoryId: 'cat-existing' });
  const report = await startMarathon({ guildId: 'g1', deps });
  assert.deepEqual(calls.categories, [{ name: '⪻ ······ teams ······ ⪼', belowName: '⪻ ······ marathon ······ ⪼' }]);
  assert.deepEqual(calls.categoryWrites, []);
  assert.deepEqual(calls.channelCategories, ['cat-existing']);
  assert.equal(report.categoryId, 'cat-existing');
});

test('startMarathon activates even when resources already existed', async () => {
  const { deps, calls } = makeDeps({ teams: [teams[0]] });
  const report = await startMarathon({ guildId: 'g1', deps });
  assert.equal(report.createdRoles.length, 1);
  assert.equal(calls.stateWrites[0].active, true);
});

test('startMarathon is idempotent (already active)', async () => {
  const settingsRepo = {
    async getMarathon() { return { active: true }; },
    async setMarathon() {},
  };
  const deps = { settingsRepository: settingsRepo, provisioner: {}, getTeams: async () => [] };
  const report = await startMarathon({ guildId: 'g1', deps });
  assert.equal(report.error, 'Marathon is already active for this server');
});

test('endMarathon removes team resources, strips member roles and deactivates', async () => {
  const { deps, calls } = makeDeps({ teams });
  const active = await startMarathon({ guildId: 'g1', deps });
  assert.equal(active.marathon_state, 'activated');
  const report = await endMarathon({ guildId: 'g1', deps });
  assert.deepEqual(calls.stripped, [['u1', 'u2'], ['u9']]);
  assert.deepEqual(calls.channelDeletes, ['team-one', 'team-two', '⪻ ······ teams ······ ⪼']);
  assert.deepEqual(calls.roleDeletes, ['Team 1', 'Team 2']);
  assert.equal(calls.stateWrites[1].active, false);
  // The guilds category is deleted with the marathon and its setting cleared.
  assert.equal(report.removedCategory, '⪻ ······ teams ······ ⪼');
  assert.deepEqual(calls.categoryWrites[calls.categoryWrites.length - 1], { key: 'marathon', id: null });
  assert.equal(report.marathon_state, 'deactivated');
  assert.deepEqual(report.removedChannels, ['team-one', 'team-two']);
  assert.deepEqual(report.removedRoles, ['Team 1', 'Team 2']);
  assert.deepEqual(report.processedTeams, ['Team 1', 'Team 2']);
  const lastRef = calls.refWrites[calls.refWrites.length - 1];
  assert.equal(lastRef.refs.roleId, null);
  assert.equal(lastRef.refs.channelId, null);
});

test('startMarathon consumes a scheduled start date', async () => {
  const { deps, calls } = makeDeps({
    teams: [teams[0]],
    marathon: { active: false, scheduledStartAt: '2026-12-20T00:00:00.000Z' },
  });
  const report = await startMarathon({ guildId: 'g1', deps });
  assert.equal(report.marathon_state, 'activated');
  assert.equal(new Date(calls.stateWrites[0].startedAt).toISOString().slice(0, 10), '2026-12-20');
  assert.equal(calls.stateWrites[0].scheduledStartAt, null, 'schedule cleared once consumed');
});

test('endMarathon with auto-start schedules the next marathon one week after end', async () => {
  const on = makeDeps({ teams, marathon: { active: true, autoStart: true } });
  const report = await endMarathon({ guildId: 'g1', deps: on.deps });
  const write = on.calls.stateWrites.at(-1);
  assert.equal(write.active, false);
  assert.equal(new Date(write.scheduledStartAt).getTime() - new Date(write.endedAt).getTime(), 7 * 86_400_000);
  assert.equal(report.nextScheduledStartAt, new Date(write.scheduledStartAt).toISOString());

  const off = makeDeps({ teams, marathon: { active: true, autoStart: false } });
  await endMarathon({ guildId: 'g1', deps: off.deps });
  assert.equal(off.calls.stateWrites.at(-1).scheduledStartAt, null, 'no next schedule when auto-start is off');
});

test('endMarathon resets cycle channels: deletes and recreates recruitment/parley/audience-chamber', async () => {
  const { deps, calls } = makeDeps({ teams, marathon: { active: true } });
  const channelWrites = [];
  deps.settingsRepository.setChannel = async (gid, key, id) => { channelWrites.push({ key, id }); };
  const recreated = [];
  deps.cycleReset = {
    provisioner: {
      async ensureCategory({ name }) { return { id: `cat-${name}`, name }; },
      async ensureChannel(spec) {
        recreated.push(spec);
        return { id: `new-${spec.name}`, name: spec.name };
      },
    },
    channels: [
      { key: 'recruitment', name: '📝・recruitment', type: 'text', categoryName: 'marathon-cat', categoryPolicy: [], policy: [], setting: 'communication', channelId: 'old-rec' },
      { key: 'parley', name: '🤝・discussion', type: 'text', categoryName: 'hearth-cat', categoryPolicy: [], policy: [], setting: 'parley', channelId: 'old-parley' },
      { key: 'audience-chamber', name: '📢・leader-chat', type: 'text', categoryName: 'council-cat', categoryPolicy: [], policy: [], setting: 'leadersChat', channelId: 'old-aud', position: 0 },
    ],
  };

  const report = await endMarathon({ guildId: 'g1', deps });

  assert.deepEqual(
    calls.channelDeletes.filter((n) => ['📝・recruitment', '🤝・discussion', '📢・leader-chat'].includes(n)),
    ['📝・recruitment', '🤝・discussion', '📢・leader-chat'],
  );
  assert.deepEqual(recreated.map((s) => s.name), ['📝・recruitment', '🤝・discussion', '📢・leader-chat']);
  assert.deepEqual(report.recreatedCycleChannels.map((c) => c.key), ['recruitment', 'parley', 'audience-chamber']);
  assert.deepEqual(channelWrites, [
    { key: 'communication', id: 'new-📝・recruitment' },
    { key: 'parley', id: 'new-🤝・discussion' },
    { key: 'leadersChat', id: 'new-📢・leader-chat' },
  ]);
});

function makeArchive({ keepMarathons = 1, enabled = true } = {}) {
  return { enabled, keepMarathons };
}

test('endMarathon moves current team channels into the archive category', async () => {
  const { deps, calls } = makeDeps({ teams, marathon: { active: true } });
  const moves = [];
  const manifests = [];
  deps.archive = makeArchive({ keepMarathons: 1 });
  deps.settingsRepository.getArchivedBatches = async () => [];
  deps.settingsRepository.setArchivedBatches = async (_g, batches) => manifests.push(batches);
  deps.provisioner.moveChannel = async ({ channelId, channelName, categoryId, staffOnly }) => {
    moves.push({ channelId, channelName, categoryId, staffOnly });
    return { id: `channel-${channelName}`, name: channelName };
  };
  deps.provisioner.listCategoryChannels = async () => [];

  const report = await endMarathon({ guildId: 'g1', deps });

  assert.equal(calls.categories[0].name, ARCHIVE_CATEGORY_NAME);
  assert.equal(calls.categoryOptions[0].staffOnly, true);
  assert.deepEqual(calls.categoryWrites[0], { key: 'archive', id: 'category-guilds' });
  assert.deepEqual(moves.map((m) => [m.channelName, m.staffOnly]), [['team-one', true], ['team-two', true]]);
  assert.deepEqual(report.archivedChannels, ['team-one', 'team-two']);
  assert.deepEqual(report.removedChannels, []);
  assert.equal(manifests.length, 1);
  assert.equal(manifests[0].length, 1);
  assert.deepEqual(manifests[0][0].channels.map((e) => [e.channelId, e.teamNumber, e.channelName]), [
    ['channel-team-one', 1, 'team-one'],
    ['channel-team-two', 2, 'team-two'],
  ]);
  // Only the guilds category is deleted; team channels stay in Discord.
  assert.deepEqual(calls.channelDeletes, ['⪻ ······ teams ······ ⪼']);
  assert.deepEqual(calls.roleDeletes, ['Team 1', 'Team 2']);
});

test('endMarathon prunes oldest archived batches beyond retention', async () => {
  const archiveTeams = [
    { teamId: 't1', teamNumber: 1, channelName: 'fresh-one', members: [{ userId: 'u1', roleTitle: 'Team Leader' }] },
    { teamId: 't2', teamNumber: 2, channelName: 'fresh-two', members: [{ userId: 'u2', roleTitle: 'Team Member' }] },
  ];
  const { deps, calls } = makeDeps({ teams: archiveTeams, marathon: { active: true } });
  const manifests = [];
  deps.settingsRepository.getArchivedBatches = async () => [{
    id: 'old-batch',
    archivedAt: '2026-11-01T00:00:00.000Z',
    channels: [
      { channelId: 'old-1', channelName: 'old-one', teamNumber: 1 },
      { channelId: 'old-2', channelName: 'old-two', teamNumber: 2 },
    ],
  }];
  deps.settingsRepository.setArchivedBatches = async (_g, batches) => manifests.push(batches);
  deps.provisioner.moveChannel = async ({ channelName }) => ({ id: `cur-${channelName}`, name: channelName });
  deps.provisioner.listCategoryChannels = async () => [
    { id: 'old-1', name: 'old-one' },
    { id: 'old-2', name: 'old-two' },
  ];

  const report = await endMarathon({ guildId: 'g1', deps: { ...deps, archive: makeArchive({ keepMarathons: 1 }) } });

  assert.deepEqual(report.archivedChannels, ['fresh-one', 'fresh-two']);
  assert.deepEqual(report.removedChannels.sort(), ['old-one', 'old-two']);
  assert.deepEqual(calls.channelDeletes.sort(), ['old-one', 'old-two', '⪻ ······ teams ······ ⪼'].sort());
  assert.equal(manifests.length, 1);
  assert.equal(manifests[0].length, 1); // only current batch retained
  assert.deepEqual(manifests[0][0].channels.map((e) => e.channelId).sort(), ['cur-fresh-one', 'cur-fresh-two']);
});

test('endMarathon keeps the configured number of marathon batches in Discord', async () => {
  const { deps, calls } = makeDeps({ teams: [teams[0]], marathon: { active: true } });
  const manifests = [];
  deps.settingsRepository.getArchivedBatches = async () => [
    { id: 'oldest', archivedAt: '2026-10-01T00:00:00.000Z', channels: [{ channelId: 'a', channelName: 'a', teamNumber: 1 }] },
    { id: 'middle', archivedAt: '2026-11-01T00:00:00.000Z', channels: [{ channelId: 'b', channelName: 'b', teamNumber: 1 }] },
  ];
  deps.settingsRepository.setArchivedBatches = async (_g, batches) => manifests.push(batches);
  deps.provisioner.listCategoryChannels = async () => [];
  deps.provisioner.moveChannel = async ({ channelName }) => ({ id: `cur-${channelName}`, name: channelName });
  deps.archive = makeArchive({ keepMarathons: 2 });

  const report = await endMarathon({ guildId: 'g1', deps });

  assert.deepEqual(report.removedChannels, ['a']); // oldest pruned
  assert.deepEqual(calls.channelDeletes, ['a', '⪻ ······ teams ······ ⪼']);
  assert.equal(manifests.length, 1);
  assert.equal(manifests[0].length, 2);
  assert.equal(manifests[0][0].id, 'middle');
  assert.match(manifests[0][1].id, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(manifests[0][0].channels.map((e) => e.channelId), ['b']);
  assert.deepEqual(manifests[0][1].channels.map((e) => e.channelId), ['cur-team-one']);
});

test('endMarathon deletes team channels without touching archives when archiving is off', async () => {
  const { deps, calls } = makeDeps({ teams, marathon: { active: true } });
  const manifests = [];
  deps.settingsRepository.getArchivedBatches = async () => [{
    id: 'old', archivedAt: '2026-11-01T00:00:00.000Z', channels: [{ channelId: 'old-1', channelName: 'old-one' }],
  }];
  deps.settingsRepository.setArchivedBatches = async (_g, batches) => manifests.push(batches);
  deps.provisioner.moveChannel = async () => { throw new Error('should not move'); };

  const report = await endMarathon({ guildId: 'g1', deps });

  assert.deepEqual(calls.categories, []);
  assert.deepEqual(report.archivedChannels, []);
  assert.deepEqual(report.removedChannels, ['team-one', 'team-two']);
  assert.deepEqual(calls.channelDeletes, ['team-one', 'team-two', '⪻ ······ teams ······ ⪼']);
  assert.deepEqual(manifests, []);
});

test('endMarathon deletes a team channel when moving it to archive fails', async () => {
  const { deps, calls } = makeDeps({ teams: [teams[0]], marathon: { active: true } });
  deps.archive = makeArchive({ keepMarathons: 1 });
  deps.provisioner.moveChannel = async () => null;
  deps.provisioner.listCategoryChannels = async () => [];
  deps.settingsRepository.getArchivedBatches = async () => [];
  deps.settingsRepository.setArchivedBatches = async () => {};

  const report = await endMarathon({ guildId: 'g1', deps });

  assert.deepEqual(report.archivedChannels, []);
  assert.deepEqual(report.removedChannels, ['team-one']);
  assert.deepEqual(calls.channelDeletes, ['team-one', '⪻ ······ teams ······ ⪼']);
});

test('endMarathon rejects when inactive', async () => {
  const { deps } = makeDeps({ teams });
  const report = await endMarathon({ guildId: 'g1', deps });
  assert.equal(report.error, 'No active marathon found for this server');
});
