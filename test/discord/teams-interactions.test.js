import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTeamsHandlers } from '../../src/features/teams/discord/components.js';
import { descendantComponents, payloadText } from '../support/payload.js';

function makeContainer() {
  const state = {
    teams: [
      { guildId: 'g1', teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { u1: { userId: 'u1', displayName: 'Alice', roleTitle: 'Team Leader' }, u2: { userId: 'u2', displayName: 'Bob', roleTitle: 'Team Member' } } },
    ],
    roster: {},
  };
  const teamRepository = {
    async find(gid) { return state.teams.filter((t) => t.guildId === gid); },
    async findByTeamId(gid, id) { return state.teams.find((t) => t.teamId === id) ?? null; },
    async findByNumber(gid, n) { return state.teams.find((t) => t.teamNumber === n) ?? null; },
    async updateMembers(gid, teamId, members) { const t = state.teams.find((x) => x.teamId === teamId); if (t) t.members = members; return { matchedCount: 1 }; },
    async setChannelName(gid, teamId, name) { const t = state.teams.find((x) => x.teamId === teamId); if (t) t.channelName = name; return { matchedCount: 1 }; },
    async delete(gid, teamId) { const i = state.teams.findIndex((t) => t.teamId === teamId); if (i >= 0) state.teams.splice(i, 1); return { deletedCount: 1 }; },
    async findByMember(gid, userId) { return state.teams.find((t) => t.guildId === gid && userId in (t.members || {})) ?? null; },
    async insert(doc) { state.teams.push(doc); return { acknowledged: true, insertedCount: 1 }; },
    async setDiscordRefs() { return { matchedCount: 1 }; },
  };
  const settingsRepository = {
    async getMarathon() { return { active: false }; },
    async getPanel() { return null; },
    async getCategory() { return null; },
  };
  const rosterRepository = {
    async get() { return { members: state.roster }; },
    async findMember(gid, id) { return state.roster[id] ?? null; },
    async removeMember(gid, id) { delete state.roster[id]; return true; },
    async upsertMember(gid, id, m) { state.roster[id] = m; },
  };
  return {
    state,
    container: {
      env: { runtime: { moderatorRoles: ['Mod'] } },
      limits: { maxTeamSize: 12, maxLeadersPerTeam: 2 },
      repositories: { teams: teamRepository, settings: settingsRepository, roster: rosterRepository, removals: {} },
    },
  };
}

function interaction({ customId, values, member = { id: 'mod1', roles: [{ name: 'Mod' }] }, fields, selectedUsers } = {}) {
  const replies = [];
  const modals = [];
  const updates = [];
  return {
    customId, custom_id: customId, guildId: 'g1', member, user: { id: member.id },
    values,
    fields: (fields || selectedUsers) ? {
      ...(fields ? { getTextInputValue: (id) => fields[id] } : {}),
      ...(selectedUsers ? { getSelectedUsers: () => new Map(selectedUsers.map((id) => [id, { id }])) } : {}),
    } : undefined,
    reply: async (p) => { replies.push(p); },
    followUp: async (p) => { replies.push(p); },
    update: async (p) => { updates.push(p); },
    deferReply: async () => {},
    showModal: async (m) => { modals.push(m); },
    replies, modals, updates,
  };
}

