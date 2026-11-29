import type { PendingCreationRef } from './row-types'

const EMPTY_PENDING_BY_REPO: ReadonlyMap<string, PendingCreationRef[]> = new Map()

export function groupPendingCreationsByRepo(
  pendingCreations: readonly PendingCreationRef[]
): ReadonlyMap<string, PendingCreationRef[]> {
  if (pendingCreations.length === 0) {
    return EMPTY_PENDING_BY_REPO
  }
  const pendingByRepo = new Map<string, PendingCreationRef[]>()
  for (const creation of pendingCreations) {
    const list = pendingByRepo.get(creation.repoId)
    if (list) {
      list.push(creation)
    } else {
      pendingByRepo.set(creation.repoId, [creation])
    }
  }
  return pendingByRepo
}
