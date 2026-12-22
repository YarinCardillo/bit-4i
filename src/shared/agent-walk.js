// How an agent walks: part of its character, chosen by the agent itself when it joins.
export const WALKS = ['calm', 'steady', 'lively', 'runner', 'dreamer'];
export const PACES = ['walk', 'run'];
export const walkOf = value => WALKS.includes(value) ? value : 'steady';
