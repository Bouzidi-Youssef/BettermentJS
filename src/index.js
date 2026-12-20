// Entry point: env -> logger -> Mongo -> container -> features -> client -> login.
// Slash commands are synced on startup; no feature loading.

import 'dotenv/config';
import { Events } from 'discord.js';
import { loadEnv } from './config/env.js';
import { createLogger } from './shared/logger.js';
import { connectMongo } from './shared/mongo/connection.js';
import { createContainer } from './app/container.js';
import { createFeatures } from './app/features.js';
import { createClient, registerClientEvents } from './app/client.js';
import { createInteractionRouter } from './app/interaction-router.js';
import { COMMAND_DEFINITIONS } from './app/commands.js';
import { collectCommandData, syncCommands } from './app/command-registry.js';
import { ensureIndexes } from './infrastructure/mongo/indexes.js';

export async function main() {
  const env = loadEnv();
  const logger = createLogger('bot', { level: env.runtime.logLevel });

  process.on('unhandledRejection', (reason) => {
    logger.error(`Unhandled rejection: ${reason?.stack || reason}`);
  });
  process.on('uncaughtException', (error) => {
    logger.error(`Uncaught exception: ${error?.stack || error}`);
  });

  logger.info('Env loaded. Starting bot...');

  const mongo = await connectMongo({
    uri: env.mongo.uri,
    dbName: env.mongo.dbName,
    logger,
  });

  logger.info('Creating container...');
  const container = createContainer({ env, db: mongo.db, logger });

  logger.info('Ensuring Mongo indexes...');
  try {
    await ensureIndexes(mongo.db, container.collections);
    logger.info('Mongo indexes ready.');
  } catch (err) {
    logger.warn(`Index creation skipped: ${err?.message || err}`);
  }

  logger.info('Creating features...');
  const features = createFeatures(container);
  logger.info('Features ready.');

  // Feature slices register command/component/modal factories here.
  // NOTE: the router needs the handler-bearing command objects, NOT the
  // collectCommandData() sync payload (plain JSON without `handle`).
  const router = createInteractionRouter({
    commands: features.commands,
    components: features.components,
    modals: features.modals,
    logger,
    onError: (error) => {
      logger.error(`Router error: ${error && error.stack ? error.stack : String(error)}`);
    },
  });

  const client = createClient();
  registerClientEvents(client, { router, logger, container });

  let shutdownStarted = false;
  const shutdown = async () => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    try {
      await client.destroy();
    } catch {
      // ignore destroy errors
    }
    try {
      await mongo.close();
    } catch {
      // ignore close errors
    }
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  const token = env.discord.token;
  logger.info(`Logging in to Discord... (token length=${token ? token.length : 0})`);

  // Diagnostic: verify HTTPS reachability + token validity before gateway login.
  try {
    const gw = await fetch('https://discord.com/api/v10/gateway');
    logger.info(`Discord API gateway endpoint reachable: HTTP ${gw.status}`);
  } catch (err) {
    logger.error(`Discord API reachability check failed: ${err?.message || err}`);
  }
  try {
    const meRes = await fetch('https://discord.com/api/v10/users/@me', {
      headers: { Authorization: `Bot ${token}` },
    });
    logger.info(`Discord token check (/users/@me): HTTP ${meRes.status}`);
    if (!meRes.ok) {
      const body = await meRes.text().catch(() => '');
      logger.error(`Discord token check failed: HTTP ${meRes.status} ${body.slice(0, 300)}`);
    }
  } catch (err) {
    logger.error(`Discord token check failed: ${err?.message || err}`);
  }

  const loginTimeoutMs = 30_000;
  const loginResult = await Promise.race([
    client.login(token).then(() => ({ ok: true })),
    new Promise((resolve) => setTimeout(() => resolve({ ok: false, timeout: true }), loginTimeoutMs)),
  ]);
  if (!loginResult.ok) {
    throw new Error(`Discord login timed out after ${loginTimeoutMs}ms. Check DISCORD_TOKEN and that this host can reach Discord gateway (wss/443).`);
  }
  logger.info('Discord login call resolved. Waiting for ready...');

  // Wait for one ready cycle before resolving startup.
  await Promise.race([
    new Promise((resolve) => {
      if (client.isReady()) return resolve();
      client.once(Events.ClientReady, resolve);
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for Discord ClientReady after 30s. Check privileged intents (MESSAGE CONTENT, SERVER MEMBERS) in the Discord Developer Portal and network access.')), 30_000)),
  ]);
  logger.info('Discord client ready.');

  // Register the current slash-command definitions on every startup so local
  // and hosted runs always expose the same commands. Global sync is used here;
  // the standalone script remains available for guild-scoped manual syncs.
  try {
    logger.info('Syncing slash commands...');
    const commandData = collectCommandData(COMMAND_DEFINITIONS);
    await syncCommands(client, commandData, { logger });
    logger.info('Slash command sync finished.');
  } catch (err) {
    logger.error(`Command sync failed: ${err?.stack || err}`);
  }

  // Best-effort panel refresh on startup.
  try {
    logger.info('Refreshing panels on startup...');
    const { refreshPanelsOnStartup } = await import('./app/panel-refresh.js');
    const { createPanelBuilders } = await import('./app/panel-builders.js');
    const { createDiscordMessagePort } = await import('./shared/discord/message-port.js');
    const guildIds = client.guilds?.cache ? [...client.guilds.cache.keys()].map(String) : [];
    const messagePort = createDiscordMessagePort({ client });
    await refreshPanelsOnStartup({
      guildIds,
      settingsRepository: container.repositories.settings,
      messagePort,
      panelBuilders: createPanelBuilders(container),
      logger,
    });
    logger.info('Panel refresh complete.');
  } catch (err) {
    logger?.warn?.(`Startup panel refresh failed: ${err?.message || err}`);
  }

  try {
    const registry = container.services?.embedButtonRegistry;
    if (registry) {
      const guildIds = client.guilds?.cache ? [...client.guilds.cache.keys()].map(String) : [];
      logger.info(`Loading embed button registry for ${guildIds.length} guild(s)...`);
      for (const guildId of guildIds) {
        await registry.loadGuild(guildId).catch((err) => logger?.warn?.(`Embed button registry load failed for ${guildId}: ${err?.message || err}`));
      }
      logger.info('Embed button registry loaded.');
    }
  } catch (err) {
    logger?.warn?.(`Embed button registry startup failed: ${err?.message || err}`);
  }

  logger.info('Startup complete. Bot is running.');
}

import { pathToFileURL } from 'node:url';

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`Fatal startup error: ${error && error.stack ? error.stack : String(error)}`);
    process.exit(1);
  });
}
