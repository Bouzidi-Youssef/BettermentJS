// Render plain embed/component descriptors into discord.js builders.
// Pure descriptors stay testable; this is the only place discord.js builders
// are constructed for embeds/components.

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  ContainerBuilder,
  EmbedBuilder,
  MediaGalleryBuilder,
  MessageFlags,
  RoleSelectMenuBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
  UserSelectMenuBuilder,
} from 'discord.js';

const STYLE_MAP = {
  primary: ButtonStyle.Primary,
  secondary: ButtonStyle.Secondary,
  success: ButtonStyle.Success,
  danger: ButtonStyle.Danger,
  link: ButtonStyle.Link,
  1: ButtonStyle.Primary,
  2: ButtonStyle.Secondary,
  3: ButtonStyle.Success,
  4: ButtonStyle.Danger,
  5: ButtonStyle.Link,
};

function applyEmoji(builder, emoji) {
  if (!emoji) return builder;
  if (typeof emoji === 'string') return builder.setEmoji(emoji);
  if (typeof emoji === 'object' && (emoji.id || emoji.name)) {
    return builder.setEmoji({ id: emoji.id ? String(emoji.id) : undefined, name: emoji.name || undefined, animated: Boolean(emoji.animated) });
  }
  return builder;
}

export function toEmbedBuilder(plain) {
  if (!plain) return new EmbedBuilder();
  if (plain instanceof EmbedBuilder) return plain;
  const embed = new EmbedBuilder();
  if (plain.title !== undefined && plain.title !== null && plain.title !== '') embed.setTitle(String(plain.title));
  if (plain.description !== undefined && plain.description !== null && plain.description !== '') embed.setDescription(String(plain.description));
  if (plain.color !== undefined && plain.color !== null) embed.setColor(Number(plain.color));
  if (plain.url) embed.setURL(String(plain.url));
  if (plain.timestamp) embed.setTimestamp(plain.timestamp instanceof Date ? plain.timestamp : new Date(plain.timestamp));
  if (plain.footer && (plain.footer.text || plain.footer.iconUrl || plain.footer.icon_url)) {
    embed.setFooter({
      text: String(plain.footer.text ?? ''),
      iconURL: plain.footer.iconUrl ?? plain.footer.icon_url ?? undefined,
    });
  }
  if (plain.author && plain.author.name) {
    embed.setAuthor({
      name: String(plain.author.name),
      iconURL: plain.author.iconUrl ?? plain.author.icon_url ?? undefined,
      url: plain.author.url ?? undefined,
    });
  }
  if (plain.image && (typeof plain.image === 'string' ? plain.image : plain.image.url)) embed.setImage(typeof plain.image === 'string' ? plain.image : String(plain.image.url));
  if (plain.thumbnail && (typeof plain.thumbnail === 'string' ? plain.thumbnail : plain.thumbnail.url)) embed.setThumbnail(typeof plain.thumbnail === 'string' ? plain.thumbnail : String(plain.thumbnail.url));
  for (const field of plain.fields || []) {
    embed.addFields({ name: String(field.name ?? ''), value: String(field.value ?? ''), inline: Boolean(field.inline) });
  }
  return embed;
}

export function toButtonBuilder(button) {
  const builder = new ButtonBuilder();
  if (button.label !== undefined && button.label !== null && button.label !== '') builder.setLabel(String(button.label));
  const rawStyle = button.style ?? 'primary';
  const style = STYLE_MAP[typeof rawStyle === 'number' ? rawStyle : String(rawStyle).toLowerCase()] ?? ButtonStyle.Primary;
  builder.setStyle(style);
  if (style === ButtonStyle.Link) {
    if (button.url) builder.setURL(String(button.url));
  } else if (button.customId || button.custom_id) {
    builder.setCustomId(String(button.customId || button.custom_id));
  }
  applyEmoji(builder, button.emoji);
  if (button.disabled) builder.setDisabled(true);
  return builder;
}

export function toSelectBuilder(select) {
  const builder = new StringSelectMenuBuilder();
  builder.setCustomId(String(select.customId || select.custom_id || 'select'));
  if (select.placeholder) builder.setPlaceholder(String(select.placeholder));
  if (select.minValues !== undefined) builder.setMinValues(Number(select.minValues));
  if (select.maxValues !== undefined) builder.setMaxValues(Number(select.maxValues));
  if (select.disabled) builder.setDisabled(true);
  builder.setOptions((select.options || []).map((opt) => {
    const option = { label: String(opt.label ?? ''), value: String(opt.value ?? '') };
    if (opt.description) option.description = String(opt.description).slice(0, 100);
    if (opt.default) option.default = true;
    if (opt.emoji) {
      option.emoji = typeof opt.emoji === 'string' ? opt.emoji : { name: opt.emoji.name, id: opt.emoji.id ? String(opt.emoji.id) : undefined };
    }
    return option;
  }));
  return builder;
}

