import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRosterComponentHandler } from '../../src/features/roster/discord/components.js';
import { createMarathonHandlers } from '../../src/features/marathon/discord/components.js';
import { payloadText } from '../support/payload.js';

function makeInteraction({ customId, member, guildId = 'g1' }) {
  const replies = [];
  return {
    custom_id: customId,
    guildId,
    member,
    response: { sendMessage: async (payload) => { replies.push(payload); } },
    replies,
  };
}

test('roster removal approve/deny is moderator-gated and resolves request', async () => {
  const requests = [{ guildId: 'g1', requestId: 'req1', teamId: 't1', userId: 'u2', status: 'pending' }];
  const team = { guildId: 'g1', teamId: 't1', teamNumber: 1, members: { u2: { userId: 'u2', roleTitle: 'Team Member' } } };
  const container = {
    env: { discord: { moderatorRoleNames: ['Mod'] } },
    repositories: {
      removals: {
        async findById(g, id) { return requests.find((r) => r.requestId === id) ?? null; },
        async resolve(g, id, update) { const r = requests.find((x) => x.requestId === id); if (r) Object.assign(r, update); return { matchedCount: r ? 1 : 0 }; },
      },
      teams: {
        async findById(g, id) { return team.teamId === id ? team : null; },
        async updateMembers() { return { matchedCount: 1 }; },
      },
      roster: { async removeMember() { return true; } },
    },
  };
  const handler = createRosterComponentHandler(container);

  const denied = makeInteraction({ customId: 'roster:removal:req1:approve', member: { roles: [{ name: 'User' }] } });
  await handler(denied, { customId: denied.custom_id });
  assert.equal(denied.replies[0].content, '❌ You need moderator privileges.');

  const ok = makeInteraction({ customId: 'roster:removal:req1:approve', member: { id: 'mod1', roles: [{ name: 'Mod' }] } });
  await handler(ok, { customId: ok.custom_id });
  assert.match(ok.replies[0].content, /Successfully removed/);
  assert.equal(team.members.u2, undefined);
});

test('marathon panel start/end handlers call marathon use cases', async () => {
  const teams = [{ teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { u1: { userId: 'u1', roleTitle: 'Team Leader' } } }];
  const container = {
    env: { discord: { moderatorRoleNames: ['Mod'] } },
    repositories: {
      settings: {
        marathon: { active: false },
        async getMarathon() { return this.marathon; },
        async setMarathon(g, state) { this.marathon = { ...this.marathon, ...state }; },
      },
      teams: {
        async find() { return teams; },
        async setDiscordRefs() { return { matchedCount: 1 }; },
      },
    },
  };
  const handler = createMarathonHandlers(container).handleComponent;
  const provisioner = {
    async ensureTeamRole({ name }) { return { id: 'r1', name }; },
    async ensurePrivateTeamChannel({ channelName }) { return { id: 'c1', name: channelName }; },
    async assignMemberRole() {},
    async stripMemberRoles() {},
    async deleteChannel({ channelName }) { return { id: 'c1', name: channelName }; },
    async deleteRole({ roleName }) { return { id: 'r1', name: roleName }; },
  };

  const start = makeInteraction({ customId: 'marathon:panel:start', member: { roles: [{ name: 'Mod' }] } });
  start.provisioner = provisioner;
  await handler(start, { customId: start.custom_id });
  assert.match(start.replies[0].content, /Marathon started/);

  // No winner role configured: End asks for confirmation first.
  const end = makeInteraction({ customId: 'marathon:panel:end', member: { roles: [{ name: 'Mod' }] } });
  end.provisioner = provisioner;
  await handler(end, { customId: end.custom_id });
  assert.match(payloadText(end.replies[0]), /End \*\*Marathon\*\* now/);

  const confirm = makeInteraction({ customId: 'marathon:end_confirm:none', member: { roles: [{ name: 'Mod' }] } });
  confirm.provisioner = provisioner;
  await handler(confirm, { customId: confirm.custom_id });
  assert.match(confirm.replies[0].content, /Marathon ended/);
});
