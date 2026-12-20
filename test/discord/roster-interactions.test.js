import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRosterHandlers } from '../../src/features/roster/discord/components.js';
import { childComponents, containerJson, descendantComponents, payloadText } from '../support/payload.js';

function makeContext() {
  const state = {
    teams: [{ guildId: 'g1', teamId: 't1', teamNumber: 1, channelName: 'team-one', members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u2: { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' },
    } }],
    requests: [],
    sentToChannel: [],
  };
  const teamRepository = {
    async find(gid) { return state.teams.filter((t) => t.guildId === gid); },
    async findByTeamId(gid, id) { return state.teams.find((t) => t.teamId === id) ?? null; },
    async findById(gid, id) { void gid; return state.teams.find((t) => t.teamId === id) ?? null; },
    async findByNumber(gid, n) { return state.teams.find((t) => t.teamNumber === n) ?? null; },
    async findByMember(gid, userId) { return state.teams.find((t) => t.guildId === gid && t.members && userId in t.members) ?? null; },
    async insert(doc) {
      state.teams.push({ guildId: doc.guildId, teamId: doc.teamId, teamNumber: doc.teamNumber, channelName: doc.channelName, members: doc.members });
      return { insertedCount: 1, acknowledged: true };
    },
    async updateMembers(gid, id, members) { const t = state.teams.find((x) => x.teamId === id); if (t) t.members = members; return { matchedCount: 1 }; },
    async setOwner(gid, id, ownerUserId) { const t = state.teams.find((x) => x.teamId === id); if (t) t.ownerUserId = String(ownerUserId); return { matchedCount: 1 }; },
    async setTeamNumber(gid, id, n) { const t = state.teams.find((x) => x.teamId === id); if (t) t.teamNumber = n; return { matchedCount: 1 }; },
    async delete(gid, id) {
      const index = state.teams.findIndex((t) => t.teamId === id);
      if (index >= 0) state.teams.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0, acknowledged: true };
    },
  };
  const removalRepository = {
    async create(r) { state.requests.push(r); return { insertedCount: 1 }; },
    async findById(gid, id) { return state.requests.find((r) => r.requestId === id) ?? null; },
    async resolve(gid, id, update) { const r = state.requests.find((x) => x.requestId === id); if (!r || r.status !== 'pending') return { matchedCount: 0 }; Object.assign(r, update); return { matchedCount: 1 }; },
  };
  const settingsRepository = {
    async getMarathon() { return { active: false }; },
    async getChannel(gid, key) { void gid; return key === 'leadersChat' ? 'leaders-chat' : 'removal-channel'; },
    async getPanel(gid, key) { void gid; return key === 'teams' ? { channelId: 'panel-channel', messageId: 'panel-msg' } : null; },
  };
  const container = {
    env: { runtime: { moderatorRoles: ['Mod'] } },
    repositories: { teams: teamRepository, settings: settingsRepository, removals: removalRepository, roster: { async removeMember() { return true; } } },
  };
  return { container, state };
}

function interaction({ customId, values, userId = 'u1', fields, memberRoles } = {}) {
  const replies = [];
  const modals = [];
  const updates = [];
  return {
    customId, custom_id: customId, guildId: 'g1',
    user: { id: userId, username: 'alice', displayName: 'Alice' },
    member: { id: userId, displayName: 'Alice', roles: memberRoles || [{ name: 'Team Leader' }] },
    values,
    fields: fields ? { getTextInputValue: (id) => fields[id] } : undefined,
    reply: async (p) => { replies.push(p); },
    followUp: async (p) => { replies.push(p); },
    update: async (p) => { updates.push(p); },
    async deferReply() { this.deferred = true; },
    showModal: async (m) => { modals.push(m); },
    guild: {
      channels: {
        cache: new Map([
          ['removal-channel', { id: 'removal-channel', send: async (payload) => { payloads.push(payload); return { id: 'req-msg' }; } }],
          ['leaders-chat', { id: 'leaders-chat', send: async (payload) => { payloads.push(payload); return { id: 'notice-msg' }; } }],
        ]),
      },
    },
    replies, modals, updates,
  };
}
const payloads = [];

test('leader views own team roster with neutral buttons', async () => {
  const { container } = makeContext();
  const handlers = createRosterHandlers(container);
  const tap = interaction({ customId: 'roster:panel:view_team', userId: 'u1' });
  await handlers.handleComponent(tap, { customId: 'roster:panel:view_team' });
  assert.match(payloadText(tap.replies[0]), /TEAM ROSTER/);
  const buttons = componentJson(tap.replies[0]).filter((c) => c.type === 2).map((c) => [c.custom_id, c.label]);
  assert.deepEqual(buttons, [
    ['roster:team:t1:remove_member', 'Remove Member'],
    ['roster:team:t1:promote_member', 'Promote to Leader'],
    ['roster:team:t1:rename_channel', 'Rename Channel'],
  ]);
  // With Promote present (leader spot open), Rename Channel is alone in
  // the second row; Remove + Promote share the first.
  const rows = actionRows(tap.replies[0]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].components.map((c) => c.custom_id), ['roster:team:t1:remove_member', 'roster:team:t1:promote_member']);
  assert.deepEqual(rows[1].components.map((c) => c.custom_id), ['roster:team:t1:rename_channel']);

  const stranger = interaction({ customId: 'roster:panel:view_team', userId: 'u9' });
  await handlers.handleComponent(stranger, { customId: 'roster:panel:view_team' });
  assert.equal(stranger.replies[0].content, '❌ You are not a leader of any team.');
});

