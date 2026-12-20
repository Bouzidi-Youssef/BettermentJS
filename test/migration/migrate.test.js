import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Transforms from '../../scripts/migrate/transforms.js';

test('settings migration maps legacy keys to target schema', () => {
  const legacy = {
    _id: 's1',
    guild_id: 111,
    ai_model: 'Assistant',
    channel: {
      communication_channel: 5,
      news_channel: 6,
      heroes_channel: 7,
      only_leaders_channel: 8,
      leaders_chat: 9,
      marathon_registration_channel: 10,
    },
    category: { marathon_category: 11 },
    marathon_state: { is_active: true, last_changed: new Date('2024-01-01T00:00:00Z') },
    team_panel: { channel_id: 1, message_id: 2 },
    embed_manager_panel: { channel_id: 3, message_id: 4 },
    created_at: new Date('2024-01-01T00:00:00Z'),
    updated_at: new Date('2024-01-02T00:00:00Z'),
  };
  const target = Transforms.migrateSettingsDoc(legacy);
  assert.ok(target, 'target should exist');
  assert.equal(target.guildId, '111');
  assert.equal(target.aiModel, 'Assistant');
  assert.equal(target.channels.communication, '5');
  assert.equal(target.channels.news, '6');
  assert.equal(target.channels.heroes, '7');
  assert.equal(target.channels.onlyLeaders, '8');
  assert.equal(target.channels.leadersChat, '9');
  assert.equal(target.channels.marathonRegistration, '10');
  assert.equal(target.channels.memberRemovalRequests, null);
  assert.equal(target.categories.marathon, '11');
  assert.equal(target.marathon.active, true);
  assert.ok(target.marathon.startedAt instanceof Date);
  assert.equal(target.marathon.endedAt, null);
  assert.deepEqual(target.panels.teams, { channelId: '1', messageId: '2' });
  assert.deepEqual(target.panels.embedBuilder, { channelId: '3', messageId: '4' });
  assert.ok(target.createdAt instanceof Date);
  assert.ok(target.updatedAt instanceof Date);
});

test('settings migration falls back to profile_parsing_channel', () => {
  const legacy = {
    _id: 's2',
    guild_id: 1,
    channel: { profile_parsing_channel: 42 },
    category: {},
    marathon_state: {},
    team_panel: null,
    embed_manager_panel: null,
  };
  const target = Transforms.migrateSettingsDoc(legacy);
  assert.equal(target.channels.communication, '42');
  assert.equal(target.channels.news, null);
  assert.equal(target.categories.marathon, null);
  assert.equal(target.panels.teams, null);
  assert.equal(target.panels.embedBuilder, null);
});

test('team migration maps snake_case fields and profile_data', () => {
  const legacy = {
    _id: 't1',
    guild_id: 111,
    team_role: 'Team 3',
    channel_name: 'team-three',
    members: {
      u1: { user_id: 'u1', username: 'alice', display_name: 'Alice', role_title: 'Team Leader', profile_data: { timezone: 'EST' } },
      u2: { user_id: 'u2', username: 'bob', display_name: 'Bob', role_title: 'Team Member' },
    },
  };
  const target = Transforms.migrateTeamDoc(legacy);
  assert.ok(target);
  assert.equal(target.teamNumber, 3);
  assert.equal(target.channelName, 'team-three');
  assert.equal(typeof target.teamId, 'string');
  assert.deepEqual(Object.keys(target.members), ['u1', 'u2']);
  assert.deepEqual(target.members.u1, {
    userId: 'u1',
    username: 'alice',
    displayName: 'Alice',
    roleTitle: 'Team Leader',
    profile: { timezone: 'EST' },
  });
  assert.deepEqual(target.members.u2.profile, {});
  assert.equal(target.members.u2.roleTitle, 'Team Member');
});

test('team migration derives team number from role name', () => {
  const legacy = { _id: 't2', guild_id: 1, team_role: 'Team 7', channel_name: 'x' };
  const target = Transforms.migrateTeamDoc(legacy);
  assert.equal(target.teamNumber, 7);
});

test('roster migration merges leaders and members, leader wins collisions', () => {
  const legacy = {
    _id: 'r1',
    guild_id: 111,
    leaders: { u1: { username: 'a', display_name: 'A', role_title: 'Team Leader', profile_data: { timezone: 'EST' } } },
    members: {
      u1: { username: 'b', display_name: 'B', role_title: 'Team Member' },
      u2: { username: 'c', display_name: 'C', role_title: 'Team Member' },
    },
    updated_at: new Date('2024-01-01'),
  };
  const target = Transforms.migrateRosterDoc(legacy);
  assert.ok(target);
  assert.equal(target.guildId, '111');
  assert.equal(target.members.u1.kind, 'leader');
  assert.equal(target.members.u1.displayName, 'A');
  assert.equal(target.members.u2.kind, 'member');
  assert.equal(target.members.u1.profile.timezone, 'EST');
  assert.equal(target.members.u2.profile.timezone, undefined);
});

