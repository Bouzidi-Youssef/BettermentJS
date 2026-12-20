import * as teams from '../features/teams/index.js';
import * as roster from '../features/roster/index.js';
import * as marathon from '../features/marathon/index.js';
import * as settings from '../features/settings/index.js';
import * as embedBuilder from '../features/embed-builder/index.js';
import * as matching from '../features/matching/index.js';
import * as profileParsing from '../features/profile-parsing/index.js';
import * as setup from '../features/setup/index.js';
import * as tempVoice from '../features/temp-voice/index.js';
import { COMMAND_DEFINITIONS } from './commands.js';
import { createCommandHandlers } from './command-handlers.js';
import { createRosterHandlers } from '../features/roster/discord/components.js';
import { createRegistrationHandlers } from '../features/roster/discord/registration-components.js';
import { createGuildHallHandlers } from '../features/roster/discord/guild-hall-components.js';
import { createMarathonHandlers } from '../features/marathon/discord/components.js';
import { createTeamsHandlers } from '../features/teams/discord/components.js';
import { createSettingsComponentHandler } from '../features/settings/discord/components.js';
import { createEmbedBuilderHandlers } from '../features/embed-builder/discord/components.js';
import { createTempVoiceHandlers } from '../features/temp-voice/discord/components.js';
import { reply as replyInteraction } from './interaction-helpers.js';

export function createFeatures(container) {
  const handlers = createCommandHandlers(container);
  const commands = COMMAND_DEFINITIONS.map((def) => ({
    ...def,
    handle: handlers[def.name] || (async (interaction) => {
      await replyInteraction(interaction, 'This interaction is no longer available.');
    }),
  }));

  const teamsHandlers = createTeamsHandlers(container);
  const rosterHandlers = createRosterHandlers(container);
  const registrationHandlers = createRegistrationHandlers(container);
  const guildHallHandlers = createGuildHallHandlers(container);
  const marathonHandlers = createMarathonHandlers(container);
  const embedHandlers = createEmbedBuilderHandlers(container);
  const tempVoiceHandlers = createTempVoiceHandlers(container);
  const components = [
    { prefix: 'teams:', handle: teamsHandlers.handleComponent },
    { prefix: 'roster:', handle: rosterHandlers.handleComponent },
    { prefix: 'registration:', handle: registrationHandlers.handleComponent },
    { prefix: 'guildhall:', handle: guildHallHandlers.handleComponent },
    { prefix: 'marathon:', handle: marathonHandlers.handleComponent },
    { prefix: 'settings:', handle: createSettingsComponentHandler(container) },
    { prefix: 'embed-builder:', handle: embedHandlers.handleComponent },
    { prefix: 'voice:', handle: tempVoiceHandlers.handleComponent },
    // Fallback for user-defined embed button customIds (empty prefix, longest-prefix wins).
    { prefix: '', handle: embedHandlers.handleFallback },
  ];

  return {
    commands,
    components,
    modals: [{ prefix: 'teams:', handle: teamsHandlers.handleModal }, { prefix: 'roster:', handle: rosterHandlers.handleModal }, { prefix: 'embed-builder:', handle: embedHandlers.handleModal }, { prefix: 'marathon:', handle: marathonHandlers.handleModal }, { prefix: 'voice:', handle: tempVoiceHandlers.handleModal }],
    events: [],
    features: [teams, roster, marathon, settings, embedBuilder, matching, profileParsing, setup, tempVoice],
  };
}