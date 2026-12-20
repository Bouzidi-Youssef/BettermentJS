// Embed-builder modal builders (discord.js) + modal submit handlers:
// create (into editor), rename (pre-filled), webhook config, editor modals.

import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { createEmbed } from '../application/create-embed.js';
import { renameEmbed } from '../application/rename-embed.js';
import { createEditorSession, buildEditorModal, buildEditorPayload, parseEmbedColor, parseEmbedTimestamp, parseEmojiInput, validateButtonSubmission } from './editor.js';
import { buildEmbedManagerEmbed, buildManagerViewComponents, buildSendSummary, encodeName, decodeName } from './panel.js';
import { createDiscordEmbedSender } from '../infrastructure/discord-sender.js';
import { resolveSendTargets } from './targets.js';
import { toMessagePayloadForMessage } from '../../../shared/discord/render.js';
import {
  reply, replyPlain, deferEphemeral, requireModerator, getGuildId, getModalValue,
} from '../../../app/interaction-helpers.js';

function input(customId, label, opts = {}) {
  const builder = new TextInputBuilder()
    .setCustomId(customId)
    .setLabel(label.slice(0, 45))
    .setStyle(opts.style || TextInputStyle.Short)
    .setRequired(opts.required !== false);
  if (opts.placeholder) builder.setPlaceholder(String(opts.placeholder).slice(0, 100));
  if (opts.value !== undefined && opts.value !== null && opts.value !== '') builder.setValue(String(opts.value).slice(0, 4000));
  if (opts.maxLength) builder.setMaxLength(opts.maxLength);
  return builder;
}

export function buildCreateEmbedModal() {
  const modal = new ModalBuilder().setCustomId('embed-builder:modal:create_embed').setTitle('Create New Embed');
  modal.addComponents(new ActionRowBuilder().addComponents(
    input('embed_name', 'Embed Name', { placeholder: 'e.g. WelcomeEmbed' }),
  ));
  return modal;
}

export function buildRenameEmbedModal(currentName) {
  const modal = new ModalBuilder().setCustomId('embed-builder:modal:rename_embed').setTitle('Rename Embed');
  modal.addComponents(
    new ActionRowBuilder().addComponents(input('current_name', 'Current Embed Name', { value: currentName })),
    new ActionRowBuilder().addComponents(input('new_name', 'New Embed Name', { placeholder: 'Enter the new name for the embed' })),
  );
  return modal;
}

export function buildWebhookConfigModal(embedName) {
  const modal = new ModalBuilder()
    .setCustomId(`embed-builder:modal:webhook_config:${encodeName(embedName)}`)
    .setTitle('Webhook Configuration');
  modal.addComponents(
    new ActionRowBuilder().addComponents(input('webhook_name', 'Webhook Name', { placeholder: 'Enter the name for your webhook', required: true, maxLength: 80 })),
    new ActionRowBuilder().addComponents(input('avatar_url', 'Avatar URL (Optional)', { placeholder: "Leave empty to use bot's avatar", required: false })),
  );
  return modal;
}

async function refreshEditor(interaction, session) {
  const payload = buildEditorPayload(session);
  const rendered = toMessagePayloadForMessage(interaction?.message, payload);
  // Modal submits triggered from the (ephemeral) editor message must update
  // it through the interaction response. Channel message.edit() cannot
  // address ephemeral messages and fails with 10008 Unknown Message.
  if (typeof interaction?.update === 'function') {
    await interaction.update(rendered);
    return;
  }
  if (interaction?.message && typeof interaction.message.edit === 'function') {
    await interaction.message.edit(rendered);
    return;
  }
  await replyPlain(interaction, payload);
}

