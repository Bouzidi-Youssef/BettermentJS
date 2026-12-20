import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGuildHallHandlers } from '../../src/features/roster/discord/guild-hall-components.js';
import { buildGuildHallPanelEmbed, buildGuildHallPanelComponents, buildGuildTeamsEmbed, buildGuildHallBackButton, buildGuildInviteEmbed, filterGuildSearchResults, guildHallSpots } from '../../src/features/roster/discord/guild-hall-panel.js';
import { refreshStoredTeamsPanel } from '../../src/app/interaction-helpers.js';
import { CUSTOM_EMOJIS } from '../../src/shared/discord/emojis.js';
import { scoreTo100, formatFitScore, formatFitScoreString } from '../../src/shared/discord/scores.js';
import { childComponents, containerJson, descendantComponents, payloadText } from '../support/payload.js';


const actionRows = (payload) => childComponents(payload).filter((c) => c.type === 1);
const buttonComponents = (payload) => descendantComponents(payload).filter((c) => c.type === 2);
const firstSelect = (payload) => descendantComponents(payload).find((c) => c.type === 3);
const countMatches = (text, pattern) => (text.match(pattern) || []).length;
const asLeader = (userId, displayName) => ({ userId, username: userId, displayName, roleTitle: 'Team Leader' });
const asMember = (userId, displayName) => ({ userId, username: userId, displayName, roleTitle: 'Team Member' });

function numberedTeam(n, extraMembers = {}) {
  return {
    teamId: `t${n}`, teamNumber: n, channelName: `team-${n}`, channelId: `chan-t${n}`,
    members: { [`lead${n}`]: asLeader(`lead${n}`, `Leader ${n}`), ...extraMembers },
  };
}

function fullTeam(teamId, teamNumber, channelName) {
  const members = { [`${teamId}-leader`]: asLeader(`${teamId}-leader`, `Leader ${teamId}`) };
  for (let i = 1; i < 12; i += 1) {
    members[`${teamId}-m${i}`] = asMember(`${teamId}-m${i}`, `Member ${teamId}-${i}`);
  }
  return { teamId, teamNumber, channelName, channelId: `chan-${teamId}`, members };
}

