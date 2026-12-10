import type { RuntimePtyWorktreeRecord } from '../../terminal/records/runtime-terminal-state-records'
import type { AutomaticTerminalRuntime } from './automatic-terminal-adapters'

export const isLocalLivePty = (
  pty: RuntimePtyWorktreeRecord | undefined
): pty is RuntimePtyWorktreeRecord =>
  Boolean(pty?.connected && pty.connectionId === null && !pty.isWsl && !pty.wslDistro)

export const liveSnapshotGuards = (
  rt: AutomaticTerminalRuntime,
  agent: 'claude' | 'antigravity'
) => ({
  ptyIds: function* (): Iterable<string> {
    for (const [ptyId, pty] of rt.ptysById) {
      if (isLocalLivePty(pty)) {
        yield ptyId
      }
    }
  },
  ...(rt.getAgentStatusRowsForSessionId
    ? {
        sessionRowPaneKeys: (sessionId: string): string[] =>
          rt.getAgentStatusRowsForSessionId!(sessionId)
            .filter((row) => row.agentType === agent && row.providerSession?.id === sessionId)
            .map((row) => row.paneKey)
      }
    : {})
})
