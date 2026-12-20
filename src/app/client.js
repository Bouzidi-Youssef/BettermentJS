// discord.js client factory and client event registration.
// No feature loading happens here; the router is wired in index.js.

import { ActivityType, Client, Events, GatewayIntentBits } from 'discord.js';
import { createGuildMemberAddHandler } from '../features/roster/discord/member-added.js';
import { createGuildMemberRemoveHandler } from '../features/roster/discord/member-removed.js';
import { createTempVoiceStateHandler } from '../features/temp-voice/discord/voice-state.js';
import { runMarathonAutoEndCheck, runMarathonAutoStartCheck } from '../features/marathon/discord/components.js';

export function createClient() {
  return new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.MessageContent,
    ],
  });
}

export function registerClientEvents(client, { router, logger, container }) {
  async function refreshBotPresence() {
    if (!client.user) return;
    try {
      const teamsRepo = container?.repositories?.teams;
      const count = teamsRepo && typeof teamsRepo.countAll === 'function'
        ? await teamsRepo.countAll()
        : 0;
      const name = `${count} Team${count === 1 ? '' : 's'}`;
      client.user.setPresence({ activities: [{ name, type: ActivityType.Listening }] });
    } catch (error) {
      if (logger && typeof logger.warn === 'function') {
        logger.warn(`Failed to refresh bot presence: ${error?.message || error}`);
      }
    }
  }

  // Expose for other parts of the app (e.g. after team creation).
  client.refreshBotPresence = refreshBotPresence;
  if (container?.services) {
    container.services.refreshBotPresence = refreshBotPresence;
  }

  client.on('interactionCreate', (interaction) => {
    Promise.resolve(router.handle(interaction)).catch((error) => {
      if (logger && typeof logger.error === 'function') {
        logger.error(`Router crashed on interaction: ${error && error.stack ? error.stack : String(error)}`);
      }
    });
  });

  const onMemberAdd = createGuildMemberAddHandler({ logger, rosterRepository: container?.repositories?.roster ?? null });
  client.on('guildMemberAdd', (member) => {
    Promise.resolve(onMemberAdd(member)).catch((error) => {
      if (logger && typeof logger.error === 'function') {
        logger.error(`Guild member handler crashed: ${error && error.stack ? error.stack : String(error)}`);
      }
    });
  });

  const onMemberRemove = createGuildMemberRemoveHandler({
    logger,
    container,
    client,
    teamRepository: container?.repositories?.teams ?? null,
    rosterRepository: container?.repositories?.roster ?? null,
  });
  client.on('guildMemberRemove', (member) => {
    Promise.resolve(onMemberRemove(member)).catch((error) => {
      if (logger && typeof logger.error === 'function') {
        logger.error(`Guild member remove handler crashed: ${error && error.stack ? error.stack : String(error)}`);
      }
    });
  });

  const onVoiceStateUpdate = createTempVoiceStateHandler({
    logger,
    tempVoiceRepository: container?.repositories?.tempVoice ?? null,
    teamVoiceRepository: container?.repositories?.teamVoice ?? null,
    teamsRepository: container?.repositories?.teams ?? null,
    settingsRepository: container?.repositories?.settings ?? null,
  });
  client.on('voiceStateUpdate', (oldState, newState) => {
    Promise.resolve(onVoiceStateUpdate(oldState, newState)).catch((error) => {
      if (logger && typeof logger.error === 'function') {
        logger.error(`Temp voice state handler crashed: ${error && error.stack ? error.stack : String(error)}`);
      }
    });
  });

  client.on(Events.ClientReady, () => {
    const count = client.guilds ? client.guilds.cache.size : 0;
    if (logger && typeof logger.info === 'function') {
      logger.info(`Logged in as ${client.user && client.user.tag ? client.user.tag : 'bot'}.`);
      logger.info(`${count} server(s).`);
    }
    void refreshBotPresence();
    // Marathon auto-start/auto-end: check on startup and hourly thereafter
    // (end first, then start, so a just-started marathon is not ended in
    // the same tick even if its scheduled window elapsed).
    if (!client.__marathonAutoEndTimer) {
      const tick = () => {
        for (const guild of client.guilds?.cache?.values?.() || []) {
          (async () => {
            await runMarathonAutoEndCheck({ container, guild, guildId: String(guild.id) });
            await runMarathonAutoStartCheck({ container, guild, guildId: String(guild.id) });
          })().catch((error) => logger?.warn?.(`Marathon schedule check failed for guild ${guild.id}: ${error?.message || error}`));
        }
      };
      tick();
      client.__marathonAutoEndTimer = setInterval(tick, 60 * 60 * 1000);
      client.__marathonAutoEndTimer.unref?.();
    }
  });

  if (container?.services?.reactionListener && typeof container.services.reactionListener.handleReactionAdd === 'function') {
    client.on('messageReactionAdd', (reaction, user) => {
      Promise.resolve(container.services.reactionListener.handleReactionAdd(reaction, user)).catch((error) => {
        if (logger && typeof logger.error === 'function') {
          logger.error(`Reaction listener crashed: ${error && error.stack ? error.stack : String(error)}`);
        }
      });
    });
  }

  client.on('guildCreate', (guild) => {
    if (logger && typeof logger.info === 'function') {
      logger.info(`Guild created: ${guild.name} (${guild.id}).`);
    }
    void refreshBotPresence();
  });

  client.on('guildDelete', (guild) => {
    if (logger && typeof logger.info === 'function') {
      logger.info(`Guild removed: ${guild ? guild.name : guild}.`);
    }
  });

  client.on('error', (error) => {
    if (logger && typeof logger.error === 'function') {
      logger.error(`Client error: ${error && error.stack ? error.stack : String(error)}`);
    }
  });

  client.on('warn', (message) => {
    if (logger && typeof logger.warn === 'function') {
      logger.warn(message);
    }
  });
}
