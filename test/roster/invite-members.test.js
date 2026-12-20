import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildInviteMembersModal, createRosterModalHandler } from '../../src/features/roster/discord/modals.js';
import { createGuildHallHandlers } from '../../src/features/roster/discord/guild-hall-components.js';
import { createRosterHandlers } from '../../src/features/roster/discord/components.js';
import { descendantComponents, payloadText } from '../support/payload.js';

const asLeader = (userId, displayName) => ({ userId, username: userId, displayName, roleTitle: 'Team Leader' });
const asMember = (userId, displayName) => ({ userId, username: userId, displayName, roleTitle: 'Team Member' });

function makeWorld({ teams = [], memberProfiles = {}, marathonActive = false, rosterMembers = {} } = {}) {
  const rosterStore = { ...rosterMembers };
  const dmSent = [];
  const chamberSent = [];
  const deletedMessages = [];
  const guild = {
    id: 'g1',
    channels: {
      cache: new Map([
        ['room-1', {
          id: 'room-1',
          send: async (p) => { chamberSent.push(p); return { id: `chamber-msg-${chamberSent.length}` }; },
          messages: {
            async fetch(id) { return { id: String(id), async delete() { deletedMessages.push(String(id)); } }; },
          },
        }],
        ['chan-t1', { id: 'chan-t1', send: async () => ({ id: 'team-msg-1' }) }],
      ]),
    },
    members: {
      cache: new Map(),
      async fetch(id) {
        const profile = memberProfiles[String(id)] || {};
        return {
          id: String(id),
          user: { id: String(id), username: profile.username || 'seeker', bot: Boolean(profile.bot) },
          displayName: profile.displayName || 'Seeker Name',
          roles: [{ name: profile.title || 'Unregistered' }],
        };
      },
    },
  };
  const client = {
    guilds: { cache: new Map([['g1', guild]]) },
    users: {
      cache: new Map(),
      async fetch(id) {
        return { id: String(id), async send(payload) { dmSent.push([String(id), payload]); } };
      },
    },
  };
  const joinRequests = {
    requests: new Map(),
    async create(request) { this.requests.set(request.requestId, { ...request }); return { insertedCount: 1 }; },
    async findById(gid, id) { const r = this.requests.get(String(id)); return r && r.guildId === String(gid) ? r : null; },
    async findByRequestId(id) { return this.requests.get(String(id)) ?? null; },
    async findPending(gid, teamId, seekerUserId) {
      return [...this.requests.values()].find((r) => r.guildId === String(gid) && r.teamId === teamId && r.seekerUserId === String(seekerUserId) && r.status === 'pending') ?? null;
    },
    async resolve(gid, id, { status, resolvedByUserId }) {
      const r = this.requests.get(String(id));
      if (!r || r.guildId !== String(gid) || r.status !== 'pending') return { matchedCount: 0, modifiedCount: 0 };
      r.status = status; r.resolvedAt = new Date(); r.resolvedByUserId = resolvedByUserId;
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async setBackupMessage(gid, id, { channelId, messageId }) {
      const r = this.requests.get(String(id));
      if (!r || r.guildId !== String(gid)) return { matchedCount: 0, modifiedCount: 0 };
      r.backupChannelId = channelId ? String(channelId) : null;
      r.backupMessageId = messageId ? String(messageId) : null;
      return { matchedCount: 1, modifiedCount: 1 };
    },
  };
  const teamRepository = {
    async find() { return teams; },
    async findByMember(gid, id) { return teams.find((t) => t.members && String(id) in t.members) ?? null; },
    async findByTeamId(gid, id) { return teams.find((t) => t.teamId === id) ?? null; },
    async findByNumber(gid, n) { return teams.find((t) => t.teamNumber === n) ?? null; },
    async updateMembers(gid, id, members) { const t = teams.find((x) => x.teamId === id); if (t) t.members = members; return { matchedCount: 1 }; },
  };
  const container = {
    logger: null,
    env: { runtime: { moderatorRoles: ['Mod'] } },
    limits: { maxTeamSize: 12, maxLeadersPerTeam: 2 },
    repositories: {
      teams: teamRepository,
      joinRequests,
      settings: {
        async getChannel(gid, key) { return key === 'leadersChat' ? 'room-1' : null; },
        async getMarathon() { return { active: marathonActive }; },
        async getPanel() { return null; },
      },
      roster: {
        members: rosterStore,
        async get() { return { members: rosterStore }; },
        async findMember(gid, id) { void gid; return rosterStore[String(id)] ?? null; },
        async upsertMember(gid, id, record) { void gid; rosterStore[String(id)] = { userId: String(id), ...record }; },
        async removeMember(gid, id) { void gid; const had = String(id) in rosterStore; delete rosterStore[String(id)]; return had; },
      },
      removals: {},
    },
  };
  return { container, client, guild, dmSent, chamberSent, deletedMessages, teams, joinRequests, rosterStore };
}

function modalTap({ userId = 'lead1', values = [], world }) {
  const replies = [];
  return {
    customId: 'roster:modal:invite_members', custom_id: 'roster:modal:invite_members',
    guildId: 'g1', guild: world.guild, client: world.client, values,
    user: { id: userId, username: 'aria', globalName: 'Aria' },
    member: { id: userId, displayName: 'Aria', user: { username: 'aria' }, roles: [{ name: 'Team Leader' }] },
    reply: async (p) => { replies.push(p); },
    followUp: async (p) => { replies.push(p); },
    async deferReply() { this.deferred = true; },
    replies,
  };
}

function componentTap(customId, { userId = 'lead1', values, world } = {}) {
  const replies = [];
  const updates = [];
  const modals = [];
  return {
    customId, custom_id: customId, guildId: 'g1', guild: world.guild, client: world.client, values,
    user: { id: userId, username: userId, globalName: userId },
    member: { id: userId, displayName: userId, user: { username: userId }, roles: [{ name: 'Team Leader' }] },
    showModal: async (m) => { modals.push(m); },
    reply: async (p) => { replies.push(p); },
    followUp: async (p) => { replies.push(p); },
    update: async (p) => { updates.push(p); },
    editReply: async (p) => { updates.push(p); replies.push(p); },
    async deferReply() { this.deferred = true; },
    replies, updates, modals,
  };
}

function decisionTap(customId, { userId, world, guildContext = false }) {
  const replies = [];
  const updates = [];
  const edits = [];
  return {
    customId, custom_id: customId, guildId: guildContext ? 'g1' : null,
    guild: guildContext ? world.guild : null,
    client: world.client,
    user: { id: userId, username: userId, globalName: 'Seeker Name' },
    member: guildContext
      ? { id: userId, displayName: 'Seeker Name', user: { username: userId }, roles: [{ name: 'Team Member' }] }
      : null,
    message: {
      id: 'dm-msg-1',
      edits: [],
      deleted: false,
      async edit(payload) { this.edits.push(payload); },
      async delete() { this.deleted = true; },
    },
    reply: async (p) => { replies.push(p); },
    followUp: async (p) => { replies.push(p); },
    update: async (p) => { updates.push(p); },
    editReply: async (p) => { edits.push(p); replies.push(p); },
    async deferReply() { this.deferred = true; },
    replies, updates, edits,
  };
}

const baseTeam = () => ({
  teamId: 't1', teamNumber: 1, channelName: 'night-owls', channelId: 'chan-t1',
  members: { lead1: asLeader('lead1', 'Aria'), m1: asMember('m1', 'Bram') },
});

test('Invite Members opens the user-select modal only for leaders', async () => {
  const world = makeWorld({ teams: [baseTeam()] });
  const handlers = createRosterHandlers(world.container);

  const leaderTap = componentTap('roster:panel:invite_members', { world });
  await handlers.handleComponent(leaderTap, { customId: 'roster:panel:invite_members' });
  assert.equal(leaderTap.modals.length, 1);
  assert.equal(leaderTap.modals[0].data.custom_id, 'roster:modal:invite_members');
  // Regression (Discord 50035): a select in a modal ActionRow is invalid —
  // modal rows may only hold a TextInput (type 4). The UserSelect (type 5)
  // must sit inside a Label component (type 18).
  const modalJson = leaderTap.modals[0].toJSON();
  assert.equal(modalJson.components.length, 1);
  assert.equal(modalJson.components[0].type, 18);
  assert.equal(modalJson.components[0].component.type, 5);
  assert.equal(modalJson.components[0].component.custom_id, 'invite_users');
  assert.equal(modalJson.components[0].component.min_values, 1);
  assert.equal(modalJson.components[0].component.max_values, 25);
  assert.deepEqual(buildInviteMembersModal().toJSON(), modalJson);

  const memberTap = componentTap('roster:panel:invite_members', { userId: 'm1', world });
  await handlers.handleComponent(memberTap, { customId: 'roster:panel:invite_members' });
  assert.equal(memberTap.modals.length, 0);
  assert.match(memberTap.replies[0].content, /not a leader/);
});

test('Search Members opens suitable-seeker search for leaders only (no modal)', async () => {
  const leaderProfile = { timezone: 'EST', category: { health_and_fitness: ['physical_health'] }, goals: ['run'], habits: [] };
  const team = baseTeam();
  team.members.lead1 = { ...asLeader('lead1', 'Aria'), profile: leaderProfile };
  const world = makeWorld({
    teams: [team],
    rosterMembers: {
      'ok-1': { userId: 'ok-1', username: 'ok1', displayName: 'Ok One', kind: 'member', profile: leaderProfile },
      'mid-1': { userId: 'mid-1', username: 'mid1', displayName: 'Mid One', kind: 'member', profile: { timezone: 'PST', category: { business_and_finance: ['career_and_economics'] } } },
      'empty-1': { userId: 'empty-1', username: 'empty1', displayName: 'Empty One', kind: 'member', profile: {} },
      'fled-1': { userId: 'fled-1', username: 'fled1', displayName: 'Fled One', kind: 'member', roleTitle: 'Unregistered', profile: leaderProfile },
    },
  });
  const handlers = createRosterHandlers(world.container);

  const leaderTap = componentTap('roster:panel:search_members', { world });
  await handlers.handleComponent(leaderTap, { customId: 'roster:panel:search_members' });
  assert.equal(leaderTap.modals.length, 0, 'no user-select modal is spawned anymore');
  const allText = payloadText(leaderTap.replies[0]);
  assert.match(allText, /## Suitable Members/);
  assert.match(allText, /Ok One/, 'perfect match is shown');
  assert.doesNotMatch(allText, /Mid One/, 'below 50% of the best combined score is omitted');
  assert.doesNotMatch(allText, /Empty One/, 'profile-less seekers score 0 and are omitted');
  assert.doesNotMatch(allText, /Fled One/, 'Unregistered standing is not an invitable candidate');
  const selectJson = descendantComponents(leaderTap.replies[0]).find((c) => c.type === 3);
  assert.equal(selectJson.custom_id, 'roster:search_members_select');
  assert.deepEqual(selectJson.options.map((o) => o.value), ['ok-1']);
  assert.match(selectJson.options[0].description, /TimeZone 100 · Interests 100/);
  const sendButton = descendantComponents(leaderTap.replies[0]).find((c) => c.custom_id === 'roster:search_members_send');
  assert.equal(sendButton.disabled, true, 'Send Invites disabled until a selection is made');

  const memberTap = componentTap('roster:panel:search_members', { userId: 'm1', world });
  await handlers.handleComponent(memberTap, { customId: 'roster:panel:search_members' });
  assert.equal(memberTap.modals.length, 0);
  assert.match(memberTap.replies[0].content, /not a leader/);
});

test('member search: select across pages, then Send Invites sends to all selected', async () => {
  const leaderProfile = { timezone: 'EST', category: { health_and_fitness: ['physical_health'] }, goals: ['run'], habits: [] };
  const team = baseTeam();
  team.members.lead1 = { ...asLeader('lead1', 'Aria'), profile: leaderProfile };
  const rosterMembers = {};
  const memberProfiles = {};
  for (let i = 1; i <= 6; i += 1) {
    rosterMembers[`s${i}`] = { userId: `s${i}`, username: `seeker${i}`, displayName: `Seeker ${i}`, kind: 'member', profile: leaderProfile };
    memberProfiles[`s${i}`] = { title: 'Team Member', displayName: `Seeker ${i}`, username: `seeker${i}` };
  }
  const world = makeWorld({ teams: [team], rosterMembers, memberProfiles });
  const handlers = createRosterHandlers(world.container);
  const tapOn = (customId, values) => componentTap(customId, { values, world });

  const open = tapOn('roster:panel:search_members');
  await handlers.handleComponent(open, { customId: 'roster:panel:search_members' });
  const openText = payloadText(open.replies[0]);
  assert.match(openText, /Page 1 of 2\./);
  assert.equal((openText.match(/\*\*⟡ Seeker\*\*/g) || []).length, 4, '4 seekers shown on page 1');
  assert.equal((openText.match(/\*\*▸ Fit\*\*/g) || []).length, 4, '4 fit fields on page 1');
  assert.deepEqual(descendantComponents(open.replies[0]).find((c) => c.type === 3).options.map((o) => o.value), ['s1', 's2', 's3', 's4']);

  const select1 = tapOn('roster:search_members_select', ['s1', 's3']);
  await handlers.handleComponent(select1, { customId: 'roster:search_members_select' });
  assert.match(payloadText(select1.updates[0]), /\*\*2 selected\*\*/);
  const opts1 = descendantComponents(select1.updates[0]).find((c) => c.type === 3).options;
  assert.deepEqual(opts1.filter((o) => o.default).map((o) => o.value), ['s1', 's3']);
  const send1 = descendantComponents(select1.updates[0]).find((c) => c.custom_id === 'roster:search_members_send');
  assert.equal(send1.label, 'Send Invites (2)');
  assert.notEqual(send1.disabled, true);

  const nextPage = tapOn('roster:search_members_page:1');
  await handlers.handleComponent(nextPage, { customId: 'roster:search_members_page:1' });
  assert.match(payloadText(nextPage.updates[0]), /Page 2 of 2\./);
  assert.match(payloadText(nextPage.updates[0]), /\*\*2 selected\*\*/, 'selection survives pagination');
  assert.deepEqual(descendantComponents(nextPage.updates[0]).find((c) => c.type === 3).options.map((o) => o.value), ['s5', 's6']);

  const select2 = tapOn('roster:search_members_select', ['s5']);
  await handlers.handleComponent(select2, { customId: 'roster:search_members_select' });
  assert.match(payloadText(select2.updates[0]), /\*\*3 selected\*\*/);

  const prevPage = tapOn('roster:search_members_page:0');
  await handlers.handleComponent(prevPage, { customId: 'roster:search_members_page:0' });
  const backOpts = descendantComponents(prevPage.updates[0]).find((c) => c.type === 3).options;
  assert.deepEqual(backOpts.filter((o) => o.default).map((o) => o.value), ['s1', 's3'], 'page-1 selections still checked after paging away and back');

  const sendTap = tapOn('roster:search_members_send');
  await handlers.handleComponent(sendTap, { customId: 'roster:search_members_send' });
  assert.deepEqual(world.dmSent.map(([id]) => id), ['s1', 's3', 's5'], 'invites sent to every selected seeker across pages');
  const summary = payloadText(sendTap.updates[0]) || payloadText(sendTap.replies.at(-1));
  assert.match(summary, /Invites sent to 3 member\(s\)/);
  assert.equal(descendantComponents(sendTap.updates[0]).some((c) => c.type === 1 || c.type === 2), false, 'summary clears the components');

  const expired = tapOn('roster:search_members_select', ['s2']);
  await handlers.handleComponent(expired, { customId: 'roster:search_members_select' });
  assert.match(expired.replies[0].content, /expired/);
});

test('invite submit filters ineligible seekers and invites only the eligible', async () => {
  const otherTeam = {
    teamId: 't2', teamNumber: 2, channelName: 'iron-wolves', channelId: 'chan-t2',
    members: { lead2: asLeader('lead2', 'Elowen'), 'teamed-1': asMember('teamed-1', 'Teamed One') },
  };
  const world = makeWorld({
    teams: [baseTeam(), otherTeam],
    memberProfiles: {
      'ok-1': { title: 'Team Member', displayName: 'Ok One', username: 'ok1' },
      'unreg-1': { title: 'Unregistered' },
      'teamed-1': { title: 'Team Member' },
      'bot-1': { title: 'Team Member', bot: true },
      'lead-seeker': { title: 'Team Leader', displayName: 'Boss Two', username: 'boss2' },
    },
  });
  const modalHandler = createRosterModalHandler(world.container);
  const tap = modalTap({
    world,
    values: ['ok-1', 'unreg-1', 'teamed-1', 'bot-1', 'lead1', 'lead-seeker'],
  });
  await modalHandler(tap, { customId: 'roster:modal:invite_members' });

  assert.deepEqual(world.dmSent.map(([id]) => id), ['ok-1', 'lead-seeker']);
  assert.match(payloadText(world.dmSent[0][1]), /invited you to join Team 1/);
  const buttons = descendantComponents(world.dmSent[0][1]).filter((c) => c.type === 2);
  assert.ok(buttons[0].custom_id.startsWith('guildhall:invite_decision:'));
  const stored = [...world.container.repositories.joinRequests.requests.values()];
  assert.equal(stored.length, 2);
  assert.equal(stored.find((r) => r.seekerUserId === 'lead-seeker').seekerStanding, 'leader');
  assert.match(tap.replies[0].content, /Invites sent to 2 member/);
  assert.match(tap.replies[0].content, /3 skipped/);
  assert.equal(world.chamberSent.length, 2);
  assert.match(payloadText(world.chamberSent[0]), /^<@lead1>/, 'invite backup pings the inviting leader');
});

test('invite submit reads selections from a real modal-submit shape (no interaction.values)', async () => {
  const world = makeWorld({
    teams: [baseTeam()],
    memberProfiles: { 'ok-1': { title: 'Team Member', displayName: 'Ok One', username: 'ok1' } },
  });
  const modalHandler = createRosterModalHandler(world.container);
  const tap = modalTap({ world, values: [] });
  // Shape of a discord.js ModalSubmitInteraction for a Label-wrapped
  // UserSelect: no top-level `values`; selections are in `fields` and in
  // the transformed components tree.
  tap.components = [{
    type: 18,
    label: 'Seekers to invite',
    component: { type: 5, customId: 'invite_users', values: ['ok-1'] },
  }];
  tap.fields = {
    fields: new Map([['invite_users', { type: 5, customId: 'invite_users', values: ['ok-1'] }]]),
    getField: (id) => tap.fields.fields.get(id),
    getSelectedUsers: () => new Map([['ok-1', { id: 'ok-1' }]]),
  };
  await modalHandler(tap, { customId: 'roster:modal:invite_members' });

  assert.deepEqual(world.dmSent.map(([id]) => id), ['ok-1']);
  assert.match(tap.replies[0].content, /Invites sent to 1 member/);
  assert.match(tap.replies[0].content, /0 skipped/);
});

async function inviteSeeker(world, handlers, seekerId) {
  const modalHandler = createRosterModalHandler(world.container);
  const tap = modalTap({ world, values: [seekerId] });
  await modalHandler(tap, { customId: 'roster:modal:invite_members' });
  const dm = world.dmSent.find(([id]) => id === seekerId);
  assert.ok(dm, `expected a DM for ${seekerId}`);
  const buttons = descendantComponents(dm[1]).filter((c) => c.type === 2);
  return {
    acceptId: buttons.find((b) => b.custom_id.endsWith(':accept')).custom_id,
    denyId: buttons.find((b) => b.custom_id.endsWith(':deny')).custom_id,
  };
}

test('invitee accepts from DM and is sworn in; chamber backup is deleted', async () => {
  const world = makeWorld({
    teams: [baseTeam()],
    memberProfiles: { 'ok-1': { title: 'Team Member', displayName: 'Ok One', username: 'ok1' } },
  });
  const handlers = createGuildHallHandlers(world.container);
  const { acceptId } = await inviteSeeker(world, handlers, 'ok-1');

  const click = decisionTap(acceptId, { userId: 'ok-1', world });
  await handlers.handleComponent(click, { customId: acceptId });

  assert.ok(world.teams[0].members['ok-1']);
  assert.equal(world.teams[0].members['ok-1'].roleTitle, 'Team Member');
  assert.equal(click.message.edits.length, 1);
  assert.equal(descendantComponents(click.message.edits[0]).some((c) => c.type === 1 || c.type === 2), false);
  assert.match(payloadText(click.message.edits[0]), /Request approved/);
  assert.deepEqual(world.deletedMessages, ['chamber-msg-1']);
  assert.match(click.replies[0].content, /Invitation accepted/);
});

test('invitee declines from DM and nothing changes', async () => {
  const world = makeWorld({
    teams: [baseTeam()],
    memberProfiles: { 'ok-1': { title: 'Team Member', displayName: 'Ok One', username: 'ok1' } },
  });
  const handlers = createGuildHallHandlers(world.container);
  const { denyId } = await inviteSeeker(world, handlers, 'ok-1');

  const click = decisionTap(denyId, { userId: 'ok-1', world });
  await handlers.handleComponent(click, { customId: denyId });

  assert.equal(world.teams[0].members['ok-1'], undefined);
  assert.equal(descendantComponents(click.message.edits[0]).some((c) => c.type === 1 || c.type === 2), false);
  assert.match(payloadText(click.message.edits[0]), /Request denied/);
  assert.match(click.replies[0].content, /Invitation declined/);
});

test('a stranger cannot answer someone else\'s invitation', async () => {
  const world = makeWorld({
    teams: [baseTeam()],
    memberProfiles: { 'ok-1': { title: 'Team Member', displayName: 'Ok One', username: 'ok1' } },
  });
  const handlers = createGuildHallHandlers(world.container);
  const { acceptId } = await inviteSeeker(world, handlers, 'ok-1');

  const stranger = decisionTap(acceptId, { userId: 'rando-1', world });
  await handlers.handleComponent(stranger, { customId: acceptId });

  assert.match(stranger.replies[0].content, /Only the invited member/);
  assert.equal(world.teams[0].members['ok-1'], undefined);
});

test('race: two accepts for the last spot — exactly one is sworn', async () => {
  const nearlyFull = baseTeam();
  for (let i = 1; i <= 9; i += 1) nearlyFull.members[`filler-${i}`] = asMember(`filler-${i}`, `Filler ${i}`);
  // 11 members: leader + 10 fillers one spot left
  const world = makeWorld({
    teams: [nearlyFull],
    memberProfiles: {
      'seeker-a': { title: 'Team Member', displayName: 'Seeker A', username: 'seeka' },
      'seeker-b': { title: 'Team Member', displayName: 'Seeker B', username: 'seekb' },
    },
  });
  const handlers = createGuildHallHandlers(world.container);

  const modalHandler = createRosterModalHandler(world.container);
  await modalHandler(modalTap({ world, values: ['seeker-a', 'seeker-b'] }), { customId: 'roster:modal:invite_members' });
  const acceptFor = (seekerId) => {
    const dm = world.dmSent.find(([id]) => id === seekerId);
    return descendantComponents(dm[1]).find((b) => b.custom_id?.endsWith(':accept')).custom_id;
  };
  const clickA = decisionTap(acceptFor('seeker-a'), { userId: 'seeker-a', world });
  const clickB = decisionTap(acceptFor('seeker-b'), { userId: 'seeker-b', world });

  await Promise.all([
    handlers.handleComponent(clickA, { customId: clickA.customId }),
    handlers.handleComponent(clickB, { customId: clickB.customId }),
  ]);

  const members = world.teams[0].members;
  assert.equal(Object.keys(members).length, 12);
  assert.equal(['seeker-a', 'seeker-b'].filter((id) => members[id]).length, 1);
  const loser = members['seeker-a'] ? clickB : clickA;
  assert.match(loser.replies[0].content, /no open spots/);
});

test('race: two leader accepts for one leader spot — exactly one is sworn as leader', async () => {
  const world = makeWorld({
    teams: [baseTeam()],
    memberProfiles: {
      'lead-a': { title: 'Team Leader', displayName: 'Leader A', username: 'leada' },
      'lead-b': { title: 'Team Leader', displayName: 'Leader B', username: 'leadb' },
    },
  });
  const handlers = createGuildHallHandlers(world.container);
  const modalHandler = createRosterModalHandler(world.container);
  await modalHandler(modalTap({ world, values: ['lead-a', 'lead-b'] }), { customId: 'roster:modal:invite_members' });
  const acceptFor = (seekerId) => {
    const dm = world.dmSent.find(([id]) => id === seekerId);
    return descendantComponents(dm[1]).find((b) => b.custom_id?.endsWith(':accept')).custom_id;
  };
  const clickA = decisionTap(acceptFor('lead-a'), { userId: 'lead-a', world });
  const clickB = decisionTap(acceptFor('lead-b'), { userId: 'lead-b', world });

  await Promise.all([
    handlers.handleComponent(clickA, { customId: clickA.customId }),
    handlers.handleComponent(clickB, { customId: clickB.customId }),
  ]);

  const leaders = Object.values(world.teams[0].members).filter((m) => m.roleTitle === 'Team Leader');
  assert.equal(leaders.length, 2);
  const added = ['lead-a', 'lead-b'].filter((id) => world.teams[0].members[id]);
  assert.equal(added.length, 1);
  const loser = world.teams[0].members['lead-a'] ? clickB : clickA;
  assert.match(loser.replies[0].content, /already has the maximum number of leaders/);
});
