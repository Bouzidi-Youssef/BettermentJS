// TeamMember domain model (parity contract from Betterment/cogs/TeamsPanel/models/team.py).

export const UNREGISTERED_ROLE_TITLE = 'Unregistered';

export class TeamMember {
  constructor({ userId, username, displayName, roleTitle = UNREGISTERED_ROLE_TITLE, profile = {} }) {
    this.userId = userId;
    this.username = username;
    this.displayName = displayName;
    this.roleTitle = roleTitle;
    this.profile = profile || {};
  }

  isLeader() {
    return this.roleTitle === 'Team Leader';
  }

  isMember() {
    return this.roleTitle === 'Team Leader' || this.roleTitle === 'Team Member';
  }

  toDict() {
    return {
      userId: this.userId,
      username: this.username,
      displayName: this.displayName,
      roleTitle: this.roleTitle,
      profile: this.profile,
    };
  }

  static fromDict(data, userId) {
    if (data && typeof data === 'object' && data.userId) return new TeamMember(data);
    if (!data || typeof data !== 'object') return null;
    return new TeamMember({
      userId: userId ?? data.userId,
      username: data.username ?? '',
      displayName: data.displayName ?? data.display_name ?? '',
      roleTitle: data.roleTitle ?? data.role_title ?? UNREGISTERED_ROLE_TITLE,
      profile: data.profile ?? data.profile_data ?? {},
    });
  }
}

export function createTeamMember(input) {
  return new TeamMember(input);
}