async function resolveAvatarBytes(interaction, rawInput, fetchImpl) {
  const inputValue = String(rawInput || '').trim();
  if (!inputValue) return null;
  try {
    const guild = interaction.guild;
    const idMatch = /^<@!?(\d+)>$/.exec(inputValue) || /^(\d+)$/.exec(inputValue);
    if (idMatch) {
      const userId = idMatch[1];
      let member = guild?.members?.cache?.get?.(userId) || null;
      if (!member && typeof guild?.members?.fetch === 'function') member = await guild.members.fetch(userId).catch(() => null);
      const url = member?.displayAvatarURL?.() || member?.user?.displayAvatarURL?.() || member?.avatarURL?.();
      if (!url) throw new Error('no avatar');
      const res = await fetchImpl(url);
      return Buffer.from(await res.arrayBuffer());
    }
    const usernameMatch = /^@(.+)$/.exec(inputValue);
    if (usernameMatch) {
      const username = usernameMatch[1];
      const members = guild?.members?.cache ? [...guild.members.cache.values()] : [];
      const member = members.find((m) => (m.user?.username || m.username) === username);
      const url = member?.displayAvatarURL?.() || member?.user?.displayAvatarURL?.() || member?.avatarURL?.();
      if (!url) throw new Error('no avatar');
      const res = await fetchImpl(url);
      return Buffer.from(await res.arrayBuffer());
    }
    let url = inputValue;
    if (url.includes('images-ext') && url.includes('cdn.discordapp.com')) {
      const idx = url.indexOf('https/cdn.discordapp.com');
      if (idx >= 0) url = 'https://' + url.slice(idx + 'https/'.length);
    }
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export function createEmbedBuilderModalHandler(container, registry, sessions = new Map()) {
  return async function handleEmbedBuilderModal(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    if (!(await requireModerator(interaction, container))) return;
    const guildId = getGuildId(interaction);
    const embedRepository = container.repositories.embeds;

    try {
      // ----- Create new embed -> opens editor -----
      if (customId === 'embed-builder:modal:create_embed') {
        await deferEphemeral(interaction);
        const name = String(getModalValue(interaction, 'embed_name') || '').trim();
        if (!name) {
          await reply(interaction, '❌ Embed name cannot be empty.');
          return;
        }
        const emptyConfig = {
          title: `Editing: ${name}`,
          description: 'Start editing this embed using the buttons below.',
          color: null, author: {}, footer: {}, thumbnail: {}, image: {}, fields: [], buttons: [],
        };
        const existing = await embedRepository.findByName(guildId, name);
        let doc;
        if (existing) {
          await embedRepository.updateConfig(guildId, name, emptyConfig);
          await embedRepository.updateButtons(guildId, name, []);
          doc = { ...existing, config: emptyConfig, buttons: [] };
        } else {
          const result = await createEmbed({ guildId, name, config: emptyConfig, buttons: [], deps: { embedRepository } });
          doc = result.embed;
        }
        await registry?.refreshGuild?.(guildId).catch(() => {});
        const session = createEditorSession({ guildId, embedName: name, config: doc.config, buttons: doc.buttons || [] });
        sessions.set(session.id, session);
        await replyPlain(interaction, buildEditorPayload(session));
        return;
      }

      // ----- Rename (pre-filled modal) -----
      if (customId === 'embed-builder:modal:rename_embed') {
        const currentName = String(getModalValue(interaction, 'current_name') || '').trim();
        const newName = String(getModalValue(interaction, 'new_name') || '').trim();
        if (!newName) {
          await reply(interaction, '⚠️ The new name cannot be empty.');
          return;
        }
        if (currentName === newName) {
          await reply(interaction, '⚠️ The new name is the same as the current name.');
          return;
        }
        const clash = await embedRepository.findByName(guildId, newName);
        if (clash) {
          await reply(interaction, `❌ An embed named \`${newName}\` already exists.`);
          return;
        }
        await renameEmbed({ guildId, name: currentName, newName, deps: { embedRepository } });
        await registry?.refreshGuild?.(guildId).catch(() => {});
        // Refresh the manager message on page 0 when possible (parity).
        try {
          const embeds = await embedRepository.list(guildId);
          const names = (embeds || []).map((e) => e.name);
          const plain = {
            embed: buildEmbedManagerEmbed({ embedNames: names, page: 0 }),
            components: buildManagerViewComponents({ embedNames: names, page: 0 }),
            forceLegacy: true,
          };
          const rendered = toMessagePayloadForMessage(interaction?.message, plain);
          if (typeof interaction?.update === 'function') {
            await interaction.update(rendered);
            return;
          }
          if (interaction?.message && typeof interaction.message.edit === 'function') {
            await interaction.message.edit(rendered);
            return;
          }
        } catch { /* fall through to text reply */ }
        await reply(interaction, `✅ Embed renamed from \`${currentName}\` to \`${newName}\`.`);
        return;
      }

      // ----- Webhook config -----
      const webhookMatch = /^embed-builder:modal:webhook_config:(.+)$/.exec(customId);
      if (webhookMatch) {
        await deferEphemeral(interaction);
        const name = decodeName(webhookMatch[1]);
        const doc = await embedRepository.findByName(guildId, name);
        if (!doc) {
          await reply(interaction, `❌ Embed '${name}' not found.`);
          return;
        }
        const webhookName = String(getModalValue(interaction, 'webhook_name') || '').trim();
        const avatarUrl = String(getModalValue(interaction, 'avatar_url') || '').trim();
        const fetchImpl = interaction.fetchImpl || globalThis.fetch;
        const avatarBytes = avatarUrl ? await resolveAvatarBytes(interaction, avatarUrl, fetchImpl) : null;
        const client = interaction.client || container.client || null;
        const targets = await resolveSendTargets(interaction, doc, { client });
        const sender = createDiscordEmbedSender({ client });
        const results = await sender.sendToTargets({ targets, embed: doc.config, buttons: doc.buttons || [], method: 'webhook', webhookName, avatarBytes });
        await reply(interaction, buildSendSummary({ results, embedName: name, viaWebhook: true }));
        return;
      }

      // ----- Editor modals -----
      const editorMatch = /^embed-builder:modal:editor:([^:]+):(.+)$/.exec(customId);
      if (editorMatch) {
        const [, sessionId, kind] = editorMatch;
        const session = sessions.get(sessionId);
        if (!session) {
          await reply(interaction, 'This interaction is no longer available.');
          return;
        }
        // No defer: validation errors reply ephemerally, and successful edits
        // update the editor message via interaction.update().
        const config = session.config;
        if (kind === 'title_desc') {
          const url = String(getModalValue(interaction, 'url') || '').trim();
          config.title = String(getModalValue(interaction, 'title') ?? '');
          config.description = String(getModalValue(interaction, 'description') ?? '');
          if (url) config.url = url; else delete config.url;
        } else if (kind === 'color') {
          const raw = String(getModalValue(interaction, 'color') || '').trim();
          const parsed = parseEmbedColor(raw);
          if (!parsed.ok) {
            await reply(interaction, `❌ Invalid color format: \`${raw}\``);
            return;
          }
          config.color = parsed.color;
        } else if (kind === 'add_field') {
          config.fields = config.fields || [];
          if (config.fields.length >= 25) {
            await reply(interaction, '❌ **Limit Reached:** You cannot have more than 25 fields.');
            return;
          }
          config.fields.push({
            name: String(getModalValue(interaction, 'field_name') || ''),
            value: String(getModalValue(interaction, 'field_value') || ''),
            inline: String(getModalValue(interaction, 'field_inline') || '').toLowerCase().trim() !== 'no',
          });
        } else if (kind === 'edit_field') {
          const idx = session.selectedFieldIndex;
          if (idx === null || idx === undefined || !config.fields?.[idx]) {
            await reply(interaction, '⚠️ Please select a field to edit.');
            return;
          }
          config.fields[idx] = {
            name: String(getModalValue(interaction, 'field_name') || ''),
            value: String(getModalValue(interaction, 'field_value') || ''),
            inline: String(getModalValue(interaction, 'field_inline') || '').toLowerCase().trim() !== 'no',
          };
        } else if (kind === 'images') {
          const thumb = String(getModalValue(interaction, 'thumbnail_url') || '').trim();
          const img = String(getModalValue(interaction, 'image_url') || '').trim();
          if (thumb) config.thumbnail = { url: thumb }; else delete config.thumbnail;
          if (img) config.image = { url: img }; else delete config.image;
        } else if (kind === 'author') {
          const authorName = String(getModalValue(interaction, 'author_name') || '').trim();
          const authorUrl = String(getModalValue(interaction, 'author_url') || '').trim();
          const authorIcon = String(getModalValue(interaction, 'author_icon_url') || '').trim();
          if (!authorName) delete config.author;
          else {
            config.author = { name: authorName };
            if (authorUrl) config.author.url = authorUrl;
            if (authorIcon) config.author.iconUrl = authorIcon;
          }
        } else if (kind === 'footer') {
          const text = String(getModalValue(interaction, 'footer_text') || '').trim();
          const iconUrl = String(getModalValue(interaction, 'footer_icon_url') || '').trim();
          const tsRaw = String(getModalValue(interaction, 'timestamp') || '').trim();
          const parsed = parseEmbedTimestamp(tsRaw);
          if (tsRaw && !parsed.ok) {
            await reply(interaction,
              `❌ **Invalid Timestamp Format:** \`${tsRaw}\`\n` +
              'Please use one of these formats:\n' +
              '• `today`\n' +
              '• `dd/mm/yyyy` (e.g., `10/09/2025`)\n' +
              '• `dd/mm/yyyy, HH:MM` (e.g., `11/09/2025, 18:50`)\n' +
              '• A UNIX timestamp (e.g., `1757523955`)');
            return;
          }
          if (text || iconUrl) {
            config.footer = {};
            if (text) config.footer.text = text;
            if (iconUrl) config.footer.iconUrl = iconUrl;
          } else {
            delete config.footer;
          }
          if (parsed.date) config.timestamp = parsed.date.toISOString();
          else delete config.timestamp;
        } else if (kind === 'add_button' || kind === 'edit_button') {
          const isEdit = kind === 'edit_button';
          if (!isEdit && session.buttons.length >= 25) {
            await reply(interaction, '❌ **Limit Reached:** You cannot have more than 25 buttons.');
            return;
          }
          const validated = validateButtonSubmission(
            getModalValue(interaction, 'style'),
            getModalValue(interaction, 'custom_id_or_url'),
            getModalValue(interaction, 'row'),
          );
          if (validated.error) {
            await reply(interaction, validated.error);
            return;
          }
          const button = {
            label: String(getModalValue(interaction, 'label') || ''),
            style: validated.value.style,
            customId: validated.value.customId,
            url: validated.value.url,
            row: validated.value.row,
            emoji: parseEmojiInput(getModalValue(interaction, 'emoji')),
          };
          if (isEdit) {
            const existing = session.buttons[session.selectedButtonIndex];
            if (!existing) {
              await reply(interaction, '⚠️ Please select a button from the dropdown menu first.');
              return;
            }
            if (existing.actions) button.actions = existing.actions;
            if (existing.buttonId) button.buttonId = existing.buttonId;
            session.buttons[session.selectedButtonIndex] = button;
          } else {
            session.buttons.push(button);
          }
        } else {
          await reply(interaction, 'This interaction is no longer available.');
          return;
        }
        await refreshEditor(interaction, session);
        return;
      }

      await reply(interaction, 'This interaction is no longer available.');
    } catch (err) {
      await reply(interaction, `❌ ${err?.message || String(err)}`);
    }
  };
}