test('Promote to Leader button is hidden at the leader cap and shown when settings raise it', async () => {
  const { container, state } = makeContext();
  state.teams.length = 0;
  state.teams.push({
    guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'duo-crew', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u2: { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' },
    },
  });
  const handlers = createRosterHandlers(container);

  // Default cap is 2 leaders and this team already has 2: no Promote button.
  const atCap = interaction({ customId: 'roster:panel:view_team', userId: 'u1' });
  await handlers.handleComponent(atCap, { customId: 'roster:panel:view_team' });
  const atCapButtons = componentJson(atCap.replies[0]).filter((c) => c.type === 2).map((c) => c.label);
  assert.deepEqual(atCapButtons, ['Remove Member', 'Rename Channel']);
  // Without Promote, Rename Channel is back in the single first row.
  const atCapRows = actionRows(atCap.replies[0]);
  assert.equal(atCapRows.length, 1);
  assert.deepEqual(atCapRows[0].components.map((c) => c.custom_id), ['roster:team:t2:remove_member', 'roster:team:t2:rename_channel']);

  // Raising the configured cap to 5 opens a leader spot: button appears.
  container.repositories.settings.getTeamLimits = async () => ({ maxLeadersPerTeam: 5 });
  const withSpot = interaction({ customId: 'roster:panel:view_team', userId: 'u7' });
  await handlers.handleComponent(withSpot, { customId: 'roster:panel:view_team' });
  const withSpotButtons = componentJson(withSpot.replies[0]).filter((c) => c.type === 2).map((c) => c.label);
  assert.ok(withSpotButtons.includes('Promote to Leader'), 'co-leader also sees the button when a spot is open');
  const withSpotRows = actionRows(withSpot.replies[0]);
  assert.equal(withSpotRows.length, 2);
  assert.deepEqual(withSpotRows[1].components.map((c) => c.custom_id), ['roster:team:t2:rename_channel'], 'Rename Channel moves to the second row when Promote appears');
});

test('promote flow: co-leader selects a member and promotes them to leader', async () => {
  const { container, state } = makeContext();
  state.teams.length = 0;
  state.teams.push({
    guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'duo-crew', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u2: { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' },
    },
  });
  container.repositories.settings.getTeamLimits = async () => ({ maxLeadersPerTeam: 5 });
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:team:t2:promote_member', userId: 'u7' });
  await handlers.handleComponent(tap, { customId: 'roster:team:t2:promote_member' });
  const select = componentJson(tap.replies[0]).find((c) => c.type === 3);
  assert.ok(select, 'promote select should render');
  assert.equal(select.custom_id, 'roster:promote:select_member:t2');
  assert.deepEqual(select.options.map((o) => o.value), ['u2'], 'only regular members are promotable');

  const pick = interaction({ customId: 'roster:promote:select_member:t2', userId: 'u7', values: ['u2'] });
  await handlers.handleComponent(pick, { customId: 'roster:promote:select_member:t2' });
  assert.equal(pick.updates.length, 1);
  const confirmButton = componentJson(pick.updates[0]).find((c) => c.type === 2);
  assert.equal(confirmButton.custom_id, 'roster:promote:confirm:t2:u2');
  assert.equal(confirmButton.label, 'Promote to Leader');

  const provisioner = fakeProvisioner();
  const confirm = interaction({ customId: 'roster:promote:confirm:t2:u2', userId: 'u7' });
  confirm.provisioner = provisioner;
  await handlers.handleComponent(confirm, { customId: 'roster:promote:confirm:t2:u2' });

  const team = state.teams.find((t) => t.teamId === 't2');
  assert.equal(team.members.u2.roleTitle, 'Team Leader', 'member promoted');
  assert.equal(team.ownerUserId, 'u1', 'ownership unchanged');
  assert.ok(provisioner.calls.some(([kind, args]) => kind === 'assign' && args.userId === 'u2' && args.roleName === 'Team Leader'));
  assert.equal(confirm.replies[0].content, '✅ **Bob** promoted to **Team Leader**.');
});

test('promote at the cap is rejected even from a stale panel', async () => {
  const { container, state } = makeContext();
  state.teams.length = 0;
  state.teams.push({
    guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'duo-crew', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u2: { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' },
    },
  });
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:team:t2:promote_member', userId: 'u1' });
  await handlers.handleComponent(tap, { customId: 'roster:team:t2:promote_member' });

  assert.match(payloadText(tap.replies[0]).replace(/\s+/g, ' '), /already has 2 leaders/);
  assert.equal(componentJson(tap.replies[0]).some((c) => c.type === 3), false, 'no select offered at cap');
  assert.equal(state.teams[0].members.u2.roleTitle, 'Team Member');
});

