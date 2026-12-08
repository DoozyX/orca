import {
  branchHasNoUnmergedChangesOnAnyTarget,
  type GitBranchCleanupExecOptions
} from '../../../../shared/git/branches/git-branch-cleanup'
import {
  createUnlandedProofMemo,
  UnlandedBranchProofs
} from '../../../../shared/git/branches/git-branch-unlanded-memo'
import { readCommitPairScope } from '../../source-control/comparisons/commit-pair-cache'
import { withLocalGitCapabilityCacheForExecution } from '../../command-runner/host-routing/git-capability-state'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { offlineGitEnv } from '../../command-runner/git-environment/git-process-env'
import { routeLocalGitOptions } from '../../command-runner/host-routing/local-git-runtime-route'
import { createLocalGitObjectQuarantine } from '../../objects/local-git-object-quarantine'
import { withRepositoryGitCause } from '../../repository-git-cause'
import {
  gitExecOptions,
  type GitWorktreeExecOptions
} from '../../worktrees/worktree-operation-options'

const unlandedProofs = new UnlandedBranchProofs()

/** Git's proof that a local branch adds no changes to a target, squash and rebase merges included. */
export async function localBranchHasNoUnmergedChanges(args: {
  cwd: string
  branchName: string
  /** Optional commit OID already read for `branchName`; avoids re-resolving and locks the proof to that tip. */
  branchOid?: string
  targetRefs: string[]
  options?: GitWorktreeExecOptions
}): Promise<boolean> {
  const { cwd, branchName, targetRefs } = args
  // Settle the project's WSL route first so quarantine and capability caches match the Git that runs.
  const options = routeLocalGitOptions({ ...args.options, cwd })
  const quarantine = createLocalGitObjectQuarantine(cwd, options)
  const runGit = (argv: string[], execOptions?: GitBranchCleanupExecOptions) => {
    // Offline, partial-clone blob fetches included: the fork proves merges against local refs only (#15).
    const run = (
      quarantineEnv: NodeJS.ProcessEnv | undefined,
      observeQuarantinedTermination?: (terminated: Promise<void>) => void
    ) => {
      const execOptionsForCwd = gitExecOptions(cwd, options)
      const callerObserver = execOptionsForCwd.observeChildTermination
      return gitExecFileAsync(argv, {
        ...execOptionsForCwd,
        ...(execOptions?.stdin !== undefined ? { stdin: execOptions.stdin } : {}),
        env: offlineGitEnv(quarantineEnv),
        ...(observeQuarantinedTermination
          ? {
              observeChildTermination: (terminated: Promise<void>, writes: boolean) => {
                callerObserver?.(terminated, writes)
                observeQuarantinedTermination(terminated)
              }
            }
          : {})
      })
    }
    return execOptions?.discardWrittenObjects ? quarantine.run(run) : run(undefined)
  }
  // Per worktree: its config and attributes can steer merge-tree and diff.
  const readScope = async (): Promise<string | null> => {
    const scope = await readCommitPairScope(cwd, { wslDistro: options.wslDistro })
    return scope === null ? null : JSON.stringify([options.wslDistro ?? null, cwd, scope])
  }
  return withRepositoryGitCause(
    cwd,
    options,
    { family: 'refs', reason: 'branch-merged-check', cache: 'uncached' },
    async () => {
      const scope = await readScope()
      return withLocalGitCapabilityCacheForExecution(
        { cwd, wslDistro: options.wslDistro, signal: options.signal },
        (capabilities) => {
          const memo =
            scope === null
              ? undefined
              : createUnlandedProofMemo({
                  proofs: unlandedProofs,
                  scope,
                  rereadScope: readScope,
                  runGit,
                  capabilities
                })
          return branchHasNoUnmergedChangesOnAnyTarget(
            runGit,
            branchName,
            targetRefs,
            capabilities,
            memo,
            args.branchOid
          )
        }
      )
    }
  )
}
