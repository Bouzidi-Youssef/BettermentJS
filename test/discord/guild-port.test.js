import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGuildPort } from '../../src/features/teams/infrastructure/guild-port.js';

function fakeGuild() {
  const role1 = { id: 'r1', name: 'Team 1', members: new Map([['u1', { id: 'u1', username: 'a', displayName: 'A', user: { username: 'a', bot: false }, roles: [{ name: 'Team Leader' }] }]]) };
  const role2 = { id: 'r2', name: 'Team 2', members: new Map() };
  const everyoneOw = { deny: { has: (p) => p === 'ViewChannel' } };
  const roleOw = { allow: { has: (p) => p === 'ViewChannel' } };
  const channel = {
    id: 'c1', name: 'team-one', type: 0,
    permissionOverwrites: { cache: new Map([['g1', everyoneOw], ['r1', roleOw]]) },
  };
  return {
    id: 'g1',
    roles: { cache: new Map([[role1.id, role1], [role2.id, role2], ['g1', { id: 'g1', name: '@everyone' }]]) },
    channels: { cache: new Map([['c1', channel]]) },
    members: { cache: new Map([['u1', role1.members.get('u1')]]) },
  };
}

test('guild port lists team roles, finds private channel and role members', async () => {
  const port = createGuildPort(fakeGuild());
  assert.deepEqual((await port.listTeamRoles()).map((r) => r.name), ['Team 1', 'Team 2']);
  const channel = await port.findPrivateTeamChannel({ roleId: 'r1' });
  assert.equal(channel.id, 'c1');
  assert.equal(await port.findPrivateTeamChannel({ roleId: 'r2' }), null);
  const members = await port.listRoleMembers({ roleId: 'r1' });
  assert.equal(members[0].userId, 'u1');
  assert.equal(members[0].roleTitle, 'Team Leader');
});
