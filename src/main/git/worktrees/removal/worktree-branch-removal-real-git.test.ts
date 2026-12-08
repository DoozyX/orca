// Real Git proves safe branch deletion checks the local default rather than `@{upstream}` containment (#15, #19728).
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { installRealWorkerThreadChildProcesses } from '../../../worker-thread-child-process/worker-thread-child-process-real.test-fixtures'
import { removeTree } from '../../../../shared/file-write/windows-transient-lock-removal'
import { forceDeleteLocalBranch } from './worktree-branch-removal'
import { deleteBranchOfUnregisteredWorktree, removeWorktree } from './worktree-removal'

const execFileAsync = promisify(execFile)

installRealWorkerThreadChildProcesses()

let scratchDir = ''
let repoPath = ''
let workspaceRoot = ''
let worktreePath = ''

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd })
  return stdout
}

async function setupBareOrigin(
  name: string
): Promise<{ originPath: string; defaultBranch: string }> {
  const originPath = join(scratchDir, name)
  await git(['init', '-q', '--bare', originPath], scratchDir)
  const defaultBranch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'], repoPath)).trim()
  await git(['remote', 'add', 'origin', originPath], repoPath)
  await git(['push', '-q', '-u', 'origin', defaultBranch], repoPath)
  await git(
    ['symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${defaultBranch}`],
    repoPath
  )
  return { originPath, defaultBranch }
}

beforeEach(async () => {
  scratchDir = await realpath(await mkdtemp(join(tmpdir(), 'orca-branch-removal-')))
  repoPath = join(scratchDir, 'repo')
  workspaceRoot = join(scratchDir, 'workspaces')
  worktreePath = join(workspaceRoot, 'repo', 'feature')
  await mkdir(repoPath, { recursive: true })
  await mkdir(join(workspaceRoot, 'repo'), { recursive: true })
  await git(['init', '-q'], repoPath)
  await git(['symbolic-ref', 'HEAD', 'refs/heads/main'], repoPath)
  await git(['config', 'user.email', 'removal@example.invalid'], repoPath)
  await git(['config', 'user.name', 'Worktree Removal'], repoPath)
  await git(['config', 'core.autocrlf', 'false'], repoPath)
  await git(['config', 'maintenance.auto', 'false'], repoPath)
  await git(['config', 'gc.auto', '0'], repoPath)
  await writeFile(join(repoPath, 'seed.txt'), 'seed\n')
  await git(['add', '-A'], repoPath)
  await git(['commit', '-qm', 'seed'], repoPath)
  await git(['worktree', 'add', '-q', worktreePath, '-b', 'feature'], repoPath)
})

afterEach(async () => {
  await removeTree(scratchDir)
})

describe('worktree branch deletion against the real Git binary', () => {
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
        if (args[0] === 'update-ref' && args.includes('-d')) {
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

  it('preserves a branch pushed to its own upstream when it is not merged into the base ref', async () => {
    const { defaultBranch } = await setupBareOrigin('origin.git')
    await git(['config', 'branch.feature.base', `refs/remotes/origin/${defaultBranch}`], repoPath)

    await writeFile(join(worktreePath, 'unmerged.txt'), 'pushed to upstream only\n')
    await git(['add', 'unmerged.txt'], worktreePath)
    await git(['commit', '-qm', 'unmerged work'], worktreePath)
    await git(['push', '-q', '-u', 'origin', 'feature'], worktreePath)
    const head = (await git(['rev-parse', 'HEAD'], worktreePath)).trim()

    // `git branch -d` would accept `@{upstream}` containment; Orca must prove merge into base first.
    const result = await removeWorktree(repoPath, worktreePath, false)

    expect(result).toEqual({
      branchDeleted: false,
      branchDeleteOutcome: 'preserved',
      preservedBranch: { branchName: 'feature', head, reason: 'not_merged_into_default' }
    })
    expect((await git(['rev-parse', 'refs/heads/feature'], repoPath)).trim()).toBe(head)
  })

  it('preserves a branch whose recorded base is its own same-name remote ref when not merged into default base', async () => {
    await setupBareOrigin('origin-same-name.git')

    await writeFile(join(worktreePath, 'wip.txt'), 'same-name remote base\n')
    await git(['add', 'wip.txt'], worktreePath)
    await git(['commit', '-qm', 'wip'], worktreePath)
    await git(['push', '-q', '-u', 'origin', 'feature'], worktreePath)
    await git(['config', 'branch.feature.base', 'refs/remotes/origin/feature'], repoPath)
    const head = (await git(['rev-parse', 'HEAD'], worktreePath)).trim()

    const result = await removeWorktree(repoPath, worktreePath, false)

    expect(result).toEqual({
      branchDeleted: false,
      branchDeleteOutcome: 'preserved',
      preservedBranch: { branchName: 'feature', head, reason: 'not_merged_into_default' }
    })
    expect((await git(['rev-parse', 'refs/heads/feature'], repoPath)).trim()).toBe(head)
  })

  it('preserves a branch whose recorded base is its own upstream on a slash-named remote or after rename', async () => {
    await setupBareOrigin('origin-slash-remote.git')
    const forkPath = join(scratchDir, 'fork.git')
    await git(['init', '-q', '--bare', forkPath], scratchDir)
    await git(['remote', 'add', 'my/fork', forkPath], repoPath)

    await writeFile(join(worktreePath, 'fork.txt'), 'slash remote upstream\n')
    await git(['add', 'fork.txt'], worktreePath)
    await git(['commit', '-qm', 'fork wip'], worktreePath)
    await git(['push', '-q', '-u', 'my/fork', 'feature:renamed-upstream'], worktreePath)
    await git(['config', 'branch.feature.base', 'refs/remotes/my/fork/renamed-upstream'], repoPath)
    const head = (await git(['rev-parse', 'HEAD'], worktreePath)).trim()

    const result = await removeWorktree(repoPath, worktreePath, false)

    expect(result).toEqual({
      branchDeleted: false,
      branchDeleteOutcome: 'preserved',
      preservedBranch: { branchName: 'feature', head, reason: 'not_merged_into_default' }
    })
    expect((await git(['rev-parse', 'refs/heads/feature'], repoPath)).trim()).toBe(head)
  })

  it('reports skipped when deleteBranch is false and checked-out when reserved by another worktree', async () => {
    const head = (await git(['rev-parse', 'refs/heads/feature'], repoPath)).trim()
    const skipped = await removeWorktree(repoPath, worktreePath, false, { deleteBranch: false })
    expect(skipped).toEqual({
      branchDeleted: false,
      branchDeleteOutcome: 'skipped'
    })
    expect((await git(['rev-parse', 'refs/heads/feature'], repoPath)).trim()).toBe(head)

    // Re-check out the branch in another worktree; unregistered branch cleanup must report checked-out without preservedBranch.
    const otherWorktree = join(workspaceRoot, 'repo', 'feature-other')
    await git(['worktree', 'add', '-q', otherWorktree, 'feature'], repoPath)
    const checkedOut = await deleteBranchOfUnregisteredWorktree(
      repoPath,
      worktreePath,
      { name: 'feature', head },
      {}
    )
    expect(checkedOut).toEqual({
      branchDeleted: false,
      branchDeleteOutcome: 'checked-out'
    })
    expect((await git(['rev-parse', 'refs/heads/feature'], repoPath)).trim()).toBe(head)
  })

  it('never dereferences a symref to delete its target branch during forceDeleteLocalBranch', async () => {
    const head = (await git(['rev-parse', 'HEAD'], repoPath)).trim()
    await git(['branch', 'target-branch', head], repoPath)
    await git(['symbolic-ref', 'refs/heads/alias-branch', 'refs/heads/target-branch'], repoPath)

    await forceDeleteLocalBranch(repoPath, 'alias-branch', head)

    expect(await git(['branch', '--list', 'alias-branch'], repoPath)).toBe('')
    expect((await git(['rev-parse', 'refs/heads/target-branch'], repoPath)).trim()).toBe(head)
  })
})
