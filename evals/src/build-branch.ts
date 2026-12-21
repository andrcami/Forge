import { execFileSync } from 'node:child_process'
import { access, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type { AdoptExpectation, HarvestExpectation, ReviewExpectation } from './check.js'

const present = (p: string) => access(p).then(() => true, () => false)

/**
 * Builds a branch sample's repo from `<projects>/<name>`: seed/ committed on main
 * (a `seedFrom` sample's seed/ first, the sample's own seed/ laid over it), the
 * sample's own lib/ in place of the seed's library, then, when the sample names
 * a branch, branch/ laid over it and committed on that branch. With no branch
 * the workspace is the seed's initial commit on main. `harness.commonDir` files
 * land in `<git-common-dir>/` after the commits. Snapshots the files the sample
 * expects to stay unchanged, and keeps docs/eval out of git so a harvest sees
 * only the branch's own work.
 */
export async function buildBranch(
  workspace: string, name: string, exp: HarvestExpectation | ReviewExpectation | AdoptExpectation, projects: string,
): Promise<void> {
  const git = (...a: string[]) => execFileSync('git',
    ['-c', 'user.name=Forge Eval', '-c', 'user.email=eval@forge.invalid', '-c', 'commit.gpgsign=false', ...a],
    { cwd: workspace, stdio: 'ignore' })
  const seedFrom = exp.harness?.seedFrom
  const ownSeed = join(projects, name, 'seed')
  if (seedFrom) await cp(join(projects, seedFrom, 'seed'), workspace, { recursive: true })
  if (!seedFrom || await present(ownSeed)) await cp(ownSeed, workspace, { recursive: true })
  const ownLib = join(projects, name, 'lib')
  if (await present(ownLib)) {
    await rm(join(workspace, 'lib'), { recursive: true, force: true })
    await cp(ownLib, join(workspace, 'lib'), { recursive: true })
  }
  git('init', '-q', '--initial-branch=main')
  await mkdir(join(workspace, 'docs', 'eval'), { recursive: true })
  await writeFile(join(workspace, '.git', 'info', 'exclude'), 'docs/eval/\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'Initial state')
  const branch = exp.harness?.branch
  if (branch) {
    git('checkout', '-q', '-b', branch.name)
    for (const c of branch.earlier ?? []) {
      await cp(join(projects, name, c.from), workspace, { recursive: true })
      git('add', '-A')
      git('commit', '-q', '-m', c.message)
    }
    await cp(join(projects, exp.harness?.branchFrom ?? name, 'branch'), workspace, { recursive: true })
    git('add', '-A')
    git('commit', '-q', '-m', branch.message)
  }

  const entries = Object.entries(exp.harness?.commonDir ?? {})
  if (entries.length) {
    const common = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: workspace, encoding: 'utf8' }).trim()
    const commonDir = isAbsolute(common) ? common : resolve(workspace, common)
    for (const [rel, from] of entries) {
      await mkdir(dirname(join(commonDir, rel)), { recursive: true })
      await cp(join(projects, name, from), join(commonDir, rel))
    }
  }

  const snapshot: Record<string, string | null> = {}
  for (const f of ('unchanged' in exp.expect ? exp.expect.unchanged : undefined) ?? []) snapshot[f] = await readFile(join(workspace, f), 'utf8').catch(() => null)
  await writeFile(join(workspace, 'docs', 'eval', 'snapshot.json'), JSON.stringify(snapshot, null, 2))
}
