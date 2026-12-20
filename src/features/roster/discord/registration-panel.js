// Registration panel builders (pure data). Placed in the registration
// channel by /setup — the first hall a newcomer sees. The choice buttons
// are UI stubs for now; their behavior lands in a later slice.

import { CUSTOM_EMOJIS } from '../../../shared/discord/emojis.js';
import { TEAM_MANAGER_COLOR, boxedGuildMessage } from './panel.js';
import { ROSTER_COPY } from './copy.js';

export function buildRegistrationPanelEmbed({ maxTeamSize = 12, maxLeadersPerTeam = 2 } = {}) {
  const lines = typeof ROSTER_COPY.registration.lines === 'function'
    ? ROSTER_COPY.registration.lines({ maxTeamSize, maxLeadersPerTeam })
    : ROSTER_COPY.registration.lines;
  return {
    description: '```\n' + lines.join('\n') + '\n```',
    color: TEAM_MANAGER_COLOR,
  };
}

export function buildRegistrationPanelComponents() {
  return [
    { type: 'row', components: [
      { type: 'button', customId: 'registration:panel:register', label: ROSTER_COPY.registration.registerLabel, style: 'success', emoji: CUSTOM_EMOJIS.scrolltext },
      { type: 'button', customId: 'registration:panel:leave', label: ROSTER_COPY.registration.fleeLabel, style: 'danger', emoji: CUSTOM_EMOJIS.personrunning },
    ] },
  ];
}

export function buildLeaveConfirmEmbed() {
  return boxedGuildMessage(ROSTER_COPY.registration.leaveConfirm);
}

export function buildFledEmbed() {
  return boxedGuildMessage(ROSTER_COPY.registration.fled);
}

export function buildLeaveConfirmComponents() {
  return [
    { type: 'row', components: [
      { type: 'button', customId: 'registration:panel:leave_confirm', label: ROSTER_COPY.registration.leaveConfirmYes, style: 'danger', emoji: CUSTOM_EMOJIS.personrunning },
      { type: 'button', customId: 'registration:panel:leave_cancel', label: ROSTER_COPY.registration.leaveConfirmNo, style: 'secondary' },
    ] },
  ];
}

export function buildChoosePathEmbed() {
  return {
    description: '```\n' + ROSTER_COPY.registration.choosePathLines.join('\n') + '\n```',
    color: TEAM_MANAGER_COLOR,
  };
}

export function buildChoosePathComponents() {
  return [
    { type: 'row', components: [
      { type: 'button', customId: 'registration:panel:become_leader', label: ROSTER_COPY.registration.becomeLeaderLabel, style: 'success', emoji: CUSTOM_EMOJIS.crown },
      { type: 'button', customId: 'registration:panel:become_member', label: ROSTER_COPY.registration.becomeMemberLabel, style: 'secondary', emoji: CUSTOM_EMOJIS.swords },
    ] },
  ];
}

export function buildLeaderChosenEmbed() {
  return boxedGuildMessage(ROSTER_COPY.registration.leaderChosen);
}

export function buildMemberChosenEmbed() {
  return boxedGuildMessage(ROSTER_COPY.registration.memberChosen);
}

export function buildAlreadyRegisteredEmbed({ team, asLeader = false } = {}) {
  return boxedGuildMessage(asLeader
    ? ROSTER_COPY.registration.alreadyRegisteredLeader({ team })
    : ROSTER_COPY.registration.alreadyRegisteredMember({ team }));
}
