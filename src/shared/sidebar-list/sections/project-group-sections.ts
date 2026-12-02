import type { OccurrenceSectionPath } from '../lineage/worktree-occurrence-plan'
import {
  compareFolderWorkspacesForDisplay,
  type RenderableFolderWorkspace
} from '../folders/folder-workspace-lanes'
import type { ProjectGroup } from '../../project/groups/project-group-types'
import type { ProjectOrderBy } from '../../ui-chrome/ui-chrome-types'
import { getEffectiveProjectGroupManualRank } from '../../project/groups/project-groups'
import { getProjectGroupHeaderKey } from './group-keys'
import { appendOrderedGroups } from './group-sections'
import { compareCodePoints, compareSidebarText } from '../sorting/text-order'
import type { SectionAppendContext } from './group-sections'
import type { OrderedGroupEntry } from './worktree-group-entry'
import {
  compareRecentRank,
  createRecentRankLookup,
  withRepoSectionDisplayLabels
} from './project-section-order'
import { appendWorktreeRows } from './row-builders'
import { getFolderLaneSectionKey } from '../folders/folder-workspace-occurrences'
import {
  buildMergedProjectGroupIndex,
  findMergedProjectGroup,
  getMergedProjectGroupParent,
  getRepoProjectGroupHostId,
  type MergedProjectGroup
} from '../cross-host-project-group-merge'
import type { ExecutionHostId } from '../../execution-host/execution-host'
import { getFolderWorkspaceProjectGroupHostId } from '../hosts/folder-workspace-host-id'
import { compareRootProjectEntries } from './root-project-order'