test('remove member flow: select -> confirm -> reason modal -> durable request posted to channel', async () => {
  payloads.length = 0;
  const { container, state } = makeContext();
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:team:t1:remove_member', userId: 'u1' });
  await handlers.handleComponent(tap, { customId: 'roster:team:t1:remove_member' });
  const select = componentJson(tap.replies[0]).find((c) => c.type === 3);
  assert.equal(select.custom_id, 'roster:removal:select_member:t1');
  assert.deepEqual(select.options.map((o) => o.value), ['u2']);

  const pick = interaction({ customId: 'roster:removal:select_member:t1', userId: 'u1', values: ['u2'] });
  await handlers.handleComponent(pick, { customId: 'roster:removal:select_member:t1' });
  // Picking a member edits the same message in place (button appears beside
  // the select) instead of spawning a second message.
  assert.equal(pick.replies.length, 0);
  assert.equal(pick.updates.length, 1);
  const confirmButtons = componentJson(pick.updates[0]).filter((c) => c.type === 2).map((c) => c.custom_id);
  assert.ok(confirmButtons.includes('roster:removal:confirm:t1:u2'));

  const confirm = interaction({ customId: 'roster:removal:confirm:t1:u2', userId: 'u1' });
  await handlers.handleComponent(confirm, { customId: 'roster:removal:confirm:t1:u2' });
  assert.equal(confirm.modals[0].data.custom_id, 'roster:modal:removal_reason:t1:u2');

  const submit = interaction({ customId: 'roster:modal:removal_reason:t1:u2', userId: 'u1', fields: { reason: 'Inactive for weeks' } });
  await handlers.handleModal(submit, { customId: 'roster:modal:removal_reason:t1:u2' });
  assert.equal(state.requests.length, 1);
  assert.equal(state.requests[0].status, 'pending');
  assert.equal(state.requests[0].channelId, 'removal-channel');
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].flags, undefined, 'removal request stays a classic embed');
  assert.equal(containerJson(payloads[0]), null);
  assert.equal(payloads[0].embeds.length, 1);
  assert.equal(payloads[0].components.length, 1, 'Approve/Deny row below the embed');
  assert.match(payloadText(payloads[0]), /## Member Removal Request/);
  const submitText = payloadText(submit.replies[0]).replace(/\s+/g, ' ');
  assert.match(submitText, /request to remove Bob was submitted/);
  assert.match(submitText, /moderator review/);
});

test('rename channel modal validates and renames', async () => {
  const { container, state } = makeContext();
  const handlers = createRosterHandlers(container);
  const same = interaction({ customId: 'roster:modal:rename_channel:t1', userId: 'u1', fields: { new_name: 'team-one' } });
  await handlers.handleModal(same, { customId: 'roster:modal:rename_channel:t1' });
  assert.equal(same.replies[0].content, '❌ New channel name is the same as the current name.');

  container.repositories.teams.setChannelName = async (gid, id, name) => { state.teams[0].channelName = name; return { matchedCount: 1 }; };
  const submit = interaction({ customId: 'roster:modal:rename_channel:t1', userId: 'u1', fields: { new_name: 'New Crew HQ' } });
  await handlers.handleModal(submit, { customId: 'roster:modal:rename_channel:t1' });
  assert.equal(state.teams[0].channelName, 'new-crew-hq');
  assert.match(submit.replies[0].content, /Channel renamed to: `new-crew-hq`/);
});

test('create team button: already-leading and non-leader get different messages, eligible leader gets the modal', async () => {
  const { container } = makeContext();
  const handlers = createRosterHandlers(container);

  // u1 already leads Team 1.
  const existing = interaction({ customId: 'roster:panel:create_team', userId: 'u1' });
  await handlers.handleComponent(existing, { customId: 'roster:panel:create_team' });
  assert.match(existing.replies[0].content, /already lead \*\*Team 1\*\*/);
  assert.equal(existing.modals.length, 0);

  // u9 is not a team leader.
  const stranger = interaction({ customId: 'roster:panel:create_team', userId: 'u9', memberRoles: [{ name: 'Team Member' }] });
  await handlers.handleComponent(stranger, { customId: 'roster:panel:create_team' });
  assert.equal(stranger.replies[0].content, '❌ Only team leaders can create a team.');
  assert.equal(stranger.modals.length, 0);

  // u3 is a Team Leader without a team yet -> modal with just the channel name.
  const eligible = interaction({ customId: 'roster:panel:create_team', userId: 'u3' });
  await handlers.handleComponent(eligible, { customId: 'roster:panel:create_team' });
  assert.equal(eligible.modals.length, 1);
  assert.equal(eligible.modals[0].data.custom_id, 'roster:modal:create_team');
  const modalJson = eligible.modals[0].toJSON();
  assert.equal(modalJson.components.length, 1);
  const nameInput = modalJson.components[0].components[0];
  assert.equal(nameInput.custom_id, 'channel_name');
  assert.equal(nameInput.required, true);
});

test('create team modal assigns the next team number automatically and includes the leader', async () => {
  const { container, state } = makeContext();
  const handlers = createRosterHandlers(container);

  const submit = interaction({ customId: 'roster:modal:create_team', userId: 'u3', fields: { channel_name: 'Night Owls' } });
  submit.memberLookup = async (userId) => ({ userId, username: 'carol', displayName: 'Carol', bot: false, roleTitle: 'Team Leader' });
  await handlers.handleModal(submit, { customId: 'roster:modal:create_team' });

  assert.equal(state.teams.length, 2);
  const created = state.teams.find((t) => t.teamNumber === 2);
  assert.ok(created);
  assert.equal(created.channelName, 'night-owls');
  assert.equal(created.members.u3.roleTitle, 'Team Leader');
  assert.match(submit.replies[0].content, /\*\*Team 2\*\* \(`#night-owls`\) created/);
});

