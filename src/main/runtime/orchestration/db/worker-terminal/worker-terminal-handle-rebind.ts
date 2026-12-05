import type { OrchestrationDb } from '../orchestration-db'

/** A graph reload remints a live pane's handle; the creation custody row follows it only for the same owner, old handle and process. */
export function rebindWorkerTerminalResourceHandle(
  this: OrchestrationDb,
  params: { dispatchId: string; fromHandle: string; toHandle: string; processIncarnation: string }
): boolean {
  // A brief carried on the launch line binds the dispatch before the wait, so its rows move too.
  this.db
    .prepare(
      'UPDATE dispatch_contexts SET assignee_handle = ? WHERE id = ? AND assignee_handle = ?'
    )
    .run(params.toHandle, params.dispatchId, params.fromHandle)
  this.db
    .prepare(
      `UPDATE worker_dispatches SET agent_terminal_handle = ?
        WHERE dispatch_id = ? AND agent_terminal_handle = ?`
    )
    .run(params.toHandle, params.dispatchId, params.fromHandle)
  return (
    this.db
      .prepare(
        `UPDATE worker_terminal_resources
            SET terminal_handle = ?, updated_at = datetime('now')
          WHERE owner_dispatch_id = ? AND terminal_handle = ? AND process_incarnation = ?`
      )
      .run(params.toHandle, params.dispatchId, params.fromHandle, params.processIncarnation)
      .changes === 1
  )
}
