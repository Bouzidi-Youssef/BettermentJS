import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toEmbedBuilder, toActionRows, toMessagePayload, toMessagePayloadForMessage, isV2Message } from '../../src/shared/discord/render.js';
import { buildSlashCommand } from '../../src/app/command-registry.js';
import { COMMAND_DEFINITIONS } from '../../src/app/commands.js';
import { parseMemberMentions, getMemberRoleTitle } from '../../src/shared/discord/member-gateway.js';
import { isModerator } from '../../src/shared/permissions/permission-service.js';

test('render converts plain embed and components into a Components V2 container', () => {
  const payload = toMessagePayload({
    embed: { title: 'T', description: 'D', color: 0x242429, fields: [{ name: 'F', value: 'V', inline: true }] },
    components: [{ type: 'row', components: [
      { type: 'button', customId: 'teams:panel:view', label: 'View Teams', style: 'primary' },
      { type: 'button', label: 'Site', style: 'link', url: 'https://example.com' },
    ] }],
  });
  assert.equal(payload.flags, 32768);
  assert.equal(payload.embeds, undefined);
  assert.equal(payload.content, undefined);
  const json = payload.components[0].toJSON();
  assert.equal(json.type, 17);
  assert.equal(json.accent_color, 0x242429);
  assert.equal(json.components[0].type, 10);
  assert.equal(json.components[0].content, '## T\nD');
  assert.equal(json.components[1].type, 10);
  assert.equal(json.components[1].content, '**F**\nV');
  assert.equal(json.components[2].type, 1);
  assert.equal(json.components[2].components[0].custom_id, 'teams:panel:view');
  assert.equal(json.components[2].components[1].url, 'https://example.com');
  assert.equal(json.components[2].components[1].custom_id, undefined);
});

test('render can force a classic embed with action rows via forceLegacy', () => {
  const payload = toMessagePayload({
    embed: { title: 'T', description: 'D', color: 0x242429 },
    components: [{ type: 'row', components: [{ type: 'button', customId: 'b1', label: 'B', style: 'primary' }] }],
    forceLegacy: true,
  });
  assert.equal(payload.flags, undefined);
  assert.equal(payload.embeds.length, 1);
  assert.equal(payload.components.length, 1);
  assert.equal(payload.components[0].toJSON().type, 1);
  assert.equal(payload.components[0].toJSON().components[0].custom_id, 'b1');

  const legacy = toMessagePayloadForMessage(
    { flags: 64, embeds: [{ description: 'old' }] },
    {
      embed: { title: 'Still classic', description: 'with buttons' },
      components: [{ type: 'row', components: [{ type: 'button', customId: 'b2', label: 'B2', style: 'success' }] }],
      forceLegacy: true,
    },
  );
  assert.equal(legacy.flags, undefined);
  assert.equal(legacy.embeds.length, 1);
  assert.equal(legacy.components.length, 1);

  const v2 = toMessagePayloadForMessage(
    { flags: 32768 },
    {
      embed: { title: 'Preserved V2', description: 'old V2 message' },
      components: [{ type: 'row', components: [{ type: 'button', customId: 'b3', label: 'B3', style: 'primary' }] }],
      forceLegacy: true,
    },
  );
  assert.equal(v2.flags, 32768);
  assert.equal(v2.embeds, undefined);
  assert.equal(v2.components[0].toJSON().type, 17);
});

test('render leaves informational embeds without action rows as legacy embeds', () => {
  const payload = toMessagePayload({
    content: '<@123>',
    embed: {
      title: 'Title',
      description: 'Body',
      color: 0x123456,
      thumbnail: { url: 'https://example.com/thumb.png' },
      image: { url: 'https://example.com/image.png' },
      footer: { text: 'Footer' },
      fields: [
        { name: 'One', value: '1', inline: true },
        { name: '\u200b', value: '\u200b', inline: true },
      ],
    },
  });
  assert.equal(payload.flags, undefined);
  assert.equal(payload.components, undefined);
  assert.equal(payload.content, '<@123>');
  assert.equal(payload.embeds.length, 1);
  const data = payload.embeds[0].toJSON();
  assert.equal(data.title, 'Title');
  assert.equal(data.description, 'Body');
  assert.equal(data.color, 0x123456);
  assert.equal(data.thumbnail.url, 'https://example.com/thumb.png');
  assert.equal(data.image.url, 'https://example.com/image.png');
  assert.equal(data.footer.text, 'Footer');
  assert.equal(data.fields.length, 2);
});