test('create team modal re-checks leadership on submit', async () => {
  const { container, state } = makeContext();
  const handlers = createRosterHandlers(container);

  // u1 already leads Team 1 — even with the modal open, submit is refused.
  const submit = interaction({ customId: 'roster:modal:create_team', userId: 'u1', fields: { channel_name: 'second-team' } });
  submit.memberLookup = async (userId) => ({ userId, username: 'alice', displayName: 'Alice', bot: false, roleTitle: 'Team Leader' });
  await handlers.handleModal(submit, { customId: 'roster:modal:create_team' });

  assert.equal(state.teams.length, 1);
  assert.match(submit.replies[0].content, /already lead \*\*Team 1\*\*/);
});

function fakeProvisioner() {
  return {
    calls: [],
    async stripMemberRoles(args) { this.calls.push(['strip', args]); },
    async assignMemberRole(args) { this.calls.push(['assign', args]); },
    async deleteChannel() { this.calls.push(['deleteChannel']); return null; },
    async deleteRole() { this.calls.push(['deleteRole']); return null; },
    async renameRole(args) { this.calls.push(['renameRole', args]); return { name: args.newName }; },
  };
}

function fakePanelClient(edits) {
  return {
    channels: {
      async fetch(id) {
        return {
          id,
          messages: {
            async fetch(messageId) {
              return { id: messageId, async edit(payload) { edits.push(payload); } };
            },
          },
        };
      },
    },
  };
}

function componentJson(payload) {
  return descendantComponents(payload);
}
const actionRows = (payload) => childComponents(payload).filter((c) => c.type === 1);

test('forsake button: non-leader is refused', async () => {
  const { container } = makeContext();
  const handlers = createRosterHandlers(container);
  const tap = interaction({ customId: 'roster:panel:forsake_team', userId: 'u9' });
  await handlers.handleComponent(tap, { customId: 'roster:panel:forsake_team' });
  assert.equal(tap.replies[0].content, '❌ You are not a leader of any team.');
});

test('forsake flow with a regular member: select gates confirm, confirm promotes the successor', async () => {
  const { container, state } = makeContext();
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:panel:forsake_team', userId: 'u1' });
  await handlers.handleComponent(tap, { customId: 'roster:panel:forsake_team' });
  const first = tap.replies[0];
  assert.match(payloadText(first), /LEAVE TEAM/);
  assert.match(payloadText(first).replace(/\s+/g, ' '), /Choose a successor/);
  const initial = componentJson(first);
  const select = initial.find((c) => c.type === 3);
  assert.ok(select, 'successor select should render');
  assert.deepEqual(select.options.map((o) => o.value), ['u2']);
  const confirmInitial = initial.find((c) => c.custom_id?.startsWith('roster:forsake:confirm:'));
  assert.equal(confirmInitial.disabled, true);
  assert.ok(initial.some((c) => c.custom_id === 'roster:forsake:disassemble:t1'));

  const pick = interaction({ customId: 'roster:forsake:select_member:t1', userId: 'u1', values: ['u2'] });
  await handlers.handleComponent(pick, { customId: 'roster:forsake:select_member:t1' });
  // Successor pick re-renders the confirmation in the same message.
  assert.equal(pick.replies.length, 0);
  assert.equal(pick.updates.length, 1);
  const afterPick = componentJson(pick.updates[0]);
  const confirmEnabled = afterPick.find((c) => c.custom_id === 'roster:forsake:confirm:t1:u2');
  assert.ok(confirmEnabled);
  assert.notEqual(confirmEnabled.disabled, true);

  const provisioner = fakeProvisioner();
  const panelEdits = [];
  const confirm = interaction({ customId: 'roster:forsake:confirm:t1:u2', userId: 'u1' });
  confirm.provisioner = provisioner;
  confirm.client = fakePanelClient(panelEdits);
  await handlers.handleComponent(confirm, { customId: 'roster:forsake:confirm:t1:u2' });

  const team = state.teams.find((t) => t.teamId === 't1');
  assert.equal(team.members.u1, undefined);
  assert.equal(team.members.u2.roleTitle, 'Team Leader');
  assert.ok(provisioner.calls.some(([kind, args]) => kind === 'strip' && args.userIds[0] === 'u1' && args.roleNames.includes('Team Leader')));
  assert.ok(provisioner.calls.some(([kind, args]) => kind === 'assign' && args.userId === 'u2' && args.roleName === 'Team Leader'));
  assert.match(confirm.replies[0].content, /You have left \*\*Team 1\*\*/);
  assert.match(confirm.replies[0].content, /Bob.*now the team leader|is now the team leader/);
  // Stored admin panel refreshed with the post-forsake member count (u2 only).
  assert.equal(panelEdits.length, 1);
  assert.match(JSON.stringify(panelEdits[0].components[0].toJSON()), /`Team 1`.*`1\/12 members`/);
});

