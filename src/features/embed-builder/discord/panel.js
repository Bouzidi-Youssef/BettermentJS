// Embed Builder panel + manager builders (pure data).
// Copy preserved from EmbedBuilder utils/panel_manager.py.

import { CUSTOM_EMOJIS } from '../../../shared/discord/emojis.js';

export const EMBED_BUILDER_COLOR = 0x242429;
export const EMBED_MANAGER_PER_PAGE = 20;

export function buildEmbedBuilderPanelEmbed() {
  return {
    description: (
      '```\n' +
      '╭────────────────────────────────────╮\n' +
      '│            EMBED BUILDER           │\n' +
      '╰────────────────────────────────────╯\n\n' +
      ' ✦ Welcome to the Embed Builder ✦\n' +
      ' Manage, edit, and create embeds.\n\n' +
      ' [1] ► [📁 Browse Embeds]\n' +
      '       » Manage all existing embeds\n' +
      '       » Edit safely in private mode\n\n' +
      ' [2] ► [➕ New Embed]\n' +
      '       » Start a new creation\n' +
      '       » Name it → editor opens\n' +
      '```'
    ),
    color: EMBED_BUILDER_COLOR,
  };
}

export function buildEmbedBuilderPanelComponents() {
  return [
    { type: 'row', components: [
      { type: 'button', customId: 'embed-builder:panel:browse_embeds', label: 'Browse Embeds', style: 'primary', emoji: CUSTOM_EMOJIS.folder },
      { type: 'button', customId: 'embed-builder:panel:new_embed', label: 'New Embed', style: 'success', emoji: CUSTOM_EMOJIS.plus },
    ] },
  ];
}

export function buildEmbedManagerEmbed({ embedNames = [], page = 0, perPage = EMBED_MANAGER_PER_PAGE }) {
  const total = embedNames.length;
  const start = page * perPage;
  const paginated = embedNames.slice(start, start + perPage);
  const fields = [{ name: '\u200e ', value: '```Registered Embeds```', inline: false }];
  if (paginated.length) {
    for (let i = 0; i < paginated.length; i += 10) {
      fields.push({ name: '\u200e ', value: paginated.slice(i, i + 10).map((n) => `- \`${n}\``).join('\n'), inline: true });
    }
  } else {
    fields.push({ name: '\u200e ', value: '```\n*(No embeds registered yet)*\n```', inline: false });
  }
  const footerText = total > 0
    ? `Page ${page + 1} of ${Math.max(1, Math.ceil(total / perPage))} • Showing ${paginated.length} of ${total}`
    : 'Page 1 of 1 • No embeds found';
  return {
    description: '```❖ Embed Manager ❖```',
    color: EMBED_BUILDER_COLOR,
    fields,
    footer: { text: footerText },
  };
}

export function encodeName(name) {
  return encodeURIComponent(String(name));
}
export function decodeName(encoded) {
  try { return decodeURIComponent(String(encoded)); } catch { return String(encoded); }
}

export function buildEmbedManagerSelect({ embedNames = [], page = 0, perPage = EMBED_MANAGER_PER_PAGE, selectedName = null }) {
  const start = page * perPage;
  const paginated = embedNames.slice(start, start + perPage);
  let options;
  if (!embedNames.length) {
    options = [{ label: 'No embeds available', value: 'placeholder', description: 'Create your first embed using the button above' }];
  } else if (!paginated.length) {
    options = [{ label: 'No embeds on this page', value: 'placeholder', description: 'Use navigation buttons to browse other pages' }];
  } else {
    options = paginated.map((name) => ({
      label: String(name).slice(0, 100),
      value: String(name),
      default: name === selectedName,
    }));
  }
  return {
    type: 'select',
    customId: `embed-builder:manager:select:${page}`,
    placeholder: 'Select an embed to manage...',
    minValues: 0,
    maxValues: 1,
    options,
  };
}

