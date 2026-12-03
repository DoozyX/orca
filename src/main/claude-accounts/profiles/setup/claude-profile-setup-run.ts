import { isAgentStatusHooksEnabledForAgent } from '../../../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import { getClaudeAgentViewService } from '../../../claude/agent-view/agent-view-service'
import { probeRecentClaudeCliVersion } from '../../../claude/cli-capabilities/claude-hook-event-versions'
import { resolveClaudeCommand } from '../../../codex-cli/command'
import type { ClaudeProfileDescriptor } from '../claude-profile-paths'
import type { ClaudeProfileSetupReport } from './claude-profile-setup'
import { runClaudeProfileSetupInWorker } from './claude-profile-setup-worker'

/** One account folder's setup, then its agent-view profile once the folder is usable. */
export async function runClaudeProfileSetup(input: {
  dataRoot: string
  profile: ClaudeProfileDescriptor
  userHome: string
  userConfigDir: string | undefined
  getSettings: () => Parameters<typeof isAgentStatusHooksEnabledForAgent>[0]
  runSetup?: typeof runClaudeProfileSetupInWorker
}): Promise<ClaudeProfileSetupReport> {
  const { dataRoot, profile } = input
  const hooksOn = (): boolean => isAgentStatusHooksEnabledForAgent(input.getSettings(), 'claude')
  const claudeVersion = hooksOn() ? await probeRecentClaudeCliVersion(resolveClaudeCommand()) : null
  // Re-read after the probe: a Remove may have landed while it ran.
  const hooks = hooksOn()
  const report = await (input.runSetup ?? runClaudeProfileSetupInWorker)({
    dataRoot,
    profile,
    userHome: input.userHome,
    userConfigDir: input.userConfigDir,
    hooks,
    claudeVersion: claudeVersion ?? undefined
  })
  // A Remove during setup already ran, so take back what the worker just wrote.
  if (hooks && !hooksOn()) {
    // Lazy: the hook installer stays off the startup module graph (#51052).
    const { claudeHookService } = await import('../../../claude/hook-service')
    claudeHookService.removeProfileHooks(profile.home)
  }
  if (report.outcome === 'prepared') {
    await getClaudeAgentViewService(dataRoot).prepareProfile(profile.home)
  }
  if (report.outcome === 'refused' || report.warnings.length > 0) {
    console.warn('[claude-profile] Account setup was incomplete:', report)
  }
  return report
}