test('forsake with a second leader: co-leader is pre-selected in the selector and succeeds by default', async () => {
  const { container, state } = makeContext();
  state.teams.length = 0;
  state.teams.push({
    guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'duo-crew',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u8: { userId: 'u8', username: 'erin', displayName: 'Erin', roleTitle: 'Team Member' },
    },
  });
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:panel:forsake_team', userId: 'u1' });
  await handlers.handleComponent(tap, { customId: 'roster:panel:forsake_team' });
  assert.match(payloadText(tap.replies[0]).replace(/\s+/g, ' '), /co-leader, Dave, will become the team leader/);
  const comps = componentJson(tap.replies[0]);
  const select = comps.find((c) => c.type === 3);
  assert.ok(select, 'successor select should render even with a co-leader');
  assert.deepEqual(select.options.map((o) => o.value), ['u7', 'u8']);
  assert.deepEqual(select.options.map((o) => o.default === true), [true, false], 'co-leader comes pre-selected');
  const confirmDefault = comps.find((c) => c.custom_id?.startsWith('roster:forsake:confirm:'));
  assert.equal(confirmDefault.custom_id, 'roster:forsake:confirm:t2:u7');
  assert.notEqual(confirmDefault.disabled, true, 'confirm starts enabled for the pre-selected co-leader');

  const provisioner = fakeProvisioner();
  const confirm = interaction({ customId: 'roster:forsake:confirm:t2:u7', userId: 'u1' });
  confirm.provisioner = provisioner;
  await handlers.handleComponent(confirm, { customId: 'roster:forsake:confirm:t2:u7' });

  const team = state.teams.find((t) => t.teamId === 't2');
  assert.equal(team.members.u1, undefined);
  assert.equal(team.members.u7.roleTitle, 'Team Leader');
  assert.equal(team.ownerUserId, 'u7', 'successor becomes the new owner');
  assert.deepEqual(
    provisioner.calls.filter(([kind]) => kind === 'assign').map(([, args]) => args),
    [{ userId: 'u1', roleName: 'Unregistered' }],
    'only assignment is the forsaking leader stepping down to Unregistered',
  );
  assert.match(confirm.replies[0].content, /Dave.*now the team leader|is now the team leader/);
});

test('forsake with multiple co-leaders: leader can pick a regular member or another co-leader to succeed instead', async () => {
  const { container, state } = makeContext();
  state.teams.length = 0;
  state.teams.push({
    guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'duo-crew',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u8: { userId: 'u8', username: 'erin', displayName: 'Erin', roleTitle: 'Team Member' },
      u9: { userId: 'u9', username: 'frank', displayName: 'Frank', roleTitle: 'Team Leader' },
    },
  });
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:panel:forsake_team', userId: 'u1' });
  await handlers.handleComponent(tap, { customId: 'roster:panel:forsake_team' });
  assert.match(payloadText(tap.replies[0]).replace(/\s+/g, ' '), /co-leader, Dave, will become the team leader/);
  const initialSelect = componentJson(tap.replies[0]).find((c) => c.type === 3);
  assert.deepEqual(initialSelect.options.map((o) => o.value), ['u7', 'u8', 'u9'], 'co-leaders and regular members are all selectable');
  assert.deepEqual(initialSelect.options.map((o) => o.default === true), [true, false, false], 'first co-leader comes pre-selected');

  // Pick the regular member instead of the pre-selected co-leader.
  const pickMember = interaction({ customId: 'roster:forsake:select_member:t2', userId: 'u1', values: ['u8'] });
  await handlers.handleComponent(pickMember, { customId: 'roster:forsake:select_member:t2' });
  assert.equal(pickMember.updates.length, 1);
  assert.match(payloadText(pickMember.updates[0]).replace(/\s+/g, ' '), /Erin will become the new team leader/);
  const afterMemberPick = componentJson(pickMember.updates[0]);
  assert.deepEqual(afterMemberPick.find((c) => c.type === 3).options.map((o) => o.default === true), [false, true, false]);
  assert.ok(afterMemberPick.some((c) => c.custom_id === 'roster:forsake:confirm:t2:u8'));
  assert.ok(afterMemberPick.some((c) => !c.disabled && c.custom_id === 'roster:forsake:step_down:t2:u8'));

  // Picking the other co-leader works too, and narrates that pick.
  const pickCoLeader = interaction({ customId: 'roster:forsake:select_member:t2', userId: 'u1', values: ['u9'] });
  await handlers.handleComponent(pickCoLeader, { customId: 'roster:forsake:select_member:t2' });
  assert.match(payloadText(pickCoLeader.updates[0]).replace(/\s+/g, ' '), /Frank will become the new team leader/);
  assert.ok(componentJson(pickCoLeader.updates[0]).some((c) => c.custom_id === 'roster:forsake:confirm:t2:u9'));

  // Confirming with the regular member promotes her; both co-leaders stay leaders.
  const provisioner = fakeProvisioner();
  const confirm = interaction({ customId: 'roster:forsake:confirm:t2:u8', userId: 'u1' });
  confirm.provisioner = provisioner;
  await handlers.handleComponent(confirm, { customId: 'roster:forsake:confirm:t2:u8' });

  const team = state.teams.find((t) => t.teamId === 't2');
  assert.equal(team.members.u1, undefined);
  assert.equal(team.members.u8.roleTitle, 'Team Leader', 'picked regular member is promoted');
  assert.equal(team.members.u7.roleTitle, 'Team Leader', 'passed-over co-leader keeps their standing');
  assert.equal(team.members.u9.roleTitle, 'Team Leader');
  assert.ok(provisioner.calls.some(([kind, args]) => kind === 'assign' && args.userId === 'u8' && args.roleName === 'Team Leader'));
  assert.match(confirm.replies[0].content, /Erin.*now the team leader|is now the team leader/);
});

