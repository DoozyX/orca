import type { ClaudeAccountScope } from '../../../../shared/claude-account-assignment'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { runClaudeProfileSetupInWorker } from '../setup/claude-profile-setup-worker'

export type ClaudeProfileRouterSettings = Pick<
  GlobalSettings,
  | 'claudeManagedAccounts'
  | 'activeClaudeManagedAccountId'
  | 'activeClaudeManagedAccountIdsByRuntime'
  | 'agentStatusHooksEnabled'
  | 'disabledTuiAgents'
>

export type ClaudeProfileRouterArgs = {
  getSettings: () => ClaudeProfileRouterSettings
  dataRoot: string
  userHome?: string
  env?: NodeJS.ProcessEnv
  runSetup?: typeof runClaudeProfileSetupInWorker
  refreshWaitMs?: number
  /** The project a workspace belongs to and the account assigned to it; throws while the catalog is unloaded. */
  assignment?: (workspaceId: string) => ClaudeAccountScope | null
}
