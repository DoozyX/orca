// Real Git verifies the branch compare-and-delete refusal paths.
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { installRealWorkerThreadChildProcesses } from '../../../worker-thread-child-process/worker-thread-child-process-real.test-fixtures'
import { removeTree } from '../../../../shared/file-write/windows-transient-lock-removal'
import { forceDeleteLocalBranch } from './worktree-branch-removal'

const execFileAsync = promisify(execFile)

installRealWorkerThreadChildProcesses()

let scratchDir = ''
let repoPath = ''
let workspaceRoot = ''

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd })
  return stdout
}

beforeEach(async () => {
  // Canonicalize macOS /var temp paths to match Git's /private/var output.
  scratchDir = await realpath(await mkdtemp(join(tmpdir(), 'orca-branch-removal-')))
  repoPath = join(scratchDir, 'repo')
  workspaceRoot = join(scratchDir, 'workspaces')
  await mkdir(repoPath, { recursive: true })
  await mkdir(join(workspaceRoot, 'repo'), { recursive: true })
  await git(['init', '-q'], repoPath)
  await git(['symbolic-ref', 'HEAD', 'refs/heads/main'], repoPath)
  await git(['config', 'user.email', 'removal@example.invalid'], repoPath)
  await git(['config', 'user.name', 'Branch Removal'], repoPath)
  await git(['config', 'core.autocrlf', 'false'], repoPath)
  await git(['config', 'maintenance.auto', 'false'], repoPath)
  await git(['config', 'gc.auto', '0'], repoPath)
  await writeFile(join(repoPath, 'seed.txt'), 'seed\n')
  await git(['add', '-A'], repoPath)
  await git(['commit', '-qm', 'seed'], repoPath)
  await git(
    ['worktree', 'add', '-q', join(workspaceRoot, 'repo', 'feature'), '-b', 'feature'],
    repoPath
  )
})

afterEach(async () => {
  await removeTree(scratchDir)
})

describe('forceDeleteLocalBranch against the real Git binary', () => {
  it('refuses to delete a symref branch whose target is checked out in a worktree', async () => {
    const head = (await git(['rev-parse', 'refs/heads/feature'], repoPath)).trim()
    await git(['symbolic-ref', 'refs/heads/feature-alias', 'refs/heads/feature'], repoPath)

    await expect(forceDeleteLocalBranch(repoPath, 'feature-alias', head)).rejects.toThrow(
      /checked out in another worktree/
    )
    expect((await git(['rev-parse', 'refs/heads/feature'], repoPath)).trim()).toBe(head)
  })

  it('restores the branch ref if a concurrent worktree checks it out during update-ref -d', async () => {
    const head = (await git(['rev-parse', 'HEAD'], repoPath)).trim()
    await git(['branch', 'raced'], repoPath)
    const racingWorktree = join(workspaceRoot, 'repo', 'raced-wt')

    await expect(
      forceDeleteLocalBranch(repoPath, 'raced', head, async (args, cwd) => {
        const result = await execFileAsync('git', args, { cwd })
        if (args[0] === 'update-ref' && args[1] === '-d') {
          await git(['worktree', 'add', '-q', '--detach', racingWorktree], repoPath)
          const racedAdmin = (await readFile(join(racingWorktree, '.git'), 'utf8'))
            .trim()
            .replace(/^gitdir: /, '')
          await writeFile(join(racedAdmin, 'HEAD'), 'ref: refs/heads/raced\n')
        }
        return result
      })
    ).rejects.toThrow(/checked out in another worktree/)
    expect((await git(['rev-parse', 'refs/heads/raced'], repoPath)).trim()).toBe(head)
  })
})
