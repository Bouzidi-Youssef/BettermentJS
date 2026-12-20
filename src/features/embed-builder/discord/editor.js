// Embed editor: session state + view/modal builders (parity with Python
// EmbedEditorView + editor_modals). The editor edits a session copy in
// memory; Save persists through the updateEmbed use case.

import { randomUUID } from 'node:crypto';
import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { CUSTOM_EMOJIS } from '../../../shared/discord/emojis.js';

export const EDITOR_BUTTON_STYLES = ['primary', 'secondary', 'success', 'danger', 'link'];

export function createEditorSession({ guildId, embedName, config, buttons }) {
  return {
    id: randomUUID(),
    guildId: String(guildId),
    embedName,
    config: structuredClone(config || {}),
    buttons: structuredClone(buttons || []),
    selectedFieldIndex: null,
    selectedButtonIndex: null,
    actionDraft: null,
  };
}

export function cleanConfigForPreview(config = {}) {
  const clean = structuredClone(config);
  if (clean.author && !clean.author.name) delete clean.author;
  if (clean.footer && !clean.footer.text && !clean.footer.iconUrl && !clean.footer.icon_url) delete clean.footer;
  if (clean.thumbnail && !clean.thumbnail.url) delete clean.thumbnail;
  if (clean.image && !clean.image.url) delete clean.image;
  if (clean.color === null || clean.color === undefined) delete clean.color;
  return clean;
}

function editorButton(session, action, label, style, emoji, { disabled = false } = {}) {
  return {
    type: 'button',
    customId: `embed-builder:editor:${session.id}:${action}`,
    label,
    style,
    emoji,
    ...(disabled ? { disabled: true } : {}),
  };
}

export function buildEditorComponents(session) {
  const fields = session.config.fields || [];
  const fieldOptions = fields.length
    ? fields.map((field, i) => ({
      label: `Field ${i + 1}: ${String(field.name ?? '').slice(0, 80)}`,
      value: String(i),
      default: i === session.selectedFieldIndex,
    }))
    : [{ label: 'No fields available to select.', value: 'placeholder', default: true }];

  const buttonOptions = session.buttons.length
    ? session.buttons.map((button, i) => ({
      label: `Button ${i + 1}: ${String(button.label ?? 'No Label').slice(0, 80)}`,
      value: String(i),
      description: String(button.customId ?? button.custom_id ?? button.url ?? 'No ID/URL').slice(0, 100),
      default: i === session.selectedButtonIndex,
    }))
    : [{ label: 'No buttons available to select.', value: 'placeholder', default: true }];

  return [
    { type: 'row', components: [
      editorButton(session, 'title_desc', 'Title & Desc', 'secondary', CUSTOM_EMOJIS.title),
      editorButton(session, 'color', 'Color', 'secondary', CUSTOM_EMOJIS.color1),
      editorButton(session, 'author', 'Author', 'secondary', CUSTOM_EMOJIS.author),
      editorButton(session, 'footer', 'Footer', 'secondary', CUSTOM_EMOJIS.footer),
      editorButton(session, 'images', 'Images', 'secondary', CUSTOM_EMOJIS.images1),
    ] },
    { type: 'row', components: [{
      type: 'select',
      customId: `embed-builder:editor:${session.id}:field_select`,
      placeholder: 'Select a field to edit or remove...',
      minValues: 1, maxValues: 1,
      disabled: fields.length === 0,
      options: fieldOptions,
    }] },
    { type: 'row', components: [
      editorButton(session, 'add_field', 'Add Field', 'success', CUSTOM_EMOJIS.plus),
      editorButton(session, 'edit_field', 'Edit', 'primary', CUSTOM_EMOJIS.edit2, { disabled: session.selectedFieldIndex === null }),
      editorButton(session, 'remove_field', 'Remove', 'danger', CUSTOM_EMOJIS.remove2, { disabled: session.selectedFieldIndex === null }),
      editorButton(session, 'save', 'Save', 'success', CUSTOM_EMOJIS.save2),
    ] },
    { type: 'row', components: [{
      type: 'select',
      customId: `embed-builder:editor:${session.id}:button_select`,
      placeholder: 'Select a button to edit or remove...',
      minValues: 1, maxValues: 1,
      disabled: session.buttons.length === 0,
      options: buttonOptions,
    }] },
    { type: 'row', components: [
      editorButton(session, 'add_button', 'Add Button', 'success', CUSTOM_EMOJIS.plus),
      editorButton(session, 'edit_button', 'Edit', 'primary', CUSTOM_EMOJIS.edit, { disabled: session.selectedButtonIndex === null }),
      editorButton(session, 'delete_button', 'Delete', 'danger', CUSTOM_EMOJIS.trash, { disabled: session.selectedButtonIndex === null }),
      editorButton(session, 'manage_actions', 'Actions', 'secondary', CUSTOM_EMOJIS.hamburger_menu, { disabled: session.selectedButtonIndex === null }),
    ] },
  ];
}

