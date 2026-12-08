import type {
  GitBranchCleanupExec,
  GitBranchCleanupExecOptions
} from '../../../../shared/git/branches/git-branch-cleanup'
import type {
  PreservedWorktreeBranch,
  RemoveWorktreeResult
} from '../../../../shared/worktree/create-types'
import { isShowRefNoMatchError } from '../../../../shared/git/refs/git-show-ref-no-match'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { createLocalGitObjectQuarantine } from '../../objects/local-git-object-quarantine'
import {
  type GitWorktreeExecOptions,
  type RemoveWorktreeOptions,
  gitExecOptions
} from '../worktree-operation-options'

export async function localBranchExists(
  repoPath: string,
  branchName: string,
  options: RemoveWorktreeOptions = {}
): Promise<boolean> {
  try {
    await gitExecFileAsync(
      ['show-ref', '--verify', '--quiet', '--', `refs/heads/${branchName}`],
      gitExecOptions(repoPath, options)
    )
    return true
  } catch (error) {
    // Only show-ref exit 1 proves absence; other errors must fail removal, not skip branch cleanup.
    if (!isShowRefNoMatchError(error)) {
      throw error
    }
    return false
  }
}

/** Deleting a worktree must never silently discard commits, so a branch it cannot prove merged stays. */
export function preserveBranch(
  branchName: string,
  branchHead: string,
  reason: NonNullable<PreservedWorktreeBranch['reason']>,
  error?: unknown
): RemoveWorktreeResult {
  console.warn(
    `[git] Preserved local branch "${branchName}" after removing worktree (${reason})`,
    ...(error === undefined ? [] : [error])
  )
  return {
    branchDeleted: false,
    branchDeleteOutcome: 'preserved',
    preservedBranch: { branchName, ...(branchHead ? { head: branchHead } : {}), reason }
  }
}

/** A delete that failed because the branch is already gone is not a preserved branch. */
export async function preserveBranchUnlessGone(
  repoPath: string,
  branchName: string,
  branchHead: string,
  options: RemoveWorktreeOptions,
  reason: NonNullable<PreservedWorktreeBranch['reason']>,
  error?: unknown
): Promise<RemoveWorktreeResult> {
  if (!(await localBranchExists(repoPath, branchName, options).catch(() => true))) {
    return { branchDeleted: false, branchDeleteOutcome: 'not-found' }
  }
  return preserveBranch(branchName, branchHead, reason, error)
}

export function createBranchCleanupGit(
  repoPath: string,
  options: GitWorktreeExecOptions
): GitBranchCleanupExec {
  const quarantine = createLocalGitObjectQuarantine(repoPath, options)
  return (args: string[], execOptions?: GitBranchCleanupExecOptions) => {
    const run = (env: NodeJS.ProcessEnv | undefined) =>
      gitExecFileAsync(args, {
        ...gitExecOptions(repoPath, options),
        ...(execOptions?.stdin !== undefined ? { stdin: execOptions.stdin } : {}),
        ...(env ? { env } : {})
      })
    return execOptions?.discardWrittenObjects ? quarantine.run(run) : run(undefined)
  }
}

export async function isCommitMergedInto(
  runGit: GitBranchCleanupExec,
  commit: string,
  targetRef: string
): Promise<boolean> {
  try {
    await runGit(['merge-base', '--is-ancestor', commit, targetRef])
    return true
  } catch {
    // Exit 1 is "not an ancestor"; any other failure (a missing ref) proves nothing either.
    return false
  }
}
