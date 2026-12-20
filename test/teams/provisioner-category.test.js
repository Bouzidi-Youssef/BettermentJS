import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, PermissionsBitField } from 'discord.js';
import { createDiscordTeamProvisioner } from '../../src/features/teams/infrastructure/discord-provisioner.js';
import { GUILD_CATEGORY_NAME, MARATHON_CATEGORY_NAME } from '../../src/config/constants.js';

function category(id, name, position) {
  return { id, name, type: ChannelType.GuildCategory, position };
}

function fakeGuild(initial) {
  const cache = new Map(initial.map((c) => [c.id, c]));
  const setPositionCalls = [];
  return {
    id: 'g1',
    setPositionCalls,
    channels: {
      cache,
      async create({ name, type }) {
        const created = { id: 'cat-guilds', name, type, position: 99 };
        cache.set(created.id, created);
        return created;
      },
      async setPosition(channel, position) {
        setPositionCalls.push([String(channel.id), position]);
        channel.position = position;
        return channel;
      },
    },
    roles: { cache: new Map(), everyone: { id: 'g1' } },
  };
}

test('ensureCategory creates the guilds category below the marathon category', async () => {
  const guild = fakeGuild([
    category('cat-heralds', '⪻ ······ info ······ ⪼', 0),
    category('cat-marathon', MARATHON_CATEGORY_NAME, 1),
    category('cat-hearth', '⪻ ······ community ······ ⪼', 2),
  ]);
  const provisioner = createDiscordTeamProvisioner({ guild });

  const ensured = await provisioner.ensureCategory({ name: GUILD_CATEGORY_NAME, belowName: MARATHON_CATEGORY_NAME });

  assert.equal(ensured.id, 'cat-guilds');
  assert.deepEqual(guild.setPositionCalls, [['cat-guilds', 2]]);
});

test('ensureCategory does not move a guilds category already below marathon', async () => {
  const guild = fakeGuild([
    category('cat-marathon', MARATHON_CATEGORY_NAME, 1),
    category('cat-guilds', GUILD_CATEGORY_NAME, 2),
    category('cat-hearth', '⪻ ······ community ······ ⪼', 3),
  ]);
  const provisioner = createDiscordTeamProvisioner({ guild });

  const ensured = await provisioner.ensureCategory({ name: GUILD_CATEGORY_NAME, belowName: MARATHON_CATEGORY_NAME });

  assert.equal(ensured.id, 'cat-guilds');
  assert.deepEqual(guild.setPositionCalls, []);
});

test('ensureCategory repositions a mispositioned existing guilds category', async () => {
  const guild = fakeGuild([
    category('cat-marathon', MARATHON_CATEGORY_NAME, 1),
    category('cat-hearth', '⪻ ······ community ······ ⪼', 2),
    category('cat-guilds', GUILD_CATEGORY_NAME, 3),
  ]);
  const provisioner = createDiscordTeamProvisioner({ guild });

  await provisioner.ensureCategory({ name: GUILD_CATEGORY_NAME, belowName: MARATHON_CATEGORY_NAME });

  assert.deepEqual(guild.setPositionCalls, [['cat-guilds', 2]]);
});

test('ensureCategory without belowName never calls setPosition', async () => {
  const guild = fakeGuild([category('cat-marathon', MARATHON_CATEGORY_NAME, 1)]);
  const provisioner = createDiscordTeamProvisioner({ guild });

  await provisioner.ensureCategory({ name: GUILD_CATEGORY_NAME });

  assert.deepEqual(guild.setPositionCalls, []);
});

function channel(id, name, parentId, extra = {}) {
  return { id, name, type: ChannelType.GuildText, parentId, ...extra };
}

test('moveChannel reparents into the archive category with lockPermissions disabled', async () => {
  const calls = [];
  const moved = channel('c1', 'team-one', 'cat-teams', {
    async setParent(parentId, options) { calls.push([parentId, options]); this.parentId = parentId; },
  });
  const guild = {
    id: 'g1',
    channels: {
      cache: new Map([['cat-archive', category('cat-archive', 'archive', 1)], ['c1', moved]]),
      setPosition: async () => {},
    },
    roles: { cache: new Map(), everyone: { id: 'g1' } },
  };
  const provisioner = createDiscordTeamProvisioner({ guild });
  const result = await provisioner.moveChannel({ channelId: 'c1', categoryId: 'cat-archive' });
  assert.equal(result, moved);
  assert.deepEqual(calls, [['cat-archive', { lockPermissions: false }]]);

  const listed = await provisioner.listCategoryChannels({ categoryId: 'cat-archive' });
  assert.deepEqual(listed, [{ id: 'c1', name: 'team-one' }]);
});

test('ensurePrivateTeamChannel ignores archived channels with the same name', async () => {
  const created = [];
  const archived = channel('c-old', 'team-one', 'cat-archive');
  const guild = {
    id: 'g1',
    channels: {
      cache: new Map([['c-old', archived]]),
      async create(options) {
        const made = channel('c-new', options.name, options.parent);
        created.push(options);
        this.cache.set(made.id, made);
        return made;
      },
    },
    roles: { cache: new Map(), everyone: { id: 'g1' } },
  };
  const provisioner = createDiscordTeamProvisioner({ guild });
  const resolved = await provisioner.ensurePrivateTeamChannel({
    channelName: 'team-one',
    teamRole: 'Team 1',
    categoryId: 'cat-teams',
  });
  assert.equal(resolved.id, 'c-new');
  assert.equal(created.length, 1);
  assert.equal(created[0].parent, 'cat-teams');
});

