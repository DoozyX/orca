import { isAnyBranchReservedByWorktreeOperation } from '../../../../shared/git/worktrees/git-worktree-admin'
import { probeBranchUsageFromWorktreeAdmin } from '../../../../shared/git/worktrees/git-worktree-branch-usage'
import { parseWorktreeList } from '../../../../shared/git/worktrees/git-worktree-porcelain-parser'
import { type GitWorktreeExecOptions, normalizeLocalBranchRef } from '../worktree-operation-options'
import { buildWorktreeAdminOptions } from './missing-worktree-registration-removal'

export async function isLocalBranchCheckedOut(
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
