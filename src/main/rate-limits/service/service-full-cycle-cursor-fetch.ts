import { providerDisabledUsageSnapshot } from './disabled-usage-snapshot'
import {
  settleSiblingProviderFetch,
  type SettledProviderResult
} from './service-sibling-provider-result'

type CursorUsageFetchArgs = {
  cursorDisabled: boolean
  force?: boolean
  onCursorAuthConfigured: (configured: boolean) => void
}

// Async Keychain/worker DB reads must not delay other providers.
export function startCursorUsageFetch(
  args: CursorUsageFetchArgs,
  cursorSignal: AbortSignal
): Promise<SettledProviderResult> {
  return settleSiblingProviderFetch(
    args.cursorDisabled
      ? Promise.resolve(providerDisabledUsageSnapshot('cursor'))
      : Promise.all([
          import('../providers/cursor/cursor-auth'),
          import('../providers/cursor/cursor-fetcher')
        ]).then(async ([{ readCursorAuthSession }, { fetchCursorRateLimits }]) => {
          if (cursorSignal.aborted) {
            return providerDisabledUsageSnapshot('cursor')
          }
          const authReadResult = await readCursorAuthSession({
            retryLinuxKeyringError: args.force === true
          })
          if (cursorSignal.aborted) {
            return providerDisabledUsageSnapshot('cursor')
          }
          args.onCursorAuthConfigured(authReadResult.status === 'ok')
          return fetchCursorRateLimits({ signal: cursorSignal, authReadResult })
        })
  )
}