export function toChannelSelectBuilder(select) {
  const builder = new ChannelSelectMenuBuilder({
    custom_id: String(select.customId || select.custom_id || 'channel_select'),
    channel_types: select.channelTypes || [ChannelType.GuildText],
    ...(select.defaultValues && select.defaultValues.length
      ? { default_values: select.defaultValues.map((id) => ({ id: String(id), type: 'channel' })) }
      : {}),
  });
  if (select.placeholder) builder.setPlaceholder(String(select.placeholder));
  if (select.minValues !== undefined) builder.setMinValues(Number(select.minValues));
  if (select.maxValues !== undefined) builder.setMaxValues(Number(select.maxValues));
  if (select.disabled) builder.setDisabled(true);
  return builder;
}

export function toRoleSelectBuilder(select) {
  const builder = new RoleSelectMenuBuilder({
    custom_id: String(select.customId || select.custom_id || 'role_select'),
    ...(select.defaultValues && select.defaultValues.length
      ? { default_values: select.defaultValues.map((id) => ({ id: String(id), type: 'role' })) }
      : {}),
  });
  if (select.placeholder) builder.setPlaceholder(String(select.placeholder));
  if (select.minValues !== undefined) builder.setMinValues(Number(select.minValues));
  if (select.maxValues !== undefined) builder.setMaxValues(Number(select.maxValues));
  if (select.disabled) builder.setDisabled(true);
  return builder;
}

export function toUserSelectBuilder(select) {
  const builder = new UserSelectMenuBuilder({
    custom_id: String(select.customId || select.custom_id || 'user_select'),
    ...(select.defaultValues && select.defaultValues.length
      ? { default_values: select.defaultValues.map((id) => ({ id: String(id), type: 'user' })) }
      : {}),
  });
  if (select.placeholder) builder.setPlaceholder(String(select.placeholder));
  if (select.minValues !== undefined) builder.setMinValues(Number(select.minValues));
  if (select.maxValues !== undefined) builder.setMaxValues(Number(select.maxValues));
  if (select.disabled) builder.setDisabled(true);
  return builder;
}

export function toComponent(comp) {
  if (comp instanceof ActionRowBuilder || comp instanceof ButtonBuilder || comp instanceof StringSelectMenuBuilder) return comp;
  if (comp && typeof comp.toJSON === 'function' && typeof comp.setCustomId === 'function') return comp;
  if (comp && comp.type === 'button') return toButtonBuilder(comp);
  if (comp && comp.type === 'channel_select') return toChannelSelectBuilder(comp);
  if (comp && comp.type === 'role_select') return toRoleSelectBuilder(comp);
  if (comp && comp.type === 'user_select') return toUserSelectBuilder(comp);
  if (comp && comp.type === 'select') return toSelectBuilder(comp);
  return comp;
}

// --- Components V2 -----------------------------------------------------------
// Plain spec: { type:'container', accentColor, children:[child] } where a
// child is {type:'text',content} | {type:'section',texts:[..],accessory} |
// {type:'separator',divider,spacing} | {type:'row',components:[..]}.
// Accessory: a button descriptor or {type:'thumbnail',url}.

const SPACING_MAP = {
  small: SeparatorSpacingSize.Small,
  medium: SeparatorSpacingSize.Medium,
  large: SeparatorSpacingSize.Large,
  1: SeparatorSpacingSize.Small,
  2: SeparatorSpacingSize.Large,
};

export function isV2Container(plain) {
  if (!plain) return false;
  if (plain instanceof ContainerBuilder) return true;
  if (plain.type === 'container' || plain.type === 17) return true;
  if (typeof plain.toJSON === 'function') {
    try { return plain.toJSON()?.type === 17; } catch { return false; }
  }
  return false;
}