export function buildEditorPayload(session) {
  return {
    embed: cleanConfigForPreview(session.config),
    components: buildEditorComponents(session),
    forceLegacy: true,
  };
}

// ---------- parsers (ports of editor_modals helpers) ----------

const NAMED_COLORS = {
  default: 0, black: 0x000000, white: 0xffffff, red: 0xe74c3c, dark_red: 0x992d22,
  green: 0x2ecc71, dark_green: 0x1f8b4c, blue: 0x3498db, dark_blue: 0x206694,
  purple: 0x9b59b6, dark_purple: 0x71368a, teal: 0x1abc9c, dark_teal: 0x11806a,
  orange: 0xe67e22, dark_orange: 0xa84300, gold: 0xf1c40f, dark_gold: 0xc27c0e,
  pink: 0xe91e63, magenta: 0xe91e63, blurple: 0x5865f2, greyple: 0x99aab5,
  dark_grey: 0x979c9f, darker_grey: 0x7f8c8d, light_grey: 0x979c9f, grey: 0x979c9f, gray: 0x979c9f,
  fuchsia: 0xe91e63, aqua: 0x1abc9c, lime: 0x2ecc71, navy: 0x206694, maroon: 0x992d22, olive: 0x11806a,
};

export function parseEmbedColor(raw) {
  const value = String(raw ?? '').trim();
  try {
    if (value.startsWith('#')) return { ok: true, color: parseInt(value.slice(1), 16) };
    if (/^0x[0-9a-fA-F]+$/.test(value)) return { ok: true, color: parseInt(value, 16) };
    const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\)$/i.exec(value)
      || /^\(?\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)?$/.exec(value);
    if (rgb) {
      const [r, g, b] = rgb.slice(1).map(Number);
      if ([r, g, b].every((v) => v >= 0 && v <= 255)) return { ok: true, color: (r << 16) | (g << 8) | b };
      return { ok: false };
    }
    if (/^\d+$/.test(value)) return { ok: true, color: Number(value) };
    const named = NAMED_COLORS[value.toLowerCase()];
    if (named !== undefined) return { ok: true, color: named };
  } catch { return { ok: false }; }
  return { ok: false };
}

export function parseEmbedTimestamp(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return { ok: true, date: null };
  if (value === 'today') return { ok: true, date: new Date() };
  if (/^\d+$/.test(value)) {
    const date = new Date(Number(value) * 1000);
    return Number.isNaN(date.getTime()) ? { ok: false } : { ok: true, date };
  }
  const combined = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:,\s*(\d{1,2}):(\d{2}))?$/.exec(value);
  if (combined) {
    const [, d, m, y, hh, mm] = combined;
    const year = y.length === 2 ? 2000 + Number(y) : Number(y);
    const date = new Date(Date.UTC(year, Number(m) - 1, Number(d), hh ? Number(hh) : 0, mm ? Number(mm) : 0));
    return { ok: true, date };
  }
  return { ok: false };
}

