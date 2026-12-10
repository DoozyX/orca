import { afterEach, describe, expect, it } from 'vitest'
import { installClaudeProfileRouter } from '../../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { ClaudeProfileRouter } from '../../../claude-accounts/profiles/routing/claude-profile-router'
import {
  createClaudeAutomaticTerminalAdapter,
  type AutomaticTerminalRuntime
} from './automatic-terminal-adapters'

function paneIn(worktreeId: string) {
  const pty = { connected: true, connectionId: null, ptyId: 'pty', worktreeId }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: paneForKey reads only these members
  const runtime = {
    getPtyRecordForPaneKey: () => pty,
    claudePaneOf: () => ({ pty, session: { key: 'session_id', id: 's' } }),
    handleByPtyId: new Map(),
    claudeAgentTeams: { holdsHandle: () => false }
  } as unknown as AutomaticTerminalRuntime
  return createClaudeAutomaticTerminalAdapter(runtime).paneForKey?.('tab:leaf')
}

describe('automatic switching and per-project Claude accounts', () => {
  afterEach(() => installClaudeProfileRouter(undefined))

  it('never restarts a pane whose project names its own account', () => {
    installClaudeProfileRouter(
      new ClaudeProfileRouter({
        getSettings: () => ({
          claudeManagedAccounts: [],
          activeClaudeManagedAccountId: null,
          agentStatusHooksEnabled: false,
          disabledTuiAgents: []
        }),
        dataRoot: '/unused',
        env: {},
        assignment: (workspaceId) => ({
          projectId: workspaceId,
          assignment:
            workspaceId === 'assigned'
              ? { accountId: 'a', source: { kind: 'project', repoId: 'r', name: 'r' } }
              : null
        })
      })
    )

    expect(paneIn('assigned')?.cannotFollow).toBe(true)
    expect(paneIn('unassigned')?.cannotFollow).toBeUndefined()
  })
})
