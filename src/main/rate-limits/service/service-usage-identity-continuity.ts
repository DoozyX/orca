import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'

/** True only when both readings name the same identity; an unidentified reading never matches. */
export function hasSameUsageIdentity(
  key: 'modelIdentity' | 'authProvenance',
  previous: ProviderRateLimits | null | undefined,
  fresh: ProviderRateLimits
): boolean {
  const identity = fresh.usageMetadata?.[key]
  return identity !== undefined && identity === previous?.usageMetadata?.[key]
}
