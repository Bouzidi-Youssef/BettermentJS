import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTeamsPanelEmbed, buildTeamsPanelComponents, buildReflectionEmbed, TEAM_PANEL_TITLE, buildTeamsPanelV2, buildTeamDetailV2, buildManageMemberV2 } from '../../src/features/teams/discord/panel.js';
import { buildTeamManagerEmbed, buildTeamManagerComponents, buildForsakeTeamEmbed, buildForsakeTeamComponents, buildRemovalDeniedEmbed, buildRemovalApprovedEmbed, buildRemovalSuccessEmbed } from '../../src/features/roster/discord/panel.js';
import { refreshPanelsOnStartup } from '../../src/app/panel-refresh.js';
import { PANEL_KEYS, PANEL_DEFINITIONS, createPanelBuilders } from '../../src/app/panel-builders.js';

test('panel definitions map each panel to its settings channel', () => {
  assert.deepEqual(PANEL_KEYS, ['teams', 'teamManager', 'embedBuilder', 'registration', 'guildHall', 'marathon', 'settings', 'voiceControls']);
  assert.equal(PANEL_DEFINITIONS.teams.channelSetting, 'teamManagement');
  assert.equal(PANEL_DEFINITIONS.teamManager.channelSetting, 'onlyLeaders');
  assert.equal(PANEL_DEFINITIONS.embedBuilder.channelSetting, 'embedBuilder');
  assert.equal(PANEL_DEFINITIONS.registration.channelSetting, 'marathonRegistration');
  assert.equal(PANEL_DEFINITIONS.guildHall.channelSetting, 'guildHall');
  assert.equal(PANEL_DEFINITIONS.marathon.channelSetting, 'marathonControl');
  assert.equal(PANEL_DEFINITIONS.settings.channelSetting, 'settingsPanel');
  assert.equal(PANEL_DEFINITIONS.voiceControls.channelSetting, 'voiceControls');
});

test('createPanelBuilders exposes a builder per panel key', () => {
  const container = {
    repositories: {
      teams: { async find() { return []; } },
      settings: {
        async getMarathon() { return { active: false }; },
        async getChannel() { return null; },
        async getCategory() { return null; },
        async getAiModel() { return 'gemini-2.5-flash'; },
      },
    },
  };
  const builders = createPanelBuilders(container);
  assert.deepEqual(Object.keys(builders), PANEL_KEYS);
  for (const key of PANEL_KEYS) assert.equal(typeof builders[key], 'function');
});

test('team panel embed preserves title/color and has no marathon status field', () => {
  const embed = buildTeamsPanelEmbed({
    teams: [{ teamRole: 'Team 1', channelName: 'team-one', members: { a: {}, b: {} } }],
  });
  assert.equal(embed.title, TEAM_PANEL_TITLE);
  assert.equal(embed.title, 'Team Management');
  assert.equal(embed.color, 0x242429);
  assert.match(embed.description, /`Team 1` \(2 members\) - `#team-one`/);
  assert.equal(embed.fields, undefined, 'Marathon Status field removed (lives on Marathon Control)');
});

