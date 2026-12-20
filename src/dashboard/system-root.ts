/**
 * The Windows folder that holds cmd.exe, explorer.exe, taskkill.exe and
 * powershell.exe. %SystemRoot% is used only when it is an absolute drive path
 * such as `C:\Windows`. Anything else falls back to `C:\Windows`:
 * - empty, blank or relative: the tool path would be searched from the
 *   current folder, where a planted file could win;
 * - UNC or device (`\\server\share`, `\\?\…`): the tool would run from another
 *   machine, and Windows would send the user's NTLM hash to reach it.
 *
 * launcher.mjs keeps its own copy of this rule (it may import nothing from the
 * rest of Forge); tests/system-root.test.ts checks that the two agree.
 */
export function systemRoot(env: Record<string, string | undefined> = process.env): string {
  const r = env.SystemRoot
  return typeof r === 'string' && /^[A-Za-z]:[\\/]/.test(r) ? r : 'C:\\Windows'
}
