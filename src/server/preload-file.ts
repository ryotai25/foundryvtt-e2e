import { extname } from "node:path";

/** The preload script, as TypeScript in this repository and as JavaScript once built. */
export const PRELOAD_FILE = new URL(`./preload${extname(import.meta.url)}`, import.meta.url);