export function toV2ContainerBuilder(plain) {
  if (plain instanceof ContainerBuilder) return plain;
  const container = new ContainerBuilder();
  const accent = plain.accentColor ?? plain.accent_color ?? plain.color;
  if (accent !== undefined && accent !== null) container.setAccentColor(Number(accent));
  for (const child of plain.children || []) {
    if (!child) continue;
    if (child.type === 'text') {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(String(child.content ?? '')));
    } else if (child.type === 'section') {
      const section = new SectionBuilder();
      const texts = child.texts || (child.content !== undefined ? [child.content] : []);
      for (const text of texts) {
        section.addTextDisplayComponents(new TextDisplayBuilder().setContent(String(text)));
      }
      const acc = child.accessory;
      if (acc) {
        if (acc.type === 'thumbnail') {
          section.setThumbnailAccessory(new ThumbnailBuilder().setURL(String(acc.url ?? acc.media?.url ?? '')));
        } else {
          section.setButtonAccessory(toButtonBuilder(acc));
        }
      }
      container.addSectionComponents(section);
    } else if (child.type === 'separator') {
      const sep = new SeparatorBuilder().setDivider(child.divider !== false);
      const rawSpacing = child.spacing ?? 'small';
      sep.setSpacing(SPACING_MAP[typeof rawSpacing === 'number' ? rawSpacing : String(rawSpacing).toLowerCase()] ?? SeparatorSpacingSize.Small);
      container.addSeparatorComponents(sep);
    } else if (child.type === 'row') {
      container.addActionRowComponents(new ActionRowBuilder().addComponents((child.components || []).map(toComponent)));
    } else if (child.type === 'media' || child.type === 'media_gallery' || child.type === 'gallery') {
      const gallery = new MediaGalleryBuilder();
      const items = child.items || (child.url || child.urls
        ? (child.urls || [child.url]).map((url) => ({ url }))
        : []);
      for (const item of items) {
        const url = typeof item === 'string' ? item : (item?.url ?? item?.media?.url);
        if (!url) continue;
        const entry = { media: { url: String(url) } };
        if (item && typeof item === 'object') {
          if (item.description) entry.description = String(item.description);
          if (item.spoiler) entry.spoiler = true;
        }
        gallery.addItems(entry);
      }
      container.addMediaGalleryComponents(gallery);
    }
  }
  return container;
}

// Accepts [{type:'row',components:[...]}] or a flat button/select array.
export function toActionRows(components) {
  if (!components || components.length === 0) return [];
  const isRow = (item) => Boolean(item && (item.type === 'row' || item instanceof ActionRowBuilder || Array.isArray(item.components)));
  if (!isRow(components[0])) {
    return [new ActionRowBuilder().addComponents(components.map(toComponent))];
  }
  return components.map((row) => {
    if (row instanceof ActionRowBuilder) return row;
    return new ActionRowBuilder().addComponents((row.components || []).map(toComponent));
  });
}

const MAX_TEXT_LENGTH = 4000;

function splitTextContent(text) {
  const value = String(text ?? '');
  if (value.length <= MAX_TEXT_LENGTH) return [value];
  const chunks = [];
  for (let i = 0; i < value.length; i += MAX_TEXT_LENGTH) chunks.push(value.slice(i, i + MAX_TEXT_LENGTH));
  return chunks;
}

function hiddenField(name, value) {
  const strip = (s) => String(s ?? '').replace(/[\s\u200b\u200c\u200d\ufeff]/g, '');
  return strip(name) === '' && strip(value) === '';
}