test('forsake panel for a co-leader: selector and confirm/step-down, but no Disband and ownership stays', async () => {
  const { container, state } = makeContext();
  state.teams.length = 0;
  state.teams.push({
    guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'duo-crew', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u8: { userId: 'u8', username: 'erin', displayName: 'Erin', roleTitle: 'Team Member' },
    },
  });
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:panel:forsake_team', userId: 'u7' });
  await handlers.handleComponent(tap, { customId: 'roster:panel:forsake_team' });
  assert.match(payloadText(tap.replies[0]).replace(/\s+/g, ' '), /leave the selector empty to leave or step down without a successor/);
  const comps = componentJson(tap.replies[0]);
  assert.equal(comps.some((c) => c.custom_id === 'roster:forsake:disassemble:t2'), false, 'no disband button for a co-leader');
  const select = comps.find((c) => c.type === 3);
  assert.deepEqual(select.options.map((o) => o.value), ['u1', 'u8']);
  assert.deepEqual(select.options.map((o) => o.default === true), [false, false], 'nothing pre-selected: empty selector means no successor');
  assert.ok(comps.some((c) => c.custom_id === 'roster:forsake:confirm:t2:none' && !c.disabled), 'confirm leave enabled with no successor');
  assert.ok(comps.some((c) => c.custom_id === 'roster:forsake:step_down:t2:none' && !c.disabled), 'step down enabled with no successor');

  const pick = interaction({ customId: 'roster:forsake:select_member:t2', userId: 'u7', values: ['u8'] });
  await handlers.handleComponent(pick, { customId: 'roster:forsake:select_member:t2' });
  assert.match(payloadText(pick.updates[0]).replace(/\s+/g, ' '), /Erin will take your place as leader/);
  assert.ok(componentJson(pick.updates[0]).some((c) => c.custom_id === 'roster:forsake:confirm:t2:u8'));
  assert.equal(componentJson(pick.updates[0]).some((c) => c.custom_id?.includes('disassemble')), false);

  const provisioner = fakeProvisioner();
  const confirm = interaction({ customId: 'roster:forsake:confirm:t2:u8', userId: 'u7' });
  confirm.provisioner = provisioner;
  await handlers.handleComponent(confirm, { customId: 'roster:forsake:confirm:t2:u8' });

  const team = state.teams.find((t) => t.teamId === 't2');
  assert.equal(team.members.u7, undefined, 'co-leader left');
  assert.equal(team.members.u8.roleTitle, 'Team Leader', 'replacement promoted');
  assert.equal(team.members.u1.roleTitle, 'Team Leader', 'owner untouched');
  assert.equal(team.ownerUserId, 'u1', 'ownership does not transfer when a co-leader leaves');
});

test('a co-leader confirming leave with an empty selector leaves without a successor', async () => {
  const { container, state } = makeContext();
  state.teams.length = 0;
  state.teams.push({
    guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'duo-crew', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u8: { userId: 'u8', username: 'erin', displayName: 'Erin', roleTitle: 'Team Member' },
    },
  });
  const handlers = createRosterHandlers(container);

  const provisioner = fakeProvisioner();
  const confirm = interaction({ customId: 'roster:forsake:confirm:t2:none', userId: 'u7' });
  confirm.provisioner = provisioner;
  await handlers.handleComponent(confirm, { customId: 'roster:forsake:confirm:t2:none' });

  const team = state.teams.find((t) => t.teamId === 't2');
  assert.equal(team.members.u7, undefined, 'co-leader left');
  assert.equal(team.members.u8.roleTitle, 'Team Member', 'nobody promoted');
  assert.equal(team.members.u1.roleTitle, 'Team Leader', 'owner untouched');
  assert.equal(team.ownerUserId, 'u1');
  assert.equal(confirm.replies[0].content, '✅ You have left **Team 2**.');
  assert.deepEqual(
    provisioner.calls.filter(([kind]) => kind === 'assign').map(([, args]) => args),
    [{ userId: 'u7', roleName: 'Unregistered' }],
    'only the departing co-leader is reassigned',
  );
});

test('a co-leader stepping down with an empty selector promotes nobody', async () => {
  const { container, state } = makeContext();
  state.teams.length = 0;
  state.teams.push({
    guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'duo-crew', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u8: { userId: 'u8', username: 'erin', displayName: 'Erin', roleTitle: 'Team Member' },
    },
  });
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:forsake:step_down:t2:none', userId: 'u7' });
  tap.provisioner = fakeProvisioner();
  await handlers.handleComponent(tap, { customId: 'roster:forsake:step_down:t2:none' });

  const team = state.teams.find((t) => t.teamId === 't2');
  assert.equal(team.members.u7.roleTitle, 'Team Member', 'co-leader demoted in place');
  assert.equal(team.members.u8.roleTitle, 'Team Member', 'nobody promoted');
  assert.equal(team.ownerUserId, 'u1');
  assert.equal(tap.replies[0].content, '✅ You have stepped down to **Team Member** in Team 2.');
});

