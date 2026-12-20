// set_active uses the same start use case (rejects when already active).

import { startMarathon } from './start-marathon.js';

export async function setActiveMarathon({ guildId, deps }) {
  return startMarathon({ guildId, deps });
}
