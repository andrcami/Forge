/**
 * Refused commands in a phase, and the prompt that resumes it. A refusal has made
 * phases conclude they had no shell at all and skip the harness, so the runner
 * resumes a phase that ended with refusals once (see runPhase in run.ts).
 */

/** The session and the refused commands that a `-p --output-format json` transcript records. */
export function refusedCommands(transcript: string): { sessionId: string | null; refused: string[] } {
  let r: { session_id?: string; permission_denials?: Array<{ tool_name?: string; tool_input?: { command?: string; file_path?: string } }> }
  try {
    const parsed = JSON.parse(transcript)
    r = Array.isArray(parsed) ? parsed.find((m: { type?: string }) => m.type === 'result') ?? {} : parsed ?? {}
  } catch { return { sessionId: null, refused: [] } }
  const refused = (r.permission_denials ?? []).map(d =>
    d.tool_input?.command ?? `${d.tool_name ?? 'tool'} ${d.tool_input?.file_path ?? ''}`.trim())
  return { sessionId: r.session_id ?? null, refused }
}

/** What the resumed session is told: the shell works, and how to write commands this run approves. */
export function resumePrompt(refused: string[], programs: string[]): string {
  const shown = refused.map(c => `- \`${c.length > 300 ? `${c.slice(0, 300)}…` : c}\``)
  return `FORGE EVAL: this run's permissions refused ${refused.length === 1 ? 'one command' : `${refused.length} commands`} in this phase:

${shown.join('\n')}

The shell works. A refusal is for that one command, not for Bash. If a step of the phase did not run, or ran only in part, because of a refusal, do it now: run each command it needs so that every part starts with an allowed program (${programs.join(', ')}), inside the workspace, without \`$\` expansions, subshells, or redirects to files. Then finish the phase as the skill describes and end with its summary. If nothing was left undone, say so in one line and stop.`
}