function archiveGuild({ withExistingCategory = false } = {}) {
  const roles = new Map([
    ['g1', { id: 'g1', name: '@everyone' }],
    ['mod-role', { id: 'mod-role', name: 'Moderator' }],
  ]);
  const edits = [];
  const created = [];
  const existing = withExistingCategory
    ? {
        id: 'cat-archive',
        name: 'archive',
        type: ChannelType.GuildCategory,
        position: 1,
        async edit(update) { edits.push(update); return this; },
      }
    : null;
  const guild = {
    id: 'g1',
    roles: { cache: roles, everyone: roles.get('g1') },
    members: { me: { id: 'bot-1' } },
    channels: {
      cache: new Map(existing ? [[existing.id, existing]] : []),
      async create(options) {
        created.push(options);
        const made = {
          id: 'cat-archive',
          ...options,
          async edit(update) { edits.push(update); return this; },
        };
        this.cache.set(made.id, made);
        return made;
      },
    },
  };
  return { guild, edits, created };
}

function overwriteFor(overwrites, id) {
  return (overwrites || []).find((overwrite) => String(overwrite.id) === String(id));
}

test('staffOnly archive category hides from everyone and lets moderators view', async () => {
  const { guild, edits, created } = archiveGuild();
  const provisioner = createDiscordTeamProvisioner({ guild, moderatorRoleNames: ['Moderator'] });

  await provisioner.ensureCategory({ name: 'archive', staffOnly: true });

  assert.equal(created.length, 1);
  const overwrites = created[0].permissionOverwrites;
  const everyone = overwriteFor(overwrites, 'g1');
  assert.equal(everyone.deny.includes(PermissionsBitField.Flags.ViewChannel), true);
  const moderator = overwriteFor(overwrites, 'mod-role');
  assert.equal(moderator.allow.includes(PermissionsBitField.Flags.ViewChannel), true);
  assert.equal(moderator.allow.includes(PermissionsBitField.Flags.ReadMessageHistory), true);
  assert.equal(moderator.deny.includes(PermissionsBitField.Flags.SendMessages), true);
  const bot = overwriteFor(overwrites, 'bot-1');
  assert.equal(bot.type, 1);
  assert.equal(bot.allow.includes(PermissionsBitField.Flags.ViewChannel), true);

  // Existing archive categories are reconciled on the next marathon end.
  const second = archiveGuild({ withExistingCategory: true });
  const provisioner2 = createDiscordTeamProvisioner({ guild: second.guild, moderatorRoleNames: ['Moderator'] });
  await provisioner2.ensureCategory({ name: 'archive', staffOnly: true });
  assert.equal(second.edits.length, 1);
  assert.equal(overwriteFor(second.edits[0].permissionOverwrites, 'g1').deny.includes(PermissionsBitField.Flags.ViewChannel), true);
  assert.equal(edits.length, 0);
});

test('moveChannel staffOnly replaces team overwrites with moderator-only access', async () => {
  const edits = [];
  const calls = [];
  const moved = channel('c1', 'team-one', 'cat-teams', {
    async setParent(parentId, options) { calls.push([parentId, options]); this.parentId = parentId; },
    async edit(update) { edits.push(update); },
  });
  const roles = new Map([
    ['g1', { id: 'g1', name: '@everyone' }],
    ['mod-role', { id: 'mod-role', name: 'Moderator' }],
  ]);
  const guild = {
    id: 'g1',
    roles: { cache: roles, everyone: roles.get('g1') },
    members: { me: { id: 'bot-1' } },
    channels: {
      cache: new Map([['cat-archive', category('cat-archive', 'archive', 1)], ['c1', moved]]),
    },
  };
  const provisioner = createDiscordTeamProvisioner({ guild, moderatorRoleNames: ['Moderator'] });
  const result = await provisioner.moveChannel({ channelId: 'c1', categoryId: 'cat-archive', staffOnly: true });

  assert.equal(result, moved);
  assert.deepEqual(calls, [['cat-archive', { lockPermissions: false }]]);
  assert.equal(edits.length, 1);
  const overwrites = edits[0].permissionOverwrites;
  assert.equal(overwriteFor(overwrites, 'g1').deny.includes(PermissionsBitField.Flags.ViewChannel), true);
  assert.equal(overwriteFor(overwrites, 'mod-role').allow.includes(PermissionsBitField.Flags.ViewChannel), true);
  assert.equal(overwriteFor(overwrites, 'bot-1').allow.includes(PermissionsBitField.Flags.ViewChannel), true);
});

test('restrictChannelToStaff applies staff-only overwrites to existing archive channels', async () => {
  const edits = [];
  const archived = channel('old-1', 'old-team', 'cat-archive', {
    async edit(update) { edits.push(update); },
  });
  const roles = new Map([
    ['g1', { id: 'g1', name: '@everyone' }],
    ['mod-role', { id: 'mod-role', name: 'Moderator' }],
  ]);
  const guild = {
    id: 'g1',
    roles: { cache: roles, everyone: roles.get('g1') },
    members: { me: { id: 'bot-1' } },
    channels: { cache: new Map([['old-1', archived]]) },
  };
  const provisioner = createDiscordTeamProvisioner({ guild, moderatorRoleNames: ['Moderator'] });

  const result = await provisioner.restrictChannelToStaff({ channelId: 'old-1' });

  assert.equal(result, archived);
  assert.equal(edits.length, 1);
  const overwrites = edits[0].permissionOverwrites;
  assert.equal(overwriteFor(overwrites, 'g1').deny.includes(PermissionsBitField.Flags.ViewChannel), true);
  assert.equal(overwriteFor(overwrites, 'mod-role').allow.includes(PermissionsBitField.Flags.ViewChannel), true);
});
