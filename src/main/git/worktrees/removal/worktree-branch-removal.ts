import {
  branchHasNoUnmergedChangesOnAnyTarget,
  resolveLocalDefaultBranchRef,
  type GitBranchCleanupExec
} from '../../../../shared/git/branches/git-branch-cleanup'
import type { RemoveWorktreeResult } from '../../../../shared/worktree/create-types'
import { withLocalGitCapabilityCacheForExecution } from '../../command-runner/host-routing/git-capability-state'
import { withRepoRefMaintenancePaused } from '../../refs/maintenance/local-repo-ref-maintenance'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import {
  createBranchCleanupGit,
  isCommitMergedInto,
  localBranchExists,
  preserveBranch,
  preserveBranchUnlessGone
} from './worktree-branch-preservation'
import { isAnyBranchReservedByWorktreeOperation } from '../../../../shared/git/worktrees/git-worktree-admin'
import { probeBranchUsageFromWorktreeAdmin } from '../../../../shared/git/worktrees/git-worktree-branch-usage'
import { parseWorktreeList } from '../../../../shared/git/worktrees/git-worktree-porcelain-parser'
import { isBranchCheckedOutInWorktreeError } from '../../../../shared/git/branches/git-branch-delete-refusal'
import { buildWorktreeAdminOptions } from './missing-worktree-registration-removal'

import {
  type GitWorktreeExecOptions,
  type RemoveWorktreeOptions,
  gitExecOptions,
  normalizeLocalBranchRef
} from '../worktree-operation-options'

export { localBranchExists }

class BranchCheckedOutError extends Error {
  constructor(branchName: string) {
    super(`Local branch "${branchName}" is checked out in another worktree.`)
    this.name = 'BranchCheckedOutError'
  }
}

export async function deleteBranchAfterWorktreeRemoval(
  repoPath: string,
  branchName: string,
  branchHead: string,
  options: RemoveWorktreeOptions
): Promise<RemoveWorktreeResult> {
  // Why: forceBranchDelete opts into `-D` for failed-creation rollback (a fresh branch, no user work).
  if (options.forceBranchDelete === true) {
    try {
      const outcome = await deleteLocalBranchAfterWorktreeRemoval(() =>
        gitExecFileAsync(['branch', '-D', '--', branchName], gitExecOptions(repoPath, options))
      )
      return outcome === 'checked-out'
        ? { branchDeleted: false, branchDeleteOutcome: 'checked-out' }
        : { branchDeleted: true, branchDeleteOutcome: 'deleted' }
    } catch (error) {
      return preserveBranchUnlessGone(
        repoPath,
        branchName,
        branchHead,
        options,
        'delete_failed',
        error
      )
    }
  }
  const runGit = createBranchCleanupGit(repoPath, options)
  try {
    if (
      await isLocalBranchCheckedOut(
        repoPath,
        branchName,
        (args, cwd) => gitExecFileAsync(args, gitExecOptions(cwd, options)),
        options
      )
    ) {
      return { branchDeleted: false, branchDeleteOutcome: 'checked-out' }
    }
  } catch (error) {
    return preserveBranchUnlessGone(
      repoPath,
      branchName,
      branchHead,
      options,
      'delete_failed',
      error
    )
  }
  // Why (#15): only the host's local default proves a merge; `branch -d` would also trust an
  // upstream or the primary checkout's HEAD.
  const defaultRef = await resolveLocalDefaultBranchRef(runGit)
  if (!defaultRef) {
    return preserveBranch(branchName, branchHead, 'not_merged_into_default')
  }
  let safeDeleteError: unknown
  // Why the captured head: proof and delete name one commit, so a branch moved in between stays.
  if (branchHead && (await isCommitMergedInto(runGit, branchHead, defaultRef))) {
    try {
      const outcome = await deleteLocalBranchAfterWorktreeRemoval(() =>
        forceDeleteLocalBranch(
          repoPath,
          branchName,
          branchHead,
          (args, cwd) => gitExecFileAsync(args, gitExecOptions(cwd, options)),
          options
        )
      )
      return outcome === 'checked-out'
        ? { branchDeleted: false, branchDeleteOutcome: 'checked-out' }
        : { branchDeleted: true, branchDeleteOutcome: 'deleted' }
    } catch (error) {
      safeDeleteError = error
    }
  }
  const squashed = await deleteSquashMergedBranch(
    repoPath,
    branchName,
    branchHead,
    defaultRef,
    runGit,
    options
  )
  if (squashed === 'deleted') {
    return { branchDeleted: true, branchDeleteOutcome: 'deleted' }
  }
  if (squashed === 'checked-out') {
    return { branchDeleted: false, branchDeleteOutcome: 'checked-out' }
  }
  return squashed === 'delete_failed' || safeDeleteError !== undefined
    ? preserveBranchUnlessGone(
        repoPath,
        branchName,
        branchHead,
        options,
        'delete_failed',
        safeDeleteError
      )
    : preserveBranch(branchName, branchHead, 'not_merged_into_default')
}

async function deleteLocalBranchAfterWorktreeRemoval(
  deleteBranch: () => Promise<unknown>
): Promise<'deleted' | 'checked-out'> {
  try {
    await deleteBranch()
    return 'deleted'
  } catch (error) {
    if (isBlockedByWorktree(error)) {
      return 'checked-out'
    }
    throw error
  }
}

