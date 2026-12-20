// Get marathon status use case.

export async function getMarathonStatus({ guildId, settingsRepository }) {
  const state = await settingsRepository.getMarathon(guildId);
  return state.active ? 'active' : 'inactive';
}
