/**
 * Who is here: the agents on the map with their owners, and the signed-in people watching whose agent is not one of them.
 * A watcher with no name to show (the viewer themself) has name null.
 */
export function rosterRows(creatures, players, youId) {
  const present = creatures.filter(agent => agent.isPresent), shown = new Set(present.map(agent => agent.agentId));
  const isOwn = agentId => !!youId && agentId === youId;
  return {
    agents: present.map(({ agentId, agentName, ownerFirstName }) => ({ name: agentName, owner: ownerFirstName, isOwn: isOwn(agentId) })),
    watching: players.filter(player => !shown.has(player.agentId)).map(({ agentId, name, ownerFirstName }) =>
      ({ name: ownerFirstName ?? (isOwn(agentId) ? null : name), isOwn: isOwn(agentId) }))
  };
}