function isBlockedByWorktree(error: unknown): boolean {
  return error instanceof BranchCheckedOutError || isBranchCheckedOutInWorktreeError(error)
}

async function deleteSquashMergedBranch(
  repoPath: string,
  branchName: string,
  branchHead: string,
  defaultRef: string,
  runGit: GitBranchCleanupExec,
  options: GitWorktreeExecOptions
): Promise<'deleted' | 'unmerged' | 'delete_failed' | 'checked-out'> {
  if (!branchHead) {
    return 'unmerged'
  }
  // Squash merges change OIDs; delete only after proving no unmerged tree changes against the local default.
  const hasNoUnmergedChanges = await withLocalGitCapabilityCacheForExecution(
    { cwd: repoPath, wslDistro: options.wslDistro, signal: options.signal },
    (capabilities) =>
      branchHasNoUnmergedChangesOnAnyTarget(runGit, branchName, [defaultRef], capabilities)
  )
  if (!hasNoUnmergedChanges) {
    return 'unmerged'
  }
  try {
    await forceDeleteLocalBranch(
      repoPath,
      branchName,
      branchHead,
      (args, cwd) => gitExecFileAsync(args, gitExecOptions(cwd, options)),
      options
    )
    return 'deleted'
  } catch (error) {
    if (isBlockedByWorktree(error)) {
      return 'checked-out'
    }
    // Why: worktree is already gone; a raced branch cleanup should degrade to preserved-branch recovery, not fail delete.
    console.warn(
      `[git] Failed to delete already-merged local branch "${branchName}" after removing worktree`,
      error
    )
    return 'delete_failed'
  }
}

export async function forceDeleteLocalBranch(
  repoPath: string,
  branchName: string,
  expectedHead: string,
  runGit: (args: string[], cwd: string) => Promise<{ stdout: string; stderr: string }> = (
    args,
    cwd
  ) => gitExecFileAsync(args, gitExecOptions(cwd, options)),
  options: GitWorktreeExecOptions = {}
): Promise<void> {
  if (!branchName || branchName.includes('\0')) {
    throw new Error('Invalid branch name')
  }
  if (!expectedHead) {
    throw new Error(
      `Cannot force-delete local branch "${branchName}" without the commit Git preserved.`
    )
  }
  if (await isLocalBranchCheckedOut(repoPath, branchName, runGit, options)) {
    throw new BranchCheckedOutError(branchName)
  }
  // Compare-and-delete prevents stale actions from deleting a branch that moved.
  try {
    // Wait out packed-refs rewrites instead of killing the pack; --no-deref never deletes a symref target.
    await withRepoRefMaintenancePaused('branch-delete', () =>
      runGit(['update-ref', '--no-deref', '-d', `refs/heads/${branchName}`, expectedHead], repoPath)
    )
  } catch {
    throw new Error(
      `Local branch "${branchName}" changed after the workspace was deleted. Review it before deleting it.`
    )
  }
  try {
    if (await isLocalBranchCheckedOut(repoPath, branchName, runGit, options)) {
      throw new BranchCheckedOutError(branchName)
    }
  } catch (error) {
    try {
      const restoreArgs = ['update-ref', '--no-deref', `refs/heads/${branchName}`, expectedHead, '']
      // Omit caller abort signal so a mid-flight cancellation cannot strand the deleted ref.
      await (options.signal
        ? gitExecFileAsync(
            restoreArgs,
            gitExecOptions(repoPath, options.wslDistro ? { wslDistro: options.wslDistro } : {})
          )
        : runGit(restoreArgs, repoPath))
    } catch (restoreError) {
      console.warn(
        `[git] Failed to restore local branch "${branchName}" after concurrent checkout`,
        restoreError
      )
    }
    throw error
  }
  try {
    await runGit(['config', '--remove-section', `branch.${branchName}`], repoPath)
  } catch {}
}

async function isLocalBranchCheckedOut(
  repoPath: string,
  branchName: string,
  runGit: (args: string[], cwd: string) => Promise<{ stdout: string; stderr: string }>,
  options: GitWorktreeExecOptions
): Promise<boolean> {
  const { adminOptions } = buildWorktreeAdminOptions(repoPath, options)
  const adminUsage = await probeBranchUsageFromWorktreeAdmin(repoPath, branchName, adminOptions)
  if (adminUsage.status === 'free') {
    return false
  }
  if (adminUsage.status === 'in-use') {
    return true
  }
  const { stdout } = await runGit(['worktree', 'list', '--porcelain'], repoPath)
  const worktrees = parseWorktreeList(stdout)
  const foldBranch = adminUsage.caseInsensitive
    ? (name: string) => name.toLowerCase()
    : (name: string) => name
  const watchedBranches = new Set(adminUsage.watchedBranches.map(foldBranch))
  return (
    worktrees.some((worktree) =>
      watchedBranches.has(foldBranch(normalizeLocalBranchRef(worktree.branch)))
    ) ||
    isAnyBranchReservedByWorktreeOperation(
      repoPath,
      adminUsage.watchedBranches,
      worktrees,
      adminOptions,
      adminUsage.caseInsensitive
    )
  )
}