test('editing only components on a V2 message keeps the existing container card and swaps rows', () => {
  const message = {
    flags: 32768,
    components: [{
      type: 17,
      accent_color: 0x242429,
      components: [
        { type: 10, content: '## Card body' },
        { type: 14, divider: true, spacing: 1 },
        { type: 1, components: [{ type: 2, style: 1, custom_id: 'old', label: 'Old' }] },
      ],
    }],
  };
  const payload = toMessagePayloadForMessage(message, {
    components: [{ type: 'row', components: [{ type: 'button', customId: 'new', label: 'New', style: 'success' }] }],
  });
  assert.equal(payload.flags, 32768);
  assert.equal(payload.content, undefined);
  assert.equal(payload.embeds, undefined);
  const json = payload.components[0].toJSON();
  assert.equal(json.type, 17);
  assert.equal(json.accent_color, 0x242429);
  assert.deepEqual(json.components.map((c) => c.type), [10, 14, 1]);
  assert.equal(json.components[0].content, '## Card body');
  assert.deepEqual(json.components[2].components.map((c) => c.custom_id), ['new']);
  assert.equal(json.components[2].components[0].style, 3);
});

test('render can preserve V2 for an edit of an existing V2 message and detects V2 messages', () => {
  const v2Message = { flags: 32768 };
  const bitfieldMessage = { flags: { bitfield: 32768, has: (bit) => bit === 32768 } };
  const componentMessage = { components: [{ type: 17, components: [] }] };
  const legacyMessage = { flags: 64, embeds: [{ description: 'old' }] };
  assert.equal(isV2Message(v2Message), true);
  assert.equal(isV2Message(bitfieldMessage), true);
  assert.equal(isV2Message(componentMessage), true);
  assert.equal(isV2Message(legacyMessage), false);

  const onV2 = toMessagePayloadForMessage(v2Message, {
    content: '<@123>',
    embed: { title: 'Now plain', description: 'No buttons', color: 0x242429 },
  });
  assert.equal(onV2.flags, 32768);
  assert.equal(onV2.embeds, undefined);
  assert.equal(onV2.content, undefined);
  const json = onV2.components[0].toJSON();
  assert.equal(json.type, 17);
  assert.equal(json.accent_color, 0x242429);
  assert.equal(json.components[0].content, '<@123>');
  assert.equal(json.components[1].content, '## Now plain\nNo buttons');

  const onLegacy = toMessagePayloadForMessage(legacyMessage, {
    embed: { title: 'Plain', description: 'Stays legacy' },
  });
  assert.equal(onLegacy.flags, undefined);
  assert.equal(onLegacy.components, undefined);
  assert.equal(onLegacy.embeds.length, 1);
});

