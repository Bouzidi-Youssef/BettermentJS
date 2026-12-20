import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMarathonPanelEmbed, buildMarathonPanelComponents, buildMarathonPanelV2 } from '../../src/features/marathon/discord/panel.js';
import { createMarathonHandlers, runMarathonAutoEndCheck, runMarathonAutoStartCheck } from '../../src/features/marathon/discord/components.js';
import { parseMarathonStartDate, marathonCurrentWeek } from '../../src/features/marathon/domain/marathon-state.js';
import { buildMarathonNameModal, buildMarathonStartDateModal, buildMarathonBreakDurationModal, buildMarathonWinnerRoleModal } from '../../src/features/marathon/discord/modals.js';
import { childComponents, descendantComponents, payloadText } from '../support/payload.js';

function makeWorld({ teams = [], marathon = {} } = {}) {
  const store = {
    active: false, startedAt: null, endedAt: null,
    name: 'Marathon', durationDays: 21, autoEnd: false,
    winnerRoleId: null, winnerRoleName: null,
    lastWinnerTeamId: null, lastWinnerTeamName: null,
    ...marathon,
  };
  const panelMessage = { id: 'panel-1', edits: [], async edit(p) { this.edits.push(p); } };
  const controlChannel = {
    id: 'mc-1',
    sent: [],
    messages: { async fetch() { return panelMessage; } },
    async send(p) { this.sent.push(p); return { id: `msg-${this.sent.length}` }; },
  };
  const guild = {
    id: 'g1',
    roles: {
      cache: new Map([['role-win', { id: 'role-win', name: '🏆 Champion' }]]),
      async create(data) {
        const role = { id: `role-${data.name}`, ...data };
        this.cache.set(role.id, role);
        return role;
      },
    },
    channels: {
      cache: new Map([['mc-1', controlChannel]]),
      async create(data) {
        const channel = { id: `ch-${data.name}`, ...data, async send() { return { id: 'x' }; } };
        this.cache.set(channel.id, channel);
        return channel;
      },
    },
  };
  const provisionerCalls = [];
  const provisioner = {
    async ensureTeamRole({ name }) { provisionerCalls.push(['ensureRole', name]); return { id: `role-${name}`, name }; },
    async ensureCategory({ name }) { return { id: 'cat-1', name }; },
    async ensurePrivateTeamChannel({ channelName }) { return { id: `ch-${channelName}`, name: channelName }; },
    async assignMemberRole(args) { provisionerCalls.push(['assign', args]); },
    async stripMemberRoles(args) { provisionerCalls.push(['strip', args]); },
    async deleteChannel({ channelName }) { provisionerCalls.push(['deleteChannel', channelName]); return { id: `ch-${channelName}`, name: channelName }; },
    async deleteRole({ roleName }) { provisionerCalls.push(['deleteRole', roleName]); return { id: `role-${roleName}`, name: roleName }; },
  };
  const container = {
    env: { runtime: { moderatorRoles: ['Mod'] } },
    logger: null,
    limits: { maxTeamSize: 12, maxLeadersPerTeam: 2, maxTeams: 100 },
    repositories: {
      settings: {
        store,
        async getMarathon() { return { ...store }; },
        async setMarathon(gid, state) { Object.assign(store, state); return { ...store }; },
        async updateMarathon(gid, patch) { Object.assign(store, patch); return { ...store }; },
        async getChannel(gid, key) { return key === 'marathonControl' ? 'mc-1' : null; },
        async getPanel() { return { channelId: 'mc-1', messageId: 'panel-1' }; },
        async getCategory() { return null; },
        async setCategory() {},
      },
      teams: {
        async find() { return teams; },
        async findByTeamId(gid, id) { return teams.find((t) => t.teamId === id) ?? null; },
        async setDiscordRefs() { return { matchedCount: 1 }; },
      },
    },
  };
  function tap(customId, { fields } = {}) {
    const replies = [];
    const updates = [];
    const modals = [];
    return {
      customId, custom_id: customId, guildId: 'g1', guild, client: {}, fields,
      member: { id: 'mod1', roles: [{ name: 'Mod' }] },
      user: { id: 'mod1', username: 'mod' },
      provisioner,
      showModal: async (m) => { modals.push(m); },
      reply: async (p) => { replies.push(p); },
      followUp: async (p) => { replies.push(p); },
      update: async (p) => { updates.push(p); },
      editReply: async (p) => { updates.push(p); replies.push(p); },
      async deferReply() { this.deferred = true; },
      replies, updates, modals,
    };
  }
  return { container, guild, provisioner, provisionerCalls, store, panelMessage, controlChannel, tap, teams };
}

