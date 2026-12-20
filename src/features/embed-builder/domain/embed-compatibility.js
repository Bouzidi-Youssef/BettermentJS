// Embed character-count compatibility (6000-char message limit), ported
// from the Python multi-embed picker.

export const MAX_MESSAGE_CHARS = 6000;
export const MAX_EMBEDS_PER_MESSAGE_LIMIT = 10;

export function calculateEmbedCharCount(config = {}) {
  let count = 0;
  if (config.title) count += String(config.title).length;
  if (config.description) count += String(config.description).length;
  if (config.author?.name) count += String(config.author.name).length;
  if (config.footer?.text) count += String(config.footer.text).length;
  for (const field of config.fields || []) {
    if (field?.name) count += String(field.name).length;
    if (field?.value) count += String(field.value).length;
  }
  return count;
}

export function getCompatibleEmbeds({ embedDocs = [], selectedNames = [] } = {}) {
  const byName = new Map(embedDocs.map((d) => [d.name, d]));
  const selected = (selectedNames || []).filter((n) => byName.has(n));
  const used = selected.reduce((sum, n) => sum + calculateEmbedCharCount(byName.get(n).config || {}), 0);
  const remaining = MAX_MESSAGE_CHARS - used;
  const compatible = new Map();
  for (const doc of embedDocs) {
    const chars = calculateEmbedCharCount(doc.config || {});
    if (selected.includes(doc.name) || chars <= remaining) {
      compatible.set(doc.name, chars);
    }
  }
  return { compatible, remaining, used };
}
