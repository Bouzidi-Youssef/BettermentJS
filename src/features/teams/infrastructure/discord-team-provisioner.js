// Test/dummy provisioner used until the real Discord-backed provisioner is
// wired in the wiring slice.

export function createRecordingProvisioner() {
  const calls = { roles: [], channels: [], roleAssignments: [] };
  return {
    calls,
    async ensureTeamRole({ name }) {
      calls.roles.push(name);
      return { id: `role-${name}`, name };
    },
    async ensurePrivateTeamChannel({ channelName }) {
      calls.channels.push(channelName);
      return { id: `channel-${channelName}`, name: channelName };
    },
    async assignMemberRole({ userId, roleName }) {
      calls.roleAssignments.push({ userId, roleName: roleName ?? null });
    },
    async stripMemberRoles({ userIds, roleNames }) { calls.roleAssignments.push({ strip: userIds, roleNames: roleNames ?? null }); },
    async deleteChannel({ channelName }) { return { id: `channel-${channelName}`, name: channelName }; },
    async deleteRole({ roleName }) { return { id: `role-${roleName}`, name: roleName }; },
    async renameChannel({ newName }) { return { name: newName }; },
  };
}