test('team panel embed lists teams in numeric order regardless of input order', () => {
  const embed = buildTeamsPanelEmbed({
    teams: [
      { teamRole: 'Team 4', channelName: 'beta-tester', members: { a: {} } },
      { teamRole: 'Team 1', channelName: 'night-owls', members: {} },
      { teamRole: 'Team 3', channelName: 'hale-storm', members: {} },
      { teamRole: 'Team 2', channelName: 'iron-wolves', members: {} },
    ],
    marathonActive: false,
  });
  const lines = embed.description.split('\n').slice(1);
  assert.deepEqual(
    lines.map((line) => /`#([^`]+)`/.exec(line)?.[1]),
    ['night-owls', 'iron-wolves', 'hale-storm', 'beta-tester'],
  );
});

test('team panel components use reserved teams: prefix', () => {
  const rows = buildTeamsPanelComponents();
  const ids = rows.flatMap((r) => r.components.map((c) => c.customId));
  assert.deepEqual(ids, [
    'teams:panel:view',
    'teams:panel:delete',
    'teams:panel:reflect',
    'teams:panel:fetch_data',
    'teams:panel:refresh',
  ]);
});

test('V2 teams panel: per-team View sections, health flags, pagination beyond 4 teams', () => {
  const teams = Array.from({ length: 6 }, (_, i) => ({
    teamId: `t${i + 1}`, teamNumber: i + 1, channelName: `team-${i + 1}`,
    members: i === 0 ? {} : { [`u${i}`]: { displayName: `M${i}`, roleTitle: 'Team Member' } },
  }));
  const page0 = buildTeamsPanelV2({ teams, page: 0, maxTeamSize: 12 });
  assert.equal(page0.type, 'container');
  const sectionButtons = page0.children.filter((c) => c.type === 'section').map((c) => c.accessory.customId);
  assert.deepEqual(sectionButtons, ['teams:v2:view:t1', 'teams:v2:view:t2', 'teams:v2:view:t3', 'teams:v2:view:t4']);
  assert.match(page0.children[0].content, /6 teams · 5 members/);
  assert.match(page0.children[2].texts[0], /empty/);
  assert.match(page0.children[2].texts[0], /`Team 1`.*`0\/12 members`/, 'team name and count are inline-code values');
  assert.doesNotMatch(JSON.stringify(page0), /🏆/, 'no trophy emoji in the V2 panel');
  const pageRow = page0.children.find((c) => c.type === 'row' && c.components[0].customId.startsWith('teams:v2:page:'));
  assert.ok(pageRow, 'pagination row present');
  assert.equal(pageRow.components[0].disabled, true);
  assert.equal(pageRow.components[1].disabled, false);
  assert.equal(pageRow.components[0].emoji.name, 'chevron_left');
  assert.equal(pageRow.components[0].label, 'Prev');
  assert.equal(pageRow.components[1].emoji.name, 'chevron_right');
  assert.equal(pageRow.components[1].label, 'Next');
  const page1 = buildTeamsPanelV2({ teams, page: 1, maxTeamSize: 12 });
  assert.equal(page1.children.filter((c) => c.type === 'section').length, 2);
  const actionIds = page1.children.filter((c) => c.type === 'row').flatMap((r) => r.components.map((c) => c.customId));
  assert.ok(actionIds.includes('teams:v2:create'));
  const createBtn = page1.children.filter((c) => c.type === 'row').flatMap((r) => r.components).find((c) => c.customId === 'teams:v2:create');
  assert.equal(createBtn.label, '＋ Create Team', 'fullwidth plus text glyph scales with the label font');
  assert.equal(createBtn.emoji, undefined, 'custom emoji renders oversized in V2 buttons with no API size control');
  assert.ok(actionIds.includes('teams:panel:reflect'));
});

test('V2 team detail + manage builders carry profile lines and CRUD buttons', () => {
  const team = {
    teamId: 't1', teamNumber: 1, channelName: 'team-one',
    members: {
      u1: { displayName: 'Alice', roleTitle: 'Team Leader', profile: { timezone: 'CEST', goals: ['Ship'], habits: ['Run'] } },
      u2: { displayName: 'Bob', roleTitle: 'Team Member', profile: {} },
    },
  };
  const detail = buildTeamDetailV2({ team, maxTeamSize: 12 });
  const manages = detail.children.filter((c) => c.type === 'section' && c.accessory?.customId?.startsWith('teams:v2:manage:'));
  assert.equal(manages.length, 2);
  assert.equal(manages[0].texts[0], '**Alice** — Team Leader', 'detail rows carry no profile clutter line');
  assert.equal(detail.children[0].type, 'text', 'detail header is a text block (no Directory back-button)');
  const detailButtons = detail.children.filter((c) => c.type === 'row').flatMap((r) => r.components.map((c) => c.customId));
  assert.ok(detailButtons.includes('teams:v2:add:t1:0'));
  assert.ok(detailButtons.includes('teams:v2:remove:t1:0'));
  assert.ok(detailButtons.includes('teams:v2:delete:t1:0'));

  const manageAlice = buildManageMemberV2({ team, userId: 'u1', member: team.members.u1, page: 0 });
  const manageTexts = manageAlice.children.filter((c) => c.type === 'text').map((c) => c.content).join('\n');
  assert.match(manageTexts, /⇢ TimeZone\n```\nCEST\n```/, 'profile lives in the Manage view, Marathon-style code blocks');
  assert.match(manageTexts, /⇢ Goals/);

  const manage = buildManageMemberV2({ team, userId: 'u2', member: team.members.u2, page: 0 });
  const manageIds = manage.children.filter((c) => c.type === 'row').flatMap((r) => r.components.map((c) => c.customId));
  assert.ok(manageIds.includes('teams:v2:promote:t1:u2:0'));
  assert.ok(manageIds.includes('teams:v2:transfer:t1:u2:0'));
  assert.ok(manageIds.includes('teams:v2:edit_profile:t1:u2:0'));
  assert.ok(manageIds.includes('teams:v2:remove_one:t1:u2:0'));
  assert.equal(manageIds.some((id) => id.includes('demote')), false);
});

test('reflection embed summarizes counts', () => {
  const embed = buildReflectionEmbed({ unassignedLeaderCount: 1, unassignedMemberCount: 2, emptyTeams: [], noLeaderTeams: ['Team 3'], unassignedMembers: ['u1'] });
  assert.equal(embed.title, '🔍 Reflection Report');
  assert.equal(embed.fields.find((f) => f.name === 'Unassigned Leaders').value, '1');
  assert.ok(embed.fields.some((f) => f.name === '⚠️ Warnings' && f.value.includes('Team 3')));
});

test('team manager panel copy is neutral and button uses roster: prefix', () => {
  const embed = buildTeamManagerEmbed();
  assert.match(embed.description, /TEAM COMMAND CENTER/);
  assert.match(embed.description, /Manage your team with simple actions/);
  assert.match(embed.description, /12 members max per team/);
  assert.match(embed.description, /A moderator reviews and decides/);
  assert.doesNotMatch(embed.description, /Fellowship|souls|Messenger|Summons|honored leader/);
  const components = buildTeamManagerComponents();
  assert.equal(components.length, 2, 'two button rows');
  assert.equal(components[0].components[0].customId, 'roster:panel:create_team');
  assert.equal(components[0].components[0].label, 'Create a team');
  assert.equal(components[0].components[0].style, 'success');
  assert.equal(components[0].components[0].emoji.name, 'plus');
  assert.equal(components[0].components[1].customId, 'roster:panel:view_team');
  assert.equal(components[0].components[1].label, 'View My Team');
  assert.equal(components[0].components[2].customId, 'roster:panel:forsake_team');
  assert.equal(components[0].components[2].label, 'Leave Team');
  assert.equal(components[0].components[2].style, 'danger');
  assert.equal(components[0].components[2].emoji.name, 'personrunning');
  assert.equal(components[1].components[0].customId, 'roster:panel:search_members');
  assert.equal(components[1].components[0].label, 'Search Members');
  assert.equal(components[1].components[0].style, 'success');
  assert.equal(components[1].components[0].emoji.name, 'search');
  assert.equal(components[1].components[0].emoji.id, '1582420507750441161');
  assert.equal(components[1].components[1].customId, 'roster:panel:invite_members');
  assert.equal(components[1].components[1].label, 'Invite Members');
  assert.equal(components[1].components[1].emoji.name, 'mail');
  assert.equal(components[1].components[1].emoji.id, '1582446180242038926');
});

test('removal submitted embed matches the guild-toned decree voice', () => {
  const embed = buildRemovalSuccessEmbed({ member: { displayName: 'Bob' } });
  const text = embed.description.replace(/\n/g, ' ');
  assert.match(text, /request to remove Bob was submitted/);
  assert.match(text, /moderator review/);
  assert.equal(embed.color, 0x242429);
  for (const textLine of embed.description.split('\n')) {
    if (textLine === '```') continue;
    assert.ok(textLine.length <= 36, `line should be mobile-safe: ${JSON.stringify(textLine)}`);
  }
});

