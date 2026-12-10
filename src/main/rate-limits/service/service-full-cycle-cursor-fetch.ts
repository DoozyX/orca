import { providerDisabledUsageSnapshot } from './disabled-usage-snapshot'
import {
  settleSiblingProviderFetch,
  type SettledProviderResult
} from './service-sibling-provider-result'
import type { StartFullCycleProviderFetchesArgs } from './service-full-cycle-fetchers'

type CursorUsageFetchArgs = {
  cursorDisabled: boolean
  force?: boolean
  networkProxySettings: StartFullCycleProviderFetchesArgs['networkProxySettings']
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
          const retryLinuxKeyringError = args.force === true
          const authReadResult = cursorSignal.aborted
            ? null
            : await readCursorAuthSession({ retryLinuxKeyringError })
          if (!authReadResult || cursorSignal.aborted) {
            return providerDisabledUsageSnapshot('cursor')
          }
          args.onCursorAuthConfigured(authReadResult.status === 'ok')
          return fetchCursorRateLimits({
            signal: cursorSignal,
            authReadResult,
            networkProxySettings: args.networkProxySettings,
            retryLinuxKeyringError
          })
        })
  )
}