const fieldByName = (embed, name) => embed.fields.find((f) => f.name === name);

// Flatten serialized V2 container JSON into its button/accessory entries.
function v2Buttons(payload) {
  const out = [];
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node && typeof node === 'object') {
      if (node.custom_id) out.push(node);
      Object.values(node).forEach(walk);
    }
  };
  walk(payload.components[0].toJSON());
  return out;
}
const v2Text = (payload) => JSON.stringify(payload.components[0].toJSON());

test('marathon panel embed/components render defaults and disabled states', () => {
  const embed = buildMarathonPanelEmbed({ marathon: { active: false } });
  assert.equal(embed.title, 'Marathon Control');
  assert.match(fieldByName(embed, '⟡ Marathon Name').value, /# Marathon/);
  assert.match(fieldByName(embed, '⇢ Status').value, /Inactive/);
  assert.match(fieldByName(embed, '▸ Duration').value, /3 weeks \(21 days\)/);
  assert.match(fieldByName(embed, '⇢ Automatic Start').value, /Off/);
  assert.match(fieldByName(embed, '⇢ Automatic End').value, /Off/);
  assert.equal(fieldByName(embed, '⇢ Days Remaining'), undefined, 'progress fields only show while active');
  assert.equal(fieldByName(embed, '▸ Current Week'), undefined);
  // Layout: Auto-Start sits above Auto-End; End Date beside Start Date.
  const fieldNames = embed.fields.map((f) => f.name);
  assert.ok(fieldNames.indexOf('⇢ Automatic Start') < fieldNames.indexOf('⇢ Automatic End'));
  assert.equal(fieldNames[fieldNames.indexOf('▸ End Date') - 1], '⇢ Start Date');
  assert.equal(fieldByName(embed, '▸ Winner Role'), undefined);

  const rows = buildMarathonPanelComponents({ marathon: { active: false } });
  const buttons = rows.flatMap((r) => r.components);
  assert.notEqual(buttons.find((b) => b.customId === 'marathon:panel:start').disabled, true, 'Start enabled while inactive');
  assert.equal(buttons.find((b) => b.customId === 'marathon:panel:end').disabled, true, 'End disabled while inactive');
  // Balanced layout: lifecycle row (Start/End/Auto-Start/Auto-End), then editors.
  assert.deepEqual(rows.map((r) => r.components.map((b) => b.label)), [
    ['Start Marathon', 'End Marathon', 'Auto-Start: Off', 'Auto-End: Off'],
    ['Edit Name', 'Edit Duration', 'Start Date'],
  ]);
});

test('V2 marathon panel: each value once, toggles carry their own state, editors per-field', () => {
  const panel = buildMarathonPanelV2({ marathon: { active: false } });
  assert.equal(panel.type, 'container');
  const json = JSON.stringify(panel);
  assert.equal(panel.children[0].type, 'section');
  assert.deepEqual(panel.children[0].texts, ['## Marathon Control']);
  assert.equal(panel.children[0].accessory.customId, 'marathon:panel:edit_name');
  assert.equal(panel.children[1].type, 'text');
  assert.equal(panel.children[1].content, '```\n⟡ Marathon\n```');
  assert.equal(panel.children[2].type, 'text');
  assert.match(panel.children[2].content, /No marathon is running\. Configure the settings below\./);
  assert.match(json, /3 weeks \(21 days\)/);
  assert.doesNotMatch(json, /Days Remaining/, 'progress fields only show while active');
  assert.doesNotMatch(json, /Auto-Start:/, 'no duplicated toggle label text');

  // Editable fields put the Edit button beside the single-line label and the
  // value in a code block below.
  const editable = panel.children.filter((c) => c.type === 'section' && c.accessory?.label === 'Edit' && c.accessory.customId !== 'marathon:panel:edit_name');
  assert.equal(editable.length, 4);
  for (const section of editable) {
    assert.match(section.texts[0], /^[▸⇢] [^\n`]+$/);
    const index = panel.children.indexOf(section);
    assert.equal(panel.children[index + 1].type, 'text');
    assert.match(panel.children[index + 1].content, /^```/);
  }

  const byId = Object.fromEntries(panel.children.flatMap((c) => (c.accessory?.customId ? [[c.accessory.customId, c.accessory]] : [])));
  assert.equal(byId['marathon:panel:edit_name'].label, 'Edit');
  assert.equal(byId['marathon:panel:edit_duration'].label, 'Edit');
  assert.equal(byId['marathon:panel:edit_break_duration'].label, 'Edit');
  assert.equal(byId['marathon:panel:edit_start_date'].label, 'Edit');
  assert.equal(byId['marathon:panel:edit_winner_role'].label, 'Edit');
  assert.equal(byId['marathon:panel:toggle_auto_start'].label, 'Off');
  assert.equal(byId['marathon:panel:toggle_auto_start'].style, 'secondary');
  assert.equal(byId['marathon:panel:toggle_auto_end'].style, 'secondary');

  const lifecycle = panel.children.at(-1).components;
  assert.deepEqual(lifecycle.map((b) => b.customId), ['marathon:panel:start', 'marathon:panel:end']);
  assert.notEqual(lifecycle[0].disabled, true, 'Start enabled while inactive');
  assert.equal(lifecycle[1].disabled, true, 'End disabled while inactive');

  const on = buildMarathonPanelV2({ marathon: { active: true, startedAt: new Date().toISOString(), autoStart: true, autoEnd: true } });
  const onJson = JSON.stringify(on);
  assert.match(onJson, /Days Remaining/);
  assert.match(onJson, /Current Week/);
  assert.match(onJson, /Winner Role/);
  assert.match(onJson, /Break Duration/);
  assert.doesNotMatch(onJson, /Last Winner/);
  const onById = Object.fromEntries(on.children.flatMap((c) => (c.accessory?.customId ? [[c.accessory.customId, c.accessory]] : [])));
  assert.equal(onById['marathon:panel:toggle_auto_start'].label, 'On');
  assert.equal(onById['marathon:panel:toggle_auto_start'].style, 'success');
  assert.equal(on.children.at(-1).components[0].disabled, true, 'Start disabled while active');
  assert.notEqual(on.children.at(-1).components[1].disabled, true, 'End enabled while active');
});

test('text-input marathon modals do not set a label on the TextInput inside the Label', () => {
  // Regression: Discord rejects a TextInput carrying its own label inside
  // a Label component (50035 TEXT_INPUT_COMPONENT_LABEL_IN_LABEL_COMPONENT).
  for (const [modal, label] of [
    [buildMarathonNameModal('Spring'), 'Marathon Name'],
    [buildMarathonStartDateModal('2026-12-20T00:00:00.000Z'), 'Start Date'],
  ]) {
    const json = modal.toJSON();
    assert.equal(json.components[0].type, 18);
    assert.equal(json.components[0].label, label);
    assert.equal(json.components[0].component.type, 4);
    assert.equal('label' in json.components[0].component, false);
  }
});

test('parseMarathonStartDate accepts non-conflicting formats and rejects invalid dates', () => {
  const now = new Date('2026-12-15T10:00:00.000Z');
  const day = (d) => d.toISOString().slice(0, 10);
  assert.equal(day(parseMarathonStartDate('2026-12-20', now)), '2026-12-20');
  assert.equal(day(parseMarathonStartDate('20/12/2026', now)), '2026-12-20');
  assert.equal(day(parseMarathonStartDate('20-12-2026', now)), '2026-12-20');
  assert.equal(day(parseMarathonStartDate('today', now)), '2026-12-15');
  assert.equal(day(parseMarathonStartDate('tomorrow', now)), '2026-12-16');
  assert.equal(day(parseMarathonStartDate('in 3 days', now)), '2026-12-18');
  assert.equal(day(parseMarathonStartDate('in 2 weeks', now)), '2026-12-29');
  const friday = parseMarathonStartDate('friday', now);
  assert.equal(friday.getUTCDay(), 5);
  assert.ok(friday.getTime() >= now.getTime() - 86_400_000);
  const withTime = parseMarathonStartDate('2026-12-20 18:30', now);
  assert.equal(withTime.getUTCHours(), 18);
  assert.equal(withTime.getUTCMinutes(), 30);
  assert.equal(parseMarathonStartDate('31/02/2026', now), null, 'not a real calendar date');
  assert.equal(parseMarathonStartDate('12/20/2026', now), null, 'month-first slash dates are rejected');
  assert.equal(parseMarathonStartDate('2026-13-01', now), null);
  assert.equal(parseMarathonStartDate('next week', now), null);
  assert.equal(parseMarathonStartDate('', now), null);
});

test('panel shows Start/End dates derived from the effective start + duration', () => {
  const scheduled = buildMarathonPanelEmbed({
    marathon: { active: false, scheduledStartAt: '2026-12-20T00:00:00.000Z', durationDays: 21 },
  });
  assert.match(fieldByName(scheduled, '⇢ Start Date').value, /2026-12-20/);
  assert.match(fieldByName(scheduled, '▸ End Date').value, /2027-01-10/);
  assert.equal(fieldByName(scheduled, '⇢ Status').value, '```\nInactive\n```', 'no Last ended line');

  const unset = buildMarathonPanelEmbed({ marathon: { active: false } });
  assert.match(fieldByName(unset, '⇢ Start Date').value, /—/);
  assert.match(fieldByName(unset, '▸ End Date').value, /—/);

  // Legacy ended marathon with Auto-Start on: next start derives as endedAt + 1 week break.
  const legacy = buildMarathonPanelEmbed({
    marathon: { active: false, autoStart: true, endedAt: '2026-12-15T00:00:00.000Z', durationDays: 21 },
  });
  assert.match(fieldByName(legacy, '⇢ Start Date').value, /2026-12-22/);
  assert.match(fieldByName(legacy, '▸ End Date').value, /2027-01-12/);
});

test('start date modal: inactive sets the schedule, active moves the start', async () => {
  const world = makeWorld();
  const handlers = createMarathonHandlers(world.container);
  const openTap = world.tap('marathon:panel:edit_start_date');
  await handlers.handleComponent(openTap, { customId: openTap.customId });
  assert.equal(openTap.modals[0].data.custom_id, 'marathon:modal:start_date');

  const submit = world.tap('marathon:modal:start_date', {
    fields: { getTextInputValue: () => '20/12/2026' },
  });
  await handlers.handleModal(submit, { customId: submit.customId });
  assert.equal(submit.replies.length, 0, 'no confirmation message on successful change');
  assert.equal(new Date(world.store.scheduledStartAt).toISOString().slice(0, 10), '2026-12-20');
  const editedPayload = world.panelMessage.edits.at(-1);
  assert.equal(editedPayload.flags, 32768, 'stored panel refreshed as Components V2');
  assert.match(v2Text(editedPayload), /▸ End Date\\n```\\n2027-01-10/);

  world.store.active = true;
  world.store.startedAt = '2026-12-01T00:00:00.000Z';
  const badSubmit = world.tap('marathon:modal:start_date', {
    fields: { getTextInputValue: () => '31/02/2026' },
  });
  await handlers.handleModal(badSubmit, { customId: badSubmit.customId });
  assert.match(badSubmit.replies[0].content, /Could not read that date/);
  assert.equal(new Date(world.store.startedAt).toISOString().slice(0, 10), '2026-12-01', 'unchanged on invalid input');

  const goodSubmit = world.tap('marathon:modal:start_date', {
    fields: { getTextInputValue: () => '2026-12-10' },
  });
  await handlers.handleModal(goodSubmit, { customId: goodSubmit.customId });
  assert.equal(new Date(world.store.startedAt).toISOString().slice(0, 10), '2026-12-10');
});

test('setting a due start date with auto-start on starts immediately on submit', async () => {
  const world = makeWorld({ marathon: { autoStart: true } });
  const handlers = createMarathonHandlers(world.container);
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const submit = world.tap('marathon:modal:start_date', {
    fields: { getTextInputValue: () => yesterday },
  });
  await handlers.handleModal(submit, { customId: submit.customId });
  assert.equal(world.store.active, true, 'marathon started without waiting for the next tick');
  assert.equal(new Date(world.store.startedAt).toISOString().slice(0, 10), yesterday);
});

test('toggling auto-start on with a due schedule starts immediately', async () => {
  const world = makeWorld({
    marathon: { autoStart: false, scheduledStartAt: new Date(Date.now() - 86_400_000).toISOString() },
  });
  const handlers = createMarathonHandlers(world.container);
  const tap = world.tap('marathon:panel:toggle_auto_start');
  await handlers.handleComponent(tap, { customId: tap.customId });
  assert.equal(world.store.autoStart, true);
  assert.equal(world.store.active, true, 'due marathon started on toggle-on');
});

test('active panel shows Days Remaining + Current Week side by side; Status has no days line', () => {
  const startedAt = new Date(Date.now() - 8 * 86_400_000);
  const embed = buildMarathonPanelEmbed({
    marathon: { active: true, startedAt: startedAt.toISOString(), durationDays: 21, name: 'Spring Marathon' },
  });
  assert.equal(fieldByName(embed, '⇢ Status').value, '```\nActive\n```');
  assert.match(fieldByName(embed, '⇢ Days Remaining').value, /```\n13\n```/);
  assert.equal(fieldByName(embed, '⇢ Days Remaining').inline, true);
  assert.match(fieldByName(embed, '▸ Current Week').value, /```\n2\n```/);
  assert.equal(fieldByName(embed, '▸ Current Week').inline, true);
  const names = embed.fields.map((f) => f.name);
  const daysIdx = names.indexOf('⇢ Days Remaining');
  assert.equal(names[daysIdx + 1], '▸ Current Week');
  assert.equal(names[daysIdx + 2], '\u200b', 'spacer completes the row');
});

test('marathonCurrentWeek walks 1..N and clamps to the configured duration', () => {
  const start = new Date('2026-12-01T00:00:00.000Z');
  const at = (days) => new Date(start.getTime() + days * 86_400_000);
  assert.equal(marathonCurrentWeek({ startedAt: start, durationDays: 21 }, at(0)), 1);
  assert.equal(marathonCurrentWeek({ startedAt: start, durationDays: 21 }, at(7)), 2);
  assert.equal(marathonCurrentWeek({ startedAt: start, durationDays: 21 }, at(20)), 3);
  assert.equal(marathonCurrentWeek({ startedAt: start, durationDays: 21 }, at(40)), 3, 'clamped to duration weeks');
  assert.equal(marathonCurrentWeek({ startedAt: start, durationDays: 28 }, at(22)), 4);
  assert.equal(marathonCurrentWeek({ startedAt: start, durationDays: 21 }, new Date(start.getTime() - 86_400_000)), 1, 'future start is week 1');
  assert.equal(marathonCurrentWeek({}, at(3)), null);
});

test('toggle auto-end flips the setting and re-renders the panel', async () => {
  const world = makeWorld();
  const handlers = createMarathonHandlers(world.container);
  const tap = world.tap('marathon:panel:toggle_auto_end');
  await handlers.handleComponent(tap, { customId: tap.customId });
  assert.equal(world.store.autoEnd, true);
  assert.equal(tap.updates[0].flags, 32768, 'IsComponentsV2 flag on the update');
  // Regression: the update payload must serialize as a real V2 container,
  // not ActionRows nested inside an ActionRow (which Discord rejects).
  const serialized = tap.updates[0].components[0].toJSON();
  assert.equal(serialized.type, 17, 'single container (type 17)');
  const buttons = v2Buttons(tap.updates[0]);
  const toggle = buttons.find((b) => b.custom_id === 'marathon:panel:toggle_auto_end');
  assert.equal(toggle.label, 'On', 'state lives on the toggle button itself');
  assert.equal(toggle.style, 3, 'success style while on');
});

test('edit name and duration modals persist settings and refresh the panel', async () => {
  const world = makeWorld();
  const handlers = createMarathonHandlers(world.container);

  const nameTap = world.tap('marathon:panel:edit_name');
  await handlers.handleComponent(nameTap, { customId: nameTap.customId });
  assert.equal(nameTap.modals[0].data.custom_id, 'marathon:modal:name');

  const nameSubmit = world.tap('marathon:modal:name', {
    fields: { getTextInputValue: () => 'Spring Marathon' },
  });
  await handlers.handleModal(nameSubmit, { customId: nameSubmit.customId });
  assert.equal(world.store.name, 'Spring Marathon');
  assert.equal(nameSubmit.replies.length, 0, 'no confirmation message on successful change');

  const durationTap = world.tap('marathon:panel:edit_duration');
  await handlers.handleComponent(durationTap, { customId: durationTap.customId });
  assert.equal(durationTap.modals[0].data.custom_id, 'marathon:modal:duration');

  const durationSubmit = world.tap('marathon:modal:duration', {
    fields: { getStringSelectValues: () => ['4'] },
  });
  await handlers.handleModal(durationSubmit, { customId: durationSubmit.customId });
  assert.equal(world.store.durationDays, 28);
  assert.equal(durationSubmit.replies.length, 0, 'no confirmation message on successful change');
  assert.match(v2Text(world.panelMessage.edits.at(-1)), /Spring Marathon/);
});

test('end flow: confirm ends marathon and tears down teams (no winner award)', async () => {
  const teams = [
    { teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: { userId: 'u1', roleTitle: 'Team Leader' }, u2: { userId: 'u2', roleTitle: 'Team Member' } } },
    { teamId: 't2', teamNumber: 2, channelName: 'two', members: { u3: { userId: 'u3', roleTitle: 'Team Leader' } } },
  ];
  const world = makeWorld({
    teams,
    marathon: { active: true, startedAt: new Date().toISOString() },
  });
  const handlers = createMarathonHandlers(world.container);

  const endTap = world.tap('marathon:panel:end');
  await handlers.handleComponent(endTap, { customId: endTap.customId });
  assert.match(payloadText(endTap.replies[0]), /End \*\*Marathon\*\* now/);
  const confirmButtons = childComponents(endTap.replies[0]).filter((c) => c.type === 1).flatMap((c) => c.components);
  assert.equal(confirmButtons[0].custom_id, 'marathon:end_confirm');

  const confirmTap = world.tap('marathon:end_confirm');
  await handlers.handleComponent(confirmTap, { customId: confirmTap.customId });
  assert.match(confirmTap.replies[0].content, /Marathon ended/);
  assert.ok(world.provisionerCalls.some(([k, a]) => k === 'assign' && a.userId === 'u1' && a.roleName === 'Unregistered'), 'everyone stepped down to Unregistered');
  assert.equal(world.provisionerCalls.some(([k]) => k === 'ensureTeamRole'), false, 'no winner role creation');
  assert.equal(world.store.active, false);
  // Cycle channels were deleted and recreated fresh (embeds re-posted by the announcer).
  for (const name of ['📝・recruitment', '🤝・discussion', '📢・leader-chat']) {
    assert.ok(world.provisionerCalls.some(([k, a]) => k === 'deleteChannel' && a === name), `${name} deleted at end`);
    assert.ok([...world.guild.channels.cache.values()].some((c) => c.name === name), `${name} recreated`);
  }
});

test('toggle auto-start flips the setting and re-renders the panel', async () => {
  const world = makeWorld();
  const handlers = createMarathonHandlers(world.container);
  const tap = world.tap('marathon:panel:toggle_auto_start');
  await handlers.handleComponent(tap, { customId: tap.customId });
  assert.equal(world.store.autoStart, true);
  const buttons = v2Buttons(tap.updates[0]);
  assert.equal(buttons.find((b) => b.custom_id === 'marathon:panel:toggle_auto_start').label, 'On');
  assert.equal(buttons.find((b) => b.custom_id === 'marathon:panel:toggle_auto_end').label, 'Off', 'both toggle buttons carry their own state');
});

test('auto-start check starts a due scheduled marathon, leaves a future one alone', async () => {
  const due = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: { userId: 'u1', roleTitle: 'Team Leader' } } }],
    marathon: {
      active: false, autoStart: true, durationDays: 21,
      scheduledStartAt: new Date(Date.now() - 86_400_000).toISOString(),
    },
  });
  const started = await runMarathonAutoStartCheck({ container: due.container, guild: due.guild, guildId: 'g1' });
  assert.equal(started.started, true);
  assert.equal(due.store.active, true);
  assert.equal(new Date(due.store.startedAt).toISOString().slice(0, 10), new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), 'consume the scheduled date as startedAt');
  assert.equal(due.store.scheduledStartAt, null, 'schedule cleared once consumed');
  assert.equal(due.controlChannel.sent.length, 0, 'no Marathon Started notice embed is posted');

  const future = makeWorld({
    teams: [],
    marathon: { active: false, autoStart: true, scheduledStartAt: new Date(Date.now() + 86_400_000).toISOString() },
  });
  const notYet = await runMarathonAutoStartCheck({ container: future.container, guild: future.guild, guildId: 'g1' });
  assert.equal(notYet.started, false);
  assert.equal(future.store.active, false);
});

test('toggling auto-start on after an end backfills the next scheduled start (endedAt + 1 week)', async () => {
  const endedAt = new Date(Date.now() - 6 * 86_400_000);
  const world = makeWorld({ marathon: { autoStart: false, endedAt: endedAt.toISOString() } });
  const handlers = createMarathonHandlers(world.container);
  const tap = world.tap('marathon:panel:toggle_auto_start');
  await handlers.handleComponent(tap, { customId: tap.customId });
  assert.equal(world.store.autoStart, true);
  assert.equal(new Date(world.store.scheduledStartAt).getTime(), endedAt.getTime() + 7 * 86_400_000);
  assert.equal(world.store.active, false, 'schedule is tomorrow, not due yet');
});

test('auto-start check derives and consumes the break schedule for a legacy ended marathon', async () => {
  const endedAt = new Date(Date.now() - 10 * 86_400_000);
  const world = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: { userId: 'u1', roleTitle: 'Team Leader' } } }],
    marathon: { active: false, autoStart: true, endedAt: endedAt.toISOString(), scheduledStartAt: null },
  });
  const result = await runMarathonAutoStartCheck({ container: world.container, guild: world.guild, guildId: 'g1' });
  assert.equal(result.started, true);
  assert.equal(world.store.active, true);
  assert.equal(new Date(world.store.startedAt).getTime(), endedAt.getTime() + 7 * 86_400_000);
  assert.equal(world.store.scheduledStartAt, null);
});

test('auto-end check ends a due marathon, leaves a not-due one alone', async () => {
  const due = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: { userId: 'u1', roleTitle: 'Team Leader' } } }],
    marathon: {
      active: true, autoEnd: true, durationDays: 21,
      startedAt: new Date(Date.now() - 22 * 86_400_000).toISOString(),
    },
  });
  const ended = await runMarathonAutoEndCheck({ container: due.container, guild: due.guild, guildId: 'g1' });
  assert.equal(ended.ended, true);
  assert.equal(due.store.active, false);
  assert.ok(due.controlChannel.sent.some((p) => /## Marathon Ended/.test(payloadText(p))));

  const notDue = makeWorld({
    teams: [],
    marathon: { active: true, autoEnd: true, durationDays: 21, startedAt: new Date().toISOString() },
  });
  const skipped = await runMarathonAutoEndCheck({ container: notDue.container, guild: notDue.guild, guildId: 'g1' });
  assert.equal(skipped.ended, false);
  assert.equal(notDue.store.active, true);
});

test('break duration and winner role modals build expected components', () => {
  const breakModal = buildMarathonBreakDurationModal(14).toJSON();
  assert.equal(breakModal.custom_id, 'marathon:modal:break_duration');
  assert.equal(breakModal.components[0].type, 18);
  assert.equal(breakModal.components[0].component.custom_id, 'break_weeks');

  const winnerModal = buildMarathonWinnerRoleModal('Champion').toJSON();
  assert.equal(winnerModal.custom_id, 'marathon:modal:winner_role');
  assert.equal(winnerModal.components[0].type, 18);
  assert.equal(winnerModal.components[0].component.type, 4);
  assert.equal(winnerModal.components[0].component.custom_id, 'winner_role_name');
  assert.equal(winnerModal.components[0].component.required, false);
});
