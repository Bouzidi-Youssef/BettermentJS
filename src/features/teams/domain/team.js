// Team domain model.

import { TeamMember } from './team-member.js';

export class Team {
  constructor({ teamId, teamNumber, channelName, members }) {
    this.teamId = teamId;
    this.teamNumber = teamNumber;
    this.channelName = channelName;
    this.members = members || {};
  }

  get leaders() {
    return Object.values(this.members || {}).filter((m) => m.isLeader());
  }

  hasLeader() {
    return this.leaders.length > 0;
  }

  getLeaderCount() {
    return this.leaders.length;
  }

  get size() {
    return Object.keys(this.members).length;
  }

  getLeaders() {
    return this.leaders;
  }

  isValid(config) {
    if (!this.channelName) return false;
    if (config) {
      if (!Number.isInteger(this.teamNumber) || this.teamNumber < 1 || this.teamNumber > config.maxTeams) return false;
      if (this.size > config.maxTeamSize) return false;
      if (this.getLeaderCount() > config.maxLeadersPerTeam) return false;
    }
    return true;
  }
}

export function createTeam(input) {
  return new Team(input);
}
