import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Class names joined, the later Tailwind utility winning. */
export const cn = (...inputs) => twMerge(clsx(inputs));
