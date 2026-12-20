import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRegistrationHandlers } from '../../src/features/roster/discord/registration-components.js';
import { buildRegistrationPanelEmbed, buildRegistrationPanelComponents, buildChoosePathEmbed, buildChoosePathComponents } from '../../src/features/roster/discord/registration-panel.js';
import { containerJson, descendantComponents, payloadText } from '../support/payload.js';

function interaction(customId, { userId = 'u1', provisioner = null, guild = null, leave = null } = {}) {
  const replies = [];
  const updates = [];
  return {
    customId, custom_id: customId, guildId: 'g1', guild,
    user: { id: userId, username: 'alice', globalName: 'Alice' },
    member: { id: userId, displayName: 'Alice', user: { username: 'alice' }, leave: leave ?? (async () => {}) },
    provisioner,
    reply: async (p) => { replies.push(p); },
    followUp: async (p) => { replies.push(p); },
    update: async (p) => { updates.push(p); },
    async deferReply() { this.deferred = true; },
    replies, updates,
  };
}

function makeContainer({ teams = [], marathonActive = false } = {}) {
  const roster = { members: {} };
  const provisioner = {
    calls: [],
    async assignMemberRole(args) { this.calls.push(['grant', args]); return true; },
    async stripMemberRoles(args) { this.calls.push(['revoke', args]); },
  };
  const container = {
    logger: null,
    limits: { maxLeadersPerTeam: 2 },
    repositories: {
      roster: {
        async findMember(gid, id) { return roster.members[String(id)] ?? null; },
        async upsertMember(gid, id, record) { roster.members[String(id)] = { userId: String(id), ...record }; return roster.members[String(id)]; },
        async removeMember(gid, id) { delete roster.members[String(id)]; return true; },
      },
      teams: {
        async findByMember(gid, id) { return teams.find((t) => t.members && String(id) in t.members) ?? null; },
        async updateMembers(gid, id, members) { const t = teams.find((x) => x.teamId === id); if (t) t.members = members; return { matchedCount: 1 }; },
      },
      settings: {
        async getChannel(gid, key) { return key === 'leadersChat' ? 'room-1' : null; },
        async getMarathon() { return { active: marathonActive }; },
      },
    },
  };
  return { container, roster, provisioner, teams };
}

test('registration panel conveys the marathon briefly and offers Register', () => {
  const embed = buildRegistrationPanelEmbed();
  assert.match(embed.description, /MARATHON REGISTRATION/);
  assert.match(embed.description, /What is a Marathon/);
  assert.match(embed.description, /Up to 12 members per team/);
  assert.match(embed.description, /Up to 2 leaders per team/);
  const buttons = buildRegistrationPanelComponents()[0].components;
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].customId, 'registration:panel:register');
  assert.equal(buttons[0].label, 'Register');
  assert.equal(buttons[0].emoji.id, '1582200592812609676');
  assert.equal(buttons[1].customId, 'registration:panel:leave');
  assert.equal(buttons[1].label, 'Leave');
  assert.equal(buttons[1].style, 'danger');
  assert.equal(buttons[1].emoji.id, '1582201757570834562');
});

test('choose-path panel explains guild-master, second-commander, and member standings', () => {
  const embed = buildChoosePathEmbed();
  assert.match(embed.description, /CHOOSE YOUR ROLE/);
  assert.match(embed.description, /Team Leader/);
  assert.match(embed.description, /Co-Leader/);
  assert.match(embed.description, /Team Member/);
  const buttons = buildChoosePathComponents()[0].components;
  assert.deepEqual(buttons.map((b) => [b.customId, b.label]), [
    ['registration:panel:become_leader', 'Become a Leader'],
    ['registration:panel:become_member', 'Become a Member'],
  ]);
  assert.equal(buttons[0].emoji.id, '1582196469690273933');
  assert.equal(buttons[1].emoji.name, 'swords');
  assert.equal(buttons[1].emoji.id, '1582388031388651530');
});

test('Register button opens the choose-path panel', async () => {
  const handlers = createRegistrationHandlers();
  const tap = interaction('registration:panel:register');
  await handlers.handleComponent(tap, { customId: 'registration:panel:register' });

  assert.equal(tap.replies.length, 1);
  assert.match(payloadText(tap.replies[0]), /CHOOSE YOUR ROLE/);
});

