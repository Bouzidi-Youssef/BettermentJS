// /wipe use case: delete every channel and category in a guild.
// The channel hosting the slash command is excluded from the bulk pass and
// returned so the caller can delete it last, after sending its summary.

function normalizeChannel(channel) {
  if (!channel || channel.id === null || channel.id === undefined) return null;
  return {
    id: String(channel.id),
    name: channel.name ?? String(channel.id),
    isCategory: Boolean(channel.isCategory),
  };
}

function toIdSet(values) {
  const out = new Set();
  for (const value of values || []) {
    if (value === null || value === undefined || String(value).trim() === '') continue;
    out.add(String(value));
  }
  return out;
}

export function planWipe(channels, { deferredChannelId = null, keepChannelIds = [] } = {}) {
  const deferredId = deferredChannelId === null || deferredChannelId === undefined
    ? null
    : String(deferredChannelId);
  const keepIds = toIdSet(keepChannelIds);
  const normalized = (channels || []).map(normalizeChannel).filter(Boolean);
  const deferredChannel = deferredId
    ? normalized.find((channel) => channel.id === deferredId) ?? null
    : null;

  const shouldDelete = (channel) => channel.id !== deferredId && !keepIds.has(channel.id);

  return {
    channels: normalized.filter((channel) => !channel.isCategory && shouldDelete(channel)),
    categories: normalized.filter((channel) => channel.isCategory && shouldDelete(channel)),
    deferredChannel,
    keptCount: normalized.filter((channel) => keepIds.has(channel.id)).length,
  };
}

function chunk(items, size) {
  const batches = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

export async function wipeServer({
  guildId,
  adapter,
  deferredChannelId = null,
  keepChannelIds = [],
  logger,
  concurrency = 4,
}) {
  if (!adapter) throw new Error('A Discord wipe adapter is required.');
  if (typeof adapter.listChannels !== 'function' || typeof adapter.deleteChannel !== 'function') {
    throw new Error('The wipe adapter must implement listChannels() and deleteChannel().');
  }

  const listed = await adapter.listChannels();
  const plan = planWipe(listed, { deferredChannelId, keepChannelIds });
  const report = {
    guildId: String(guildId),
    deleted: { channels: 0, categories: 0 },
    failed: [],
    deferredChannel: plan.deferredChannel,
    keptCount: plan.keptCount || 0,
  };

  // Channels are removed before categories; categories would not delete their
  // children anyway, but this keeps the pass deterministic.
  const ordered = [...plan.channels, ...plan.categories];
  for (const batch of chunk(ordered, Math.max(1, Number(concurrency) || 1))) {
    const results = await Promise.allSettled(batch.map((entry) => adapter.deleteChannel(entry.id)));
    results.forEach((result, index) => {
      const entry = batch[index];
      if (result.status === 'fulfilled') {
        if (entry.isCategory) report.deleted.categories += 1;
        else report.deleted.channels += 1;
        return;
      }
      const error = result.reason?.message || String(result.reason);
      report.failed.push({ id: entry.id, name: entry.name, isCategory: entry.isCategory, error });
      logger?.warn?.(`Wipe failed for '${entry.name}' (${entry.id}): ${error}`);
    });
  }

  logger?.info?.(
    `Server wipe for ${guildId}: channels=${report.deleted.channels} ` +
    `categories=${report.deleted.categories} failed=${report.failed.length}`,
  );
  return report;
}