export function formatTimestampDefault(date) {
  if (!date) return '';
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function parseEmojiInput(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  const custom = CUSTOM_EMOJIS[value.toLowerCase()];
  if (custom) return { name: custom.name, id: custom.id, animated: Boolean(custom.animated) };
  return value;
}

export function validateButtonSubmission(styleInput, idOrUrl, rowInput) {
  const styleStr = String(styleInput ?? '').toLowerCase().trim();
  if (!EDITOR_BUTTON_STYLES.includes(styleStr)) {
    return { error: '❌ **Invalid Style:** Style must be one of `primary`, `secondary`, `success`, `danger`, or `link`.' };
  }
  let url = null;
  let customId = null;
  const value = String(idOrUrl ?? '').trim();
  if (styleStr === 'link') {
    if (!(value.startsWith('http://') || value.startsWith('https://'))) {
      return { error: '❌ **Invalid URL:** The URL must start with `http://` or `https://` for link buttons.' };
    }
    url = value;
  } else {
    customId = value;
  }
  const rowRaw = String(rowInput ?? '').trim();
  let row = null;
  if (rowRaw !== '') {
    if (!/^-?\d+$/.test(rowRaw)) return { error: '❌ **Invalid Row:** Row must be a number between 0 and 4.' };
    row = Number(rowRaw);
    if (row < 0 || row > 4) return { error: '❌ **Invalid Row:** Row must be a number between 0 and 4.' };
  }
  return { value: { style: styleStr, customId, url, row } };
}

// ---------- modal builders ----------

function textInput(customId, label, opts = {}) {
  const input = new TextInputBuilder()
    .setCustomId(customId)
    .setLabel(label.slice(0, 45))
    .setStyle(opts.style || TextInputStyle.Short)
    .setRequired(opts.required !== false);
  if (opts.placeholder) input.setPlaceholder(String(opts.placeholder).slice(0, 100));
  if (opts.value !== undefined && opts.value !== null && opts.value !== '') input.setValue(String(opts.value).slice(0, 4000));
  if (opts.maxLength) input.setMaxLength(opts.maxLength);
  return input;
}

function modal(session, kind, title, inputs) {
  const builder = new ModalBuilder()
    .setCustomId(`embed-builder:modal:editor:${session.id}:${kind}`)
    .setTitle(title.slice(0, 45));
  for (const input of inputs) builder.addComponents(new ActionRowBuilder().addComponents(input));
  return builder;
}

export function buildEditorModal(session, kind) {
  const config = session.config;
  switch (kind) {
    case 'title_desc':
      return modal(session, kind, 'Edit Title, URL & Description', [
        textInput('title', 'Title', { value: config.title || '', required: false, maxLength: 256 }),
        textInput('url', 'Title URL (Optional)', { value: config.url || '', required: false, placeholder: 'e.g. https://discord.com' }),
        textInput('description', 'Description', { style: TextInputStyle.Paragraph, value: config.description || '', required: false, maxLength: 4000 }),
      ]);
    case 'color':
      return modal(session, kind, 'Edit Embed Color', [
        textInput('color', 'Color', { placeholder: 'e.g. #7289da, red, 0xFF5733', required: true, maxLength: 50 }),
      ]);
    case 'add_field':
      return modal(session, kind, 'Add a New Field', [
        textInput('field_name', 'Field Name', { placeholder: 'The title of the field', required: true, maxLength: 256 }),
        textInput('field_value', 'Field Value', { style: TextInputStyle.Paragraph, placeholder: 'The content of the field', required: true, maxLength: 1024 }),
        textInput('field_inline', 'Inline? (yes/no)', { placeholder: "Default is 'yes'.", required: false, maxLength: 3 }),
      ]);
    case 'edit_field': {
      const field = (config.fields || [])[session.selectedFieldIndex] || {};
      return modal(session, kind, 'Edit Field', [
        textInput('field_name', 'Field Name', { value: field.name || '', required: true, maxLength: 256 }),
        textInput('field_value', 'Field Value', { style: TextInputStyle.Paragraph, value: field.value || '', required: true, maxLength: 1024 }),
        textInput('field_inline', 'Inline? (yes/no)', { value: field.inline === false ? 'no' : 'yes', required: false, maxLength: 3 }),
      ]);
    }
    case 'images':
      return modal(session, kind, 'Set Thumbnail & Image', [
        textInput('thumbnail_url', 'Thumbnail URL', { placeholder: 'Leave empty to remove. e.g. https://.../thumb.png', value: config.thumbnail?.url || '', required: false }),
        textInput('image_url', 'Image URL (the large one)', { placeholder: 'Leave empty to remove. e.g. https://.../image.png', value: config.image?.url || '', required: false }),
      ]);
    case 'author':
      return modal(session, kind, 'Set Embed Author', [
        textInput('author_name', 'Author Name', { placeholder: 'Leave empty to remove the author field.', value: config.author?.name || '', required: false, maxLength: 256 }),
        textInput('author_url', 'Author URL (Optional)', { placeholder: "A URL to link the author's name to.", value: config.author?.url || '', required: false }),
        textInput('author_icon_url', 'Author Icon URL (Optional)', { placeholder: 'A URL for the small icon next to the name.', value: config.author?.iconUrl || config.author?.icon_url || '', required: false }),
      ]);
    case 'footer':
      return modal(session, kind, 'Set Embed Footer', [
        textInput('footer_text', 'Footer Text', { placeholder: 'Leave empty to remove footer elements.', value: config.footer?.text || '', required: false, maxLength: 2048 }),
        textInput('footer_icon_url', 'Footer Icon URL (Optional)', { placeholder: 'URL for the icon next to the footer text.', value: config.footer?.iconUrl || config.footer?.icon_url || '', required: false }),
        textInput('timestamp', 'Timestamp (Optional)', { placeholder: 'today, 10/09/2025, 11/09/2025, 18:50, or UNIX', value: formatTimestampDefault(config.timestamp), required: false }),
      ]);
    case 'add_button':
      return modal(session, kind, 'Add a New Button', [
        textInput('label', 'Label', { placeholder: 'Text displayed on the button', maxLength: 80, required: true }),
        textInput('emoji', 'Emoji (Optional)', { placeholder: 'Unicode (👍) or custom name (arrow_right)', required: false, maxLength: 100 }),
        textInput('style', 'Style', { placeholder: 'primary, secondary, success, danger, or link', required: true }),
        textInput('custom_id_or_url', 'Custom ID or URL (if style is link)', { placeholder: 'A unique ID, or https://...', required: true }),
        textInput('row', 'Row (0-4, optional)', { placeholder: 'Leave empty for auto-placement', required: false }),
      ]);
    case 'edit_button': {
      const button = session.buttons[session.selectedButtonIndex] || {};
      const emojiRaw = button.emoji && typeof button.emoji === 'object' ? (button.emoji.name || '') : (button.emoji || '');
      return modal(session, kind, 'Edit a Button', [
        textInput('label', 'Label', { value: button.label || '', maxLength: 80, required: true }),
        textInput('emoji', 'Emoji (Optional)', { placeholder: 'Unicode (👍) or custom name (arrow_right)', value: emojiRaw, required: false, maxLength: 100 }),
        textInput('style', 'Style', { value: button.style || '', placeholder: 'primary, secondary, success, danger, or link', required: true }),
        textInput('custom_id_or_url', 'Custom ID or URL (if style is link)', { value: button.customId ?? button.custom_id ?? button.url ?? '', placeholder: 'A unique ID, or https://...', required: true }),
        textInput('row', 'Row (0-4, optional)', { value: button.row === null || button.row === undefined ? '' : String(button.row), placeholder: 'Leave empty for auto-placement', required: false }),
      ]);
    }
    default:
      return null;
  }
}
