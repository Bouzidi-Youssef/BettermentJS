// Single composition root.

import { DEFAULT_COLLECTIONS, TEAM_LIMITS, ROLE_NAMES } from '../config/constants.js';
import { createSettingsRepository } from '../shared/settings/settings-repository.js';
import { createRosterRepository } from '../shared/roster/roster-repository.js';
import { createTeamRepository } from '../features/teams/infrastructure/team-repository.js';
import { createEmbedRepository } from '../features/embed-builder/infrastructure/embed-repository.js';
import { createRemovalRepository } from '../features/roster/infrastructure/removal-repository.js';
import { createJoinRequestRepository } from '../features/roster/infrastructure/join-request-repository.js';
import { createTempVoiceRepository } from '../features/temp-voice/infrastructure/temp-voice-repository.js';
import { createTeamVoiceRepository } from '../features/temp-voice/infrastructure/team-voice-repository.js';
import { createPermissionService } from '../shared/permissions/permission-service.js';
import { createReactionListener } from '../features/profile-parsing/discord/reaction-listener.js';
import { createButtonRegistry } from '../features/embed-builder/infrastructure/button-registry.js';

export function createContainer({ env, db, logger }) {
  const collections = { ...DEFAULT_COLLECTIONS, ...(env?.mongo?.collections || {}) };
  const repositories = db
    ? {
        settings: createSettingsRepository({ db, collectionName: collections.settings }),
        roster: createRosterRepository({ db, collectionName: collections.unregistered_members }),
        teams: createTeamRepository({ db, collectionName: collections.teams }),
        embeds: createEmbedRepository({ db, collectionName: collections.embeds }),
        removals: createRemovalRepository({ db, collectionName: collections.removal_requests }),
        joinRequests: createJoinRequestRepository({ db, collectionName: collections.join_requests }),
        tempVoice: createTempVoiceRepository({ db, collectionName: collections.temp_voice_channels }),
        teamVoice: createTeamVoiceRepository({ db, collectionName: collections.team_voice_channels }),
      }
    : {};

  const services = {
    permissions: createPermissionService({ moderatorRoleNames: env?.runtime?.moderatorRoles || env?.discord?.moderatorRoleNames || [] }),
  };
  if (db) {
    services.reactionListener = createReactionListener({ container: { env, repositories, services, logger } });
    services.embedButtonRegistry = createButtonRegistry({ embedRepository: repositories.embeds });
  }

  return {
    env,
    db,
    logger,
    collections,
    limits: {
      ...TEAM_LIMITS,
      maxTeamSize: env?.team?.maxTeamSize ?? TEAM_LIMITS.maxTeamSize,
      maxLeadersPerTeam: env?.team?.maxLeadersPerTeam ?? TEAM_LIMITS.maxLeadersPerTeam,
    },
    roleNames: { ...ROLE_NAMES },
    repositories,
    adapters: {},
    services,
    useCases: {},
  };
}
