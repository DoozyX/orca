import React from 'react'
import { cn } from '@/lib/class-names'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { ProviderIcon } from './provider-usage-panel'
import { getProviderDisplayName } from '../../../../../shared/agent-usage/display/usage-provider-windows'
import { createPoolGroupLabelIndex } from '../../../../../shared/agent-usage/display/grouped-usage-pool'
import { formatPlanLabel } from './usage-roster-formatting'
import type { UsageRosterRowState } from './usage-roster-row-state'
import type { StatusBarUsageMode } from '../../../../../shared/status-bar/status-bar-usage-mode'
import { shortUsageLabel, usedSections } from './usage-headline-sections'
import { soonestResetLabel } from './usage-reset-caption'
import { formatScopedUsageTitle } from './usage-percentage-label'
import { DetailMetric } from './usage-roster-metrics'
import { PrepaidBalanceRosterSummary } from './PrepaidBalanceDetails'
import { UsageRosterRowSummary } from './UsageRosterRowSummary'
import { UsageNoteInfo } from './UsageNoteInfo'
import { UsageRefreshButton } from './UsageRefreshButton'

export function UsageRow({
  p,
  display,
  state,
  showSignInAction,
  now,
  mode = 'verbose',
  accountLabel = null,
  selected = false,
  noteId,
  onRefresh,
  isRefreshing = false,
  action
}: {
  p: ProviderRateLimits
  display: UsagePercentageDisplay
  noteId?: string
  state: UsageRosterRowState
  showSignInAction: boolean
  now: number
  mode?: StatusBarUsageMode
  accountLabel?: string | null
  selected?: boolean
  onRefresh?: () => void
  isRefreshing?: boolean
  action?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const sections = usedSections(p, t)
  const hasUsage = sections.length > 0 || Boolean(p.prepaidBalance)
  const name = getProviderDisplayName(p.provider)
  const plan = formatPlanLabel(p.planType, p.provider)
  // Why: Detailed lists every window below, so a top-right summary would repeat one of them.
  const showDetails = hasUsage && mode === 'verbose'
  const soonestReset = showDetails ? soonestResetLabel(sections, now, intlLocale, t) : null
  const poolContext = showDetails
    ? {
        poolLabels: createPoolGroupLabelIndex(p.buckets ?? []),
        bucketNames: p.buckets?.length ? new Set(p.buckets.map((bucket) => bucket.name)) : undefined
      }
    : undefined
  const pulseClass = isRefreshing ? 'animate-pulse motion-reduce:animate-none' : undefined

  return (
    <div data-usage-mode={mode} className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex items-center gap-2.5">
        <span className="flex size-5 shrink-0 items-center justify-center rounded-md border border-border bg-secondary">
          <ProviderIcon provider={p.provider} />
        </span>
        <span
          className={cn(
            'flex shrink items-center gap-0.5 text-[13px] font-medium text-foreground',
            // Why: a fixed minimum would leave a gap before the reset that follows a short name.
            showDetails ? 'min-w-0' : 'min-w-14'
          )}
        >
          <span className="truncate">
            {name}
            {selected ? (
              <span className="ml-1.5 text-xs text-muted-foreground">
                {t('auto.components.status.bar.StatusBar.ff0fbe9311', 'Active')}
              </span>
            ) : null}
            {plan ? <span className="font-normal text-muted-foreground"> · {plan}</span> : null}
          </span>
          {onRefresh ? (
            <UsageRefreshButton
              providerName={name}
              isRefreshing={isRefreshing}
              onRefresh={onRefresh}
              stopRowEvents
            />
          ) : null}
        </span>
        {!hasUsage ? (
          <>
            {/* Why wrap: the chip shows only an alert, so this row is where the message is read. */}
            <span
              className={cn('min-w-0 text-[11px] break-words text-muted-foreground', pulseClass)}
            >
              {state.statusLabel}
            </span>
            {state.note ? (
              <>
                <UsageNoteInfo note={state.note} />
                <span id={noteId} hidden>
                  {state.note}
                </span>
              </>
            ) : null}
            {p.provider === 'antigravity' ? (
              <span
                data-usage-placeholder=""
                className={cn(
                  'ml-auto w-9 shrink-0 text-right text-[12px] font-medium tabular-nums text-muted-foreground',
                  pulseClass
                )}
              >
                --
              </span>
            ) : null}
            {showSignInAction ? (
              <span
                className={cn(
                  'shrink-0 rounded-md border border-border bg-secondary px-2.5 py-0.5 text-xs text-foreground',
                  p.provider !== 'antigravity' && 'ml-auto'
                )}
              >
                {t('auto.components.status.bar.StatusBar.c35af53b73', 'Sign in')}
              </span>
            ) : null}
          </>
        ) : showDetails ? (
          <>
            {soonestReset ? (
              <span
                data-usage-reset
                className={cn('shrink-0 text-[11px] text-muted-foreground', pulseClass)}
              >
                {soonestReset}
              </span>
            ) : null}
            {action ? <span className="ml-auto shrink-0">{action}</span> : null}
          </>
        ) : (
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {action}
            <span className={pulseClass}>
              <UsageRosterRowSummary p={p} display={display} now={now} />
            </span>
          </span>
        )}
      </div>
      {accountLabel ? (
        <span className="truncate pl-[30px] text-xs text-muted-foreground" title={accountLabel}>
          {accountLabel}
        </span>
      ) : null}
      {state.detail ? (
        <span className="pl-[30px] text-[11px] break-words text-muted-foreground">
          {state.detail}
        </span>
      ) : null}
      {showDetails && sections.length > 0 ? (
        <div className={cn('flex flex-wrap items-center gap-x-2.5 gap-y-1 pl-[30px]', pulseClass)}>
          {sections.map((section) => {
            const label = shortUsageLabel(p, section, false, t, poolContext)
            return (
              <DetailMetric
                key={section.label}
                section={section}
                label={label}
                display={display}
                title={formatScopedUsageTitle(p, { ...section, label }, display, t)}
              />
            )
          })}
        </div>
      ) : showDetails && p.prepaidBalance ? (
        <div className={pulseClass}>
          <PrepaidBalanceRosterSummary balance={p.prepaidBalance} />
        </div>
      ) : null}
    </div>
  )
}
