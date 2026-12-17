import { describe, it, expect } from 'vitest'
import { refusedCommands, resumePrompt } from '../evals/src/refusals.js'

describe('refusedCommands', () => {
  it('reads the session and the refused commands from a -p json transcript', () => {
    const t = JSON.stringify({
      type: 'result', session_id: 's-1',
      permission_denials: [
        { tool_name: 'Bash', tool_input: { command: 'cat a; ls ~/.claude' } },
        { tool_name: 'Write', tool_input: { file_path: '/etc/x' } },
      ],
    })
    expect(refusedCommands(t)).toEqual({ sessionId: 's-1', refused: ['cat a; ls ~/.claude', 'Write /etc/x'] })
  })

  it('finds the result message in a stream-style array', () => {
    const t = JSON.stringify([{ type: 'system' }, { type: 'result', session_id: 's-2', permission_denials: [] }])
    expect(refusedCommands(t)).toEqual({ sessionId: 's-2', refused: [] })
  })

  it('treats a broken or empty transcript as nothing refused', () => {
    expect(refusedCommands('')).toEqual({ sessionId: null, refused: [] })
    expect(refusedCommands('{"type":"result"')).toEqual({ sessionId: null, refused: [] })
    expect(refusedCommands('null')).toEqual({ sessionId: null, refused: [] })
  })
})

describe('resumePrompt', () => {
  it('lists the refusals, says the shell works, and names the allowed programs', () => {
    const p = resumePrompt(['docker run x', 'y'.repeat(400)], ['npm', 'docker'])
    expect(p).toMatch(/refused 2 commands/)
    expect(p).toMatch(/- `docker run x`/)
    expect(p).toMatch(/y{300}…`/)
    expect(p).toMatch(/The shell works/)
    expect(p).toMatch(/\(npm, docker\)/)
    expect(resumePrompt(['a'], [])).toMatch(/refused one command/)
  })
})
