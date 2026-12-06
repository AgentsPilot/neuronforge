/**
 * Open one chaser's place on the team (YourStaffCard) from anywhere on the page.
 *
 * An insight card whose fix is a chaser used to page the advisor carousel to
 * that chaser's own card. Those cards now live on the team card, so the
 * insight card raises this event instead and the team opens on the employee
 * who holds the chaser: its drawer if it is on, its "Can also do" offer if not.
 *
 * Its own module so the advisor can raise it without importing the team card.
 */
export const OPEN_DUTY_EVENT = 'business-os:open-duty';

export function openChaserOnTeam(chaserId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_DUTY_EVENT, { detail: { chaserId } }));
}

/**
 * Open one agent's drawer on the team, as `openChaserOnTeam` does for a
 * chaser. The advisor's "an agent has stopped" card raises it beside each
 * agent it names, so the owner lands on the agent itself and not on a count.
 */
export function openAgentOnTeam(agentId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_DUTY_EVENT, { detail: { agentId } }));
}