test('a co-leader trying to disband (stale/forged button) is rejected by the use case', async () => {
  const { container, state } = makeContext();
  state.teams.length = 0;
  state.teams.push({
    guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'duo-crew', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u8: { userId: 'u8', username: 'erin', displayName: 'Erin', roleTitle: 'Team Member' },
    },
  });
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:forsake:disassemble:t2', userId: 'u7' });
  tap.provisioner = fakeProvisioner();
  await handlers.handleComponent(tap, { customId: 'roster:forsake:disassemble:t2' });

  assert.equal(tap.replies[0].content, '❌ Only the team owner can disband the team.');
  assert.deepEqual(Object.keys(state.teams[0].members).sort(), ['u1', 'u7', 'u8'], 'team untouched');
});

test('forsake selector rejects picking yourself or a non-member', async () => {
  const { container, state } = makeContext();
  state.teams.length = 0;
  state.teams.push({
    guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'duo-crew',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
    },
  });
  const handlers = createRosterHandlers(container);

  for (const values of [['u1'], ['u404']]) {
    const pick = interaction({ customId: 'roster:forsake:select_member:t2', userId: 'u1', values });
    await handlers.handleComponent(pick, { customId: 'roster:forsake:select_member:t2' });
    assert.equal(pick.replies[0].content, '❌ Invalid member selected.');
    assert.equal(pick.updates.length, 0);
  }
  assert.ok(state.teams[0].members.u1 && state.teams[0].members.u7, 'team untouched');
});

test('disassemble button deletes the team', async () => {
  const { container, state } = makeContext();
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:forsake:disassemble:t1', userId: 'u1' });
  tap.provisioner = fakeProvisioner();
  await handlers.handleComponent(tap, { customId: 'roster:forsake:disassemble:t1' });

  assert.equal(state.teams.length, 0);
  assert.match(tap.replies[0].content, /disassembled and deleted/);
});

test('disassemble renumbers higher teams down and reports it', async () => {
  const { container, state } = makeContext();
  state.teams.push({
    guildId: 'g1', teamId: 't9', teamNumber: 2, channelName: 'second-crew', roleId: 'r9',
    members: { u5: { userId: 'u5', username: 'fred', displayName: 'Fred', roleTitle: 'Team Leader' } },
  });
  const handlers = createRosterHandlers(container);

  const provisioner = fakeProvisioner();
  const tap = interaction({ customId: 'roster:forsake:disassemble:t1', userId: 'u1' });
  tap.provisioner = provisioner;
  await handlers.handleComponent(tap, { customId: 'roster:forsake:disassemble:t1' });

  assert.equal(state.teams.length, 1);
  assert.equal(state.teams[0].teamId, 't9');
  assert.equal(state.teams[0].teamNumber, 1);
  assert.ok(provisioner.calls.some(([kind, args]) => kind === 'renameRole' && args.roleId === 'r9' && args.newName === 'Team 1'));
  assert.doesNotMatch(tap.replies[0].content, /Renumbered/);
});

test('forsake confirm by a non-leader is refused and changes nothing', async () => {
  const { container, state } = makeContext();
  const handlers = createRosterHandlers(container);
  const tap = interaction({ customId: 'roster:forsake:confirm:t1:u2', userId: 'u9' });
  tap.provisioner = fakeProvisioner();
  await handlers.handleComponent(tap, { customId: 'roster:forsake:confirm:t1:u2' });
  assert.equal(tap.replies[0].content, '❌ You are not a leader of any team.');
  assert.ok(state.teams[0].members.u1);
});

test('approve/deny defer immediately, so pending requests stay actionable indefinitely', async () => {
  const { container, state } = makeContext();
  payloads.length = 0;
  const handlers = createRosterHandlers(container);
  const pending = (requestId) => ({
    guildId: 'g1', requestId, teamId: 't1', userId: 'u2', requestedByUserId: 'u1',
    reason: 'inactive for weeks', status: 'pending', channelId: 'removal-channel',
    messageId: null, createdAt: new Date(), resolvedAt: null, resolvedByUserId: null,
  });
  state.requests.push(pending('req-old'));

  const panelEdits = [];
  const approve = interaction({ customId: 'roster:removal:req-old:approve', userId: 'mod1', memberRoles: [{ name: 'Mod' }] });
  approve.client = fakePanelClient(panelEdits);
  await handlers.handleComponent(approve, { customId: 'roster:removal:req-old:approve' });
  assert.equal(approve.deferred, true);
  assert.equal(state.requests[0].status, 'approved');
  assert.equal(state.teams[0].members.u2, undefined);
  assert.match(approve.replies[0].content, /Successfully removed/);
  // No DM client on the fake: approval falls back to a ping in the audience chamber.
  assert.equal(payloads.length, 1);
  assert.match(payloadText(payloads[0]), /^<@u1>/);
  assert.match(payloadText(payloads[0]), /removal request for/);
  assert.match(payloadText(payloads[0]).replace(/\s+/g,' '), /Bob was approved/);
  // Approval refreshes the stored admin panel with the decremented count.
  assert.equal(panelEdits.length, 1);
  assert.match(JSON.stringify(panelEdits[0].components[0].toJSON()), /`Team 1`.*`1\/12 members`/);

  state.requests.push(pending('req-old-2'));
  const deny = interaction({ customId: 'roster:removal:req-old-2:deny', userId: 'mod1', memberRoles: [{ name: 'Mod' }] });
  deny.client = fakePanelClient(panelEdits);
  await handlers.handleComponent(deny, { customId: 'roster:removal:req-old-2:deny' });
  assert.equal(deny.deferred, true);
  assert.equal(state.requests[1].status, 'denied');
  assert.match(deny.replies[0].content, /Denied removal request/);
  // Denial changes no data, so the panel is not re-edited.
  assert.equal(panelEdits.length, 1);
  // No DM client on the fake: falls back to a ping in the audience chamber.
  assert.equal(payloads.length, 2);
  assert.match(payloadText(payloads[1]), /^<@u1>/);
  assert.match(payloadText(payloads[1]), /removal request for/);
  assert.match(payloadText(payloads[1]).replace(/\s+/g,' '), /was denied/);
});

