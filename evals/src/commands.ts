/**
 * The programs a project's commands (docs/forge/commands.json) start, so the
 * runner can allow them for a phase that runs those commands (review).
 */

/**
 * Each part of a chain (`&&`, `||`, `;`, `|`) gives its first word, after any
 * `VAR=value` prefixes: `go mod download && go test ./...` gives `go`. A word
 * that is not a plain program name (a `$` expansion, a subshell) is left out.
 */
export function commandPrograms(commands: Record<string, unknown>): string[] {
  const out = new Set<string>()
  for (const v of Object.values(commands)) {
    if (typeof v !== 'string') continue
    for (const part of v.split(/&&|\|\||;|\|/)) {
      const prog = part.trim().split(/\s+/).find(w => !/^\w+=/.test(w))
      if (prog && /^[\w./-]+$/.test(prog)) out.add(prog)
    }
  }
  return [...out]
}
