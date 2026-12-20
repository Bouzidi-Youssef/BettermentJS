// Embed-builder component handlers:
//  - reserved `embed-builder:` panel/manager/editor/actions (moderator-gated)
//  - fallback for user-defined button customIds via the button registry

import { RESERVED_ID_PREFIXES } from '../../../config/constants.js';
import { CUSTOM_EMOJIS } from '../../../shared/discord/emojis.js';
import { resolveGuildMember } from '../../../shared/discord/member-gateway.js';
import { toMessagePayloadForMessage } from '../../../shared/discord/render.js';
import { deleteEmbed } from '../application/delete-embed.js';
import { updateEmbed } from '../application/update-embed.js';
import { updateButtonActions, listButtonActions } from '../application/update-button-actions.js';
import { runButtonAction } from '../application/run-button-action.js';
import { getCompatibleEmbeds, calculateEmbedCharCount } from '../domain/embed-compatibility.js';
import { createDiscordEmbedSender, cleanEmbedConfig, buttonsToComponents } from '../infrastructure/discord-sender.js';
import { resolveSendTargets } from './targets.js';
import {
  buildEmbedManagerEmbed, buildManagerViewComponents, buildSendSummary, decodeName, encodeName,
} from './panel.js';
import {
  createEditorSession, buildEditorComponents, buildEditorPayload, buildEditorModal,
} from './editor.js';
import { buildCreateEmbedModal, buildRenameEmbedModal, buildWebhookConfigModal, createEmbedBuilderModalHandler } from './modals.js';
import {
  reply, replyPlain, deferEphemeral, requireModerator, showModal, updateInteractionMessage,
  getGuildId, getSelectValues,
} from '../../../app/interaction-helpers.js';

function parseManagerCustomId(customId) {
  // embed-builder:manager:<action>[:<encName>[:<page>]]
  const parts = customId.split(':');
  const action = parts[2];
  let page = 0;
  let rest = parts.slice(3);
  if (rest.length && /^\d+$/.test(rest[rest.length - 1])) {
    page = Number(rest[rest.length - 1]);
    rest = rest.slice(0, -1);
  }
  const name = rest.length ? decodeName(rest.join(':')) : null;
  return { action, name, page };
}

function normalizeForCompare(config, buttons) {
  const cfg = structuredClone(config || {});
  delete cfg.buttons;
  if (cfg.title === undefined) cfg.title = '';
  if (cfg.description === undefined) cfg.description = '';
  if (cfg.color === undefined) cfg.color = null;
  if (!Array.isArray(cfg.fields)) cfg.fields = [];
  for (const key of Object.keys(cfg)) if (cfg[key] === undefined) delete cfg[key];
  if (cfg.author && Object.keys(cfg.author).length === 0) delete cfg.author;
  if (cfg.footer && Object.keys(cfg.footer).length === 0) delete cfg.footer;
  if (cfg.thumbnail && Object.keys(cfg.thumbnail).length === 0) delete cfg.thumbnail;
  if (cfg.image && Object.keys(cfg.image).length === 0) delete cfg.image;
  const btns = (buttons || []).map((b) => ({
    label: b.label ?? '',
    style: b.style ?? 'primary',
    emoji: b.emoji ?? null,
    customId: b.customId ?? b.custom_id ?? null,
    url: b.url ?? null,
    row: b.row ?? null,
    ...(b.actions && b.actions.length ? { actions: b.actions } : {}),
  }));
  return JSON.stringify({ config: cfg, buttons: btns });
}