export function appendProjectGroupSections(
  ctx: SectionAppendContext,
  args: {
    orderedGroups: OrderedGroupEntry[]
    projectGroups: readonly ProjectGroup[]
    folderWorkspaces: readonly RenderableFolderWorkspace[]
    hideEmptyGroups: boolean
    projectOrderBy: ProjectOrderBy
    repoOrder: Map<string, number> | undefined
  }
): void {
  const {
    orderedGroups,
    projectGroups,
    folderWorkspaces,
    hideEmptyGroups,
    projectOrderBy,
    repoOrder
  } = args
  const { result, collapsedGroups } = ctx

  // Why: a project row can carry checkouts from several hosts, so its group must be
  // the merged row rather than whichever host copy the repo id happens to name.
  const mergedIndex = buildMergedProjectGroupIndex(projectGroups)
  const mergedGroups = mergedIndex.merged
  // Why the host argument: group ids are unique per host, not globally, so two
  // hosts can reuse one id for unrelated groups.
  // Why rowId and not primary.id: two hosts reusing one group id yield two merged
  // rows with the same primary id, which would share a bucket and a header key.
  const resolveMergedRowId = (
    projectGroupId: string | null,
    hostId?: ExecutionHostId
  ): string | null =>
    projectGroupId === null
      ? null
      : (findMergedProjectGroup(mergedIndex, projectGroupId, hostId)?.rowId ?? projectGroupId)
  const groupByProjectGroupId = new Map<string | null, OrderedGroupEntry[]>()
  for (const entry of orderedGroups) {
    const repo = entry[1].repo
    const projectGroupId = resolveMergedRowId(
      repo?.projectGroupId ?? null,
      getRepoProjectGroupHostId(repo, ctx.defaultHostId)
    )
    const list = groupByProjectGroupId.get(projectGroupId) ?? []
    list.push(entry)
    groupByProjectGroupId.set(projectGroupId, list)
  }

  const sortRepoEntriesWithinGroup = (entries: OrderedGroupEntry[]): OrderedGroupEntry[] => {
    if (projectOrderBy === 'recent') {
      if (entries.length < 2) {
        return [...entries]
      }
      const getRecentRank = createRecentRankLookup()
      return [...entries].sort((left, right) =>
        compareRecentRank(getRecentRank(left), getRecentRank(right))
      )
    }
    // Use projectGroupOrder with repoOrder fallback so drag midpoint ranks match rendered order.
    return [...entries].sort((left, right) => {
      const leftRank = getEffectiveProjectGroupManualRank(left[1].repo, repoOrder)
      const rightRank = getEffectiveProjectGroupManualRank(right[1].repo, repoOrder)
      return leftRank - rightRank
    })
  }

  // Folder membership is already resolved above grouping; only group/order here (#15362).
  const folderWorkspacesByProjectGroupId = new Map<string, RenderableFolderWorkspace[]>()
  for (const pair of folderWorkspaces) {
    const groupId = resolveMergedRowId(
      pair.folderWorkspace.projectGroupId,
      getFolderWorkspaceProjectGroupHostId(pair.folderWorkspace)
    )
    if (groupId === null) {
      continue
    }
    const list = folderWorkspacesByProjectGroupId.get(groupId) ?? []
    list.push(pair)
    folderWorkspacesByProjectGroupId.set(groupId, list)
  }
  for (const list of folderWorkspacesByProjectGroupId.values()) {
    list.sort((left, right) =>
      compareFolderWorkspacesForDisplay(left.folderWorkspace, right.folderWorkspace)
    )
  }
  const childGroupsByParentId = new Map<string | null, MergedProjectGroup[]>()
  for (const merged of mergedGroups) {
    const parentId = getMergedProjectGroupParent(mergedIndex, merged)?.rowId ?? null
    const children = childGroupsByParentId.get(parentId) ?? []
    children.push(merged)
    childGroupsByParentId.set(parentId, children)
  }
  for (const groups of childGroupsByParentId.values()) {
    groups.sort(
      (left, right) =>
        left.primary.tabOrder - right.primary.tabOrder ||
        compareSidebarText(left.primary.name, right.primary.name) ||
        compareCodePoints(
          left.primary.executionHostId ?? '',
          right.primary.executionHostId ?? ''
        ) ||
        compareCodePoints(left.rowId, right.rowId)
    )
  }

  const getProjectGroupSubtreeCount = (groupId: string): number => {
    const directCount = groupByProjectGroupId.get(groupId)?.length ?? 0
    const folderWorkspaceCount = folderWorkspacesByProjectGroupId.get(groupId)?.length ?? 0
    const children = childGroupsByParentId.get(groupId) ?? []
    return children.reduce(
      (count, child) => count + getProjectGroupSubtreeCount(child.rowId),
      directCount + folderWorkspaceCount
    )
  }

  const appendProjectGroup = (merged: MergedProjectGroup, depth: number): void => {
    const projectGroup = merged.primary
    const repoEntries = sortRepoEntriesWithinGroup(groupByProjectGroupId.get(merged.rowId) ?? [])
    const childGroups = childGroupsByParentId.get(merged.rowId) ?? []
    const count = getProjectGroupSubtreeCount(merged.rowId)
    if (hideEmptyGroups && count === 0) {
      return
    }
    const key = getProjectGroupHeaderKey(merged.rowId)
    result.push({
      type: 'header',
      key,
      label: projectGroup.name,
      count,
      icon: { kind: 'project' },
      projectGroup,
      projectGroupDepth: depth
    })
    if (!collapsedGroups.has(key)) {
      // The group's folders, with whatever is nested under them, precede its projects.
      appendWorktreeRows(result, ctx.repoOf, ctx.occurrencePlan, {
        collapsedGroups,
        groupDepth: depth + 1,
        sectionKey: getFolderLaneSectionKey(merged.rowId),
        hostContextLabelByWorktreeIdentity: ctx.mixedWorktreeHostContextLabels,
        folderPairByIdentity: ctx.folderPairByIdentity
      })
      appendOrderedGroups(ctx, withRepoSectionDisplayLabels(repoEntries), depth + 1)
      for (const childGroup of childGroups) {
        appendProjectGroup(childGroup, depth + 1)
      }
    }
    groupByProjectGroupId.delete(merged.rowId)
  }

  const mergedRowIds = new Set(mergedGroups.map((merged) => merged.rowId))
  const remainingRepoEntries = [...(groupByProjectGroupId.get(null) ?? [])]
  for (const [projectGroupId, entries] of groupByProjectGroupId) {
    if (projectGroupId === null || mergedRowIds.has(projectGroupId)) {
      continue
    }
    // Keep repos visible while host project-group metadata is still loading.
    remainingRepoEntries.push(...entries)
  }
  const rootEntries: ({ merged: MergedProjectGroup } | { repoEntry: OrderedGroupEntry })[] = [
    ...(childGroupsByParentId.get(null) ?? []).map((merged) => ({ merged })),
    ...withRepoSectionDisplayLabels(sortRepoEntriesWithinGroup(remainingRepoEntries)).map(
      (repoEntry) => ({ repoEntry })
    )
  ]
  if (projectOrderBy === 'manual') {
    rootEntries.sort((left, right) => {
      const leftEntry =
        'merged' in left
          ? { kind: 'group' as const, group: left.merged.primary }
          : left.repoEntry[1].repo
            ? { kind: 'repo' as const, repo: left.repoEntry[1].repo }
            : null
      const rightEntry =
        'merged' in right
          ? { kind: 'group' as const, group: right.merged.primary }
          : right.repoEntry[1].repo
            ? { kind: 'repo' as const, repo: right.repoEntry[1].repo }
            : null
      return leftEntry && rightEntry
        ? compareRootProjectEntries(leftEntry, rightEntry, repoOrder)
        : 0
    })
  }
  for (const entry of rootEntries) {
    if ('merged' in entry) {
      appendProjectGroup(entry.merged, 0)
    } else {
      appendOrderedGroups(ctx, [entry.repoEntry], 0)
    }
  }
}

/** The same group parents used by section emission, keyed by merged row id. */
export function getProjectGroupOccurrencePaths(projectGroups: readonly ProjectGroup[]) {
  const mergedIndex = buildMergedProjectGroupIndex(projectGroups)
  const paths = new Map<string, OccurrenceSectionPath>()
  for (const group of mergedIndex.merged) {
    const pending: MergedProjectGroup[] = []
    const seen = new Set<string>()
    let current: MergedProjectGroup | undefined = group
    while (current && !paths.has(current.rowId) && !seen.has(current.rowId)) {
      seen.add(current.rowId)
      pending.push(current)
      current = getMergedProjectGroupParent(mergedIndex, current)
    }
    let parent = current ? paths.get(current.rowId) : undefined
    for (let index = pending.length - 1; index >= 0; index -= 1) {
      const entry = pending[index]
      const path: OccurrenceSectionPath = { key: getProjectGroupHeaderKey(entry.rowId), parent }
      paths.set(entry.rowId, path)
      parent = path
    }
  }
  return paths
}