export function buildManagerViewComponents({ embedNames = [], page = 0, selectedName = null, attachedChannelIds = [], perPage = EMBED_MANAGER_PER_PAGE }) {
  const rows = [];
  const total = embedNames.length;
  const maxPage = total > 0 ? Math.floor((total - 1) / perPage) : 0;
  if (total > perPage) {
    rows.push({
      type: 'row',
      components: [
        { type: 'button', customId: `embed-builder:manager:prev_page:${page}`, style: 'secondary', emoji: CUSTOM_EMOJIS.previous_chevron, disabled: page === 0 },
        { type: 'button', customId: `embed-builder:manager:next_page:${page}`, style: 'secondary', emoji: CUSTOM_EMOJIS.next_chevron, disabled: page >= maxPage },
      ],
    });
  }
  rows.push({ type: 'row', components: [buildEmbedManagerSelect({ embedNames, page, perPage, selectedName })] });
  const hasSelection = Boolean(selectedName);
  const enc = hasSelection ? encodeName(selectedName) : null;
  rows.push({
    type: 'row',
    components: [
      { type: 'button', customId: enc ? `embed-builder:manager:edit:${enc}:${page}` : 'embed-builder:manager:edit', label: 'Edit', style: 'primary', emoji: CUSTOM_EMOJIS.edit, disabled: !hasSelection },
      { type: 'button', customId: enc ? `embed-builder:manager:rename:${enc}:${page}` : 'embed-builder:manager:rename', label: 'Rename', style: 'secondary', emoji: CUSTOM_EMOJIS.rename, disabled: !hasSelection },
      { type: 'button', customId: enc ? `embed-builder:manager:delete:${enc}:${page}` : 'embed-builder:manager:delete', label: 'Delete', style: 'danger', emoji: CUSTOM_EMOJIS.trash, disabled: !hasSelection },
    ],
  });
  rows.push({
    type: 'row',
    components: [{
      type: 'channel_select',
      customId: enc ? `embed-builder:manager:attach_channels:${enc}:${page}` : 'embed-builder:manager:attach_channels',
      placeholder: hasSelection ? 'Select channels to attach to this embed...' : 'Select an embed to attach channels to...',
      minValues: 0,
      maxValues: 25,
      disabled: !hasSelection,
      defaultValues: hasSelection ? attachedChannelIds : [],
    }],
  });
  rows.push({
    type: 'row',
    components: [
      { type: 'button', customId: enc ? `embed-builder:manager:send_bot:${enc}:${page}` : 'embed-builder:manager:send_bot', label: 'Send', style: 'success', emoji: CUSTOM_EMOJIS.send, disabled: !hasSelection },
      { type: 'button', customId: enc ? `embed-builder:manager:send_webhook:${enc}:${page}` : 'embed-builder:manager:send_webhook', label: 'Send with Webhook', style: 'secondary', emoji: CUSTOM_EMOJIS.webhook, disabled: !hasSelection },
    ],
  });
  return rows;
}

export function buildSendSummary({ results, embedName, viaWebhook = false }) {
  const entries = Object.entries(results || {});
  const success = entries.filter(([, res]) => String(res).startsWith('sent')).map(([cid]) => cid);
  const failed = entries.filter(([, res]) => !String(res).startsWith('sent')).map(([cid, res]) => `<#${cid}> (${res})`);
  if (viaWebhook) {
    if (success.length) {
      let message = `✅ Embed \`${embedName}\` sent via webhook to ${success.length} channel(s).`;
      if (failed.length) message += `\n❌ Failed in ${failed.length} channel(s):\n` + failed.join('\n');
      return message;
    }
    return `❌ Failed to send embed \`${embedName}\` via webhook anywhere.\n` + failed.join('\n');
  }
  if (success.length) {
    let message = `✅ Embed \`${embedName}\` sent to ${success.length} channel(s).`;
    if (failed.length) message += `\n❌ Failed in ${failed.length} channel(s):\n` + failed.join('\n');
    return message;
  }
  return `❌ Failed to send embed \`${embedName}\` anywhere.\n` + failed.join('\n');
}