test('removal embed names are normalized (emoji dropped, fancy fonts folded, CJK kept)', () => {
  const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  const emojiBlock = /[\u{1F000}-\u{1FAFF}\u2300-\u23FF\u2600-\u27BF]/u;
  const cases = [
    { input: '⚔️ Knight 🔥', expect: /Knight was denied/ },
    { input: '👨‍👩‍👧‍👦 Dad', expect: /Dad was denied/ },
    { input: ' 𝔘𝔫𝔦𝔠𝔬𝔡𝔢𝔑𝔞𝔪𝔢𝔚𝔦𝔱𝔥𝔉𝔞𝔫𝔠𝔶 ', expect: /UnicodeNameWithFancy/ },
    { input: '太郎太郎太郎太郎太郎太郎太郎太郎太郎太郎', expect: /太郎/ },
    { input: 'A'.repeat(40), expect: /denied/ },
  ];
  for (const { input, expect } of cases) {
    const embed = buildRemovalDeniedEmbed({ member: { displayName: input } });
    const text = embed.description.replace(/\s+/g, ' ');
    assert.doesNotMatch(embed.description, loneSurrogate, `lone surrogate in embed for ${input}`);
    assert.doesNotMatch(embed.description, /\uFFFD/);
    assert.doesNotMatch(embed.description, emojiBlock, `emoji survived normalization for ${input}`);
    assert.match(text, /denied/);
    assert.match(text, expect, `normalized name for ${input}`);
    for (const textLine of embed.description.split('\n')) {
      if (textLine === '```') continue;
      assert.ok([...textLine].length <= 36, `line overflowed for ${input}: ${JSON.stringify(textLine)}`);
    }
  }
});