test('embed migration expands nested map, normalizes config/buttons/actions and drops sent_messages', () => {
  const legacy = {
    _id: 'e1',
    guild_id: 111,
    embeds: {
      Info: {
        config: {
          title: 'Title',
          description: 'Desc',
          color: null,
          fields: [{ name: 'F', value: 'v', inline: true }],
          author: { name: 'X', icon_url: 'http://icon' },
          buttons: [
            {
              label: 'Add Roles',
              style: 'primary',
              custom_id: 'btn1',
              actions: [
                { type: 'add_roles', role_ids: ['1', '<@&2', '1'] },
                { type: 'send_embed', embed_names: ['A', 'B'] },
                { type: 'edit_embed', embed_name: 'A' },
                { type: 'unknown_thing' },
              ],
            },
            { label: 'Link', style: 'link', url: 'https://example.com' },
            { label: 'Broken', style: 'primary' },
          ],
        },
        channels: ['5'],
        sent_messages: [{ id: 'm1' }],
      },
    },
  };
  const targets = Transforms.migrateEmbedDoc(legacy);
  assert.equal(targets.length, 1);
  const doc = targets[0];
  assert.equal(doc.guildId, '111');
  assert.equal(doc.name, 'Info');
  assert.deepEqual(doc.channels, ['5']);
  assert.equal(doc.config.title, 'Title');
  assert.equal(doc.config.author.iconUrl, 'http://icon');
  assert.equal(doc.config.color, null); // default-filled (domain requires int|null)
  assert.equal(doc.buttons.length, 2);
  const btn = doc.buttons[0];
  assert.equal(btn.customId, 'btn1');
  assert.equal(btn.style, 'primary');
  assert.deepEqual(btn.actions, [
    { type: 'roles', operation: 'add', roleIds: ['1', '2'] },
    { type: 'sendEmbeds', embedNames: ['A', 'B'], ephemeral: true },
    { type: 'editEmbed', embedName: 'A' },
  ]);
  assert.equal(doc.buttons[1].customId, null);
  assert.equal(doc.buttons[1].url, 'https://example.com');
  assert.equal('sent_messages' in doc, false);
});

test('embed migration handles Long role/channel ids and fills config defaults', async () => {
  const { Long } = await import('mongodb');
  const legacy = {
    _id: 'e2',
    guild_id: '1574215238272819200',
    embeds: {
      RegistrationEmbed: {
        config: {
          color: 2368553,
          description: 'desc',
          buttons: [{
            label: 'Become Leader', style: 'success', custom_id: 'register:BecomeLeader',
            actions: [
              { type: 'send_embed', embed_names: ['RegistrationEmbed:Followup'], ephemeral: true },
              { type: 'add_roles', role_ids: [Long.fromString('1391343552625377385')] },
              { type: 'remove_roles', role_ids: [Long.fromString('1391343485835022398')] },
            ],
          }],
        },
        channels: [Long.fromString('1413878280595177523')],
        sent_messages: [],
      },
    },
  };
  const targets = Transforms.migrateEmbedDoc(legacy);
  assert.equal(targets.length, 1);
  const doc = targets[0];
  assert.equal(doc.config.title, '');
  assert.deepEqual(doc.config.fields, []);
  assert.equal(doc.config.color, 2368553);
  assert.deepEqual(doc.channels, ['1413878280595177523']);
  assert.deepEqual(doc.buttons[0].actions, [
    { type: 'sendEmbeds', embedNames: ['RegistrationEmbed:Followup'], ephemeral: true },
    { type: 'roles', operation: 'add', roleIds: ['1391343552625377385'] },
    { type: 'roles', operation: 'remove', roleIds: ['1391343485835022398'] },
  ]);
});

test('migration transforms are idempotent on target shapes', () => {
  const settingsTarget = {
    guildId: '1', aiModel: 'Assistant',
    channels: { communication: null, news: null, heroes: null, onlyLeaders: null, leadersChat: null, marathonRegistration: null, memberRemovalRequests: null },
    categories: { marathon: null },
    marathon: { active: false, startedAt: null, endedAt: null },
    panels: { teams: null, embedBuilder: null },
    createdAt: new Date(), updatedAt: new Date(),
  };
  assert.equal(Transforms.migrateSettingsDoc(settingsTarget), null);

  const teamTarget = { guildId: '1', teamId: 'x', teamNumber: 1, channelName: 'c', roleId: null, channelId: null, members: {}, createdAt: new Date(), updatedAt: new Date() };
  assert.equal(Transforms.migrateTeamDoc(teamTarget), null);

  const rosterTarget = { guildId: '1', members: {}, updatedAt: new Date() };
  assert.equal(Transforms.migrateRosterDoc(rosterTarget), null);

  const embedTarget = { guildId: '1', name: 'A', config: {}, buttons: [], channels: [], createdAt: new Date(), updatedAt: new Date() };
  assert.equal(Transforms.migrateEmbedDoc(embedTarget), null);
});

test('dedupeEmbedButtonIds regenerates colliding customIds', () => {
  const targets = [
    { name: 'A', buttons: [{ customId: 'dup', label: 'x' }] },
    { name: 'B', buttons: [{ customId: 'dup', label: 'y' }] },
  ];
  Transforms.dedupeEmbedButtonIds(targets);
  assert.equal(targets[0].buttons[0].customId, 'dup');
  assert.notEqual(targets[1].buttons[0].customId, 'dup');
  assert.equal(new Set(targets.map((t) => t.buttons[0].customId)).size, 2);
});