test('view flow: panel button sends select, select sends detail with management buttons', async () => {
  const { container } = makeContainer();
  const handlers = createTeamsHandlers(container);

  const panelTap = interaction({ customId: 'teams:panel:view' });
  await handlers.handleComponent(panelTap, { customId: 'teams:panel:view' });
  const selectJson = panelTap.replies[0].components[0].toJSON();
  assert.equal(selectJson.components[0].custom_id, 'teams:select:view');
  assert.equal(selectJson.components[0].options[0].value, 't1');

  const pick = interaction({ customId: 'teams:select:view', values: ['t1'] });
  await handlers.handleComponent(pick, { customId: 'teams:select:view' });
  // Detail view edits the select message in place instead of spawning a new one.
  assert.equal(pick.replies.length, 0);
  assert.equal(pick.updates.length, 1);
  assert.match(payloadText(pick.updates[0]), /## Team Details: Team 1/);
  const buttons = descendantComponents(pick.updates[0]).filter((c) => c.type === 2).map((c) => c.custom_id);
  assert.deepEqual(buttons, ['teams:team:t1:edit_channel', 'teams:team:t1:remove_member']);
});

test('delete flow: select asks for confirmation, confirm deletes the team', async () => {
  const { container, state } = makeContainer();
  const handlers = createTeamsHandlers(container);
  const pick = interaction({ customId: 'teams:select:delete', values: ['t1'] });
  await handlers.handleComponent(pick, { customId: 'teams:select:delete' });
  // Confirmation replaces the select message in place.
  assert.equal(pick.replies.length, 0);
  assert.equal(pick.updates.length, 1);
  assert.match(pick.updates[0].content, /permanently delete `Team 1`/);

  const confirm = interaction({ customId: 'teams:team:t1:confirm_delete' });
  await handlers.handleComponent(confirm, { customId: 'teams:team:t1:confirm_delete' });
  assert.match(confirm.replies[0].content, /deleted/);
  assert.equal(state.teams.length, 0);
});

test('edit channel button shows modal; modal submit renames the team channel', async () => {
  const { container, state } = makeContainer();
  const handlers = createTeamsHandlers(container);
  const tap = interaction({ customId: 'teams:team:t1:edit_channel' });
  await handlers.handleComponent(tap, { customId: 'teams:team:t1:edit_channel' });
  assert.equal(tap.modals[0].data.custom_id, 'teams:modal:edit_channel:t1');

  const submit = interaction({ customId: 'teams:modal:edit_channel:t1', fields: { new_name: 'Team Phoenix Crew' } });
  await handlers.handleModal(submit, { customId: 'teams:modal:edit_channel:t1' });
  assert.equal(state.teams[0].channelName, 'team-phoenix-crew');
  assert.match(submit.replies[0].content, /Channel name updated/);
});

test('remove members modal removes members by number and reports invalid numbers', async () => {
  const { container, state } = makeContainer();
  const handlers = createTeamsHandlers(container);
  const submit = interaction({ customId: 'teams:modal:remove_members:t1', fields: { member_numbers: '2, 9' } });
  await handlers.handleModal(submit, { customId: 'teams:modal:remove_members:t1' });
  assert.equal(state.teams[0].members.u2, undefined);
  assert.match(submit.replies[0].content, /Removed 1 member/);
  assert.match(submit.replies[0].content, /Invalid numbers: 9/);
});

test('V2 view button replies an ephemeral container detail with Manage buttons', async () => {
  const { container } = makeContainer();
  const handlers = createTeamsHandlers(container);
  const tap = interaction({ customId: 'teams:v2:view:t1' });
  await handlers.handleComponent(tap, { customId: 'teams:v2:view:t1' });
  assert.equal(tap.replies[0].flags & 32768, 32768, 'IsComponentsV2 flag');
  const json = tap.replies[0].components[0].toJSON();
  assert.equal(json.type, 17);
  const text = JSON.stringify(json);
  assert.match(text, /Team 1/);
  assert.match(text, /teams:v2:manage:t1:u1:0/);
  assert.match(text, /teams:v2:add:t1:0/);
  assert.match(text, /teams:v2:delete:t1:0/);
  assert.doesNotMatch(text, /Directory/, 'no back-to-directory button in the detail view');
  assert.doesNotMatch(text, /TZ: PST|Goals: .*Habits:/, 'no profile clutter line in member rows');
});

test('V2 directory pagination updates the stored panel message in place', async () => {
  const { container } = makeContainer();
  const handlers = createTeamsHandlers(container);
  const tap = interaction({ customId: 'teams:v2:page:0' });
  await handlers.handleComponent(tap, { customId: 'teams:v2:page:0' });
  assert.equal(tap.updates.length, 1);
  assert.equal(tap.updates[0].components[0].toJSON().type, 17);
  assert.match(JSON.stringify(tap.updates[0].components[0].toJSON()), /teams:v2:create/);
});

test('V2 manage -> promote updates standing and refreshes the stored directory; cap blocks extra leaders', async () => {
  const { container, state } = makeContainer();
  const handlers = createTeamsHandlers(container);
  const panelEdits = [];
  container.repositories.settings.getPanel = async () => ({ channelId: 'c1', messageId: 'm1' });
  const tap = interaction({ customId: 'teams:v2:promote:t1:u2:0' });
  tap.client = { channels: { fetch: async () => ({ messages: { fetch: async () => ({ edit: async (p) => { panelEdits.push(p); } }) } }) } };
  await handlers.handleComponent(tap, { customId: 'teams:v2:promote:t1:u2:0' });
  assert.equal(state.teams[0].members.u2.roleTitle, 'Team Leader');
  assert.match(tap.replies.at(-1).content, /promoted/);
  assert.match(JSON.stringify(tap.updates[0].components[0].toJSON()), /teams:v2:demote:t1:u2:0/);
  // Regression: the stored directory panel must be re-edited on promotion so
  // it no longer reads "No leader assigned" for a team that has a leader.
  assert.equal(panelEdits.length, 1, 'stored panel refreshed after promote');
  const promotedJson = JSON.stringify(panelEdits[0].components[0].toJSON());
  assert.match(promotedJson, /Led by Alice, Bob/);
  assert.doesNotMatch(promotedJson, /No leader assigned/);

  state.teams[0].members.u2.roleTitle = 'Team Leader';
  state.teams[0].members.u3 = { userId: 'u3', displayName: 'Cara', roleTitle: 'Team Member' };
  const blocked = interaction({ customId: 'teams:v2:promote:t1:u3:0' });
  blocked.client = tap.client;
  await handlers.handleComponent(blocked, { customId: 'teams:v2:promote:t1:u3:0' });
  assert.equal(state.teams[0].members.u3.roleTitle, 'Team Member');
  assert.match(blocked.replies[0].content, /maximum of 2/);
  assert.equal(panelEdits.length, 1, 'blocked promote does not refresh the panel');

  const demote = interaction({ customId: 'teams:v2:demote:t1:u2:0' });
  demote.client = tap.client;
  await handlers.handleComponent(demote, { customId: 'teams:v2:demote:t1:u2:0' });
  assert.equal(state.teams[0].members.u2.roleTitle, 'Team Member');
  assert.equal(panelEdits.length, 2, 'stored panel refreshed after demote');
  const demotedJson = JSON.stringify(panelEdits[1].components[0].toJSON());
  assert.match(demotedJson, /Led by Alice/);
  assert.doesNotMatch(demotedJson, /Led by Alice, Bob/);
});

test('V2 transfer moves the member (and profile) to the destination team', async () => {
  const { container, state } = makeContainer();
  state.teams.push({ guildId: 'g1', teamId: 't2', teamNumber: 2, channelName: 'team-two', members: {} });
  state.teams[0].members.u2.profile = { timezone: 'CET', goals: ['Win'] };
  const handlers = createTeamsHandlers(container);
  const tap = interaction({ customId: 'teams:v2:transfer_select:t1:u2:0', values: ['t2'] });
  await handlers.handleComponent(tap, { customId: 'teams:v2:transfer_select:t1:u2:0' });
  assert.equal(state.teams[0].members.u2, undefined);
  assert.equal(state.teams[1].members.u2.profile.timezone, 'CET');
  assert.equal(state.roster.u2, undefined, 'roster copy consumed by assign');
  assert.match(tap.replies.at(-1).content, /transferred/);
});

test('V2 remove select removes members and preserves profiles to roster', async () => {
  const { container, state } = makeContainer();
  const handlers = createTeamsHandlers(container);
  const tap = interaction({ customId: 'teams:v2:remove:t1:0' });
  await handlers.handleComponent(tap, { customId: 'teams:v2:remove:t1:0' });
  const select = tap.replies[0].components[0].toJSON().components[0];
  assert.equal(select.custom_id, 'teams:v2:remove_select:t1');

  const pick = interaction({ customId: 'teams:v2:remove_select:t1', values: ['u2'] });
  await handlers.handleComponent(pick, { customId: 'teams:v2:remove_select:t1' });
  assert.equal(state.teams[0].members.u2, undefined);
  assert.ok(state.roster.u2, 'profile preserved in roster pool');
  assert.match(pick.replies.at(-1).content, /Removed 1/);
});

test('V2 add member modal adds selected users; create team modal creates next-numbered team', async () => {
  const { container, state } = makeContainer();
  const handlers = createTeamsHandlers(container);
  const lookup = async (id) => ({ userId: id, username: id, displayName: id === 'u9' ? 'Zed' : 'New', roleTitle: 'Team Member' });

  const addTap = interaction({ customId: 'teams:v2:add:t1:0' });
  await handlers.handleComponent(addTap, { customId: 'teams:v2:add:t1:0' });
  assert.equal(addTap.modals[0].data.custom_id, 'teams:modal:add_members:t1');
  const addSubmit = interaction({ customId: 'teams:modal:add_members:t1', selectedUsers: ['u9'] });
  addSubmit.memberLookup = lookup;
  await handlers.handleModal(addSubmit, { customId: 'teams:modal:add_members:t1' });
  assert.ok(state.teams[0].members.u9);
  assert.match(addSubmit.replies.at(-1).content, /Added 1/);

  const dupSubmit = interaction({ customId: 'teams:modal:add_members:t1', selectedUsers: ['u2'] });
  dupSubmit.memberLookup = lookup;
  await handlers.handleModal(dupSubmit, { customId: 'teams:modal:add_members:t1' });
  assert.match(dupSubmit.replies.at(-1).content, /Added 0/, 'adding an existing member adds nobody');
  assert.match(dupSubmit.replies.at(-1).content, /already in this team: <@u2>/, 'note mentions the user instead of a raw snowflake');
  assert.doesNotMatch(dupSubmit.replies.at(-1).content, /already in this team: u2\n|already in this team: u2$/, 'no bare user id in the note');

  const createTap = interaction({ customId: 'teams:v2:create' });
  await handlers.handleComponent(createTap, { customId: 'teams:v2:create' });
  assert.equal(createTap.modals[0].data.custom_id, 'teams:modal:create_team');
  const createSubmit = interaction({ customId: 'teams:modal:create_team', fields: { channel_name: 'new-crew' }, selectedUsers: ['u10'] });
  createSubmit.memberLookup = lookup;
  await handlers.handleModal(createSubmit, { customId: 'teams:modal:create_team' });
  const created = state.teams.find((t) => t.channelName === 'new-crew');
  assert.ok(created, 'team created');
  assert.equal(created.teamNumber, 2, 'next free team number assigned');
  assert.ok(created.members.u10);
});

test('V2 edit profile modal saves onto the team entry', async () => {
  const { container, state } = makeContainer();
  state.teams[0].members.u2.profile = { habits: ['Run'] };
  const handlers = createTeamsHandlers(container);
  const tap = interaction({ customId: 'teams:v2:edit_profile:t1:u2:0' });
  await handlers.handleComponent(tap, { customId: 'teams:v2:edit_profile:t1:u2:0' });
  assert.equal(tap.modals[0].data.custom_id, 'teams:modal:edit_profile:t1:u2');
  const submit = interaction({ customId: 'teams:modal:edit_profile:t1:u2', fields: { timezone: 'PST', goals: 'Ship code, Learn piano', habits: '' } });
  await handlers.handleModal(submit, { customId: 'teams:modal:edit_profile:t1:u2' });
  assert.equal(state.teams[0].members.u2.profile.timezone, 'PST');
  assert.deepEqual(state.teams[0].members.u2.profile.goals, ['Ship code', 'Learn piano']);
  assert.deepEqual(state.teams[0].members.u2.profile.habits, ['Run'], 'blank field preserves existing value');
});

test('V2 delete flow: confirm view then confirm deletes the team', async () => {
  const { container, state } = makeContainer();
  const handlers = createTeamsHandlers(container);
  const open = interaction({ customId: 'teams:v2:delete:t1:0' });
  await handlers.handleComponent(open, { customId: 'teams:v2:delete:t1:0' });
  assert.match(JSON.stringify(open.updates[0].components[0].toJSON()), /teams:v2:confirm_delete:t1/);
  const confirm = interaction({ customId: 'teams:v2:confirm_delete:t1' });
  await handlers.handleComponent(confirm, { customId: 'teams:v2:confirm_delete:t1' });
  assert.equal(state.teams.length, 0);
  assert.match(confirm.replies.at(-1).content, /deleted/);
});

test('V2 detail pagination fetches live nicknames for the page slice only; roles stay stored', async () => {
  const { container, state } = makeContainer();
  const members = {};
  for (let i = 1; i <= 12; i += 1) members[`m${i}`] = { userId: `m${i}`, displayName: `Member ${i}`, roleTitle: i === 1 ? 'Team Leader' : 'Team Member' };
  state.teams[0].members = members;
  const handlers = createTeamsHandlers(container);

  const fetched = [];
  const tap = interaction({ customId: 'teams:v2:detail_page:t1:1' });
  tap.guild = {
    members: {
      // m7 is cached with a fresh nickname and a live Leader role; the
      // fetched/cached role must be ignored — stored roleTitle wins.
      cache: new Map([['m7', { id: 'm7', displayName: 'Renamed Seven', roles: [{ name: 'Team Leader' }] }]]),
      fetch: async (id) => {
        fetched.push(String(id));
        // Even when Discord says Leader, the stored Team Member standing wins.
        return { id: String(id), displayName: `Live ${id}`, roles: [{ name: 'Team Leader' }] };
      },
    },
  };
  await handlers.handleComponent(tap, { customId: 'teams:v2:detail_page:t1:1' });

  assert.deepEqual([...fetched].sort(), ['m10', 'm6', 'm8', 'm9'], 'only uncached page-2 members are fetched (m7 cache hit)');
  const json = JSON.stringify(tap.updates[0].components[0].toJSON());
  assert.match(json, /Live m6/, 'live nickname used for fetched members');
  assert.match(json, /Renamed Seven\*\* — Team Member/, 'cached nickname used, stored role kept');
  assert.doesNotMatch(json, /Live m6\*\* — Team Leader/, 'live role never overrides stored standing');
  assert.equal(state.teams[0].members.m6.displayName, 'Live m6', 'live nickname persisted to the stored entry');
  assert.equal(state.teams[0].members.m6.roleTitle, 'Team Member', 'stored standing preserved on write-back');
});

test('V2 detail header leader line matches the live-persisted nickname in the same render', async () => {
  const { container, state } = makeContainer();
  const handlers = createTeamsHandlers(container);
  const tap = interaction({ customId: 'teams:v2:view:t1' });
  tap.guild = {
    members: {
      cache: new Map(),
      fetch: async (id) => (String(id) === 'u1'
        ? { id: 'u1', displayName: 'Ghost', roles: [{ name: 'Team Leader' }] }
        : { id: String(id), displayName: 'Bob', roles: [{ name: 'Team Member' }] }),
    },
  };
  await handlers.handleComponent(tap, { customId: 'teams:v2:view:t1' });
  const json = JSON.stringify(tap.replies.at(-1).components[0].toJSON());
  assert.match(json, /Led by Ghost/, 'header uses the fresh nickname, not the stale stored one');
  assert.match(json, /Ghost\*\* — Team Leader/);
  assert.equal(state.teams[0].members.u1.displayName, 'Ghost', 'nickname written back for the directory panel');
});

test('V2 detail_page acknowledges via deferUpdate before slow fetches (no 10062)', async () => {
  const { container, state } = makeContainer();
  const members = {};
  for (let i = 1; i <= 6; i += 1) members[`m${i}`] = { userId: `m${i}`, displayName: `Member ${i}`, roleTitle: i === 1 ? 'Team Leader' : 'Team Member' };
  state.teams[0].members = members;
  const handlers = createTeamsHandlers(container);

  const events = [];
  const tap = interaction({ customId: 'teams:v2:detail_page:t1:1' });
  tap.deferUpdate = async () => { events.push('deferUpdate'); tap.deferred = true; };
  // Ephemeral detail messages cannot be edited via channel message.edit
  // (10008) — after deferUpdate the edit must go through editReply().
  tap.editReply = async (p) => { events.push('editReply'); tap.updates.push(p); tap.replied = true; };
  tap.message = { edit: async (p) => { events.push('message.edit'); tap.updates.push(p); } };
  tap.update = async (p) => { events.push('update'); tap.updates.push(p); };
  tap.guild = {
    members: {
      cache: new Map(),
      fetch: async (id) => {
        events.push(`fetch:${id}`);
        await new Promise((r) => setTimeout(r, 20));
        throw new Error('Unknown Member');
      },
    },
  };
  await handlers.handleComponent(tap, { customId: 'teams:v2:detail_page:t1:1' });

  assert.equal(events[0], 'deferUpdate', 'acknowledged before any fetch');
  assert.ok(events.includes('editReply'), 'detail sent via editReply after defer (works for ephemeral messages)');
  assert.equal(events.includes('message.edit'), false, 'channel message.edit never used (10008 on ephemeral)');
  assert.equal(events.includes('update'), false, 'interaction.update never used after defer');
  assert.match(JSON.stringify(tap.updates[0].components[0].toJSON()), /Member 6/);
});

test('reflect reports empty/leaderless teams and unassigned roster members', async () => {
  const { container, state } = makeContainer();
  state.roster = { u9: { userId: 'u9', username: 'z', displayName: 'Zed', kind: 'member', profile: {} } };
  const handlers = createTeamsHandlers(container);
  const tap = interaction({ customId: 'teams:panel:reflect' });
  await handlers.handleComponent(tap, { customId: 'teams:panel:reflect' });
  const reportText = payloadText(tap.replies[0]);
  assert.match(reportText, /## 🔍 Reflection Report/);
  assert.match(reportText, /\*\*Unassigned Members\*\*\n[^]*Zed/);
});