test('removal denied embed is a guild-toned council decree in the removal box style', () => {
  const embed = buildRemovalDeniedEmbed({ member: { displayName: 'Bob' } });
  const text = embed.description.replace(/\s+/g, ' ');
  assert.match(text, /removal request for/);
  assert.match(text, /removal request for/);
  assert.match(text, /Bob was denied/);
  assert.equal(embed.color, 0x242429);
  for (const textLine of embed.description.split('\n')) {
    if (textLine === '```') continue;
    assert.ok(textLine.length <= 36, `line should be mobile-safe: ${JSON.stringify(textLine)}`);
  }

  const long = buildRemovalDeniedEmbed({ member: { displayName: 'AlexanderTheGreatTheLongNamed' } });
  for (const textLine of long.description.split('\n')) {
    if (textLine === '```') continue;
    assert.ok(textLine.length <= 36, `line overflowed: ${JSON.stringify(textLine)}`);
  }
});

test('removal approved embed is a guild-toned council decree in the removal box style', () => {
  const embed = buildRemovalApprovedEmbed({ member: { displayName: 'Bob' } });
  const text = embed.description.replace(/\s+/g, ' ');
  assert.match(text, /removal request for/);
  assert.match(text, /removal request for/);
  assert.match(text, /Bob was approved/);
  assert.doesNotMatch(text, /Bob was denied/);
  assert.equal(embed.color, 0x242429);
  for (const textLine of embed.description.split('\n')) {
    if (textLine === '```') continue;
    assert.ok(textLine.length <= 36, `line should be mobile-safe: ${JSON.stringify(textLine)}`);
  }

  const long = buildRemovalApprovedEmbed({ member: { displayName: 'AlexanderTheGreatTheLongNamed' } });
  for (const textLine of long.description.split('\n')) {
    if (textLine === '```') continue;
    assert.ok(textLine.length <= 36, `line overflowed: ${JSON.stringify(textLine)}`);
  }
});