export function createEmbedBuilderHandlers(container) {
  const registry = container.services?.embedButtonRegistry || null;
  const sessions = new Map();
  const handleModal = createEmbedBuilderModalHandler(container, registry, sessions);

  function senderFor(interaction) {
    return createDiscordEmbedSender({ client: interaction?.client || container.client || null });
  }

  async function managerPayload(guildId, { page = 0, selectedName = null, attachedChannelIds = [] } = {}) {
    const embeds = await container.repositories.embeds.list(guildId);
    const names = (embeds || []).map((e) => e.name);
    return {
      embed: buildEmbedManagerEmbed({ embedNames: names, page }),
      components: buildManagerViewComponents({ embedNames: names, page, selectedName, attachedChannelIds }),
      forceLegacy: true,
    };
  }

  async function editManagerMessage(interaction, guildId, opts) {
    const payload = await managerPayload(guildId, opts);
    await updateInteractionMessage(interaction, payload);
  }

  function openEditor(interaction, doc) {
    const session = createEditorSession({
      guildId: getGuildId(interaction),
      embedName: doc.name,
      config: doc.config,
      buttons: doc.buttons || [],
    });
    sessions.set(session.id, session);
    return replyPlain(interaction, buildEditorPayload(session));
  }

  async function refreshEditorMessage(interaction, session) {
    await updateInteractionMessage(interaction, buildEditorPayload(session));
  }

  // ---------- button-actions picker views ----------

  function selectorComponents(session, buttonIndex, selectedAction) {
    const options = [
      { label: 'Add Role', value: 'add_roles', default: selectedAction === 'add_roles' },
      { label: 'Remove Role', value: 'remove_roles', default: selectedAction === 'remove_roles' },
      { label: 'Send Embed (as new message)', value: 'send_embed', default: selectedAction === 'send_embed' },
      { label: 'Edit Embed (replace original message)', value: 'edit_embed', default: selectedAction === 'edit_embed' },
    ];
    return [
      { type: 'row', components: [{
        type: 'select',
        customId: `embed-builder:actions:type:${session.id}:${buttonIndex}`,
        placeholder: 'Choose an action type',
        minValues: 1, maxValues: 1, options,
      }] },
      { type: 'row', components: [{
        type: 'button',
        customId: selectedAction
          ? `embed-builder:actions:next:${session.id}:${buttonIndex}:${selectedAction}`
          : `embed-builder:actions:next:${session.id}:${buttonIndex}`,
        label: 'Next', style: 'success', emoji: CUSTOM_EMOJIS.arrow_right,
        disabled: !selectedAction,
      }] },
    ];
  }

  function backSubmitRows(session, buttonIndex, action) {
    return [
      { type: 'button', customId: `embed-builder:actions:back:${session.id}:${buttonIndex}:${action}`, label: 'Back', style: 'secondary', emoji: CUSTOM_EMOJIS.go_back },
      { type: 'button', customId: `embed-builder:actions:submit:${session.id}:${buttonIndex}:${action}`, label: 'Submit', style: 'success', emoji: CUSTOM_EMOJIS.checkmark },
    ];
  }

  function rolesPickerComponents(session, buttonIndex, action, existingRoleIds) {
    return [
      { type: 'row', components: [{
        type: 'role_select',
        customId: `embed-builder:actions:roles:${session.id}:${buttonIndex}:${action}`,
        placeholder: 'Select roles for this action...',
        minValues: 0, maxValues: 25,
        defaultValues: existingRoleIds,
      }] },
      { type: 'row', components: backSubmitRows(session, buttonIndex, action) },
    ];
  }

  function embedsPickerComponents(session, buttonIndex, { docs, page, selectedNames }) {
    const { compatible, remaining } = getCompatibleEmbeds({ embedDocs: docs, selectedNames });
    const perPage = 25;
    const names = [...compatible.keys()];
    const paginated = names.slice(page * perPage, page * perPage + perPage);
    const options = paginated.length
      ? paginated.map((name) => ({
        label: String(name).slice(0, 100),
        value: String(name),
        description: (selectedNames.includes(name)
          ? `Selected • ${compatible.get(name)} chars`
          : `${compatible.get(name)} chars • ${remaining} remaining`).slice(0, 100),
        default: selectedNames.includes(name),
      }))
      : [{ label: 'No embeds on this page', value: 'placeholder', description: 'Use navigation buttons to browse' }];
    const rows = [{ type: 'row', components: [{
      type: 'select',
      customId: `embed-builder:actions:embeds:${session.id}:${buttonIndex}:${page}`,
      placeholder: 'Select embeds to send',
      minValues: 0,
      maxValues: Math.min(10, options.length) || 1,
      options,
    }] }];
    if (names.length > perPage) {
      const maxPage = Math.floor((names.length - 1) / perPage);
      rows.push({ type: 'row', components: [
        { type: 'button', customId: `embed-builder:actions:embeds_prev:${session.id}:${buttonIndex}:${page}`, style: 'secondary', emoji: CUSTOM_EMOJIS.previous_chevron, disabled: page === 0 },
        { type: 'button', customId: `embed-builder:actions:embeds_next:${session.id}:${buttonIndex}:${page}`, style: 'secondary', emoji: CUSTOM_EMOJIS.next_chevron, disabled: page >= maxPage },
      ] });
    }
    rows.push({ type: 'row', components: backSubmitRows(session, buttonIndex, 'send_embed') });
    return rows;
  }

  function singlePickerComponents(session, buttonIndex, { docs, page, selectedName }) {
    const perPage = 25;
    const names = docs.map((d) => d.name);
    const paginated = names.slice(page * perPage, page * perPage + perPage);
    const options = paginated.length
      ? paginated.map((name) => ({ label: String(name).slice(0, 100), value: String(name), default: name === selectedName }))
      : [{ label: 'No embeds on this page', value: 'placeholder' }];
    const rows = [{ type: 'row', components: [{
      type: 'select',
      customId: `embed-builder:actions:embed_single:${session.id}:${buttonIndex}:${page}`,
      placeholder: 'Select one embed to replace the message with',
      minValues: 1, maxValues: 1, options,
    }] }];
    if (names.length > perPage) {
      const maxPage = Math.floor((names.length - 1) / perPage);
      rows.push({ type: 'row', components: [
        { type: 'button', customId: `embed-builder:actions:single_prev:${session.id}:${buttonIndex}:${page}`, style: 'secondary', emoji: CUSTOM_EMOJIS.previous_chevron, disabled: page === 0 },
        { type: 'button', customId: `embed-builder:actions:single_next:${session.id}:${buttonIndex}:${page}`, style: 'secondary', emoji: CUSTOM_EMOJIS.next_chevron, disabled: page >= maxPage },
      ] });
    }
    rows.push({ type: 'row', components: backSubmitRows(session, buttonIndex, 'edit_embed') });
    return rows;
  }

  async function persistSessionActions(interaction, session, buttonIndex, newActions) {
    const button = session.buttons[buttonIndex];
    const customId = button.customId ?? button.custom_id;
    await updateButtonActions({
      guildId: session.guildId,
      name: session.embedName,
      customId,
      actions: newActions,
      deps: { embedRepository: container.repositories.embeds },
    });
    if (newActions.length) button.actions = structuredClone(newActions);
    else delete button.actions;
  }

  async function existingDbActions(session, buttonIndex) {
    const doc = await container.repositories.embeds.findByName(session.guildId, session.embedName);
    const button = session.buttons[buttonIndex];
    const customId = button?.customId ?? button?.custom_id;
    return { doc, customId, actions: listButtonActions(doc, customId) };
  }

  async function handleComponent(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    if (!(await requireModerator(interaction, container))) return;
    const guildId = getGuildId(interaction);
    const embedRepository = container.repositories.embeds;

    // ----- Builder panel -----
    if (customId === 'embed-builder:panel:browse_embeds') {
      await deferEphemeral(interaction);
      const payload = await managerPayload(guildId, { page: 0 });
      await replyPlain(interaction, payload);
      return;
    }
    if (customId === 'embed-builder:panel:new_embed') {
      await showModal(interaction, buildCreateEmbedModal());
      return;
    }

    // ----- Manager -----
    if (customId.startsWith('embed-builder:manager:')) {
      const { action, name, page } = parseManagerCustomId(customId);
      if (action === 'prev_page' || action === 'next_page') {
        const target = action === 'prev_page' ? Math.max(0, page - 1) : page + 1;
        await editManagerMessage(interaction, guildId, { page: target });
        return;
      }
      if (action === 'select') {
        const values = getSelectValues(interaction);
        if (!values.length) {
          await editManagerMessage(interaction, guildId, { page });
          return;
        }
        if (values[0] === 'placeholder') {
          if (typeof interaction.deferUpdate === 'function') await interaction.deferUpdate().catch(() => {});
          else if (typeof interaction.deferReply === 'function') await interaction.deferReply().catch(() => {});
          return;
        }
        const doc = await embedRepository.findByName(guildId, values[0]);
        await editManagerMessage(interaction, guildId, {
          page,
          selectedName: values[0],
          attachedChannelIds: doc?.channels || [],
        });
        return;
      }
      if (action === 'attach_channels') {
        if (!name) { await reply(interaction, '⚠️ Please select an embed first.'); return; }
        const channelIds = getSelectValues(interaction);
        await embedRepository.updateChannels(guildId, name, channelIds);
        await editManagerMessage(interaction, guildId, { page, selectedName: name, attachedChannelIds: channelIds });
        return;
      }
      if (action === 'edit' || action === 'rename' || action === 'delete' || action === 'send_bot' || action === 'send_webhook') {
        if (!name) { await reply(interaction, '⚠️ Please select an embed first.'); return; }
        const doc = await embedRepository.findByName(guildId, name);
        if (!doc) {
          await reply(interaction, action === 'delete' ? '❌ Embed not found!' : `❌ Embed \`${name}\` not found.`);
          return;
        }
        if (action === 'edit') {
          await openEditor(interaction, doc);
          return;
        }
        if (action === 'rename') {
          await showModal(interaction, buildRenameEmbedModal(name));
          return;
        }
        if (action === 'delete') {
          try {
            await deleteEmbed({ guildId, name, deps: { embedRepository } });
          } catch (err) {
            await reply(interaction, `❌ Error deleting embed: ${err?.message || String(err)}`);
            return;
          }
          await registry?.refreshGuild?.(guildId).catch(() => {});
          await editManagerMessage(interaction, guildId, { page });
          return;
        }
        if (action === 'send_webhook') {
          await showModal(interaction, buildWebhookConfigModal(name));
          return;
        }
        // send_bot
        await deferEphemeral(interaction);
        try {
          const targets = await resolveSendTargets(interaction, doc, { client: interaction.client || container.client || null });
          const sender = senderFor(interaction);
          const results = await sender.sendToTargets({ targets, embed: doc.config, buttons: doc.buttons || [], method: 'bot' });
          await reply(interaction, buildSendSummary({ results, embedName: name }));
        } catch (err) {
          await reply(interaction, `❌ Unexpected error: ${err?.message || String(err)}`);
        }
        return;
      }
      await reply(interaction, 'This interaction is no longer available.');
      return;
    }

    // ----- Editor -----
    const editorMatch = /^embed-builder:editor:([^:]+):(.+)$/.exec(customId);
    if (editorMatch) {
      const [, sessionId, editorAction] = editorMatch;
      const session = sessions.get(sessionId);
      if (!session) { await reply(interaction, 'This interaction is no longer available.'); return; }

      if (editorAction === 'field_select' || editorAction === 'button_select') {
        const values = getSelectValues(interaction);
        if (!values.length || values[0] === 'placeholder') {
          if (typeof interaction.deferUpdate === 'function') await interaction.deferUpdate().catch(() => {});
          return;
        }
        const idx = Number(values[0]);
        if (editorAction === 'field_select') session.selectedFieldIndex = idx;
        else session.selectedButtonIndex = idx;
        await refreshEditorMessage(interaction, session);
        return;
      }
      if (editorAction === 'remove_field') {
        if (session.selectedFieldIndex === null) { await reply(interaction, '⚠️ Please select a field to remove.'); return; }
        session.config.fields?.splice(session.selectedFieldIndex, 1);
        session.selectedFieldIndex = null;
        await refreshEditorMessage(interaction, session);
        return;
      }
      if (editorAction === 'delete_button') {
        if (session.selectedButtonIndex === null) { await reply(interaction, '⚠️ Please select a button to delete.'); return; }
        session.buttons.splice(session.selectedButtonIndex, 1);
        session.selectedButtonIndex = null;
        await refreshEditorMessage(interaction, session);
        return;
      }
      if (editorAction === 'edit_field') {
        if (session.selectedFieldIndex === null) { await reply(interaction, '⚠️ Please select a field to edit.'); return; }
        await showModal(interaction, buildEditorModal(session, 'edit_field'));
        return;
      }
      if (editorAction === 'edit_button') {
        if (session.selectedButtonIndex === null) { await reply(interaction, '⚠️ Please select a button from the dropdown menu first.'); return; }
        await showModal(interaction, buildEditorModal(session, 'edit_button'));
        return;
      }
      if (editorAction === 'save') {
        await deferEphemeral(interaction);
        const doc = await embedRepository.findByName(guildId, session.embedName);
        const current = normalizeForCompare(doc?.config || {}, doc?.buttons || []);
        const edited = normalizeForCompare(session.config, session.buttons);
        if (current === edited) {
          await reply(interaction, '⚠️ **No Changes!** There are no new changes to save.');
          return;
        }
        try {
          const result = await updateEmbed({
            guildId, name: session.embedName,
            config: session.config, buttons: session.buttons,
            deps: { embedRepository },
          });
          session.config = structuredClone(result.embed.config);
          session.buttons = structuredClone(result.embed.buttons || []);
          await registry?.refreshGuild?.(guildId).catch(() => {});
          await reply(interaction, `✅ **Saved!** Your changes to \`${session.embedName}\` have been saved.`);
        } catch (err) {
          container.logger?.error?.(`Embed save failed: ${err?.stack || err}`);
          await reply(interaction, '❌ **Error!** Could not save the embed configuration.');
        }
        return;
      }
      if (editorAction === 'manage_actions') {
        if (session.selectedButtonIndex === null) { await reply(interaction, '⚠️ Please select a button from the dropdown menu first.'); return; }
        const button = session.buttons[session.selectedButtonIndex];
        if (button.style === 'link') { await reply(interaction, 'ℹ️ Link buttons cannot have actions configured.'); return; }
        if (!(button.customId ?? button.custom_id)) { await reply(interaction, '❌ This button has no custom_id and cannot have actions.'); return; }
        await replyPlain(interaction, { components: selectorComponents(session, session.selectedButtonIndex, null) });
        return;
      }
      // modal-opening buttons
      if (['title_desc', 'color', 'author', 'footer', 'images', 'add_field', 'add_button'].includes(editorAction)) {
        await showModal(interaction, buildEditorModal(session, editorAction));
        return;
      }
      await reply(interaction, 'This interaction is no longer available.');
      return;
    }

    // ----- Button actions pickers -----
    const actionsMatch = /^embed-builder:actions:([a-z_]+):([^:]+)(?::(.*))?$/.exec(customId);
    if (actionsMatch) {
      const [, kind, sessionId, restRaw] = actionsMatch;
      const session = sessions.get(sessionId);
      if (!session) { await reply(interaction, 'This interaction is no longer available.'); return; }
      const rest = restRaw ? restRaw.split(':') : [];
      const buttonIndex = Number(rest[0]);
      const button = session.buttons[buttonIndex];
      if (!button) { await reply(interaction, 'This interaction is no longer available.'); return; }
      const customIdOfButton = button.customId ?? button.custom_id;

      if (kind === 'type') {
        const [selectedAction] = getSelectValues(interaction);
        await updateInteractionMessage(interaction, { components: selectorComponents(session, buttonIndex, selectedAction) });
        return;
      }
      if (kind === 'next') {
        const action = rest[1] || null;
        if (!action) { await reply(interaction, '❌ Please select an action type.'); return; }
        if (!customIdOfButton) { await reply(interaction, '❌ This button has no custom_id and cannot have actions.'); return; }
        const { doc, actions } = await existingDbActions(session, buttonIndex);
        if (action === 'add_roles' || action === 'remove_roles') {
          const operation = action === 'add_roles' ? 'add' : 'remove';
          const existing = (actions.find((a) => a.type === 'roles' && a.operation === operation)?.roleIds) || [];
          session.actionDraft = { kind: 'roles', operation, action, roleIds: [...existing] };
          await updateInteractionMessage(interaction, { components: rolesPickerComponents(session, buttonIndex, action, existing) });
          return;
        }
        if (action === 'send_embed') {
          const docs = await embedRepository.list(guildId);
          const existingNames = actions.find((a) => a.type === 'sendEmbeds')?.embedNames || [];
          session.actionDraft = { kind: 'sendEmbeds', embedNames: [...existingNames] };
          await updateInteractionMessage(interaction, { components: embedsPickerComponents(session, buttonIndex, { docs, page: 0, selectedNames: existingNames }) });
          return;
        }
        if (action === 'edit_embed') {
          const docs = await embedRepository.list(guildId);
          const existingName = actions.find((a) => a.type === 'editEmbed')?.embedName || null;
          session.actionDraft = { kind: 'editEmbed', embedName: existingName };
          await updateInteractionMessage(interaction, { components: singlePickerComponents(session, buttonIndex, { docs, page: 0, selectedName: existingName }) });
          return;
        }
        await reply(interaction, 'This interaction is no longer available.');
        return;
      }
      if (kind === 'back') {
        const action = rest[1];
        await updateInteractionMessage(interaction, { components: selectorComponents(session, buttonIndex, action) });
        return;
      }
      if (kind === 'roles') {
        const action = rest[1];
        if (!session.actionDraft || session.actionDraft.kind !== 'roles') {
          session.actionDraft = { kind: 'roles', operation: action === 'remove_roles' ? 'remove' : 'add', action, roleIds: [] };
        }
        session.actionDraft.roleIds = getSelectValues(interaction);
        if (typeof interaction.deferUpdate === 'function') await interaction.deferUpdate().catch(() => {});
        else if (typeof interaction.deferReply === 'function') await interaction.deferReply().catch(() => {});
        return;
      }
      if (kind === 'embeds' || kind === 'embeds_prev' || kind === 'embeds_next') {
        const page = Number(rest[1] || 0);
        const docs = await embedRepository.list(guildId);
        if (!session.actionDraft || session.actionDraft.kind !== 'sendEmbeds') session.actionDraft = { kind: 'sendEmbeds', embedNames: [] };
        if (kind === 'embeds') {
          const values = getSelectValues(interaction);
          if (!(values.length === 1 && values[0] === 'placeholder')) {
            const { compatible } = getCompatibleEmbeds({ embedDocs: docs, selectedNames: values });
            session.actionDraft.embedNames = values.filter((n) => compatible.has(n)).slice(0, 10);
          }
        }
        const targetPage = kind === 'embeds_prev' ? Math.max(0, page - 1) : kind === 'embeds_next' ? page + 1 : page;
        await updateInteractionMessage(interaction, { components: embedsPickerComponents(session, buttonIndex, { docs, page: targetPage, selectedNames: session.actionDraft.embedNames }) });
        return;
      }
      if (kind === 'embed_single' || kind === 'single_prev' || kind === 'single_next') {
        const page = Number(rest[1] || 0);
        const docs = await embedRepository.list(guildId);
        if (!session.actionDraft || session.actionDraft.kind !== 'editEmbed') session.actionDraft = { kind: 'editEmbed', embedName: null };
        if (kind === 'embed_single') {
          const [value] = getSelectValues(interaction);
          if (value && value !== 'placeholder') session.actionDraft.embedName = value;
        }
        const targetPage = kind === 'single_prev' ? Math.max(0, page - 1) : kind === 'single_next' ? page + 1 : page;
        await updateInteractionMessage(interaction, { components: singlePickerComponents(session, buttonIndex, { docs, page: targetPage, selectedName: session.actionDraft.embedName }) });
        return;
      }
      if (kind === 'submit') {
        const action = rest[1];
        try {
          const { actions: dbActions } = await existingDbActions(session, buttonIndex);
          if (action === 'add_roles' || action === 'remove_roles') {
            const operation = action === 'add_roles' ? 'add' : 'remove';
            const opposite = operation === 'add' ? 'remove' : 'add';
            const selectedIds = session.actionDraft?.roleIds || [];
            const guild = interaction.guild;
            const validIds = selectedIds.filter((id) => {
              const role = guild?.roles?.cache?.get?.(String(id));
              return guild ? Boolean(role) : true;
            });
            const oppositeIds = dbActions.find((a) => a.type === 'roles' && a.operation === opposite)?.roleIds || [];
            const conflicts = validIds.filter((id) => oppositeIds.includes(id));
            const finalIds = validIds.filter((id) => !conflicts.includes(id));
            const filtered = dbActions.filter((a) => !(a.type === 'roles' && a.operation === operation));
            if (finalIds.length) filtered.push({ type: 'roles', operation, roleIds: finalIds });
            await persistSessionActions(interaction, session, buttonIndex, filtered);
            const parts = [];
            if (finalIds.length) {
              const verb = operation === 'add' ? 'added to' : 'removed from';
              parts.push(`✅ **${finalIds.length} roles** will be **${verb}** users when they click \`${customIdOfButton}\`:\n${finalIds.map((id) => `<@&${id}>`).join(', ')}`);
            } else {
              parts.push(`ℹ️ No roles configured for **${operation === 'add' ? 'addition' : 'removal'}** on button \`${customIdOfButton}\`.`);
            }
            if (conflicts.length) {
              parts.push(`\n⚠️ **${conflicts.length} roles** were ignored due to conflicts with **${operation === 'add' ? 'remove_roles' : 'add_roles'}**:\n${conflicts.map((id) => `<@&${id}>`).join(', ')}`);
            }
            const invalidCount = selectedIds.length - validIds.length;
            if (invalidCount > 0) parts.push(`\n⚠️ **${invalidCount} roles** were ignored (deleted or inaccessible).`);
            await reply(interaction, parts.join('\n'));
            return;
          }
          if (action === 'send_embed') {
            const embedNames = session.actionDraft?.embedNames || [];
            if (!embedNames.length) await reply(interaction, '⚠️ No embeds selected. The send_embed action will be removed.');
            const filtered = dbActions.filter((a) => a.type !== 'sendEmbeds');
            if (embedNames.length) filtered.push({ type: 'sendEmbeds', embedNames, ephemeral: true });
            await persistSessionActions(interaction, session, buttonIndex, filtered);
            if (embedNames.length) {
              const docs = await embedRepository.list(guildId);
              const { compatible } = getCompatibleEmbeds({ embedDocs: docs, selectedNames: embedNames });
              const total = embedNames.reduce((s, n) => s + (compatible.get(n) ?? 0), 0);
              const list = embedNames.map((n) => `\`${n}\``).join(', ');
              await reply(interaction, `✅ **${embedNames.length} embeds** configured for button \`${customIdOfButton}\`:\n${list}\n\n📊 **Total character usage:** ${total}/6,000 (${6000 - total} remaining)`);
            } else {
              await reply(interaction, `ℹ️ **Send embed action removed** from button \`${customIdOfButton}\`.`);
            }
            return;
          }
          if (action === 'edit_embed') {
            const embedName = session.actionDraft?.embedName || null;
            if (!embedName) { await reply(interaction, '⚠️ No embed selected. Please choose one to continue.'); return; }
            const filtered = dbActions.filter((a) => a.type !== 'editEmbed');
            filtered.push({ type: 'editEmbed', embedName });
            await persistSessionActions(interaction, session, buttonIndex, filtered);
            await reply(interaction, `✅ Button \`${customIdOfButton}\` will now **edit the message** and display the \`${embedName}\` embed when clicked.`);
            return;
          }
        } catch (err) {
          const prefix = action === 'edit_embed' ? '❌ **Error saving configuration:**' : '❌ **Error saving role configuration:**';
          await reply(interaction, action === 'send_embed' ? `❌ **Error saving embed configuration:** ${err?.message || String(err)}` : `${prefix} ${err?.message || String(err)}`);
          return;
        }
        await reply(interaction, 'This interaction is no longer available.');
        return;
      }
      await reply(interaction, 'This interaction is no longer available.');
      return;
    }

    await reply(interaction, 'This interaction is no longer available.');
  }

  async function handleFallback(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    if (!customId || RESERVED_ID_PREFIXES.some((p) => customId.startsWith(p))) {
      await reply(interaction, 'This interaction is no longer available.');
      return;
    }
    const guildId = getGuildId(interaction);
    const embedRepository = container.repositories.embeds;
    const found = registry
      ? await registry.get(guildId, customId).catch(() => null)
      : await embedRepository.findButtonByCustomId(guildId, customId).catch(() => null);
    if (!found) {
      await reply(interaction, 'This button is no longer valid.');
      return;
    }
    const guild = interaction.guild;
    const sender = senderFor(interaction);
    const roleOps = {
      async add(userId, roleIds) {
        const member = await resolveGuildMember(guild, userId);
        if (!member || !guild) return;
        for (const roleId of roleIds) {
          const role = guild.roles?.cache?.get?.(String(roleId));
          if (role && !member.roles?.cache?.has?.(role.id)) await member.roles.add(role, 'Embed button action');
        }
      },
      async remove(userId, roleIds) {
        const member = await resolveGuildMember(guild, userId);
        if (!member || !guild) return;
        for (const roleId of roleIds) {
          const role = guild.roles?.cache?.get?.(String(roleId));
          if (role && member.roles?.cache?.has?.(role.id)) await member.roles.remove(role, 'Embed button action');
        }
      },
    };
    const messagePort = {
      async edit({ messageId, embed, buttons }) {
        const message = interaction.message;
        if (message && typeof message.edit === 'function') {
          await message.edit(toMessagePayloadForMessage(message, {
            embed: cleanEmbedConfig(embed),
            components: buttonsToComponents(buttons || []),
            forceLegacy: true,
          }));
          return;
        }
        const channel = interaction.channel;
        if (channel && typeof channel.messages?.fetch === 'function' && messageId) {
          const target = await channel.messages.fetch(String(messageId));
          if (target && typeof target.edit === 'function') {
            await target.edit(toMessagePayloadForMessage(target, {
              embed: cleanEmbedConfig(embed),
              components: buttonsToComponents(buttons || []),
              forceLegacy: true,
            }));
          }
        }
      },
    };
    const result = await runButtonAction({
      guildId,
      customId,
      interaction,
      deps: {
        embedRepository,
        sender,
        roleOps,
        guildRoleLookup: async (_gid, roleId) => (guild?.roles?.cache?.get?.(String(roleId)) || null),
        messagePort,
      },
    });
    if (result.error) {
      await reply(interaction, result.error);
      return;
    }
    const lines = [...(result.results || []), ...(result.errors || []).map((e) => `**Error:** ${e}`)];
    if (lines.length) {
      await reply(interaction, lines.join('\n'));
    } else if (typeof interaction.deferReply === 'function' && !interaction.deferred && !interaction.replied) {
      await deferEphemeral(interaction);
    }
  }

  return { handleComponent, handleFallback, handleModal, registry, sessions };
}

export function createEmbedBuilderComponentHandler(container) {
  return createEmbedBuilderHandlers(container).handleComponent;
}
