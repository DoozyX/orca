import type { GitCapabilityCache } from '../commands/git-capability-cache'
import { resolveDefaultBaseRefViaExec } from '../refs/git-default-base-ref'
import { branchLandsInTarget, readOptionalGitStdout } from './git-branch-target-proof'
export { refreshBranchCleanupTargetRefs } from './git-branch-cleanup-fetch'

export type GitBranchCleanupExecOptions = {
  stdin?: string
  /** The command's object writes are throwaway; run it against a scratch object store. */
  discardWrittenObjects?: boolean
}

export type GitBranchCleanupExec = (
  argv: string[],
  options?: GitBranchCleanupExecOptions
) => Promise<{ stdout: string }>

/** Answers one branch/target proof, possibly from memory; `prove` must receive the runner it should use. */
export type BranchTargetProofMemo = (
  branchOid: string,
  targetOid: string,
  prove: (runGit: GitBranchCleanupExec) => Promise<boolean>
) => Promise<boolean>

/**
 * `refs/heads/<default>` on the host `runGit` executes on: the one ref whose containment proves a
 * branch merged (#15). An upstream, a saved base, `origin/HEAD` or the primary checkout's HEAD do not.
 */
export async function resolveLocalDefaultBranchRef(
  runGit: GitBranchCleanupExec
): Promise<string | null> {
  const baseRef = await resolveDefaultBaseRefViaExec((argv) => runGit(argv))
  // Same base-ref → branch-name normalization as getRepoDefaultBranchName.
  return baseRef ? `refs/heads/${baseRef.replace(/^origin\//, '')}` : null
}

async function resolveCommitOid(runGit: GitBranchCleanupExec, ref: string): Promise<string | null> {
  return readOptionalGitStdout(runGit, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
}

export async function branchHasNoUnmergedChangesOnAnyTarget(
  runGit: GitBranchCleanupExec,
  branchName: string,
  targetRefs: string[],
  capabilities: GitCapabilityCache,
  memo?: BranchTargetProofMemo
): Promise<boolean> {
  if (targetRefs.length === 0) {
    return false
  }
  // One read keeps every target's proof about the same commit even if the branch moves meanwhile.
  const branchOid = await resolveCommitOid(runGit, `refs/heads/${branchName}`)
  if (!branchOid) {
    return false
  }
  for (const targetRef of targetRefs) {
    const targetOid = await resolveCommitOid(runGit, targetRef)
    if (!targetOid) {
      continue
    }
    const prove = (git: GitBranchCleanupExec): Promise<boolean> =>
      branchLandsInTarget(git, branchOid, targetOid, capabilities)
    if (await (memo ? memo(branchOid, targetOid, prove) : prove(runGit))) {
      return true
    }
  }
  return false
}