test('denied notice goes to the requesting leader by DM', async () => {
  const { container, state } = makeContext();
  payloads.length = 0;
  state.requests.push({
    guildId: 'g1', requestId: 'req-dm', teamId: 't1', userId: 'u2', requestedByUserId: 'u1',
    reason: 'inactive', status: 'pending', channelId: 'removal-channel',
    messageId: null, createdAt: new Date(), resolvedAt: null, resolvedByUserId: null,
  });
  const handlers = createRosterHandlers(container);

  const dmSent = [];
  const deny = interaction({ customId: 'roster:removal:req-dm:deny', userId: 'mod1', memberRoles: [{ name: 'Mod' }] });
  deny.client = {
    users: {
      cache: new Map(),
      async fetch(id) {
        return { id: String(id), async send(payload) { dmSent.push(payload); } };
      },
    },
  };
  await handlers.handleComponent(deny, { customId: 'roster:removal:req-dm:deny' });

  assert.equal(state.requests[0].status, 'denied');
  assert.equal(dmSent.length, 1);
  assert.match(payloadText(dmSent[0]), /removal request for/);
  assert.match(payloadText(dmSent[0]).replace(/\s+/g,' '), /Bob was denied/);
  assert.equal(payloads.length, 0);
});

test('approved notice goes to the requesting leader by DM', async () => {
  const { container, state } = makeContext();
  payloads.length = 0;
  state.requests.push({
    guildId: 'g1', requestId: 'req-approved-dm', teamId: 't1', userId: 'u2', requestedByUserId: 'u1',
    reason: 'inactive', status: 'pending', channelId: 'removal-channel',
    messageId: null, createdAt: new Date(), resolvedAt: null, resolvedByUserId: null,
  });
  const handlers = createRosterHandlers(container);

  const dmSent = [];
  const approve = interaction({ customId: 'roster:removal:req-approved-dm:approve', userId: 'mod1', memberRoles: [{ name: 'Mod' }] });
  approve.client = {
    users: {
      cache: new Map(),
      async fetch(id) {
        return { id: String(id), async send(payload) { dmSent.push(payload); } };
      },
    },
  };
  await handlers.handleComponent(approve, { customId: 'roster:removal:req-approved-dm:approve' });

  assert.equal(state.requests[0].status, 'approved');
  assert.equal(dmSent.length, 1);
  assert.match(payloadText(dmSent[0]), /removal request for/);
  assert.match(payloadText(dmSent[0]).replace(/\s+/g,' '), /Bob was approved/);
  assert.equal(payloads.length, 0);
});

test('step down with a second leader demotes the caller in place', async () => {
  const { container, state } = makeContext();
  state.teams.length = 0;
  state.teams.push({
    guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'duo-crew',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u8: { userId: 'u8', username: 'erin', displayName: 'Erin', roleTitle: 'Team Member' },
    },
  });
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:forsake:step_down:t2:u7', userId: 'u1' });
  tap.provisioner = fakeProvisioner();
  await handlers.handleComponent(tap, { customId: 'roster:forsake:step_down:t2:u7' });

  const team = state.teams.find((t) => t.teamId === 't2');
  assert.equal(team.members.u1.roleTitle, 'Team Member');
  assert.equal(team.members.u7.roleTitle, 'Team Leader');
  assert.equal(tap.replies[0].content, '✅ You have stepped down. **Dave** now leads Team 2.');
});

test('step down with a chosen successor promotes them (same selector as forsake)', async () => {
  const { container, state } = makeContext();
  const handlers = createRosterHandlers(container);

  const tap = interaction({ customId: 'roster:forsake:step_down:t1:u2', userId: 'u1' });
  tap.provisioner = fakeProvisioner();
  await handlers.handleComponent(tap, { customId: 'roster:forsake:step_down:t1:u2' });

  assert.equal(state.teams[0].members.u1.roleTitle, 'Team Member');
  assert.equal(state.teams[0].members.u2.roleTitle, 'Team Leader');
  assert.equal(tap.replies[0].content, '✅ You have stepped down. **Bob** now leads Team 1.');
});