test('forsake confirmation embed matches the panel style and narrates each case', () => {
  const team = { teamId: 't1', teamNumber: 3, channelName: 'night-owls' };
  const secondLeader = { userId: 'u7', displayName: 'Dave', username: 'dave' };
  const regular = { userId: 'u2', displayName: 'Bob', username: 'bob' };

  const withSecond = buildForsakeTeamEmbed({ team, secondLeader });
  assert.match(withSecond.description, /LEAVE TEAM/);
  assert.match(withSecond.description.replace(/\s+/g, ' '), /co-leader, Dave, will become/);
  assert.equal(withSecond.color, 0x242429);
  for (const textLine of withSecond.description.split('\n')) {
    if (textLine === '```') continue;
    assert.ok(textLine.length <= 36, `line should be mobile-safe: ${JSON.stringify(textLine)}`);
  }
  assert.match(withSecond.description, /✦ LEAVE TEAM ✦/);

  const withMembers = buildForsakeTeamEmbed({ team, regularMembers: [regular] });
  assert.match(withMembers.description.replace(/\s+/g, ' '), /Choose a successor/);

  const picked = buildForsakeTeamEmbed({ team, regularMembers: [regular], selectedUserId: 'u2' });
  assert.match(picked.description.replace(/\s+/g,' '), /Bob will become the new team leader/);

  // With co-leaders around, the co-leader message shows only while the
  // default (first co-leader) successor stands; picking anyone else —
  // a regular member or another co-leader — narrates the pick instead.
  const otherCoLeader = { userId: 'u9', displayName: 'Eve', username: 'eve' };
  const coLeaderCtx = { secondLeader, coLeaders: [secondLeader, otherCoLeader], regularMembers: [regular] };
  assert.match(
    buildForsakeTeamEmbed({ team, ...coLeaderCtx }).description.replace(/\s+/g, ' '),
    /co-leader, Dave, will become the team leader\./,
  );
  assert.match(
    buildForsakeTeamEmbed({ team, ...coLeaderCtx, selectedUserId: 'u9' }).description.replace(/\s+/g, ' '),
    /Eve will become the new team leader\./,
  );
  assert.match(
    buildForsakeTeamEmbed({ team, ...coLeaderCtx, selectedUserId: 'u2' }).description.replace(/\s+/g, ' '),
    /Bob will become the new team leader\./,
  );
  assert.match(
    buildForsakeTeamEmbed({ team, ...coLeaderCtx, selectedUserId: 'u7' }).description.replace(/\s+/g, ' '),
    /co-leader, Dave, will become the team leader\./,
  );

  const solo = buildForsakeTeamEmbed({ team });
  assert.match(solo.description.replace(/\s+/g, ' '), /only member.*disband/is);
});

