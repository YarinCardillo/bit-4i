export const STALL_THRESHOLD_MS = 50;
export const SESSION_STALL_LIMIT = 10;
export const LEGACY_STALL_CAUSES = /** @type {const} */ (['compile', 'load', 'model', 'other']);
export const STALL_CAUSES = /** @type {const} */ ([...LEGACY_STALL_CAUSES, 'screen', 'canvas']);
