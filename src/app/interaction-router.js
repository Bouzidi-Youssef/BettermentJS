// Single interaction router: slash commands by name, components/modals by
// reserved customId prefix (longest prefix wins). Unknown/stale interactions
// get an ephemeral "no longer available" notice.

import { withEphemeral } from '../shared/discord/interaction-payload.js';

function notify(interaction, rawPayload) {
  const payload = withEphemeral(rawPayload, rawPayload?.ephemeral ?? true);
  if (interaction.deferred || interaction.replied) {
    if (typeof interaction.followUp === 'function') return interaction.followUp(payload);
    if (interaction.followup && typeof interaction.followup.send === 'function') return interaction.followup.send(payload);
    return Promise.resolve();
  }
  if (typeof interaction.reply === 'function') return interaction.reply(payload);
  if (interaction.response && typeof interaction.response.sendMessage === 'function' && !(typeof interaction.response.isDone === 'function' && interaction.response.isDone())) {
    return interaction.response.sendMessage(payload);
  }
  if (typeof interaction.followUp === 'function') return interaction.followUp(payload);
  if (interaction.followup && typeof interaction.followup.send === 'function') return interaction.followup.send(payload);
  return Promise.resolve();
}

async function notifyUnavailable(interaction) {
  await notify(interaction, { content: 'This interaction is no longer available.', ephemeral: true });
}

async function notifyPermissionDenied(interaction) {
  await notify(interaction, { content: '❌ You need moderator privileges.', ephemeral: true });
}

async function notifyError(interaction) {
  await notify(interaction, { content: '❌ An error occurred. The incident has been logged.', ephemeral: true });
}

function classify(interaction) {
  // discord.js <=14.27: isChatInput(); >=14.28: isChatInputCommand(). Support both,
  // plus numeric InteractionType fallback (1=ApplicationCommand, 5=ModalSubmit).
  try {
    if (typeof interaction.isChatInputCommand === 'function' && interaction.isChatInputCommand()) return 'command';
    if (typeof interaction.isChatInput === 'function' && interaction.isChatInput()) return 'command';
  } catch { /* fall through to numeric checks */ }
  if (interaction.type === 1 && (interaction.commandType === 1 || interaction.commandType === undefined)) return 'command';
  try {
    if (typeof interaction.isModalSubmit === 'function' && interaction.isModalSubmit()) return 'modal';
  } catch { /* fall through */ }
  if (interaction.type === 5) return 'modal';
  if (interaction.custom_id !== undefined || interaction.customId !== undefined) return 'component';
  return null;
}

function commandName(interaction) {
  if (interaction.commandName) return interaction.commandName;
  if (Array.isArray(interaction.options) && interaction.options.length > 0 && interaction.options[0]) {
    return interaction.options[0].name;
  }
  if (interaction.command && interaction.command.name) return interaction.command.name;
  return null;
}

function customIdOf(interaction) {
  return interaction.custom_id ?? interaction.customId ?? null;
}

function modalCustomId(interaction) {
  if (typeof interaction.getModalSubmitData === 'function') {
    const data = interaction.getModalSubmitData();
    if (data) return data.custom_id ?? data.customId ?? null;
  }
  if (interaction.data) return interaction.data.custom_id ?? interaction.data.customId ?? null;
  return customIdOf(interaction);
}

function longestPrefixMatch(routes, value) {
  let best = null;
  for (const route of routes) {
    if (value && value.startsWith(route.prefix)) {
      if (!best || route.prefix.length > best.prefix.length) best = route;
    }
  }
  return best;
}

export function createInteractionRouter({ commands, components, modals, logger, onError } = {}) {
  const commandList = commands || [];
  const componentRoutes = (components || []).slice().sort((a, b) => b.prefix.length - a.prefix.length);
  const modalRoutes = (modals || []).slice().sort((a, b) => b.prefix.length - a.prefix.length);

  async function safeExecute(handler, interaction, args) {
    try {
      return await handler(interaction, args);
    } catch (error) {
      if (logger && typeof logger.error === 'function') {
        logger.error(`Interaction handler failed: ${error && error.stack ? error.stack : String(error)}`);
      }
      if (onError) {
        await onError(error, interaction);
      } else {
        await notifyError(interaction);
      }
      return null;
    }
  }

  async function handleCommand(interaction) {
    const name = commandName(interaction);
    const command = commandList.find((candidate) => candidate.name === name) || null;
    if (!command || typeof command.handle !== 'function') {
      await notifyUnavailable(interaction);
      return;
    }
    await safeExecute(command.handle, interaction, { command });
  }

  async function handleComponent(interaction) {
    const customId = customIdOf(interaction);
    const route = longestPrefixMatch(componentRoutes, customId);
    if (!route || typeof route.handle !== 'function') {
      await notifyUnavailable(interaction);
      return;
    }
    const args = { customId };
    if (route.params) Object.assign(args, route.params);
    await safeExecute(route.handle, interaction, args);
  }

  async function handleModal(interaction) {
    const customId = modalCustomId(interaction);
    const route = longestPrefixMatch(modalRoutes, customId);
    if (!route || typeof route.handle !== 'function') {
      await notifyUnavailable(interaction);
      return;
    }
    const data = typeof interaction.getModalSubmitData === 'function' ? interaction.getModalSubmitData() : {};
    const args = { data };
    if (route.params) Object.assign(args, route.params);
    await safeExecute(route.handle, interaction, args);
  }

  async function handle(interaction) {
    if (!interaction) return;
    const kind = classify(interaction);
    if (kind === 'command') return handleCommand(interaction);
    if (kind === 'component') return handleComponent(interaction);
    if (kind === 'modal') return handleModal(interaction);
    // Unknown interaction: respond if we can.
    await notifyUnavailable(interaction);
  }

  return { handle };
}