test('Register with no team still opens the choose-path panel', async () => {
  const { container, provisioner } = makeContainer({ teams: [] });
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:register', { provisioner });
  await handlers.handleComponent(tap, { customId: 'registration:panel:register' });

  assert.equal(tap.replies.length, 1);
  assert.match(payloadText(tap.replies[0]), /CHOOSE YOUR ROLE/);
  const buttons = descendantComponents(tap.replies[0]).filter((c) => c.type === 2).map((c) => c.custom_id);
  assert.deepEqual(buttons, ['registration:panel:become_leader', 'registration:panel:become_member']);
  assert.deepEqual(provisioner.calls, []);
});

test('a team leader pressing Register is confirmed as leader of their team, with no choose-path panel', async () => {
  const team = {
    teamId: 't4', teamNumber: 4, channelName: 'beta-tester',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u2: { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' },
    },
  };
  const { container, provisioner } = makeContainer({ teams: [team] });
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:register', { provisioner });
  await handlers.handleComponent(tap, { customId: 'registration:panel:register' });

  assert.equal(tap.replies.length, 1);
  const text = payloadText(tap.replies[0]).replace(/\s+/g, ' ');
  assert.match(text, /You are now registered as a Team Leader of Team 4 \(#beta-tester\)\./);
  assert.doesNotMatch(text, /CHOOSE YOUR ROLE/);
  assert.equal(descendantComponents(tap.replies[0]).some((c) => c.type === 1), false, 'no choice buttons');
  assert.deepEqual(provisioner.calls, [], 'no role changes');
});

test('a team member pressing Register is confirmed as member of their team, with no choose-path panel', async () => {
  const team = {
    teamId: 't2', teamNumber: 2, channelName: 'second-team',
    members: {
      u9: { userId: 'u9', username: 'zed', displayName: 'Zed', roleTitle: 'Team Leader' },
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Member' },
    },
  };
  const { container, provisioner } = makeContainer({ teams: [team] });
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:register', { provisioner });
  await handlers.handleComponent(tap, { customId: 'registration:panel:register' });

  assert.equal(tap.replies.length, 1);
  const text = payloadText(tap.replies[0]).replace(/\s+/g, ' ');
  assert.match(text, /You are now registered as a Team Member of Team 2 \(#second-team\)\./);
  assert.doesNotMatch(text, /CHOOSE YOUR ROLE/);
  assert.equal(descendantComponents(tap.replies[0]).some((c) => c.type === 1), false, 'no choice buttons');
  assert.deepEqual(provisioner.calls, [], 'no role changes');
});

test('already-registered embeds render as boxed, mobile-safe decrees naming the team', async () => {
  const { buildAlreadyRegisteredEmbed } = await import('../../src/features/roster/discord/registration-panel.js');
  const team = { teamNumber: 12, channelName: 'a-very-long-team-channel-name' };
  const leader = buildAlreadyRegisteredEmbed({ team, asLeader: true });
  const member = buildAlreadyRegisteredEmbed({ team, asLeader: false });
  assert.match(leader.description.replace(/\s+/g, ' '), /You are now registered as a Team Leader of Team 12 \(#a-very-long-team-channel-name\)\./);
  assert.match(member.description.replace(/\s+/g, ' '), /You are now registered as a Team Member of Team 12 \(#a-very-long-team-channel-name\)\./);
  for (const embed of [leader, member]) {
    assert.ok(embed.description.startsWith('```\n') && embed.description.endsWith('\n```'), 'boxed codeblock');
    for (const textLine of embed.description.split('\n')) {
      if (textLine === '```') continue;
      assert.ok(textLine.length <= 36, `line should be mobile-safe: ${JSON.stringify(textLine)}`);
    }
  }
});

test('Become a Leader grants the role, records kind=leader, and confirms with a boxed decree', async () => {
  const { container, roster, provisioner } = makeContainer();
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:become_leader', { provisioner });
  await handlers.handleComponent(tap, { customId: 'registration:panel:become_leader' });

  assert.deepEqual(provisioner.calls, [
    ['grant', { userId: 'u1', roleName: 'Team Leader' }],
    ['revoke', { userIds: ['u1'], roleNames: ['Team Member', 'Unregistered'] }],
  ]);
  assert.equal(roster.members.u1.kind, 'leader');
  assert.match(payloadText(tap.replies[0]).replace(/\s+/g,' '), /Team Leader/);
});

test('Become a Member grants Team Member and records kind=member', async () => {
  const { container, roster, provisioner } = makeContainer();
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:become_member', { provisioner });
  await handlers.handleComponent(tap, { customId: 'registration:panel:become_member' });

  assert.deepEqual(provisioner.calls, [
    ['grant', { userId: 'u1', roleName: 'Team Member' }],
    ['revoke', { userIds: ['u1'], roleNames: ['Team Leader', 'Unregistered'] }],
  ]);
  assert.equal(roster.members.u1.kind, 'member');
  assert.match(payloadText(tap.replies[0]).replace(/\s+/g,' '), /Team Member/);
});

test('promotion is blocked when the guild already has two leaders', async () => {
  const teams = [{
    teamId: 't1', teamNumber: 1, channelName: 'one',
    members: {
      u7: { userId: 'u7', roleTitle: 'Team Leader' },
      u8: { userId: 'u8', roleTitle: 'Team Leader' },
      u1: { userId: 'u1', roleTitle: 'Team Member' },
    },
  }];
  const { container, provisioner } = makeContainer({ teams });
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:become_leader', { provisioner });
  await handlers.handleComponent(tap, { customId: 'registration:panel:become_leader' });

  assert.match(payloadText(tap.replies[0]), /already has 2 leaders/);
  assert.deepEqual(provisioner.calls, []);
});

test('sole leader switching to member is guided to forsake properly (no decrees)', async () => {
  const teams = [{
    teamId: 't1', teamNumber: 1, channelName: 'one', channelId: 'team-chan-1',
    members: {
      u1: { userId: 'u1', roleTitle: 'Team Leader' },
      u2: { userId: 'u2', roleTitle: 'Team Member' },
    },
  }];
  const { container, provisioner } = makeContainer({ teams, marathonActive: true });
  const chamberSent = [];
  const teamSent = [];
  const guild = {
    id: 'g1',
    channels: {
      cache: new Map([
        ['room-1', { id: 'room-1', send: async (p) => { chamberSent.push(p); } }],
        ['team-chan-1', { id: 'team-chan-1', send: async (p) => { teamSent.push(p); } }],
      ]),
    },
  };
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:become_member', { provisioner, guild });
  await handlers.handleComponent(tap, { customId: 'registration:panel:become_member' });

  assert.equal(teams[0].members.u1.roleTitle, 'Team Leader');
  const replyText = payloadText(tap.replies[0]).replace(/\s+/g, ' ');
  assert.match(replyText, /owner of Team 1/);
  assert.match(replyText, /leader-hub/);
  assert.equal(chamberSent.length, 0);
  assert.equal(teamSent.length, 0);
  assert.deepEqual(provisioner.calls, []);
});

test('fleeing as sole leader is redirected to forsake (team untouched, no leaderless notices)', async () => {
  const teams = [{
    teamId: 't9', teamNumber: 1, channelName: 'one', channelId: 'team-chan-1',
    members: {
      u9: { userId: 'u9', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u8: { userId: 'u8', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' },
    },
  }];
  const { container, provisioner } = makeContainer({ teams, marathonActive: true });
  const chamberSent = [];
  const teamSent = [];
  const guild = {
    id: 'g1',
    channels: {
      cache: new Map([
        ['room-1', { id: 'room-1', send: async (p) => { chamberSent.push(p); } }],
        ['team-chan-1', { id: 'team-chan-1', send: async (p) => { teamSent.push(p); } }],
      ]),
    },
  };
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:leave_confirm', { userId: 'u9', provisioner, guild });
  await handlers.handleComponent(tap, { customId: 'registration:panel:leave_confirm' });

  assert.deepEqual(Object.keys(teams[0].members).sort(), ['u8', 'u9'], 'leader stays in the team');
  assert.equal(chamberSent.length, 0);
  assert.equal(teamSent.length, 0);
  assert.deepEqual(provisioner.calls, []);
  assert.match(payloadText(tap.updates[0]), /owner of Team 1/);
});

test('chosen-standing embeds render as boxed guild decrees', async () => {
  const { buildLeaderChosenEmbed, buildMemberChosenEmbed } = await import('../../src/features/roster/discord/registration-panel.js');
  const leader = buildLeaderChosenEmbed();
  assert.match(leader.description.replace(/\s+/g,' '), /Team Leader/);
  const member = buildMemberChosenEmbed();
  assert.match(member.description.replace(/\s+/g,' '), /Team Member/);
  for (const embed of [leader, member]) {
    for (const textLine of embed.description.split('\n')) {
      if (textLine === '```') continue;
      assert.ok(textLine.length <= 36, `line should be mobile-safe: ${JSON.stringify(textLine)}`);
    }
  }
});

test('Leave opens a boxed confirmation', async () => {
  const handlers = createRegistrationHandlers(makeContainer().container);
  const tap = interaction('registration:panel:leave');
  tap.member.roles = [{ name: 'Team Member' }];
  await handlers.handleComponent(tap, { customId: 'registration:panel:leave' });

  assert.match(payloadText(tap.replies[0]).replace(/\s+/g,' '), /Do you want to unregister/);
  const buttons = descendantComponents(tap.replies[0]).filter((c) => c.type === 2).map((c) => c.custom_id);
  assert.deepEqual(buttons, ['registration:panel:leave_confirm', 'registration:panel:leave_cancel']);
});

test('already-unregistered member pressing Flee is deferred and told there is nothing to flee', async () => {
  const handlers = createRegistrationHandlers(makeContainer().container);
  const tap = interaction('registration:panel:leave');
  tap.member.roles = [{ name: 'Unregistered' }];
  await handlers.handleComponent(tap, { customId: 'registration:panel:leave' });

  assert.equal(tap.deferred, true);
  assert.match(payloadText(tap.replies[0]), /already unregistered/);
  assert.equal(descendantComponents(tap.replies[0]).some((c) => c.type === 1), false, 'no action rows');
});

test('cancelling departure keeps the member in the guild', async () => {
  const handlers = createRegistrationHandlers(makeContainer().container);
  let leaveCalls = 0;
  const tap = interaction('registration:panel:leave_cancel', { leave: async () => { leaveCalls += 1; } });
  await handlers.handleComponent(tap, { customId: 'registration:panel:leave_cancel' });

  assert.equal(leaveCalls, 0);
  assert.equal(tap.replies[0].content, 'Cancelled — you remain registered.');
});

test('confirming flee strips standing back to Unregistered (member stays in guild)', async () => {
  const { container, roster, provisioner } = makeContainer();
  roster.members.u1 = { userId: 'u1', username: 'alice', displayName: 'Alice', kind: 'leader', profile: { timezone: 'EST' } };
  const handlers = createRegistrationHandlers(container);
  let leaveCalls = 0;
  const tap = interaction('registration:panel:leave_confirm', { provisioner, leave: async () => { leaveCalls += 1; } });
  tap.member.roles = [{ name: 'Team Leader' }];
  await handlers.handleComponent(tap, { customId: 'registration:panel:leave_confirm' });

  assert.equal(leaveCalls, 0);
  assert.deepEqual(provisioner.calls, [
    ['grant', { userId: 'u1', roleName: 'Unregistered' }],
    ['revoke', { userIds: ['u1'], roleNames: ['Team Leader', 'Team Member'] }],
  ]);
  assert.equal(roster.members.u1.kind, 'member', 'fleeing keeps the roster record with its profile');
  assert.deepEqual(roster.members.u1.profile, { timezone: 'EST' });
  // The confirmation message is edited in place (buttons cleared), not a new message sent.
  assert.equal(tap.replies.length, 0);
  assert.equal(tap.updates.length, 1);
  assert.equal(descendantComponents(tap.updates[0]).some((c) => c.type === 1), false, 'buttons cleared');
  assert.match(payloadText(tap.updates[0]).replace(/\s+/g,' '), /You have been unregistered/);
});

test('fleeing from an existing V2 confirmation edits it to a V2 container without rows', async () => {
  const { container, roster, provisioner } = makeContainer();
  roster.members.u1 = { userId: 'u1', username: 'alice', displayName: 'Alice', kind: 'member', profile: { timezone: 'EST' } };
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:leave_confirm', { provisioner });
  tap.member.roles = [{ name: 'Team Member' }];
  const edits = [];
  tap.message = {
    id: 'msg-1',
    flags: 32768,
    components: [{
      type: 17,
      accent_color: 0x242429,
      components: [
        { type: 10, content: 'confirm flee' },
        { type: 1, components: [{ type: 2, style: 4, custom_id: 'registration:panel:leave_confirm', label: 'Confirm' }] },
      ],
    }],
  };
  tap.deferUpdate = async () => { tap.deferred = true; };
  tap.editReply = async (payload) => { edits.push(payload); };

  await handlers.handleComponent(tap, { customId: 'registration:panel:leave_confirm' });

  assert.equal(edits.length, 1);
  assert.equal(edits[0].flags, 32768);
  assert.equal(edits[0].content, undefined);
  assert.equal(edits[0].embeds, undefined);
  assert.equal(containerJson(edits[0])?.type, 17);
  assert.equal(descendantComponents(edits[0]).some((c) => c.type === 1 || c.type === 2), false, 'buttons cleared');
  assert.match(payloadText(edits[0]).replace(/\s+/g,' '), /You have been unregistered/);
});

test('a team leader pressing Leave is redirected to forsake immediately (no confirmation)', async () => {
  const team = {
    teamId: 't4', teamNumber: 4, channelName: 'beta-tester',
    members: { u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader', profile: {} } },
  };
  const { container, provisioner } = makeContainer({ teams: [team] });
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:leave', { provisioner });
  tap.member.roles = [{ name: 'Team Leader' }];
  await handlers.handleComponent(tap, { customId: 'registration:panel:leave' });

  assert.match(payloadText(tap.replies[0]), /owner of Team 4/);
  assert.equal(descendantComponents(tap.replies[0]).some((c) => c.type === 1 || c.type === 2), false, 'no flee confirmation is offered to a leader');
  assert.deepEqual(provisioner.calls, []);
  assert.ok(team.members.u1, 'still leader of the team');
});

test('confirming flee as a team leader is redirected to forsake by the use case (no changes)', async () => {
  const team = {
    teamId: 't4', teamNumber: 4, channelName: 'beta-tester',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader', profile: { timezone: 'EST' } },
      u2: { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member', profile: {} },
    },
  };
  const { container, provisioner } = makeContainer({ teams: [team] });
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:leave_confirm', { provisioner });
  tap.member.roles = [{ name: 'Team Leader' }];
  await handlers.handleComponent(tap, { customId: 'registration:panel:leave_confirm' });

  assert.equal(tap.updates.length, 1);
  assert.match(payloadText(tap.updates[0]), /owner of Team 4/);
  assert.equal(descendantComponents(tap.updates[0]).some((c) => c.type === 1 || c.type === 2), false, 'buttons cleared');
  assert.deepEqual(provisioner.calls, [], 'no role changes');
  assert.ok(team.members.u1 && team.members.u2, 'team untouched');
});

test('a co-leader pressing Leave gets the normal confirmation (owner keeps the team)', async () => {
  const team = {
    teamId: 't4', teamNumber: 4, channelName: 'beta-tester', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u2: { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' },
    },
  };
  const { container, provisioner } = makeContainer({ teams: [team] });
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:leave', { userId: 'u7', provisioner });
  tap.member.roles = [{ name: 'Team Leader' }];
  await handlers.handleComponent(tap, { customId: 'registration:panel:leave' });

  assert.match(payloadText(tap.replies[0]).replace(/\s+/g, ' '), /Do you want to unregister/);
  const buttons = descendantComponents(tap.replies[0]).filter((c) => c.type === 2).map((c) => c.custom_id);
  assert.deepEqual(buttons, ['registration:panel:leave_confirm', 'registration:panel:leave_cancel']);
  assert.deepEqual(provisioner.calls, []);
  assert.ok(team.members.u7, 'still in the team until they confirm');
});

test('a co-leader confirming Leave unregisters the marathon only; team entry unchanged, owner untouched', async () => {
  const team = {
    teamId: 't4', teamNumber: 4, channelName: 'beta-tester', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u2: { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' },
    },
  };
  const { container, roster, provisioner } = makeContainer({ teams: [team] });
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:leave_confirm', { userId: 'u7', provisioner });
  tap.member.roles = [{ name: 'Team Leader' }];
  await handlers.handleComponent(tap, { customId: 'registration:panel:leave_confirm' });

  assert.equal(tap.updates.length, 1);
  assert.match(payloadText(tap.updates[0]).replace(/\s+/g, ' '), /You have been unregistered/);
  assert.equal(team.members.u7.roleTitle, 'Team Leader', 'still in the team with entry unchanged');
  assert.equal(team.members.u1.roleTitle, 'Team Leader', 'owner untouched');
  assert.equal(team.ownerUserId, 'u1');
  assert.equal(roster.members.u7.roleTitle, 'Unregistered', 'marathon standing quit');
  assert.ok(provisioner.calls.some(([k, a]) => k === 'grant' && a.userId === 'u7' && a.roleName === 'Unregistered'));
  assert.equal(provisioner.calls.some(([k, a]) => k === 'revoke' && a.roleNames.includes('Team 4')), false, 'Team N role kept with the unchanged entry');
  assert.ok(provisioner.calls.some(([k, a]) => k === 'revoke' && a.roleNames.includes('Team Leader') && a.roleNames.includes('Team Member')));
});

test('a co-leader choosing Become a Member downgrades in place', async () => {
  const team = {
    teamId: 't4', teamNumber: 4, channelName: 'beta-tester', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
    },
  };
  const { container, roster, provisioner } = makeContainer({ teams: [team] });
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:become_member', { userId: 'u7', provisioner });
  await handlers.handleComponent(tap, { customId: 'registration:panel:become_member' });

  assert.equal(team.members.u7.roleTitle, 'Team Member');
  assert.equal(team.members.u1.roleTitle, 'Team Leader');
  assert.equal(roster.members.u7.kind, 'member');
  assert.match(payloadText(tap.replies[0]).replace(/\s+/g, ' '), /Team Member/);
});

test('a member who already quit the marathon (entry unchanged) is told there is nothing to flee', async () => {
  const team = {
    teamId: 't4', teamNumber: 4, channelName: 'beta-tester', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u2: { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' },
    },
  };
  const { container, provisioner } = makeContainer({ teams: [team] });
  const handlers = createRegistrationHandlers(container);
  const tap = interaction('registration:panel:leave', { userId: 'u2', provisioner });
  tap.member.roles = [{ name: 'Unregistered' }];
  await handlers.handleComponent(tap, { customId: 'registration:panel:leave' });

  assert.match(payloadText(tap.replies[0]).replace(/\s+/g, ' '), /already unregistered/);
  assert.equal(descendantComponents(tap.replies[0]).some((c) => c.type === 1), false, 'no confirm offered');
  assert.deepEqual(provisioner.calls, []);
  assert.equal(team.members.u2.roleTitle, 'Team Member', 'team entry still present and unchanged');
});

test('a member who already quit the marathon re-registers in place from their unchanged team entry', async () => {
  const team = {
    teamId: 't4', teamNumber: 4, channelName: 'beta-tester', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u2: { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' },
    },
  };
  const { container, roster, provisioner } = makeContainer({ teams: [team] });
  const handlers = createRegistrationHandlers(container);

  // Register restores their marathon standing directly from the team
  // entry — no role-choice panel, since they are already in a team.
  const regTap = interaction('registration:panel:register', { userId: 'u2', provisioner });
  regTap.member.roles = [{ name: 'Unregistered' }];
  await handlers.handleComponent(regTap, { customId: 'registration:panel:register' });

  assert.match(payloadText(regTap.replies[0]).replace(/\s+/g, ' '), /You are now registered as a Team Member of Team 4 \(#beta-tester\)\./);
  assert.doesNotMatch(payloadText(regTap.replies[0]), /CHOOSE YOUR ROLE/);
  assert.equal(team.members.u2.roleTitle, 'Team Member', 'team entry unchanged by re-registering');
  assert.equal(roster.members.u2.roleTitle, 'Team Member', 'marathon standing restored');
  assert.ok(provisioner.calls.some(([k, a]) => k === 'grant' && a.userId === 'u2' && a.roleName === 'Team Member'));
});

test('a co-leader who quit the marathon pressing Register is restored directly as Team Leader', async () => {
  const team = {
    teamId: 't1', teamNumber: 1, channelName: 'team-one', ownerUserId: 'u1',
    members: {
      u1: { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' },
      u7: { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' },
      u2: { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' },
    },
  };
  const { container, roster, provisioner } = makeContainer({ teams: [team] });
  const handlers = createRegistrationHandlers(container);

  const regTap = interaction('registration:panel:register', { userId: 'u7', provisioner });
  regTap.member.roles = [{ name: 'Unregistered' }];
  await handlers.handleComponent(regTap, { customId: 'registration:panel:register' });

  assert.match(payloadText(regTap.replies[0]).replace(/\s+/g, ' '), /You are now registered as a Team Leader of Team 1 \(#team-one\)\./);
  assert.doesNotMatch(payloadText(regTap.replies[0]), /CHOOSE YOUR ROLE/);
  assert.equal(team.members.u7.roleTitle, 'Team Leader', 'team entry unchanged');
  assert.equal(roster.members.u7.roleTitle, 'Team Leader', 'leader standing restored, not member');
  assert.equal(roster.members.u7.kind, 'leader');
  assert.ok(provisioner.calls.some(([k, a]) => k === 'grant' && a.userId === 'u7' && a.roleName === 'Team Leader'));
  assert.equal(provisioner.calls.some(([k, a]) => k === 'grant' && a.roleName === 'Team Member'), false);
});