test('forsake components: selector always shown (co-leader pre-selected), confirm gated only without a co-leader, solo gets disassemble only', () => {
  const regularMembers = [{ userId: 'u2', displayName: 'Bob', username: 'bob' }];
  const secondLeader = { userId: 'u7', displayName: 'Dave', username: 'dave' };

  const withSecond = buildForsakeTeamComponents({ teamId: 't1', secondLeader }).flatMap((r) => r.components);
  assert.equal(withSecond[0].type, 'select');
  assert.equal(withSecond[0].customId, 'roster:forsake:select_member:t1');
  assert.deepEqual(withSecond[0].options.map((o) => [o.value, o.default]), [['u7', true]], 'co-leader comes pre-selected');
  assert.equal(withSecond[1].customId, 'roster:forsake:confirm:t1:u7');
  assert.equal(withSecond[1].style, 'secondary');
  assert.equal(withSecond[1].disabled, undefined);
  assert.equal(withSecond[2].customId, 'roster:forsake:step_down:t1:u7');
  assert.equal(withSecond[2].style, 'primary');
  assert.equal(withSecond[2].emoji.name, 'arrow_down');
  assert.equal(withSecond[3].customId, 'roster:forsake:disassemble:t1');
  assert.equal(withSecond[3].style, 'danger');
  assert.equal(withSecond[3].emoji.name, 'trash');

  // Several co-leaders plus regular members: every other member is
  // selectable, the first co-leader is pre-selected, and picking a
  // regular member (or another co-leader) retargets confirm/step-down.
  const otherCoLeader = { userId: 'u9', displayName: 'Eve', username: 'eve' };
  const crowdCtx = { secondLeader, coLeaders: [secondLeader, otherCoLeader], regularMembers };
  const crowdInitial = buildForsakeTeamComponents({ teamId: 't1', ...crowdCtx }).flatMap((r) => r.components);
  assert.deepEqual(crowdInitial[0].options.map((o) => [o.value, o.default]), [['u7', true], ['u9', false], ['u2', false]]);
  assert.equal(crowdInitial[1].customId, 'roster:forsake:confirm:t1:u7');

  const crowdPickedBob = buildForsakeTeamComponents({ teamId: 't1', ...crowdCtx, selectedUserId: 'u2' }).flatMap((r) => r.components);
  assert.deepEqual(crowdPickedBob[0].options.map((o) => [o.value, o.default]), [['u7', false], ['u9', false], ['u2', true]]);
  assert.equal(crowdPickedBob[1].customId, 'roster:forsake:confirm:t1:u2');
  assert.equal(crowdPickedBob[2].customId, 'roster:forsake:step_down:t1:u2');

  const crowdPickedEve = buildForsakeTeamComponents({ teamId: 't1', ...crowdCtx, selectedUserId: 'u9' }).flatMap((r) => r.components);
  assert.deepEqual(crowdPickedEve[0].options.map((o) => [o.value, o.default]), [['u7', false], ['u9', true], ['u2', false]]);
  assert.equal(crowdPickedEve[1].customId, 'roster:forsake:confirm:t1:u9');

  const unselected = buildForsakeTeamComponents({ teamId: 't1', regularMembers }).flatMap((r) => r.components);
  assert.equal(unselected[0].type, 'select');
  assert.equal(unselected[0].customId, 'roster:forsake:select_member:t1');
  assert.equal(unselected[1].disabled, true);
  assert.equal(unselected[2].customId, 'roster:forsake:step_down:t1:none');
  assert.equal(unselected[2].disabled, true);
  assert.equal(unselected[3].customId, 'roster:forsake:disassemble:t1');

  const selected = buildForsakeTeamComponents({ teamId: 't1', regularMembers, selectedUserId: 'u2' }).flatMap((r) => r.components);
  assert.equal(selected[1].customId, 'roster:forsake:confirm:t1:u2');
  assert.equal(selected[1].disabled, undefined);
  assert.equal(selected[2].customId, 'roster:forsake:step_down:t1:u2');
  assert.equal(selected[2].disabled, undefined);
  assert.equal(selected[0].options[0].default, true);

  const solo = buildForsakeTeamComponents({ teamId: 't1' }).flatMap((r) => r.components);
  assert.deepEqual(solo.map((c) => c.customId), ['roster:forsake:disassemble:t1']);

  // A co-leader (not the owner) gets the same selector/confirm/step-down
  // panel but never the Disband button, nothing comes pre-selected, and
  // Confirm/Step Down start enabled with 'none' (no successor). Picking
  // someone narrates a replacement, not a new owner.
  const coLeaderComps = buildForsakeTeamComponents({ teamId: 't1', ...crowdCtx, isOwner: false }).flatMap((r) => r.components);
  assert.equal(coLeaderComps.some((c) => c.customId === 'roster:forsake:disassemble:t1'), false, 'no disband for a co-leader');
  assert.deepEqual(coLeaderComps.map((c) => c.customId), ['roster:forsake:select_member:t1', 'roster:forsake:confirm:t1:none', 'roster:forsake:step_down:t1:none']);
  assert.deepEqual(coLeaderComps[0].options.map((o) => o.default), [false, false, false], 'nothing pre-selected for a co-leader');
  assert.equal(coLeaderComps[1].disabled, undefined, 'confirm leave is enabled without a successor');
  assert.equal(coLeaderComps[2].disabled, undefined, 'step down is enabled without a successor');
  const embedTeam = { teamId: 't1', teamNumber: 3, channelName: 'night-owls' };
  assert.match(
    buildForsakeTeamEmbed({ team: embedTeam, ...crowdCtx, isOwner: false }).description.replace(/\s+/g, ' '),
    /leave the selector empty to leave or step down without a successor/,
  );
  assert.match(
    buildForsakeTeamEmbed({ team: embedTeam, ...crowdCtx, isOwner: false, selectedUserId: 'u2' }).description.replace(/\s+/g, ' '),
    /Bob will take your place as leader\./,
  );
  assert.deepEqual(buildForsakeTeamComponents({ teamId: 't1', isOwner: false }), [], 'non-owner solo panel has no actions');
});

test('refreshPanelsOnStartup edits stored panels and clears missing ones', async () => {
  const store = {
    g1: { teams: { channelId: 'c1', messageId: 'm1' }, embedBuilder: null },
  };
  const settingsRepository = {
    async getPanel(guildId, key) { return store[guildId]?.[key] ?? null; },
    async clearPanel(guildId, key) { store[guildId][key] = null; },
  };
  const messagePort = {
    async editMessage({ key, messageId }) { void key; return messageId !== 'missing'; },
  };
  const panelBuilders = {
    teams: async () => ({ embed: { title: 'x' }, components: [] }),
  };
  const results = await refreshPanelsOnStartup({
    guildIds: ['g1'],
    settingsRepository,
    messagePort,
    panelBuilders,
    logger: null,
  });
  assert.deepEqual(results, [{ guildId: 'g1', key: 'teams', status: 'refreshed' }]);
});