test('render converts legacy embed content, thumbnail, footer and image into V2 children when action rows are present', () => {
  const payload = toMessagePayload({
    content: '<@123>',
    embed: {
      title: 'Title',
      description: 'Body',
      color: 0x123456,
      thumbnail: { url: 'https://example.com/thumb.png' },
      image: { url: 'https://example.com/image.png' },
      footer: { text: 'Footer' },
      fields: [
        { name: 'One', value: '1', inline: true },
        { name: '\u200b', value: '\u200b', inline: true },
      ],
    },
    components: [{ type: 'row', components: [
      { type: 'button', customId: 'example:action', label: 'Act', style: 'primary' },
    ] }],
  });
  const json = payload.components[0].toJSON();
  assert.equal(json.type, 17);
  assert.equal(json.accent_color, 0x123456);
  assert.equal(json.components[0].type, 10);
  assert.equal(json.components[0].content, '<@123>');
  assert.equal(json.components[1].type, 9);
  assert.equal(json.components[1].components[0].content, '## Title\nBody');
  assert.equal(json.components[1].accessory.type, 11);
  assert.equal(json.components[1].accessory.media.url, 'https://example.com/thumb.png');
  assert.equal(json.components[2].type, 10);
  assert.equal(json.components[2].content, '**One**\n1');
  assert.equal(json.components[3].type, 10);
  assert.equal(json.components[3].content, '-# Footer');
  assert.equal(json.components[4].type, 12);
  assert.equal(json.components[4].items[0].media.url, 'https://example.com/image.png');
  assert.equal(json.components[5].type, 1);
  assert.equal(json.components[5].components[0].custom_id, 'example:action');
});

test('render converts a V2 container spec and sets the IsComponentsV2 flag', () => {
  const payload = toMessagePayload({
    container: {
      type: 'container',
      accentColor: 0x242429,
      children: [
        { type: 'text', content: '## Hi' },
        { type: 'section', texts: ['**Team 1**'], accessory: { type: 'button', customId: 'teams:v2:view:t1', label: 'View', style: 'primary' } },
        { type: 'separator' },
        { type: 'row', components: [{ type: 'button', customId: 'teams:panel:refresh', label: 'Refresh', style: 'secondary' }] },
      ],
    },
  });
  assert.equal(payload.flags, 32768);
  assert.equal(payload.embeds, undefined);
  assert.equal(payload.content, undefined);
  const json = payload.components[0].toJSON();
  assert.equal(json.type, 17);
  assert.equal(json.accent_color, 0x242429);
  assert.equal(json.components[0].type, 10);
  assert.equal(json.components[1].type, 9);
  assert.equal(json.components[1].accessory.custom_id, 'teams:v2:view:t1');
  assert.equal(json.components[2].type, 14);
  assert.equal(json.components[3].type, 1);
});

test('slash command builders produce valid Discord JSON with options', () => {
  for (const def of COMMAND_DEFINITIONS) {
    const json = buildSlashCommand(def);
    assert.equal(json.name, def.name);
    assert.equal(json.type, 1);
    assert.ok(json.description.length <= 100);
  }
  const wipe = buildSlashCommand(COMMAND_DEFINITIONS.find((c) => c.name === 'wipe'));
  assert.deepEqual(wipe.options.map((o) => [o.name, o.type, o.required]), [
    ['confirm', 5, true],
    ['keep', 3, false],
  ]);
  const marathonStatus = buildSlashCommand(COMMAND_DEFINITIONS.find((c) => c.name === 'marathon_status'));
  assert.deepEqual(marathonStatus.options.map((o) => o.name), ['set_active']);
});

test('member gateway parses mentions and role titles', () => {
  assert.deepEqual(parseMemberMentions('<@123456789012345678> hi <@!987654321098765432> 111111111111111111 <@123456789012345678>'), ['123456789012345678', '987654321098765432', '111111111111111111']);
  assert.equal(getMemberRoleTitle({ roles: [{ name: 'Team Member' }, { name: 'Team Leader' }] }), 'Team Leader');
  assert.equal(getMemberRoleTitle({ roles: ['Team Member'] }), 'Team Member');
  assert.equal(getMemberRoleTitle({ roles: [] }), 'Unregistered');
});

test('permission service understands discord.js-like role collections', () => {
  const member = {
    id: 'u1',
    roles: { cache: new Map([['r1', { id: 'r1', name: 'Mod' }]]) },
    permissions: { has: (p) => p === 'Administrator' && false },
  };
  assert.equal(isModerator(member, { moderatorRoleNames: ['Mod'] }), true);
  const admin = { id: 'u2', roles: { cache: new Map() }, permissions: { has: (p) => p === 'Administrator' } };
  assert.equal(isModerator(admin), true);
});