function legacyEmbedChildren(embed) {
  const data = toEmbedBuilder(embed).toJSON();
  const children = [];

  const author = data.author?.name ? `-# ${data.author.name}` : '';
  const rawTitle = data.title ? String(data.title) : '';
  const title = rawTitle
    ? (data.url && !rawTitle.includes(']') ? `## [${rawTitle}](${data.url})` : `## ${rawTitle}`)
    : '';
  const description = data.description ? String(data.description) : '';
  const main = [author, title, description].filter(Boolean).join('\n');
  const thumbnailUrl = data.thumbnail?.url;

  if (main) {
    const chunks = splitTextContent(main);
    chunks.forEach((chunk, index) => {
      if (index === 0 && thumbnailUrl) {
        children.push({ type: 'section', texts: [chunk], accessory: { type: 'thumbnail', url: thumbnailUrl } });
      } else {
        children.push({ type: 'text', content: chunk });
      }
    });
  } else if (thumbnailUrl) {
    children.push({ type: 'section', texts: ['\u200b'], accessory: { type: 'thumbnail', url: thumbnailUrl } });
  }

  const fieldBlocks = (data.fields || [])
    .filter((field) => !hiddenField(field?.name, field?.value))
    .map((field) => {
      const name = String(field.name ?? '');
      const value = String(field.value ?? '');
      return name ? `**${name}**\n${value}` : value;
    });
  if (fieldBlocks.length) {
    let current = '';
    const flush = () => {
      if (!current) return;
      for (const chunk of splitTextContent(current)) children.push({ type: 'text', content: chunk });
      current = '';
    };
    for (const block of fieldBlocks) {
      const candidate = current ? `${current}\n\n${block}` : block;
      if (candidate.length <= MAX_TEXT_LENGTH) {
        current = candidate;
      } else {
        flush();
        if (block.length <= MAX_TEXT_LENGTH) current = block;
        else {
          const chunks = splitTextContent(block);
          for (const chunk of chunks.slice(0, -1)) children.push({ type: 'text', content: chunk });
          current = chunks[chunks.length - 1];
        }
      }
    }
    flush();
  }

  const footerParts = [];
  if (data.footer?.text) footerParts.push(String(data.footer.text));
  if (data.timestamp) {
    const parsed = Date.parse(data.timestamp);
    footerParts.push(Number.isFinite(parsed)
      ? `<t:${Math.floor(parsed / 1000)}:f>`
      : String(data.timestamp));
  }
  if (footerParts.length) {
    const footer = `-# ${footerParts.join(' · ')}`;
    for (const chunk of splitTextContent(footer)) children.push({ type: 'text', content: chunk });
  }

  const imageUrl = data.image?.url;
  if (imageUrl) children.push({ type: 'media', items: [{ url: imageUrl }] });

  return children;
}

function toV2RowSpecs(components) {
  if (!components) return [];
  const list = Array.isArray(components) ? components : [components];
  if (!list.length) return [];
  const isRow = (item) => item && (item.type === 'row' || item instanceof ActionRowBuilder || Array.isArray(item.components));
  const rows = isRow(list[0]) ? list : [{ type: 'row', components: list }];
  return rows.map((row) => {
    if (row instanceof ActionRowBuilder) {
      return { type: 'row', components: row.components || [] };
    }
    if (row && Array.isArray(row.components)) {
      return { type: 'row', components: row.components };
    }
    return { type: 'row', components: [row] };
  });
}

export function isV2Message(message) {
  if (!message) return false;
  const v2 = MessageFlags?.IsComponentsV2 ?? 32768;
  const flags = message.flags;
  if (typeof flags === 'number' && (flags & v2) === v2) return true;
  if (typeof flags === 'string' && /^\d+$/.test(flags) && (Number(flags) & v2) === v2) return true;
  if (flags && typeof flags.has === 'function') {
    try { if (flags.has(v2)) return true; } catch { /* ignore */ }
  }
  if (flags && typeof flags === 'object') {
    const bits = flags.bitfield ?? flags.value ?? flags._bitfield;
    if (typeof bits === 'number' && (bits & v2) === v2) return true;
    if (typeof bits === 'string' && /^\d+$/.test(bits) && (Number(bits) & v2) === v2) return true;
  }
  const components = message.components || message.data?.components;
  if (Array.isArray(components)) {
    for (const component of components) {
      const json = typeof component?.toJSON === 'function' ? component.toJSON() : component;
      if (json?.type === 17) return true;
    }
  }
  return false;
}

