import type { Repo } from '../../../shared/repository/repo-types'
import {
  type ExecutionHostId,
  getRepoExecutionHostId
} from '../../../shared/execution-host/execution-host'

/** Use the stored row's host stamp; distinguish host mismatch from missing rows so enrichment cannot silently disappear (#22421). */
export function findRepoRowForHostScopedWrite(
  repos: readonly Repo[],
  id: string,
  hostId: ExecutionHostId
): Repo | undefined {
  const matched = repos.find(
    (candidate) => candidate.id === id && getRepoExecutionHostId(candidate) === hostId
  )
  if (matched) {
    return matched
  }
  const storedHostIds = repos
    .filter((candidate) => candidate.id === id)
    .map((candidate) => getRepoExecutionHostId(candidate))
  if (storedHostIds.length > 0) {
    console.error(
      `[persistence] Discarded a repo update for ${id}: requested host ${hostId}, but the row is stored on ${storedHostIds.join(', ')}. Address updateRepo by the row's own executionHostId stamp.`
    )
  }
  return undefined
}
