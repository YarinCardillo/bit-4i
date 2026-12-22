import { defaultModel, isModel } from '../src/shared/agent-look.js';

class InvalidModelError extends Error {
  code = 'invalid';
}

const chosen = (draft, agentId) => Object.hasOwn(draft.models ?? {}, agentId) && isModel(draft.models[agentId]) ? draft.models[agentId] : null;

/** Keep the family and species a player picked for their agent. The map is created on the first choice. */
export function chooseModel(draft, agentId, choice) {
  if (!isModel(choice)) throw new InvalidModelError('Choose a known family and species');
  const model = { family: choice.family, species: choice.species };
  draft.models ??= {};
  draft.models[agentId] = model;
  return { ...model };
}

/** The chosen model, or the one the agent's id gives when nothing was chosen. */
export function modelOf(draft, agentId) {
  const { family, species } = chosen(draft, agentId) ?? defaultModel(agentId);
  return { family, species };
}

export const hasChosenModel = (draft, agentId) => chosen(draft, agentId) !== null;
