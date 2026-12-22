// An on-screen keyboard covers the bottom of the page: when it would hide the block's button, the block rises above it.
// Measured on the visual viewport alone: innerHeight against it comes out wrong in Safari with its accessory bar.
// The block moves by a transform, never by scrolling the page: a scroll fights the one Safari makes on focus, and the page
// jumps up and back.

/** Smaller losses of height are the browser's own bars, not a keyboard. */
const KEYBOARD_MIN = 150;
/** Between the button and the keyboard, and between the top of the visible page and the field's label. */
const CLEARANCE = 12;

export function rideKeyboard() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  let width = viewport.width;
  let fullHeight = Math.max(viewport.height, innerHeight);
  // Set when the field lets go: the keyboard is closing, though iOS reports the new viewport only after it has closed.
  let isDismissed = false;
  let lift = 0;

  function setLift(by) {
    lift = by;
    root.style.setProperty('--form-lift', `${-by}px`);
  }
  /** Lifts the block so its button clears the keyboard; a block taller than the space keeps the field's label in view. */
  function reveal() {
    if (viewport.width !== width) { width = viewport.width; fullHeight = viewport.height; }
    fullHeight = Math.max(fullHeight, viewport.height);
    const isOpen = !isDismissed && viewport.scale === 1 && fullHeight - viewport.height > KEYBOARD_MIN;
    const field = /** @type {HTMLInputElement | null} */ (document.activeElement);
    const block = field?.closest?.('.login-block');
    if (!isOpen || !field.matches('.login-input') || !block) { if (lift) setLift(0); return; }
    // Measured where they stand unlifted.
    const bottom = block.getBoundingClientRect().bottom + lift;
    const overlap = bottom + CLEARANCE - (viewport.offsetTop + viewport.height);
    const room = field.labels[0].getBoundingClientRect().top + lift - viewport.offsetTop - CLEARANCE;
    setLift(Math.max(0, Math.min(overlap, room)));
  }
  /** The block returns in step with the keyboard, not when iOS reports it gone. */
  function dismiss(event) {
    if (event.relatedTarget?.matches?.('.login-input') || !event.target.matches?.('.login-input')) return;
    isDismissed = true;
    setLift(0);
  }
  addEventListener('focusout', dismiss);
  addEventListener('focusin', () => { isDismissed = false; }, true);
  viewport.addEventListener('resize', reveal);
  viewport.addEventListener('scroll', reveal);
  addEventListener('focusin', reveal);
  reveal();
}
