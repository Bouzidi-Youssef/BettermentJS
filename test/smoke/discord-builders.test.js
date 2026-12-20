import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toMessagePayload } from '../../src/shared/discord/render.js';
import { buildTeamsPanelEmbed, buildTeamsPanelComponents, buildTeamSelect, buildTeamManagementComponents, buildConfirmDeleteComponents, buildReflectionActionsComponents, buildProposedFormationEmbed, buildFormationConfirmComponents, buildAssignMemberSelect, buildTeamRecommendationSelect } from '../../src/features/teams/discord/panel.js';
import { buildEditChannelModal, buildRemoveMembersModal, buildFormationModal } from '../../src/features/teams/discord/modals.js';
import { buildTeamManagerEmbed, buildTeamManagerComponents, buildRemovalRequestEmbed, buildRemovalRequestComponents, buildRemovalSuccessEmbed, buildRemoveMemberSelect, buildRosterTeamComponents } from '../../src/features/roster/discord/panel.js';
import { buildInviteMembersModal, buildRenameChannelModal, buildRemovalReasonModal } from '../../src/features/roster/discord/modals.js';
import { buildGuildSearchEmbed } from '../../src/features/roster/discord/guild-hall-panel.js';
import { buildEmbedBuilderPanelEmbed, buildEmbedBuilderPanelComponents, buildEmbedManagerEmbed, buildEmbedManagerSelect, buildManagerViewComponents } from '../../src/features/embed-builder/discord/panel.js';
import { buildCreateEmbedModal, buildRenameEmbedModal, buildWebhookConfigModal } from '../../src/features/embed-builder/discord/modals.js';
import { createEditorSession, buildEditorModal, buildEditorPayload } from '../../src/features/embed-builder/discord/editor.js';
import { buildAiModelSelect } from '../../src/features/settings/discord/components.js';
import { buttonsToComponents } from '../../src/features/embed-builder/infrastructure/discord-sender.js';

function assertPayload({ embed, components }) {
  const payload = toMessagePayload({ embed, components });
  const json = JSON.stringify(payload, (k, v) => (typeof v === 'function' ? undefined : v));
  assert.ok(json.length > 2);
  for (const row of payload.components || []) {
    for (const comp of row.toJSON().components) {
      if (comp.custom_id) assert.ok(comp.custom_id.length <= 100, `customId too long: ${comp.custom_id}`);
    }
  }
  return payload;
}

test('all panel payloads construct as discord.js builders', () => {
  const session = createEditorSession({ guildId: 'g1', embedName: 'Welcome', config: { title: 'Welcome', description: 'hi', fields: [{ name: 'F', value: 'V', inline: true }] }, buttons: [{ label: 'Join', style: 'primary', customId: 'myjoin' }] });
  assertPayload(buildEditorPayload(session));
  const team = { teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { u1: { userId: 'u1', displayName: 'Alice', roleTitle: 'Team Leader' } } };
  assertPayload({ embed: buildTeamsPanelEmbed({ teams: [{ teamRole: 'Team 1', channelName: 'team-one', members: team.members }] }), components: buildTeamsPanelComponents() });
  assertPayload({ embed: buildTeamManagerEmbed(), components: buildTeamManagerComponents() });
  assertPayload({ embed: buildGuildSearchEmbed({ results: [{ team: { teamNumber: 1, channelName: 'night-owls', members: { u1: { displayName: 'Aria', roleTitle: 'Team Leader' } } }, tzScore: 1, catScore: 1 }] }) });
  assertPayload({ embed: buildEmbedBuilderPanelEmbed(), components: buildEmbedBuilderPanelComponents() });
  assertPayload({ components: [{ type: 'row', components: [buildTeamSelect({ teams: [team], action: 'view' })] }] });
  assertPayload({ components: buildTeamManagementComponents({ team }) });
  assertPayload({ components: buildConfirmDeleteComponents({ teamId: 't1' }) });
  assertPayload({ components: buildReflectionActionsComponents() });
  assertPayload({ embed: buildProposedFormationEmbed({ proposedTeams: [{ members: [{ displayName: 'Alice', roleTitle: 'Team Leader' }] }] }), components: buildFormationConfirmComponents({ count: 1 }) });
  assertPayload({ components: [{ type: 'row', components: [buildAssignMemberSelect({ members: [{ userId: 'u9', displayName: 'Zed', kind: 'member' }] })] }] });
  assertPayload({ components: [{ type: 'row', components: [buildTeamRecommendationSelect({ userId: 'u9', recommendations: [{ teamId: 't1', teamName: 'Team 1', score: 'TZ: 1.00, Cat: 0.50' }] })] }] });
  assertPayload({ embed: buildEmbedManagerEmbed({ embedNames: ['Welcome'], page: 0 }), components: [{ type: 'row', components: [buildEmbedManagerSelect({ embedNames: ['Welcome'] })] }] });
  assertPayload({ components: buildManagerViewComponents({ embedNames: ['Welcome'], page: 0, selectedName: 'Welcome', attachedChannelIds: ['c1'] }) });
  assertPayload({ embed: buildRemovalRequestEmbed({ team, member: { username: 'bob' }, reason: 'why', requester: { displayName: 'Alice' } }), components: buildRemovalRequestComponents({ requestId: 'req-1' }) });
  assertPayload({ embed: buildRemovalSuccessEmbed(), components: buildRosterTeamComponents({ teamId: 't1' }) });
  assertPayload({ components: [{ type: 'row', components: [buildRemoveMemberSelect({ teamId: 't1', regularMembers: [{ userId: 'u2', displayName: 'Bob', username: 'bob' }] })] }] });
  assertPayload({ components: buttonsToComponents([{ label: 'Join', style: 'primary', customId: 'myjoin' }, { label: 'Site', style: 'link', url: 'https://x.example' }]) });
  assertPayload({ components: [buildAiModelSelect('Assistant')] });
});

test('all modals construct with customIds within limits', () => {
  const team = { teamId: 't1', teamNumber: 1, channelName: 'team-one' };
  const modals = [
    buildEditChannelModal(team),
    buildRemoveMembersModal('t1'),
    buildFormationModal(),
    buildRenameChannelModal(team),
    buildRemovalReasonModal('t1', 'u2'),
    buildInviteMembersModal(),
    buildCreateEmbedModal(),
    buildRenameEmbedModal('Welcome Embed'),
    buildWebhookConfigModal('Welcome'),
    buildEditorModal(createEditorSession({ guildId: 'g1', embedName: 'Welcome', config: { title: 'Welcome', description: 'hi', color: null, fields: [] }, buttons: [] }), 'title_desc'),
    buildEditorModal(createEditorSession({ guildId: 'g1', embedName: 'Welcome', config: {}, buttons: [] }), 'add_button'),
  ];
  for (const modal of modals) {
    const json = modal.toJSON();
    assert.ok(json.custom_id.length <= 100, json.custom_id);
    assert.ok(json.title.length > 0);
    assert.ok(json.components.length > 0);
  }
});
