import { runWithFinally } from '@/lib/run-with-finally'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useFloatingWorkspaceShortcutLabel } from '@/lib/keyboard/with-shortcut-hint'
import { useAppStore } from '../../../store/index'
import { selectFloatingWorkspaceHasUnread } from '../../../store/workspaces/floating/floating-workspace-unread-selector'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { normalizeUsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { normalizeStatusBarUsageMode } from '../../../../../shared/status-bar/status-bar-usage-mode'
import { isStatusBarItemAvailable } from './status-bar-agent-gating'
import {
  getVisibleUsageProvider,
  isAnyUsageProviderFetching,
  isUsageEmptyState
} from './status-bar-provider-visibility'
import { usageRowSignInOpensSettings } from '../usage/usage-provider-settings-target'
import { useStatusBarMenuFocusHandoff } from '../usage/ProviderDetailsMenu'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import { useUsageSettingsNavigation } from '../use-usage-settings-navigation'
import { useAccountUsageRoster } from '../use-account-usage-roster'
import { buildAccountUsageRoster } from '../account-usage-roster'
import { useActiveWorkspaceClaudeAssignment } from '../../claude-account-assignment/use-active-workspace-claude-assignment'
import { isOwnerNotSetUpPlaceholder } from '../usage/owner-usage-rate-limits'
import { getUsageOwnerHostScope } from '../usage/use-owner-usage-rate-limits'
import {
  disableAntigravityUsageMeter,
  enableAntigravityUsageMeter
} from '../usage/AntigravityUsageDisclaimerDialog'
import { useTranslate } from '@/i18n/use-translate'

export function useStatusBarController(floatingTerminalOpen: boolean) {
  const t = useTranslate()
  const floatingTerminalShortcut = useFloatingWorkspaceShortcutLabel('floatingTerminal.toggle')
  // Why: with a remote account owner the agents run there, so its usage is the one to show.
  const { rateLimits, remoteOwner, accounts, ownerKey, ownerUsage, refreshUsage, refreshPreviews } =
    useAccountUsageRoster()
  const remoteOwned = remoteOwner !== null
  const claudeAssignment = useActiveWorkspaceClaudeAssignment()
  const settings = useAppStore((s) => s.settings)
  const usagePercentageDisplay = normalizeUsagePercentageDisplay(
    useAppStore((s) => s.usagePercentageDisplay)
  )
  const statusBarUsageMode = normalizeStatusBarUsageMode(useAppStore((s) => s.statusBarUsageMode))
  const setStatusBarUsageMode = useAppStore((s) => s.setStatusBarUsageMode)
  const [usageMenuOpen, setUsageMenuOpen] = useState(false)
  const { hostScope, handleManageAccounts, handleUsageDetails, handleOpenProviderAccounts } =
    useUsageSettingsNavigation(remoteOwner, () => setUsageMenuOpen(false))
  const usageMenuFocusHandoff = useStatusBarMenuFocusHandoff()
  const statusBarVisible = useAppStore((s) => s.statusBarVisible)
  const statusBarItems = useAppStore((s) => s.statusBarItems)
  const recordFeatureInteraction = useAppStore((s) => s.recordFeatureInteraction)
  // Why: reuse the floating-button's unread dot so activity shows for either trigger location (see FloatingTerminalToggleButton).
  const hasFloatingUnread = useAppStore(selectFloatingWorkspaceHasUnread)
  const floatingTerminalEnabled = settings?.floatingTerminalEnabled === true
  const floatingTerminalTriggerLocation =
    settings?.floatingTerminalTriggerLocation ?? 'floating-button'
  // Why: gate per-CLI bars on PATH detection so an uninstalled agent isn't shown a noisy empty bar (auto re-shows when installed).
  const localDetectedAgentIds = useAppStore((s) => s.detectedAgentIds)
  // Why: PATH detection describes this viewer, not the remote host whose bars are shown.
  const detectedAgentIds = remoteOwned ? null : localDetectedAgentIds
  const ensureDetectedAgents = useAppStore((s) => s.ensureDetectedAgents)
  // Why: pet segment is driven purely by experimentalPet, not statusBarItems, to avoid double-toggling the surface (see design doc).
  const petEnabled = useAppStore((s) => s.settings?.experimentalPet === true)
  const toggleStatusBarItem = useAppStore((s) => s.toggleStatusBarItem)
  const usageEmptyStateDismissed = useAppStore((s) => s.usageEmptyStateDismissed)
  const mountedRef = useRef(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPoint, setMenuPoint] = useState({ x: 0, y: 0 })
  const [antigravityDisclaimerOpen, setAntigravityDisclaimerOpen] = useState(false)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  useEffect(() => {
    const closeMenu = (): void => setMenuOpen(false)
    window.addEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
    return () => window.removeEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
  }, [])
  useEffect(() => {
    void ensureDetectedAgents()
  }, [ensureDetectedAgents])

  const refreshDetectedAgents = useAppStore((s) => s.refreshDetectedAgents)
  const handleRefresh = useCallback(async () => {
    if (isRefreshing || getUsageOwnerHostScope(remoteOwner) === null) {
      return
    }
    setIsRefreshing(true)
    await runWithFinally(
      async () => {
        // Why: re-run PATH detection so a freshly-installed/removed CLI's bar appears/hides without restarting Orca.
        await Promise.all([
          refreshUsage(),
          refreshDetectedAgents(undefined, { wakeWslDistro: true, userInitiated: true })
        ])
      },
      () => {
        if (mountedRef.current) {
          setIsRefreshing(false)
        }
      }
    )
  }, [isRefreshing, remoteOwner, refreshUsage, refreshDetectedAgents])

  if (!statusBarVisible) {
    return null
  }

  const { claude, codex, opencodeGo, kimi, antigravity, minimax, grok, cursor, zcode } = rateLimits
  const { omp, muse } = rateLimits
  const antigravityUsageEnabled = settings?.antigravityUsageEnabled === true
  const usageProviders = {
    claude,
    codex,
    opencodeGo,
    kimi,
    antigravity,
    minimax,
    grok,
    cursor,
    omp,
    zcode,
    muse
  }

  // Opt-in Antigravity usage requires explicit consent plus the status-bar toggle and detected CLI.
  const antigravityUsageConfigured =
    !remoteOwned &&
    antigravityUsageEnabled &&
    statusBarItems.includes('antigravity') &&
    isStatusBarItemAvailable('antigravity', detectedAgentIds)
  // Use owner-specific durable setup flags; viewer credentials cannot establish remote configuration.
  const usageSettings = {
    ...(remoteOwned ? {} : settings),
    claudeManagedAccounts: accounts.claude.accounts,
    codexManagedAccounts: accounts.codex.accounts,
    antigravityUsageConfigured,
    minimaxCookieConfigured: rateLimits.minimaxCookieConfigured,
    minimaxApiKeyConfigured: rateLimits.minimaxApiKeyConfigured,
    opencodeGoApiKeyConfigured: rateLimits.opencodeGoApiKeyConfigured,
    grokAuthConfigured: rateLimits.grokAuthConfigured,
    cursorAuthConfigured: rateLimits.cursorAuthConfigured,
    zcodePlanApiKeyConfigured: rateLimits.zcodePlanApiKeyConfigured
  }
  const visibleClaude = getVisibleUsageProvider('claude', claude, usageSettings)
  const visibleCodex = getVisibleUsageProvider('codex', codex, usageSettings)
  const visibleKimi = getVisibleUsageProvider('kimi', kimi, usageSettings)
  const visibleAntigravity = getVisibleUsageProvider('antigravity', antigravity, usageSettings)
  const visibleMiniMax = getVisibleUsageProvider('minimax', minimax, usageSettings)
  const visibleGrok = getVisibleUsageProvider('grok', grok, usageSettings)
  const visibleCursor = getVisibleUsageProvider('cursor', cursor, usageSettings)
  const visibleOmp = getVisibleUsageProvider('omp', omp, usageSettings)
  const visibleZcode = getVisibleUsageProvider('zcode', zcode, usageSettings)
  const visibleMuse = getVisibleUsageProvider('muse', muse, usageSettings)
  const showCliProvider = (
    id: 'claude' | 'codex' | 'kimi' | 'grok' | 'omp' | 'muse',
    visible: ProviderRateLimits | null
  ): boolean =>
    visible !== null &&
    statusBarItems.includes(id) &&
    isStatusBarItemAvailable(id, detectedAgentIds)
  const showClaude = showCliProvider('claude', visibleClaude)
  const showCodex = showCliProvider('codex', visibleCodex)
  const showKimi = showCliProvider('kimi', visibleKimi)
  const showAntigravity =
    visibleAntigravity !== null &&
    (remoteOwned || antigravityUsageEnabled) &&
    statusBarItems.includes('antigravity') &&
    isStatusBarItemAvailable('antigravity', detectedAgentIds)
  // MiniMax supports cookie/API-key usage without an installed CLI.
  const showMiniMax = visibleMiniMax !== null && statusBarItems.includes('minimax')
  const showGrok = showCliProvider('grok', visibleGrok)
  // Cursor IDE sessions can supply usage without cursor-agent on PATH.
  const showCursor = visibleCursor !== null && statusBarItems.includes('cursor')
  const showOmp = showCliProvider('omp', visibleOmp)
  // A saved ZCode Coding Plan key establishes usage independently of CLI detection.
  const showZcode =
    visibleZcode !== null &&
    statusBarItems.includes('zcode') &&
    (rateLimits.zcodePlanApiKeyConfigured || isStatusBarItemAvailable('zcode', detectedAgentIds))
  const showMuse = showCliProvider('muse', visibleMuse)
  // OpenCode Go usage can use web credentials independently of CLI detection.
  const visibleOpencodeGo = getVisibleUsageProvider('opencode-go', opencodeGo, usageSettings)
  const showOpencodeGo = visibleOpencodeGo !== null && statusBarItems.includes('opencode-go')
  // Show the off-by-default notice row whenever local agy is detected and opt-in usage is off.
  const showAntigravityUsageNotice =
    !remoteOwned && !antigravityUsageEnabled && detectedAgentIds?.includes('antigravity') === true
  const showSsh = statusBarItems.includes('ssh')
  const showResourceUsage = statusBarItems.includes('resource-usage')
  const showPorts = statusBarItems.includes('ports')
  const showGitBlame = statusBarItems.includes('git-blame')
  const showFloatingTerminalToggle =
    floatingTerminalEnabled && floatingTerminalTriggerLocation === 'status-bar'
  const hasVisibleUsageMeters = [
    showClaude,
    showCodex,
    showOpencodeGo,
    showKimi,
    showAntigravity,
    showMiniMax,
    showGrok,
    showCursor,
    showOmp,
    showZcode,
    showMuse
  ].some(Boolean)
  const anyVisible = hasVisibleUsageMeters || showResourceUsage
  const isEmptyUsageState = isUsageEmptyState(usageProviders, usageSettings)
  const showEmptyUsageCta = isEmptyUsageState && !usageEmptyStateDismissed
  const anyFetching = isAnyUsageProviderFetching(usageProviders)

  const floatingTerminalActionLabel = floatingTerminalOpen
    ? t('auto.components.status.bar.floatingWorkspace.minimize', 'Minimize Floating Workspace')
    : t('auto.components.status.bar.floatingWorkspace.show', 'Show Floating Workspace')
  const showFloatingWorkspaceAttentionDot = !floatingTerminalOpen && hasFloatingUnread

  // Respect per-item visibility in the roster so its trigger cannot bypass hidden status items.
  const rosterProviders = [
    showClaude ? visibleClaude : null,
    showCodex ? visibleCodex : null,
    showAntigravity ? visibleAntigravity : null,
    showOpencodeGo ? visibleOpencodeGo : null,
    showKimi ? visibleKimi : null,
    showMiniMax ? visibleMiniMax : null,
    showGrok ? visibleGrok : null,
    showCursor ? visibleCursor : null,
    showOmp ? visibleOmp : null,
    showZcode ? visibleZcode : null,
    showMuse ? visibleMuse : null
  ]
    .filter((p): p is ProviderRateLimits => p !== null)
    // Why: the usage row clips from the end, so placeholders give way first.
    .sort((a, b) => Number(isOwnerNotSetUpPlaceholder(a)) - Number(isOwnerNotSetUpPlaceholder(b)))

  const usageEntries = buildAccountUsageRoster({
    providers: rosterProviders,
    accounts,
    rateLimits,
    ownerKey,
    claudeAssignment: remoteOwned ? null : claudeAssignment
  })

  const canSignInFromUsageRow = (provider: ProviderRateLimits['provider']): boolean =>
    hostScope !== null && usageRowSignInOpensSettings(provider, settings)
  const handleUsageMenuOpenChange = (nextOpen: boolean): void => {
    if (nextOpen) {
      usageMenuFocusHandoff.reset()
      recordFeatureInteraction('usage-tracking')
      void refreshPreviews()
    }
    setUsageMenuOpen(nextOpen)
  }

  const handleRequestEnableAntigravityUsage = (): void => {
    setUsageMenuOpen(false)
    setMenuOpen(false)
    setAntigravityDisclaimerOpen(true)
  }
  const handleConfirmEnableAntigravityUsage = (): void => {
    enableAntigravityUsageMeter(t)
  }
  const handleDisableAntigravityUsage = (): void => {
    setUsageMenuOpen(false)
    disableAntigravityUsageMeter(t)
  }

  return {
    antigravityDisclaimerOpen,
    antigravityUsageEnabled,
    anyFetching: anyFetching || usageEntries.some((entry) => entry.isFetching),
    anyVisible,
    canSignInFromUsageRow,
    detectedAgentIds,
    floatingTerminalActionLabel,
    floatingTerminalShortcut,
    handleConfirmEnableAntigravityUsage,
    handleDisableAntigravityUsage,
    handleManageAccounts,
    handleOpenProviderAccounts,
    handleRefresh,
    handleRequestEnableAntigravityUsage,
    handleUsageDetails,
    handleUsageMenuOpenChange,
    hasVisibleUsageMeters,
    isEmptyUsageState,
    isRefreshing,
    menuOpen,
    menuPoint,
    ownerUsage,
    petEnabled,
    recordFeatureInteraction,
    remoteOwner,
    rosterProviders,
    setAntigravityDisclaimerOpen,
    setMenuOpen,
    setMenuPoint,
    setStatusBarUsageMode,
    showAntigravityUsageNotice,
    showEmptyUsageCta,
    showFloatingTerminalToggle,
    showFloatingWorkspaceAttentionDot,
    showGitBlame,
    showPorts,
    showResourceUsage,
    showSsh,
    statusBarItems,
    statusBarUsageMode,
    toggleStatusBarItem,
    usageEntries,
    usageMenuFocusHandoff,
    usageMenuOpen,
    usagePercentageDisplay
  }
}

export type StatusBarController = NonNullable<ReturnType<typeof useStatusBarController>>
