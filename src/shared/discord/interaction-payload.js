// Interaction reply payloads: use MessageFlags.Ephemeral instead of the
// deprecated `ephemeral: true` option (discord.js warns on the latter).

import { MessageFlags } from 'discord.js';

export const EPHEMERAL_FLAG = MessageFlags?.Ephemeral ?? 64;

export function withEphemeral(payload, ephemeralDefault = true) {
  const { ephemeral, flags, ...rest } = payload || {};
  const wantEphemeral = ephemeral !== undefined ? Boolean(ephemeral) : Boolean(ephemeralDefault);
  if (!wantEphemeral) {
    return flags !== undefined ? { ...rest, flags } : { ...rest };
  }
  let merged;
  if (flags === undefined) merged = EPHEMERAL_FLAG;
  else if (Array.isArray(flags)) merged = flags.includes(EPHEMERAL_FLAG) ? flags : [...flags, EPHEMERAL_FLAG];
  else merged = Number(flags) | EPHEMERAL_FLAG;
  return { ...rest, flags: merged };
}

export function ephemeralDeferOptions() {
  return { flags: EPHEMERAL_FLAG };
}
