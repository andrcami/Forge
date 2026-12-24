/** The version of this Forge, as package.json, its lockfile and plugin.json carry it (D6). */
import { readFileSync } from 'node:fs'

export const FORGE_VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