function makeContainer({ teams = [], marathonActive = false, fetchTitle = 'Unregistered', rosterMembers = {} } = {}) {
  const rosterStore = { ...rosterMembers };
  const dmSent = [];
  const chamberSent = [];
  const teamChanSent = [];
  const panelEdits = [];
  const deletedMessages = [];
  const guild = {
    id: 'g1',
    channels: {
      cache: new Map([
        ['room-1', {
          id: 'room-1',
          send: async (p) => { chamberSent.push(p); return { id: `chamber-msg-${chamberSent.length}` }; },
          messages: {
            async fetch(id) {
              return { id: String(id), async delete() { deletedMessages.push(String(id)); } };
            },
          },
        }],
        ['chan-t1', { id: 'chan-t1', send: async (p) => { teamChanSent.push(p); } }],
        ['chan-t2', { id: 'chan-t2', send: async (p) => { teamChanSent.push(p); } }],
        ['chan-t3', { id: 'chan-t3', send: async (p) => { teamChanSent.push(p); } }],
      ]),
    },
    members: {
      cache: new Map(),
      async fetch(id) {
        return {
          id: String(id),
          user: { id: String(id), username: 'seeker', bot: false },
          displayName: 'Seeker Name',
          roles: [{ name: fetchTitle }],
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
    channels: {
      async fetch(id) {
        return {
          id: String(id),
          messages: {
            async fetch(messageId) {
              return { id: String(messageId), async edit(payload) { panelEdits.push(payload); } };
            },
          },
        };
      },
    },
  };
  const container = {
    logger: null,
    env: { runtime: { moderatorRoles: ['Mod'] } },
    limits: { maxTeamSize: 12 },
    repositories: {
      teams: {
        async findByMember(gid, id) { return teams.find((t) => t.members && String(id) in t.members) ?? null; },
        async findByTeamId(gid, id) { return teams.find((t) => t.teamId === id) ?? null; },
        async findByNumber(gid, n) { return teams.find((t) => t.teamNumber === n) ?? null; },
        async find() { return teams; },
        async updateMembers(gid, id, members) { const t = teams.find((x) => x.teamId === id); if (t) t.members = members; return { matchedCount: 1 }; },
      },
      joinRequests: {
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
        async recordVote(gid, id, userId, vote) {
          const r = this.requests.get(String(id));
          if (!r || r.guildId !== String(gid) || r.status !== 'pending') return { matchedCount: 0, modifiedCount: 0 };
          r.votes = { ...(r.votes || {}), [String(userId)]: vote };
          return { matchedCount: 1, modifiedCount: 1 };
        },
        async setBackupMessage(gid, id, { channelId, messageId }) {
          const r = this.requests.get(String(id));
          if (!r || r.guildId !== String(gid)) return { matchedCount: 0, modifiedCount: 0 };
          r.backupChannelId = channelId ? String(channelId) : null;
          r.backupMessageId = messageId ? String(messageId) : null;
          return { matchedCount: 1, modifiedCount: 1 };
        },
      },
      roster: {
        members: rosterStore,
        async findMember(gid, id) { void gid; return rosterStore[String(id)] ?? null; },
        async upsertMember(gid, id, record) { void gid; rosterStore[String(id)] = { userId: String(id), ...record }; return rosterStore[String(id)]; },
        async removeMember(gid, id) { void gid; const had = String(id) in rosterStore; delete rosterStore[String(id)]; return had; },
      },
      settings: {
        async getChannel(gid, key) { return key === 'leadersChat' ? 'room-1' : null; },
        async getMarathon() { return { active: marathonActive }; },
        async getPanel(gid, key) {
          if (key === 'guildHall') return { channelId: 'hall-chan', messageId: 'hall-msg' };
          if (key === 'teams') return { channelId: 'panel-chan', messageId: 'panel-msg' };
          return null;
        },
      },
    },
  };
  return { container, client, guild, dmSent, chamberSent, teamChanSent, panelEdits, deletedMessages, teams, rosterStore };
}

function interaction(customId, { userId = 'seeker-1', guild = null, client = null, values } = {}) {
  const replies = [];
  const updates = [];
  return {
    customId, custom_id: customId, guildId: 'g1', guild, client, values,
    user: { id: userId, username: 'seeker', globalName: 'Seeker Name' },
    member: { id: userId, displayName: 'Seeker Name', user: { username: 'seeker' } },
    reply: async (p) => { replies.push(p); },
    followUp: async (p) => { replies.push(p); },
    update: async (p) => { updates.push(p); },
    message: {
      id: 'msg-1',
      edits: [],
      deleted: false,
      async edit(payload) { this.edits.push(payload); },
      async delete() { this.deleted = true; },
    },
    async deferReply() { this.deferred = true; },
    replies, updates,
  };
}

const openTeam = () => ({
  teamId: 't1', teamNumber: 1, channelName: 'night-owls', channelId: 'chan-t1',
  members: { lead1: asLeader('lead1', 'Aria'), m1: asMember('m1', 'Bram') },
});
const leaderlessTeam = () => ({
  teamId: 't3', teamNumber: 3, channelName: 'hale-storm', channelId: 'chan-t3',
  members: { m31: asMember('m31', 'Mara'), m32: asMember('m32', 'Nils') },
});

const profiledLeader = (userId, displayName, profile) => ({ ...asLeader(userId, displayName), profile });
const searchTeam = (teamId, teamNumber, channelName, leaderProfile, extraMembers = {}) => ({
  teamId, teamNumber, channelName, channelId: `chan-${teamId}`,
  members: {
    [`${teamId}-lead`]: profiledLeader(`${teamId}-lead`, `Lead ${teamNumber}`, leaderProfile),
    ...extraMembers,
  },
});
const seekerProfile = {
  timezone: 'EST',
  category: { health_and_fitness: ['physical_health'] },
  goals: ['run'],
  habits: [],
};

test('guild hall panel is static info with a View Teams button', () => {
  const embed = buildGuildHallPanelEmbed();
  assert.match(embed.description, /TEAMS/);
  assert.match(embed.description, /Find and Join a Team/);
  assert.match(embed.description, /How Joining Works/);
  const buttons = buildGuildHallPanelComponents()[0].components;
  assert.equal(buttons.length, 3);
  assert.equal(buttons[0].customId, 'guildhall:panel:view_teams');
  assert.equal(buttons[0].label, 'View Teams');
  assert.equal(buttons[0].emoji, CUSTOM_EMOJIS.view);
  assert.equal(buttons[1].customId, 'guildhall:panel:search_teams');
  assert.equal(buttons[1].label, 'Search Teams');
  assert.equal(buttons[1].style, 'success', 'Search Teams is the green button');
  assert.equal(buttons[1].emoji, CUSTOM_EMOJIS.search);
  assert.equal(buttons[1].emoji.id, '1582420507750441161');
  assert.equal(buttons[2].customId, 'guildhall:panel:leave_team');
  assert.equal(buttons[2].label, 'Leave Team');
  assert.equal(buttons[2].style, 'danger');
  assert.equal(buttons[2].emoji.id, '1582201757570834562');
});

test('guild teams view lists spot hints and FULL marks', () => {
  const embed = buildGuildTeamsEmbed({ teams: [openTeam(), fullTeam('t2', 2, 'iron-wolves')], maxTeamSize: 12 });
  assert.match(embed.description, /AVAILABLE TEAMS/);
  assert.match(embed.description, /Team 1 \(#night-owls\)/);
  assert.match(embed.description, /10 spots open/);
  assert.match(embed.description, /Team 2 \(#iron-wolves\)/);
  assert.match(embed.description, /FULL/);
  assert.match(embed.description, /Led by Aria/);
  assert.equal(guildHallSpots(openTeam(), 12), 10);
  assert.equal(guildHallSpots(fullTeam('t2', 2, 'iron-wolves'), 12), 0);
});

test('guild teams view marks the current team and paginates by four', () => {
  const teams = Array.from({ length: 9 }, (_, i) => numberedTeam(i + 1));

  const marked = buildGuildTeamsEmbed({ teams, currentTeamId: 't2' });
  assert.match(marked.description, /Team 2 \(#team-2\) ◀ YOU/);
  assert.doesNotMatch(marked.description, /Team 1 \(#team-1\) ◀/);
  assert.match(marked.description, /Page 1 of 3\./);
  assert.doesNotMatch(marked.description, /Team 5 \(#team-5\)/, 'later pages are not listed on page 1');

  const pageTwo = buildGuildTeamsEmbed({ teams, currentTeamId: 't6', page: 1 });
  assert.match(pageTwo.description, /Team 6 \(#team-6\) ◀ YOU/);
  assert.match(pageTwo.description, /Page 2 of 3\./);
  assert.doesNotMatch(pageTwo.description, /Team 9 \(#team-9\)/);

  const unmarked = buildGuildTeamsEmbed({ teams });
  assert.doesNotMatch(unmarked.description, /◀ YOU/, 'no marker when the viewer is in no team');
});

test('invite embed names the seeker, the guild, and remaining spots', () => {
  const embed = buildGuildInviteEmbed({ seekerName: 'Seeker Name', team: openTeam(), spotsRemaining: 10 });
  const text = embed.description.replace(/\s+/g, ' ');
  assert.match(text, /Seeker Name requested to join/);
  assert.match(text, /10 spots left/);
});

test('View Teams opens the live guild list with a picker for every guild', async () => {
  const { container, client } = makeContainer({ teams: [openTeam(), fullTeam('t2', 2, 'iron-wolves'), leaderlessTeam()] });
  const handlers = createGuildHallHandlers(container);
  const tap = interaction('guildhall:panel:view_teams', { client });
  await handlers.handleComponent(tap, { customId: 'guildhall:panel:view_teams' });

  assert.equal(payloadText(tap.replies[0]).includes('AVAILABLE TEAMS'), true);
  assert.match(payloadText(tap.replies[0]), /10 spots/);
  const selectJson = firstSelect(tap.replies[0]);
  assert.equal(selectJson.custom_id, 'guildhall:join_select');
  assert.deepEqual(selectJson.options.map((o) => o.value), ['t1', 't2', 't3']);
  assert.equal(selectJson.options[1].description, 'FULL');
});

test('View Teams opens on the viewer’s own team page with their team marked', async () => {
  const teams = Array.from({ length: 9 }, (_, i) => numberedTeam(i + 1));
  teams[5].members.me1 = asMember('me1', 'Me');
  const { container, client } = makeContainer({ teams });
  const handlers = createGuildHallHandlers(container);

  const tap = interaction('guildhall:panel:view_teams', { client, userId: 'me1' });
  await handlers.handleComponent(tap, { customId: 'guildhall:panel:view_teams' });
  const text = payloadText(tap.replies[0]);
  assert.match(text, /Team 6 \(#team-6\) ◀ YOU/);
  assert.match(text, /Page 2 of 3\./);
  assert.doesNotMatch(text, /Team 1 \(#team-1\)/, 'opens on the own-team page, not the first page');
  const select = firstSelect(tap.replies[0]);
  assert.equal(select.custom_id, 'guildhall:join_select:1');
  assert.deepEqual(select.options.map((o) => o.value), ['t5', 't6', 't7', 't8']);
  const pageButtons = buttonComponents(tap.replies[0]).filter((c) => c.custom_id.startsWith('guildhall:teams_page:'));
  assert.deepEqual(pageButtons.map((c) => c.custom_id), ['guildhall:teams_page:0', 'guildhall:teams_page:2']);

  // Flipping pages updates in place and keeps the marker off other pages.
  const flip = interaction('guildhall:teams_page:0', { client, userId: 'me1' });
  await handlers.handleComponent(flip, { customId: 'guildhall:teams_page:0' });
  assert.match(payloadText(flip.updates[0]), /Page 1 of 3\./);
  assert.match(payloadText(flip.updates[0]), /Team 1 \(#team-1\)/);
  assert.doesNotMatch(payloadText(flip.updates[0]), /◀ YOU/);

  // Paging past either end clamps instead of erroring.
  const beyond = interaction('guildhall:teams_page:99', { client, userId: 'me1' });
  await handlers.handleComponent(beyond, { customId: 'guildhall:teams_page:99' });
  assert.match(payloadText(beyond.updates[0]), /Page 3 of 3\./);
  assert.match(payloadText(beyond.updates[0]), /Team 9 \(#team-9\)/);
});

test('View Teams for a member of no team opens the first page unmarked', async () => {
  const teams = Array.from({ length: 9 }, (_, i) => numberedTeam(i + 1));
  const { container, client } = makeContainer({ teams });
  const handlers = createGuildHallHandlers(container);

  const tap = interaction('guildhall:panel:view_teams', { client, userId: 'outsider' });
  await handlers.handleComponent(tap, { customId: 'guildhall:panel:view_teams' });

  assert.match(payloadText(tap.replies[0]), /Page 1 of 3\./);
  assert.match(payloadText(tap.replies[0]), /Team 1 \(#team-1\)/);
  assert.doesNotMatch(payloadText(tap.replies[0]), /◀ YOU/);
  assert.deepEqual(firstSelect(tap.replies[0]).options.map((o) => o.value), ['t1', 't2', 't3', 't4']);
});

test('View Teams lists full guilds too (browseable) and sworn members can look freely', async () => {
  const full = makeContainer({ teams: [fullTeam('t2', 2, 'iron-wolves')] });
  const handlersA = createGuildHallHandlers(full.container);
  const tapA = interaction('guildhall:panel:view_teams', { client: full.client });
  await handlersA.handleComponent(tapA, { customId: 'guildhall:panel:view_teams' });
  assert.match(payloadText(tapA.replies[0]), /FULL/);
  const fullSelect = firstSelect(tapA.replies[0]);
  assert.deepEqual(fullSelect.options.map((o) => o.value), ['t2']);

  const sworn = makeContainer({ teams: [openTeam()] });
  const handlersB = createGuildHallHandlers(sworn.container);
  const tapB = interaction('guildhall:panel:view_teams', { client: sworn.client, userId: 'm1' });
  await handlersB.handleComponent(tapB, { customId: 'guildhall:panel:view_teams' });
  assert.match(payloadText(tapB.replies[0]), /AVAILABLE TEAMS/);

  const leaderTap = interaction('guildhall:panel:view_teams', { client: sworn.client, userId: 'lead1' });
  await handlersB.handleComponent(leaderTap, { customId: 'guildhall:panel:view_teams' });
  assert.match(payloadText(leaderTap.replies[0]), /AVAILABLE TEAMS/);
});

test('picking a guild adds the Send Request button in place', async () => {
  const { container, client } = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(container);
  const tap = interaction('guildhall:join_select', { client, values: ['t1'] });
  await handlers.handleComponent(tap, { customId: 'guildhall:join_select' });

  assert.equal(tap.replies.length, 0);
  assert.equal(tap.updates.length, 1);
  // Picking a guild swaps the embed to that guild's roster view (fellowship style).
  assert.match(payloadText(tap.updates[0]), /TEAM ROSTER/);
  assert.match(payloadText(tap.updates[0]), /Aria/);
  const rows = actionRows(tap.updates[0]);
  assert.equal(rows[0].components[0].custom_id, 'guildhall:join_select');
  assert.equal(rows[1].components[0].custom_id, 'guildhall:back_to_teams');
  assert.equal(rows[1].components[0].label, 'Go Back');
  assert.equal(rows[1].components[0].emoji.name, CUSTOM_EMOJIS.go_back.name);
  assert.equal(rows[1].components[0].emoji.id, CUSTOM_EMOJIS.go_back.id);
  assert.equal(rows[1].components[1].custom_id, 'guildhall:invite:t1');
});

test('guild hall back button uses the go_back emoji', () => {
  const button = buildGuildHallBackButton();
  assert.equal(button.customId, 'guildhall:back_to_teams');
  assert.equal(button.label, 'Go Back');
  assert.equal(button.style, 'secondary');
  assert.equal(button.emoji, CUSTOM_EMOJIS.go_back);
});

test('Go Back from the team roster returns to the AVAILABLE TEAMS view in place', async () => {
  const { container, client } = makeContainer({ teams: [openTeam(), leaderlessTeam()] });
  const handlers = createGuildHallHandlers(container);

  const pick = interaction('guildhall:join_select', { client, values: ['t1'] });
  await handlers.handleComponent(pick, { customId: 'guildhall:join_select' });
  assert.match(payloadText(pick.updates[0]), /TEAM ROSTER/);

  const tap = interaction('guildhall:back_to_teams', { client });
  await handlers.handleComponent(tap, { customId: 'guildhall:back_to_teams' });

  assert.equal(tap.replies.length, 0);
  assert.equal(tap.updates.length, 1);
  assert.match(payloadText(tap.updates[0]), /AVAILABLE TEAMS/);
  assert.match(payloadText(tap.updates[0]), /Team 1 \(#night-owls\)/);
  assert.match(payloadText(tap.updates[0]), /10 spots open/);
  assert.doesNotMatch(payloadText(tap.updates[0]), /TEAM ROSTER/);
  const rows = actionRows(tap.updates[0]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].components[0].custom_id, 'guildhall:join_select');
  assert.deepEqual(rows[0].components[0].options.map((o) => o.value), ['t1', 't3']);
});

test('scores display on a 0-100 visual scale (backend stays 0-1)', () => {
  assert.equal(scoreTo100(1), 100);
  assert.equal(scoreTo100(0.67), 67);
  assert.equal(scoreTo100(0), 0);
  assert.equal(scoreTo100(1.5), 100, 'clamped');
  assert.equal(formatFitScore(0.89, 1), 'TimeZone 89 · Interests 100');
  assert.equal(formatFitScoreString('TZ: 0.89, Cat: 1.00'), 'TimeZone 89 · Interests 100');
  assert.equal(formatFitScoreString('unparseable'), 'unparseable');
});

test('search omission is relative: keeps guilds at >=50% of the best combined score', () => {
  const r = (n, tzScore, catScore) => ({ team: { teamNumber: n }, tzScore, catScore });
  // Weak field: 20 is the best available, so 15 and 10 (50% of best) still show.
  assert.deepEqual(
    filterGuildSearchResults([r(1, 0.2, 0), r(2, 0.15, 0), r(3, 0.1, 0)]).map((x) => x.team.teamNumber),
    [1, 2, 3],
  );
  // Strong field: 20 and 10 are comparatively poor next to 100/90/80 and drop out.
  assert.deepEqual(
    filterGuildSearchResults([r(1, 1, 1), r(2, 0.9, 0.9), r(3, 0.8, 0.8), r(4, 0.2, 0), r(5, 0.1, 0)]).map((x) => x.team.teamNumber),
    [1, 2, 3],
  );
  // Combined score is the average of the two dimensions.
  assert.deepEqual(
    filterGuildSearchResults([r(1, 1, 1), r(2, 0.67, 0)]).map((x) => x.team.teamNumber),
    [1],
    'TZ-only 67 averages 33.5 against a perfect 100',
  );
  assert.deepEqual(filterGuildSearchResults([r(1, 0, 0), r(2, 0, 0)]), [], 'all-zero field shows nothing');
  assert.deepEqual(filterGuildSearchResults([]), []);
});

test('Search Teams shows only suitable guilds, ranked, with a picker', async () => {
  const perfect = searchTeam('t2', 2, 'alpha', { timezone: 'EST', category: { health_and_fitness: ['physical_health'] } });
  const tzOnly = searchTeam('t1', 1, 'beta', { timezone: 'PST', category: { business_and_finance: ['career_and_economics'] } });
  const zero = searchTeam('t3', 3, 'gamma', { timezone: 'JST', category: { business_and_finance: ['career_and_economics'] } });
  const world = makeContainer({
    teams: [tzOnly, perfect, zero, leaderlessTeam(), fullTeam('t9', 9, 'full-house')],
    rosterMembers: { 'seeker-1': { userId: 'seeker-1', kind: 'member', profile: seekerProfile } },
  });
  // Give the full team's leader a perfect-matching profile: still excluded (full).
  world.teams[4].members['t9-leader'].profile = { timezone: 'EST', category: { health_and_fitness: ['physical_health'] } };
  const handlers = createGuildHallHandlers(world.container);
  const tap = interaction('guildhall:panel:search_teams', { client: world.client });
  await handlers.handleComponent(tap, { customId: 'guildhall:panel:search_teams' });

  assert.equal(tap.deferred, true, 'defers (thinking) while scoring');
  const allText = payloadText(tap.replies[0]);
  assert.match(allText, /## Suitable Teams/);
  assert.doesNotMatch(allText.slice(0, allText.indexOf('**⟡ Team**')), /╭|```/, 'no boxed banner that long lines overflow');
  assert.match(allText, /\*\*TimeZone\*\* and \*\*Interests\*\* fit \(0–100\)/);
  // Beta (TZ 67 · Interests 0, combined 33.5) is omitted relative to Alpha's perfect 100.
  assert.equal(countMatches(allText, /\*\*⟡ Team\*\*/g), 1, 'only the perfect match survives the 50% relative cut');
  assert.equal(countMatches(allText, /\*\*▸ Fit\*\*/g), 1);
  assert.match(allText, /\*\*⟡ Team\*\*\n```markdown\n# Team 2 \(#alpha\)\n\* 1\/12 members\n```/);
  assert.match(allText, /\*\*▸ Fit\*\*\n```\nTimeZone: 100\nInterests: 100\n```/);
  assert.doesNotMatch(allText, /\*\*​\*\*/m, 'invisible spacer field is dropped');
  assert.doesNotMatch(allText, /Lead 2|Lead 1/, 'no leader shown');
  assert.doesNotMatch(allText, /#gamma/, 'zero-score guilds are hidden');
  assert.doesNotMatch(allText, /#beta/, 'guilds under 50% of the best combined score are hidden');
  assert.doesNotMatch(allText, /#hale-storm/, 'leaderless guilds with no profiled members have no score and are hidden');
  assert.doesNotMatch(allText, /#full-house/, 'full guilds are hidden');

  const selectJson = firstSelect(tap.replies[0]);
  assert.equal(selectJson.custom_id, 'guildhall:search_select:0');
  assert.deepEqual(selectJson.options.map((o) => o.value), ['t2'], 'picker only offers guilds that passed the relative cut');
  assert.match(selectJson.options[0].description, /TimeZone 100 · Interests 100 · 1\/12 members/);
  assert.equal(actionRows(tap.replies[0]).length, 1, 'no pagination row when everything fits on one page');
});

test('Search Teams paginates at 4 guilds per page with Previous/Next buttons', async () => {
  const matching = { timezone: 'EST', category: { health_and_fitness: ['physical_health'] } };
  const teams = [1, 2, 3, 4, 5, 6].map((n) => searchTeam(`tp${n}`, n, `chan-${n}`, matching));
  const world = makeContainer({
    teams,
    rosterMembers: { 'seeker-1': { userId: 'seeker-1', kind: 'member', profile: seekerProfile } },
  });
  const handlers = createGuildHallHandlers(world.container);

  const tap = interaction('guildhall:panel:search_teams', { client: world.client });
  await handlers.handleComponent(tap, { customId: 'guildhall:panel:search_teams' });
  const page1 = payloadText(tap.replies[0]);
  assert.match(page1, /Page 1 of 2\./);
  assert.equal(countMatches(page1, /\*\*⟡ Team\*\*/g), 4, '4 teams per page');
  assert.equal(countMatches(page1, /\*\*▸ Fit\*\*/g), 4);
  assert.match(page1, /# Team 1 \(#chan-1\)/);
  assert.match(page1, /# Team 4 \(#chan-4\)/);
  assert.equal(actionRows(tap.replies[0]).length, 2, 'picker row + pagination row');
  const page1Select = firstSelect(tap.replies[0]);
  assert.deepEqual(page1Select.options.map((o) => o.value), ['tp1', 'tp2', 'tp3', 'tp4']);
  const page1Buttons = actionRows(tap.replies[0])[1].components;
  assert.equal(page1Buttons[0].label, 'Previous');
  assert.equal(page1Buttons[0].disabled, true);
  assert.equal(page1Buttons[0].emoji.name, 'chevron_left');
  assert.equal(page1Buttons[1].label, 'Next');
  assert.notEqual(page1Buttons[1].disabled, true);
  assert.equal(page1Buttons[1].custom_id, 'guildhall:search_page:1');
  assert.equal(page1Buttons[1].emoji.name, 'chevron_right');

  const nextTap = interaction('guildhall:search_page:1', { client: world.client });
  await handlers.handleComponent(nextTap, { customId: 'guildhall:search_page:1' });
  assert.equal(nextTap.updates.length, 1, 'pagination updates the same message in place');
  const page2 = payloadText(nextTap.updates[0]);
  assert.match(page2, /Page 2 of 2\./);
  assert.equal(countMatches(page2, /\*\*⟡ Team\*\*/g), 2, 'remaining 2 teams on page 2');
  assert.match(page2, /# Team 5 \(#chan-5\)/);
  const page2Select = firstSelect(nextTap.updates[0]);
  assert.deepEqual(page2Select.options.map((o) => o.value), ['tp5', 'tp6']);
  const page2Buttons = actionRows(nextTap.updates[0])[1].components;
  assert.notEqual(page2Buttons[0].disabled, true);
  assert.equal(page2Buttons[0].custom_id, 'guildhall:search_page:0');
  assert.equal(page2Buttons[1].disabled, true, 'Next disabled on the last page');

  const prevTap = interaction('guildhall:search_page:0', { client: world.client });
  await handlers.handleComponent(prevTap, { customId: 'guildhall:search_page:0' });
  assert.match(payloadText(prevTap.updates[0]), /Page 1 of 2\./);
  assert.match(payloadText(prevTap.updates[0]), /# Team 1 \(#chan-1\)/);

  // Picking from page 2 and pressing Go Back returns to page 2 of the search.
  const nextAgain = interaction('guildhall:search_page:1', { client: world.client });
  await handlers.handleComponent(nextAgain, { customId: 'guildhall:search_page:1' });
  const page2SelectAgain = firstSelect(nextAgain.updates[0]);
  assert.equal(page2SelectAgain.custom_id, 'guildhall:search_select:1');
  const pickPage2 = interaction('guildhall:search_select:1', { client: world.client, values: ['tp5'] });
  await handlers.handleComponent(pickPage2, { customId: 'guildhall:search_select:1' });
  const pickRows = actionRows(pickPage2.updates[0]);
  assert.equal(pickRows[1].components[0].custom_id, 'guildhall:back_to_search:1');
  const backToPage2 = interaction('guildhall:back_to_search:1', { client: world.client });
  await handlers.handleComponent(backToPage2, { customId: 'guildhall:back_to_search:1' });
  assert.match(payloadText(backToPage2.updates[0]), /Page 2 of 2\./);
  assert.match(payloadText(backToPage2.updates[0]), /# Team 5 \(#chan-5\)/);
});

test('picking a guild from Search results opens its roster with Go Back + Send Request (same as View Teams)', async () => {
  const perfect = searchTeam('t2', 2, 'alpha', { timezone: 'EST', category: { health_and_fitness: ['physical_health'] } });
  const world = makeContainer({
    teams: [perfect],
    rosterMembers: { 'seeker-1': { userId: 'seeker-1', kind: 'member', profile: seekerProfile } },
  });
  const handlers = createGuildHallHandlers(world.container);
  const searchTap = interaction('guildhall:panel:search_teams', { client: world.client });
  await handlers.handleComponent(searchTap, { customId: 'guildhall:panel:search_teams' });
  const selectJson = firstSelect(searchTap.replies[0]);

  const pick = interaction(selectJson.custom_id, { client: world.client, values: ['t2'] });
  await handlers.handleComponent(pick, { customId: selectJson.custom_id });
  assert.match(payloadText(pick.updates[0]), /TEAM ROSTER/);
  const rows = actionRows(pick.updates[0]);
  assert.equal(rows[0].components[0].custom_id, 'guildhall:search_select:0', 'roster picker keeps the search origin');
  assert.equal(rows[1].components[0].custom_id, 'guildhall:back_to_search:0');
  assert.equal(rows[1].components[1].custom_id, 'guildhall:invite:t2');
  assert.equal(rows[1].components[1].label, 'Send Request');

  const backTap = interaction('guildhall:back_to_search:0', { client: world.client });
  await handlers.handleComponent(backTap, { customId: 'guildhall:back_to_search:0' });
  assert.match(payloadText(backTap.updates[0]), /## Suitable Teams/, 'Go Back returns to search results, not the full guild list');
  assert.match(payloadText(backTap.updates[0]), /# Team 2 \(#alpha\)/);
});

test('Search Teams scores leaderless guilds by their whole roster', async () => {
  const leaderless = {
    teamId: 't3', teamNumber: 3, channelName: 'hale-storm', channelId: 'chan-t3',
    members: {
      m31: { ...asMember('m31', 'Mara'), profile: seekerProfile },
      m32: { ...asMember('m32', 'Nils'), profile: seekerProfile },
    },
  };
  const world = makeContainer({
    teams: [leaderless],
    rosterMembers: { 'seeker-1': { userId: 'seeker-1', kind: 'leader', profile: seekerProfile } },
  });
  const handlers = createGuildHallHandlers(world.container);
  const tap = interaction('guildhall:panel:search_teams', { client: world.client });
  await handlers.handleComponent(tap, { customId: 'guildhall:panel:search_teams' });
  const text = payloadText(tap.replies[0]);
  assert.match(text, /# Team 3 \(#hale-storm\)/);
  assert.match(text, /TimeZone: 100\nInterests: 100/);
  assert.match(text, /\* 2\/12 members/);
  const selectJson = firstSelect(tap.replies[0]);
  assert.deepEqual(selectJson.options.map((o) => o.value), ['t3']);
});

test('Search Teams without a profile says so and spawns no picker', async () => {
  const world = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(world.container);
  const tap = interaction('guildhall:panel:search_teams', { client: world.client });
  await handlers.handleComponent(tap, { customId: 'guildhall:panel:search_teams' });
  assert.match(payloadText(tap.replies[0]), /don't have a profile yet|no profile yet/);
  assert.equal(actionRows(tap.replies[0]).length, 0, 'no picker without a profile');
});

test('Search Teams excludes the searcher’s own guild', async () => {
  const own = searchTeam('t1', 1, 'mine', { timezone: 'EST', category: { health_and_fitness: ['physical_health'] } });
  own.members['seeker-1'] = { ...asMember('seeker-1', 'Seeker Name'), profile: seekerProfile };
  const other = searchTeam('t2', 2, 'theirs', { timezone: 'EST', category: { health_and_fitness: ['physical_health'] } });
  const world = makeContainer({ teams: [own, other] });
  const handlers = createGuildHallHandlers(world.container);
  const tap = interaction('guildhall:panel:search_teams', { client: world.client });
  await handlers.handleComponent(tap, { customId: 'guildhall:panel:search_teams' });
  const allText = payloadText(tap.replies[0]);
  assert.doesNotMatch(allText, /#mine/);
  assert.match(allText, /#theirs/);
});

test('sending a petition DMs the leader and backs up in the audience chamber (marathon off)', async () => {
  const { container, client, guild, dmSent, chamberSent, teamChanSent } = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(container);
  const tap = interaction('guildhall:invite:t1', { client, guild });
  await handlers.handleComponent(tap, { customId: 'guildhall:invite:t1' });

  assert.equal(dmSent.length, 1);
  assert.equal(dmSent[0][0], 'lead1', 'the DM goes to the guild leader');
  assert.match(payloadText(dmSent[0][1]).replace(/\s+/g, ' '), /Seeker Name requested to join/);
  assert.equal(chamberSent.length, 1);
  assert.match(payloadText(chamberSent[0]), /^<@lead1>/, 'chamber backup pings the leader');
  assert.equal(teamChanSent.length, 0);
  assert.equal(tap.updates.length, 1);
  assert.equal(actionRows(tap.updates[0]).length, 0);
  assert.match(payloadText(tap.updates[0]), /sent to the team leader/);
});

test('during a marathon the backup goes to the team channel instead of the chamber', async () => {
  const { container, client, guild, dmSent, chamberSent, teamChanSent } = makeContainer({ teams: [openTeam()], marathonActive: true });
  const handlers = createGuildHallHandlers(container);
  const tap = interaction('guildhall:invite:t1', { client, guild });
  await handlers.handleComponent(tap, { customId: 'guildhall:invite:t1' });

  assert.equal(dmSent.length, 1);
  assert.equal(teamChanSent.length, 1);
  assert.equal(chamberSent.length, 0);
});

test('invite guards: full guild and leaderless guild refuse; sworn seeker petitions as betrayal', async () => {
  const teams = [fullTeam('t2', 2, 'iron-wolves'), leaderlessTeam(), openTeam()];
  const { container, client, guild, dmSent } = makeContainer({ teams });
  const handlers = createGuildHallHandlers(container);

  const full = interaction('guildhall:invite:t2', { client, guild });
  await handlers.handleComponent(full, { customId: 'guildhall:invite:t2' });
  assert.match(payloadText(full.replies[0]).replace(/\s+/g,' '), /no open spots/);

  const leaderless = interaction('guildhall:invite:t3', { client, guild });
  await handlers.handleComponent(leaderless, { customId: 'guildhall:invite:t3' });
  assert.match(payloadText(leaderless.replies[0]).replace(/\s+/g, ' '), /no leader to review your request/);

  assert.equal(dmSent.length, 0);

  // m31 is joined Team 3: petitioning Team 1 is betrayal — allowed to send,
  // with mocking copy to the leader and a warning back to the seeker.
  const sworn = interaction('guildhall:invite:t1', { client, guild, userId: 'm31' });
  await handlers.handleComponent(sworn, { customId: 'guildhall:invite:t1' });
  assert.equal(dmSent.length, 1);
  assert.match(payloadText(dmSent[0][1]), /currently in Team 3/);
  assert.match(payloadText(sworn.updates[0]), /will move you if accepted/);
  assert.equal(actionRows(sworn.updates[0]).length, 0);
});

test('petitioning your own guild is refused', async () => {
  const { container, client, guild, dmSent } = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(container);
  const tap = interaction('guildhall:invite:t1', { client, guild, userId: 'm1' });
  await handlers.handleComponent(tap, { customId: 'guildhall:invite:t1' });

  assert.match(payloadText(tap.replies[0]), /already in Team 1/);
  assert.equal(dmSent.length, 0);
});

test('refreshStoredTeamsPanel edits only the teams panel (guild hall is static)', async () => {
  const { container, client, panelEdits } = makeContainer({ teams: [openTeam()] });
  const ok = await refreshStoredTeamsPanel(container, { client, guildId: 'g1' });

  assert.equal(ok, true);
  assert.equal(panelEdits.length, 1);
  assert.equal(panelEdits[0].flags, 32768, 'Components V2 flag set');
  assert.match(JSON.stringify(panelEdits[0].components[0].toJSON()), /Team Management/);
});

test('Leave Team: members get a confirmation, the owner is redirected to forsake properly', async () => {
  const world = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(world.container);

  const memberTap = interaction('guildhall:panel:leave_team', { client: world.client, userId: 'm1' });
  await handlers.handleComponent(memberTap, { customId: 'guildhall:panel:leave_team' });
  assert.match(payloadText(memberTap.replies[0]).replace(/\s+/g, ' '), /Leave Team 1/);
  const buttons = buttonComponents(memberTap.replies[0]).map((c) => c.custom_id);
  assert.deepEqual(buttons, ['guildhall:leave_team_confirm', 'guildhall:leave_team_cancel']);

  const leaderTap = interaction('guildhall:panel:leave_team', { client: world.client, userId: 'lead1' });
  await handlers.handleComponent(leaderTap, { customId: 'guildhall:panel:leave_team' });
  assert.match(payloadText(leaderTap.replies[0]), /owner of this team/);
  assert.match(payloadText(leaderTap.replies[0]).replace(/\s+/g,' '), /leader-hub/);
});

test('Leave Team: a co-leader gets the member confirmation and can leave', async () => {
  const team = openTeam();
  team.ownerUserId = 'lead1';
  team.members.co1 = asLeader('co1', 'Cleo');
  const world = makeContainer({ teams: [team] });
  const handlers = createGuildHallHandlers(world.container);

  const coTap = interaction('guildhall:panel:leave_team', { client: world.client, userId: 'co1' });
  await handlers.handleComponent(coTap, { customId: 'guildhall:panel:leave_team' });
  assert.match(payloadText(coTap.replies[0]).replace(/\s+/g, ' '), /Leave Team 1/);
  assert.deepEqual(buttonComponents(coTap.replies[0]).map((c) => c.custom_id), ['guildhall:leave_team_confirm', 'guildhall:leave_team_cancel']);

  const confirm = interaction('guildhall:leave_team_confirm', { client: world.client, userId: 'co1', guild: world.guild });
  await handlers.handleComponent(confirm, { customId: 'guildhall:leave_team_confirm' });
  assert.equal(world.teams[0].members.co1, undefined, 'co-leader removed from the team');
  assert.equal(world.teams[0].members.lead1.roleTitle, 'Team Leader', 'owner untouched');
  assert.equal(world.teams[0].ownerUserId, 'lead1');
});

test('confirming quit leaves the team (message edited in place); cancelling stays', async () => {
  const world = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(world.container);

  const cancel = interaction('guildhall:leave_team_cancel', { client: world.client, userId: 'm1' });
  await handlers.handleComponent(cancel, { customId: 'guildhall:leave_team_cancel' });
  assert.match(payloadText(cancel.updates[0]).replace(/\s+/g,' '), /No changes were made/);
  assert.equal(actionRows(cancel.updates[0]).length, 0);
  assert.ok(world.teams[0].members.m1);

  const confirm = interaction('guildhall:leave_team_confirm', { client: world.client, userId: 'm1', guild: world.guild });
  await handlers.handleComponent(confirm, { customId: 'guildhall:leave_team_confirm' });
  assert.equal(world.teams[0].members.m1, undefined);
  assert.equal(actionRows(confirm.updates[0]).length, 0);
  assert.match(payloadText(confirm.updates[0]), /You (left|have left) Team 1|Left Team 1/);
});

function leaderSeekerTap(customId, world) {
  const tap = interaction(customId, { client: world.client, guild: world.guild, userId: 'boss-1' });
  tap.member = { id: 'boss-1', displayName: 'Boss', user: { username: 'boss' }, roles: [{ name: 'Team Leader' }] };
  return tap;
}

test('a team leader petitioning a led guild is refused explicitly', async () => {
  const world = makeContainer({ teams: [openTeam()], fetchTitle: 'Team Leader' });
  const handlers = createGuildHallHandlers(world.container);
  const tap = leaderSeekerTap('guildhall:invite:t1', world);
  await handlers.handleComponent(tap, { customId: 'guildhall:invite:t1' });

  assert.match(payloadText(tap.replies[0]).replace(/\s+/g, ' '), /team that has no leader/);
  assert.equal(world.dmSent.length, 0);
  assert.equal(world.container.repositories.joinRequests.requests.size, 0);
});

test('a team leader petitioning a leaderless guild (marathon off) goes to a moderator chamber', async () => {
  const world = makeContainer({ teams: [leaderlessTeam()], fetchTitle: 'Team Leader' });
  const handlers = createGuildHallHandlers(world.container);
  const tap = leaderSeekerTap('guildhall:invite:t3', world);
  await handlers.handleComponent(tap, { customId: 'guildhall:invite:t3' });

  assert.equal(world.dmSent.length, 0);
  assert.equal(world.chamberSent.length, 1);
  assert.match(payloadText(world.chamberSent[0]).replace(/\s+/g, ' '), /spots left open/);
  assert.match(payloadText(tap.updates[0]), /sent to the moderators/);
  const buttons = buttonComponents(world.chamberSent[0]);
  assert.ok(buttons[0].custom_id.startsWith('guildhall:decision:'));
  const stored = [...world.container.repositories.joinRequests.requests.values()][0];
  assert.equal(stored.mode, 'council');
  assert.equal(stored.seekerStanding, 'leader');
});

test('council accepts a team leader into a leaderless guild as its leader', async () => {
  const world = makeContainer({ teams: [leaderlessTeam()], fetchTitle: 'Team Leader' });
  const handlers = createGuildHallHandlers(world.container);
  const tap = leaderSeekerTap('guildhall:invite:t3', world);
  await handlers.handleComponent(tap, { customId: 'guildhall:invite:t3' });
  const chamberButtons = buttonComponents(world.chamberSent[0]);
  const acceptId = chamberButtons.find((b) => b.custom_id.endsWith(':accept')).custom_id;

  const mod = interaction(acceptId, { client: world.client, guild: world.guild, userId: 'mod-1' });
  mod.member = { id: 'mod-1', displayName: 'Mod', user: { username: 'mod' }, roles: [{ name: 'Mod' }] };
  mod.message.id = 'chamber-msg-1';
  await handlers.handleComponent(mod, { customId: acceptId });

  assert.equal(world.teams[0].members['boss-1'].roleTitle, 'Team Leader');
  // Clicked copy was the chamber message itself: deleted, not edited.
  assert.equal(mod.message.deleted, true);
  assert.equal(mod.message.edits.length, 0);
  const seekerDm = world.dmSent.find(([id]) => id === 'boss-1');
  assert.ok(seekerDm);
  assert.match(payloadText(seekerDm[1]), /now in Team 3|joined Team 3/);
});

test('marathon leaderless petition opens a vote panel in the team channel', async () => {
  const team = leaderlessTeam();
  team.roleId = 'role-t3';
  const world = makeContainer({ teams: [team], marathonActive: true, fetchTitle: 'Team Leader' });
  const handlers = createGuildHallHandlers(world.container);
  const tap = leaderSeekerTap('guildhall:invite:t3', world);
  await handlers.handleComponent(tap, { customId: 'guildhall:invite:t3' });

  assert.equal(world.dmSent.length, 0);
  assert.equal(world.chamberSent.length, 0);
  assert.equal(world.teamChanSent.length, 1);
  assert.match(payloadText(world.teamChanSent[0]), /Accept 0/);
  assert.match(payloadText(world.teamChanSent[0]).replace(/\s+/g, ' '), /2 to vote/);
  assert.match(payloadText(world.teamChanSent[0]), /^<@&role-t3>/, 'vote panel pings the Team role');
  assert.match(payloadText(tap.updates[0]).replace(/\s+/g, ' '), /sent to the team for a vote/);
  const stored = [...world.container.repositories.joinRequests.requests.values()][0];
  assert.equal(stored.mode, 'vote');
  assert.deepEqual(stored.voterIds, ['m31', 'm32']);
});

async function startVote(world, handlers) {
  const tap = leaderSeekerTap('guildhall:invite:t3', world);
  await handlers.handleComponent(tap, { customId: 'guildhall:invite:t3' });
  const panel = world.teamChanSent[0];
  const buttons = buttonComponents(panel);
  return {
    acceptId: buttons.find((b) => b.custom_id.endsWith(':accept')).custom_id,
    denyId: buttons.find((b) => b.custom_id.endsWith(':deny')).custom_id,
  };
}

function voteTap(customId, world, userId) {
  const tap = interaction(customId, { client: world.client, guild: world.guild, userId });
  tap.member = { id: userId, displayName: userId, user: { username: userId } };
  return tap;
}

test('votes tally on the panel, can change, and finalize only when all voted (deny path)', async () => {
  const world = makeContainer({ teams: [leaderlessTeam()], marathonActive: true, fetchTitle: 'Team Leader' });
  const handlers = createGuildHallHandlers(world.container);
  const { acceptId, denyId } = await startVote(world, handlers);

  const first = voteTap(acceptId, world, 'm31');
  await handlers.handleComponent(first, { customId: acceptId });
  assert.match(payloadText(first.message.edits[0]), /Accept 1/);
  assert.equal(world.teams[0].members['boss-1'], undefined);

  // Changing vote accept -> deny flips the tally, still pending.
  const change = voteTap(denyId, world, 'm31');
  await handlers.handleComponent(change, { customId: denyId });
  const flipped = payloadText(change.message.edits[0]);
  assert.match(flipped, /Accept 0/);
  assert.match(flipped, /Deny 1/);

  // Last voter denies: finalized denied, seeker DMed, panel buttons cleared.
  const last = voteTap(denyId, world, 'm32');
  await handlers.handleComponent(last, { customId: denyId });
  assert.equal(world.teams[0].members['boss-1'], undefined);
  assert.equal(actionRows(last.message.edits[0]).length, 0);
  assert.match(payloadText(last.message.edits[0]), /Request denied|request.*denied|denied/);
  const seekerDm = world.dmSent.find(([id]) => id === 'boss-1');
  assert.ok(seekerDm);
  assert.match(payloadText(seekerDm[1]).replace(/\s+/g,' '), /was denied/);
});

test('unanimous accept votes swear the petitioner in as leader', async () => {
  const world = makeContainer({ teams: [leaderlessTeam()], marathonActive: true, fetchTitle: 'Team Leader' });
  const handlers = createGuildHallHandlers(world.container);
  const { acceptId } = await startVote(world, handlers);

  await handlers.handleComponent(voteTap(acceptId, world, 'm31'), { customId: acceptId });
  const finisher = voteTap(acceptId, world, 'm32');
  await handlers.handleComponent(finisher, { customId: acceptId });

  assert.equal(world.teams[0].members['boss-1']?.roleTitle, 'Team Leader');
  assert.match(payloadText(finisher.message.edits[0]), /Request approved|request.*approved|approved/);
  const seekerDm = world.dmSent.find(([id]) => id === 'boss-1');
  assert.match(payloadText(seekerDm[1]), /now in Team 3|joined Team 3/);
});

test('non-members cannot vote on a guild petition', async () => {
  const world = makeContainer({ teams: [leaderlessTeam()], marathonActive: true, fetchTitle: 'Team Leader' });
  const handlers = createGuildHallHandlers(world.container);
  const { acceptId } = await startVote(world, handlers);

  const outsider = voteTap(acceptId, world, 'rando-1');
  await handlers.handleComponent(outsider, { customId: acceptId });
  assert.match(outsider.replies[0].content, /Only members of this team may vote on this request/);
});

async function sendInvite(world, handlers) {
  const tap = interaction('guildhall:invite:t1', { client: world.client, guild: world.guild });
  await handlers.handleComponent(tap, { customId: 'guildhall:invite:t1' });
  const buttons = buttonComponents(world.dmSent[0][1]);
  const buttonIds = buttons.map((b) => b.custom_id);
  const acceptId = buttonIds.find((id) => id.endsWith(':accept'));
  const denyId = buttonIds.find((id) => id.endsWith(':deny'));
  return { requestId: acceptId.split(':')[2], acceptId, denyId };
}

test('invite carries Accept/Deny buttons bound to a pending request', async () => {
  const world = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(world.container);
  const { requestId, acceptId, denyId } = await sendInvite(world, handlers);

  assert.ok(acceptId.startsWith(`guildhall:decision:${requestId}:`));
  assert.ok(denyId.startsWith(`guildhall:decision:${requestId}:`));
  const stored = world.container.repositories.joinRequests.requests.get(requestId);
  assert.equal(stored.status, 'pending');
  assert.equal(stored.seekerUserId, 'seeker-1');
  assert.equal(stored.teamId, 't1');
});

test('leader accepts from DM: seeker sworn, seeker DMed, clicked message edited', async () => {
  const world = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(world.container);
  const { acceptId, requestId } = await sendInvite(world, handlers);

  const click = interaction(acceptId, { client: world.client, userId: 'lead1' });
  click.guild = null;
  click.member = null;
  await handlers.handleComponent(click, { customId: acceptId });

  assert.ok(world.teams[0].members['seeker-1']);
  assert.equal(world.container.repositories.joinRequests.requests.get(requestId).status, 'accepted');
  assert.equal(click.message.edits.length, 1);
  assert.equal(actionRows(click.message.edits[0]).length, 0);
  assert.match(payloadText(click.message.edits[0]).replace(/\s+/g, ' '), /Request approved|request.*approved|approved/);
  const seekerDm = world.dmSent.find(([id]) => id === 'seeker-1');
  assert.ok(seekerDm);
  assert.match(payloadText(seekerDm[1]).replace(/\s+/g, ' '), /request was approved|now in Team 1/);
  // Deferred response is settled (no eternal "Thinking...").
  assert.match(click.replies[0].content, /Request approved|request.*approved|approved/);
  // The audience-chamber backup copy is deleted once decided.
  assert.deepEqual(world.deletedMessages, ['chamber-msg-1']);
});

test('decision edit on an existing V2 invite keeps the V2 container with no action rows', async () => {
  const world = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(world.container);
  const { acceptId } = await sendInvite(world, handlers);

  const click = interaction(acceptId, { client: world.client, userId: 'lead1' });
  click.guild = null;
  click.member = null;
  click.message = {
    id: 'msg-1',
    flags: 32768,
    components: [{
      type: 17,
      accent_color: 0x242429,
      components: [
        { type: 10, content: 'old invite' },
        { type: 1, components: [{ type: 2, style: 1, custom_id: acceptId, label: 'Accept' }] },
      ],
    }],
    edits: [],
    async edit(payload) { this.edits.push(payload); },
  };
  await handlers.handleComponent(click, { customId: acceptId });

  assert.equal(click.message.edits.length, 1);
  const payload = click.message.edits[0];
  assert.equal(payload.flags, 32768);
  assert.equal(payload.content, undefined);
  assert.equal(payload.embeds, undefined);
  assert.equal(containerJson(payload)?.type, 17);
  assert.equal(actionRows(payload).length, 0);
  assert.match(payloadText(payload), /Request approved|request.*approved|approved/);
});

test('leader denies from DM: seeker not added and seeker DMed the denial', async () => {
  const world = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(world.container);
  const { denyId, requestId } = await sendInvite(world, handlers);

  const click = interaction(denyId, { client: world.client, userId: 'lead1' });
  click.guild = null;
  click.member = null;
  await handlers.handleComponent(click, { customId: denyId });

  assert.equal(world.teams[0].members['seeker-1'], undefined);
  assert.equal(world.container.repositories.joinRequests.requests.get(requestId).status, 'denied');
  const seekerDm = world.dmSent.find(([id]) => id === 'seeker-1');
  assert.ok(seekerDm);
  assert.match(payloadText(seekerDm[1]).replace(/\s+/g,' '), /was denied/);
  assert.equal(actionRows(click.message.edits[0]).length, 0);
});

test('only the guild leaders or a moderator may answer a petition', async () => {
  const world = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(world.container);
  const { acceptId, requestId } = await sendInvite(world, handlers);

  const stranger = interaction(acceptId, { client: world.client, userId: 'rando-1', guild: world.guild });
  stranger.member = { id: 'rando-1', displayName: 'Rando', user: { username: 'rando' }, roles: [{ name: 'Team Member' }] };
  await handlers.handleComponent(stranger, { customId: acceptId });
  assert.match(stranger.replies[0].content, /Only that team’s leaders or a moderator may respond to this request/);
  assert.equal(world.teams[0].members['seeker-1'], undefined);
  assert.equal(world.container.repositories.joinRequests.requests.get(requestId).status, 'pending');

  const mod = interaction(acceptId, { client: world.client, userId: 'mod-1', guild: world.guild });
  mod.member = { id: 'mod-1', displayName: 'Mod', user: { username: 'mod' }, roles: [{ name: 'Mod' }] };
  await handlers.handleComponent(mod, { customId: acceptId });
  assert.ok(world.teams[0].members['seeker-1']);
  assert.equal(world.container.repositories.joinRequests.requests.get(requestId).status, 'accepted');
});

test('answering twice reports already answered and changes nothing more', async () => {
  const world = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(world.container);
  const { denyId } = await sendInvite(world, handlers);

  const first = interaction(denyId, { client: world.client, userId: 'lead1' });
  first.guild = null;
  first.member = null;
  await handlers.handleComponent(first, { customId: denyId });

  const second = interaction(denyId, { client: world.client, userId: 'lead1' });
  second.guild = null;
  second.member = null;
  await handlers.handleComponent(second, { customId: denyId });
  assert.match(second.replies[0].content, /already been answered/);
  assert.equal(world.teams[0].members['seeker-1'], undefined);
});

test('a second petition to the same guild is refused while one is pending', async () => {
  const world = makeContainer({ teams: [openTeam()] });
  const handlers = createGuildHallHandlers(world.container);
  await sendInvite(world, handlers);
  const dmCount = world.dmSent.length;

  const again = interaction('guildhall:invite:t1', { client: world.client, guild: world.guild });
  await handlers.handleComponent(again, { customId: 'guildhall:invite:t1' });
  assert.match(again.replies[0].content, /request to join Team 1 has already been sent/);
  assert.equal(world.dmSent.length, dmCount);
});

test('accepting a betrayal petition transfers the seeker out of their old guild', async () => {
  const seekerProfile = { timezone: 'EST', goals: ['keep my profile'] };
  const sourceTeam = {
    teamId: 't5', teamNumber: 5, channelName: 'src', channelId: 'chan-t5',
    members: { lead5: asLeader('lead5', 'Boss Five'), 'seeker-1': { ...asMember('seeker-1', 'Seeker Name'), profile: seekerProfile } },
  };
  const world = makeContainer({ teams: [openTeam(), sourceTeam] });
  const handlers = createGuildHallHandlers(world.container);
  const { acceptId } = await sendInvite(world, handlers);

  const click = interaction(acceptId, { client: world.client, userId: 'lead1' });
  click.guild = null;
  click.member = null;
  await handlers.handleComponent(click, { customId: acceptId });

  assert.equal(world.teams[1].members['seeker-1'], undefined);
  assert.ok(world.teams[0].members['seeker-1']);
  assert.deepEqual(world.teams[0].members['seeker-1'].profile, seekerProfile, 'profile carried across the betrayal, not erased');
});

test('a leader betraying their guild leaves it leaderless and a moderator is told', async () => {
  const sourceTeam = {
    teamId: 't5', teamNumber: 5, channelName: 'src', channelId: 'chan-t5',
    members: { 'seeker-1': asLeader('seeker-1', 'Seeker Name'), x1: asMember('x1', 'Xray') },
  };
  const world = makeContainer({ teams: [openTeam(), sourceTeam] });
  const handlers = createGuildHallHandlers(world.container);
  const { acceptId } = await sendInvite(world, handlers);

  const click = interaction(acceptId, { client: world.client, userId: 'lead1' });
  click.guild = null;
  click.member = null;
  await handlers.handleComponent(click, { customId: acceptId });

  assert.equal(world.teams[1].members['seeker-1'], undefined);
  assert.ok(world.teams[0].members['seeker-1']);
  const leaderlessDecree = world.chamberSent
    .map((p) => payloadText(p))
    .find((d) => /has no leader/.test(d));
  assert.ok(leaderlessDecree);
  assert.match(leaderlessDecree, /Team 5/);
});

test('vote-accepted petitioners transfer out of their old guild', async () => {
  const sourceTeam = {
    teamId: 't9', teamNumber: 9, channelName: 'src-nine', channelId: 'chan-t9',
    members: { 'boss-1': asLeader('boss-1', 'Boss'), x9: asMember('x9', 'Xray') },
  };
  const world = makeContainer({ teams: [leaderlessTeam(), sourceTeam], marathonActive: true, fetchTitle: 'Team Leader' });
  const handlers = createGuildHallHandlers(world.container);
  const tap = leaderSeekerTap('guildhall:invite:t3', world);
  await handlers.handleComponent(tap, { customId: 'guildhall:invite:t3' });
  const buttons = buttonComponents(world.teamChanSent[0]);
  const acceptId = buttons.find((b) => b.custom_id.endsWith(':accept')).custom_id;

  await handlers.handleComponent(voteTap(acceptId, world, 'm31'), { customId: acceptId });
  await handlers.handleComponent(voteTap(acceptId, world, 'm32'), { customId: acceptId });

  assert.equal(world.teams[1].members['boss-1'], undefined);
  assert.equal(world.teams[0].members['boss-1']?.roleTitle, 'Team Leader');
});
