import {
  getProjectGroupExecutionHostId,
  getRepoExecutionHostIdOrDefault,
  type ExecutionHostId
} from '../../execution-host/execution-host'
import { isRepoHidden } from '../../project/catalog/hidden-projects'
import type { ProjectGroup } from '../../project/groups/project-group-types'
import type { Repo } from '../../repository/repo-types'
import {
  buildMergedProjectGroupIndex,
  getMergedProjectGroupAncestry,
  getRepoProjectGroupHostId,
  resolveMergedProjectGroupId
} from '../cross-host-project-group-merge'

const NO_HOST_IDS: readonly ExecutionHostId[] = []

/** A group's projects' hosts, nested groups' included; built in one pass on first call. */
export function createProjectGroupHostLookup(
  repos: readonly Repo[],
  projectGroups: readonly ProjectGroup[],
  defaultHostId: ExecutionHostId
): (group: ProjectGroup) => readonly ExecutionHostId[] {
  let hostIdsByRowId: Map<string, Set<ExecutionHostId>> | null = null
  // Why the merged index: placement must nest groups exactly as the section headers are drawn.
  const build = (): Map<string, Set<ExecutionHostId>> => {
    const index = buildMergedProjectGroupIndex(projectGroups)
    const built = new Map<string, Set<ExecutionHostId>>()
    for (const repo of repos) {
      if (!repo.projectGroupId || isRepoHidden(repo)) {
        continue
      }
      const hostId = getRepoExecutionHostIdOrDefault(repo, defaultHostId)
      const row = index.byRowId.get(
        resolveMergedProjectGroupId(
          index,
          repo.projectGroupId,
          getRepoProjectGroupHostId(repo, defaultHostId)
        )
      )
      for (const ancestor of row ? getMergedProjectGroupAncestry(index, row) : []) {
        built.set(ancestor.rowId, (built.get(ancestor.rowId) ?? new Set()).add(hostId))
      }
    }
    return built
  }
  return (group) => {
    hostIdsByRowId ??= build()
    const rowId = resolveMergedProjectGroupId(
      buildMergedProjectGroupIndex(projectGroups),
      group.id,
      getProjectGroupExecutionHostId(group)
    )
    const hostIds = hostIdsByRowId.get(rowId)
    return hostIds ? [...hostIds] : NO_HOST_IDS
  }
}
