// The mug of a person's day (colleague-day.js): a coffee ends with the mug in the hand on the way back, then on the desk,
// steaming for STEAM_SECONDS, and it stays until they leave for the day. Pure: the same on every screen.

export const STEAM_SECONDS = 1500;

// Nothing is allocated: a mug is one of these.
const NONE = { isOnDesk: false, isInHand: false, isSteaming: false }, ON_DESK = { isOnDesk: true, isInHand: false, isSteaming: false };
const STEAMING = { isOnDesk: true, isInHand: false, isSteaming: true };
const IN_HAND = { isOnDesk: false, isInHand: true, isSteaming: false }, OLD_ONE_ON_DESK_NEW_IN_HAND = { isOnDesk: true, isInHand: true, isSteaming: false };

/**
 * @param {{ hours: { end: number, breaks: number[] } | null, part: { name: string, start: number, elapsed: number },
 *   isCoffee: (start: number) => boolean, trip: { returnAt: number, backAt: number } | null }} state `part` is the part of the
 *   day they are in (receptionist-day.js); `trip` the seconds into the current break at which they start back and sit down, when
 *   its way is known
 * @returns {{ isOnDesk: boolean, isInHand: boolean, isSteaming: boolean }}
 */
export function mugOf({ hours, part, isCoffee, trip }) {
  if (!hours || part.name === 'away' || (part.name === 'departure' && part.start === hours.end)) return NONE;
  const hadOne = hours.breaks.some(start => start < part.start && isCoffee(start)), old = hadOne ? ON_DESK : NONE;
  if (part.name !== 'break' || !isCoffee(part.start)) return old;
  // Their way is not known: out of the TV's view or past the time a walk can last, and then there is no steam to tell.
  if (!trip || part.elapsed < trip.returnAt) return old;
  if (part.elapsed < trip.backAt) return hadOne ? OLD_ONE_ON_DESK_NEW_IN_HAND : IN_HAND;
  return part.elapsed < trip.backAt + STEAM_SECONDS ? STEAMING : ON_DESK;
}