export function toMessagePayload({ content, embed, embeds, components, container, v2, forceV2, forceLegacy } = {}) {
  // Components V2: a single container replaces content/embeds entirely and
  // the message must carry the IsComponentsV2 flag (32768).
  const v2Plain = container
    || (v2 && typeof v2 === 'object' ? v2 : null)
    || (Array.isArray(components) && components.length === 1 && isV2Container(components[0]) ? components[0] : null)
    || (Array.isArray(components) && components.some(isV2Container) ? components.find(isV2Container) : null);
  if (v2Plain) {
    return {
      components: [toV2ContainerBuilder(v2Plain)],
      flags: MessageFlags.IsComponentsV2,
    };
  }

  const list = embeds || (embed ? [embed] : []);
  const rowSpecs = toV2RowSpecs(components);
  const hasActionRows = rowSpecs.some((row) => Array.isArray(row.components) && row.components.length > 0);
  const preserveV2 = Boolean(forceV2 || v2 === true);
  if (preserveV2 || (!forceLegacy && list.length && hasActionRows)) {
    // Embeds with action rows are rendered as Components V2 containers so
    // the rows live inside the embed card rather than below it. Editing an
    // existing V2 message also requires a container because the flag cannot
    // be removed once set.
    const embedData = list.map((item) => toEmbedBuilder(item).toJSON());
    const accent = embedData.find((data) => data.color !== undefined && data.color !== null)?.color;
    const children = [];
    if (content !== undefined && content !== null && content !== '') {
      for (const chunk of splitTextContent(String(content))) children.push({ type: 'text', content: chunk });
    }
    embedData.forEach((data, index) => {
      if (index > 0) children.push({ type: 'separator' });
      children.push(...legacyEmbedChildren(data));
    });
    children.push(...rowSpecs);
    if (!children.length) children.push({ type: 'text', content: '\u200b' });
    return {
      components: [toV2ContainerBuilder({ type: 'container', accentColor: accent, children })],
      flags: MessageFlags.IsComponentsV2,
    };
  }

  if (list.length) {
    // Informational embeds without action rows stay classic embeds, and
    // callers can explicitly keep an embed classic even with action rows.
    const payload = { embeds: list.map((item) => toEmbedBuilder(item)) };
    if (content !== undefined && content !== null && content !== '') payload.content = String(content);
    const rows = toActionRows(components);
    if (rows.length) payload.components = rows;
    return payload;
  }

  const payload = {};
  if (content !== undefined && content !== null && content !== '') payload.content = String(content);
  const rows = toActionRows(components);
  if (rows.length) payload.components = rows;
  return payload;
}

function existingV2ContainerSpec(message) {
  const components = message?.components || message?.data?.components;
  if (!Array.isArray(components)) return null;
  for (const component of components) {
    const json = typeof component?.toJSON === 'function' ? component.toJSON() : component;
    if (!json || json.type !== 17) continue;
    const children = [];
    for (const raw of json.components || []) {
      const child = typeof raw?.toJSON === 'function' ? raw.toJSON() : raw;
      if (!child) continue;
      if (child.type === 10) {
        children.push({ type: 'text', content: String(child.content ?? '') });
      } else if (child.type === 14) {
        children.push({ type: 'separator', divider: child.divider !== false, spacing: child.spacing ?? 'small' });
      } else if (child.type === 9) {
        const texts = (child.components || [])
          .map((node) => (typeof node?.toJSON === 'function' ? node.toJSON() : node))
          .filter((node) => node && node.type === 10)
          .map((node) => String(node.content ?? ''));
        const acc = child.accessory
          ? (typeof child.accessory.toJSON === 'function' ? child.accessory.toJSON() : child.accessory)
          : null;
        let accessory;
        if (acc?.type === 11) {
          accessory = { type: 'thumbnail', url: acc.media?.url ?? '' };
        } else if (acc?.type === 2) {
          accessory = {
            type: 'button',
            customId: acc.custom_id,
            label: acc.label,
            style: acc.style,
            emoji: acc.emoji,
            disabled: Boolean(acc.disabled),
            url: acc.url,
          };
        }
        children.push({ type: 'section', texts, accessory });
      } else if (child.type === 12) {
        children.push({ type: 'media', items: child.items || [] });
      } else if (child.type === 1) {
        children.push({ type: 'row', components: child.components || [] });
      }
    }
    return { type: 'container', accentColor: json.accent_color, children };
  }
  return null;
}

export function toMessagePayloadForMessage(message, plain = {}) {
  if (isV2Message(message)) {
    if (typeof plain === 'string') return toMessagePayload({ content: plain, forceV2: true });
    if (plain && typeof plain === 'object') {
      if (plain.container || plain.v2 || isV2Message(plain)) return toMessagePayload(plain);
      // Updating only components on a V2 message must keep the existing
      // container text/media and swap just the action rows; rebuilding from
      // components alone would erase the card.
      const componentsOnly = plain.components !== undefined
        && plain.content === undefined
        && plain.embed === undefined
        && plain.embeds === undefined;
      if (componentsOnly) {
        const existing = existingV2ContainerSpec(message);
        if (existing) {
          const kept = existing.children.filter((child) => child.type !== 'row');
          const children = [...kept, ...toV2RowSpecs(plain.components)];
          if (!children.length) children.push({ type: 'text', content: '\u200b' });
          return {
            components: [toV2ContainerBuilder({
              type: 'container',
              accentColor: existing.accentColor,
              children,
            })],
            flags: MessageFlags.IsComponentsV2,
          };
        }
      }
      return toMessagePayload({ ...plain, forceV2: true });
    }
  }
  return toMessagePayload(plain);
}
