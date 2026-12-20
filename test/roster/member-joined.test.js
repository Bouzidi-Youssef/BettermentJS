import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unregisteredRoleIdFor, handleMemberJoined } from '../../src/features/roster/application/member-joined.js';
import { createGuildMemberAddHandler } from '../../src/features/roster/discord/member-added.js';
import { registerClientEvents } from '../../src/app/client.js';

const ROLES = [
  { id: 'r-unreg', name: 'Unregistered' },
  { id: 'r-leader', name: 'Team Leader' },
  { id: 'r-member', name: 'Team Member' },
];

function fakeMember({ userId = 'u1', roleNames = [], roleIds = [], username = 'alice', displayName = 'Alice' } = {}) {
  return {
    userId,
    guildId: 'g1',
    username,
    displayName,
    roleNames,
    roleIds,
    added: [],
    async addRole(roleId) { this.added.push(String(roleId)); return true; },
  };
}

function fakeRoster(seed = {}) {
  const store = { ...seed };
  return {
    store,
    async findMember(gid, userId) { void gid; return store[String(userId)] ?? null; },
    async upsertMember(gid, userId, record) {
      void gid;
      store[String(userId)] = { userId: String(userId), ...record };
      return store[String(userId)];
    },
  };
}

test('unregisteredRoleIdFor returns the role only for plain newcomers', () => {
  assert.equal(unregisteredRoleIdFor(fakeMember(), ROLES), 'r-unreg');
  assert.equal(unregisteredRoleIdFor(fakeMember({ roleIds: ['r-unreg'] }), ROLES), null);
  assert.equal(unregisteredRoleIdFor(fakeMember({ roleNames: ['Team Leader'] }), ROLES), null);
  assert.equal(unregisteredRoleIdFor(fakeMember({ roleNames: ['Team Member'] }), ROLES), null);
  assert.equal(unregisteredRoleIdFor(fakeMember(), []), null);
  assert.equal(unregisteredRoleIdFor(null, ROLES), null);
});

test('handleMemberJoined assigns the Unregistered role exactly once', async () => {
  const logs = [];
  const member = fakeMember();
  const result = await handleMemberJoined({
    member,
    roles: ROLES,
    guildName: 'Haven',
    logger: { info: (msg) => logs.push(msg) },
  });

  assert.equal(result.assignedRoleId, 'r-unreg');
  assert.deepEqual(member.added, ['r-unreg']);
  assert.match(logs.join(' '), /Unregistered/);
});

test('handleMemberJoined registers the newcomer in the roster', async () => {
  const rosterRepository = fakeRoster();
  const result = await handleMemberJoined({ member: fakeMember(), roles: ROLES, rosterRepository, logger: null });

  assert.equal(result.registered, true);
  assert.deepEqual(rosterRepository.store.u1, {
    userId: 'u1', username: 'alice', displayName: 'Alice', kind: 'member', roleTitle: 'Unregistered', profile: {},
  });
});

test('registration happens even when no Unregistered role exists yet', async () => {
  const rosterRepository = fakeRoster();
  const result = await handleMemberJoined({ member: fakeMember(), roles: [], rosterRepository, logger: null });

  assert.equal(result.assignedRoleId, null);
  assert.equal(result.registered, true);
  assert.equal(rosterRepository.store.u1.kind, 'member');
});

test('rejoin preserves an existing roster profile', async () => {
  const rosterRepository = fakeRoster({
    u1: { userId: 'u1', username: 'alice', displayName: 'Old Name', kind: 'member', profile: { timezone: 'EST' } },
  });
  const result = await handleMemberJoined({
    member: fakeMember({ displayName: 'New Name' }),
    roles: ROLES,
    rosterRepository,
    logger: null,
  });

  assert.equal(result.registered, true);
  assert.deepEqual(rosterRepository.store.u1.profile, { timezone: 'EST' });
  assert.equal(rosterRepository.store.u1.displayName, 'New Name');
});

test('a joining Team Leader registers with leader kind', async () => {
  const rosterRepository = fakeRoster();
  const member = fakeMember({ roleNames: ['Team Leader'] });
  const result = await handleMemberJoined({ member, roles: ROLES, rosterRepository, logger: null });

  assert.equal(result.assignedRoleId, null);
  assert.equal(rosterRepository.store.u1.kind, 'leader');
  assert.equal(rosterRepository.store.u1.roleTitle, 'Team Leader');
});

test('bot joiners are ignored entirely (no role, no registration)', async () => {
  const rosterRepository = fakeRoster();
  const botMember = fakeMember();
  botMember.bot = true;
  const result = await handleMemberJoined({ member: botMember, roles: ROLES, rosterRepository, logger: null });

  assert.equal(result.assignedRoleId, null);
  assert.equal(result.registered, false);
  assert.deepEqual(botMember.added, []);
  assert.deepEqual(rosterRepository.store, {});
});

test('guild member add adapter assigns the role through discord.js roles', async () => {
  const added = [];
  const cache = new Map([
    ['r-unreg', { id: 'r-unreg', name: 'Unregistered' }],
    ['r-member', { id: 'r-member', name: 'Team Member' }],
  ]);
  const guild = {
    id: 'g1',
    name: 'Haven',
    roles: {
      cache,
      async fetch(id) { return cache.get(String(id)) ?? null; },
    },
  };
  const member = {
    id: 'u9',
    displayName: 'Kai',
    user: { username: 'kai', globalName: 'Kai' },
    guild,
    roles: {
      cache: new Map(),
      async add(role) { added.push(String(role.id)); },
    },
  };

  const rosterRepository = fakeRoster();
  const handler = createGuildMemberAddHandler({ logger: null, rosterRepository });
  const result = await handler(member);

  assert.equal(result.assignedRoleId, 'r-unreg');
  assert.deepEqual(added, ['r-unreg']);
  assert.equal(result.registered, true);
  assert.equal(rosterRepository.store.u9.username, 'kai');
  assert.equal(rosterRepository.store.u9.displayName, 'Kai');
  assert.equal(rosterRepository.store.u9.kind, 'member');
});

test('registerClientEvents registers a guildMemberAdd listener', () => {
  const listeners = {};
  const fakeClient = { on(name, fn) { listeners[name] = fn; } };
  registerClientEvents(fakeClient, {
    router: { handle: async () => {} },
    logger: null,
    container: {},
  });
  assert.equal(typeof listeners.guildMemberAdd, 'function');
  assert.equal(typeof listeners.guildMemberRemove, 'function');
});
