// Test helpers for inspecting Components V2 payloads.

export function componentJson(component) {
  if (!component) return null;
  if (typeof component.toJSON === 'function') return component.toJSON();
  return component;
}

export function containerJson(payload) {
  const components = Array.isArray(payload?.components) ? payload.components : [];
  for (const component of components) {
    const json = componentJson(component);
    if (json && json.type === 17) return json;
  }
  return null;
}

export function childComponents(payload) {
  const container = containerJson(payload);
  if (container) return Array.isArray(container.components) ? container.components : [];
  const components = Array.isArray(payload?.components) ? payload.components : [];
  return components.map(componentJson);
}

export function collectTextNodes(node, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const child of node) collectTextNodes(child, out);
    return out;
  }
  node = componentJson(node);
  if (!node) return out;
  if (node.type === 10 && typeof node.content === 'string') out.push(node.content);
  if (Array.isArray(node.components)) {
    for (const child of node.components) collectTextNodes(child, out);
  }
  return out;
}

export function embedText(embed) {
  const data = typeof embed?.toJSON === 'function' ? embed.toJSON() : embed;
  if (!data) return '';
  const parts = [];
  if (data.author?.name) parts.push(`-# ${data.author.name}`);
  if (data.title) parts.push(`## ${data.title}`);
  if (data.description) parts.push(String(data.description));
  for (const field of data.fields || []) {
    const name = String(field?.name ?? '');
    const value = String(field?.value ?? '');
    parts.push(name ? `**${name}**\n${value}` : value);
  }
  const footer = [data.footer?.text, data.timestamp].filter(Boolean);
  if (footer.length) parts.push(`-# ${footer.join(' · ')}`);
  return parts.join('\n');
}

export function payloadText(payload) {
  if (!payload) return '';
  const componentText = collectTextNodes(payload.components || []).join('\n');
  if (componentText) return componentText;
  const legacyEmbeds = Array.isArray(payload.embeds) ? payload.embeds : [];
  if (legacyEmbeds.length) {
    const embedTexts = legacyEmbeds.map(embedText).filter(Boolean);
    const parts = [];
    if (payload.content) parts.push(String(payload.content));
    parts.push(...embedTexts);
    return parts.join('\n');
  }
  return payload.content ? String(payload.content) : '';
}

export function descendantComponents(payload) {
  const out = [];
  const walk = (node) => {
    const json = componentJson(node);
    if (!json) return;
    if (Array.isArray(json)) {
      for (const child of json) walk(child);
      return;
    }
    out.push(json);
    if (Array.isArray(json.components)) {
      for (const child of json.components) walk(child);
    }
  };
  walk(payload?.components || []);
  return out;
}

export function payloadButtons(payload) {
  return descendantComponents(payload).filter((component) => component.type === 2);
}

export function payloadSelects(payload) {
  return descendantComponents(payload).filter((component) => component.type === 3);
}
