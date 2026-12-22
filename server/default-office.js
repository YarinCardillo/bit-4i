import { fileURLToPath } from 'node:url';

/** The office of the server, the development page, the scripts and the tests when BIT4I_OFFICE names none. */
export const DEFAULT_OFFICE = fileURLToPath(new URL('../offices/demo', import.meta.url));
