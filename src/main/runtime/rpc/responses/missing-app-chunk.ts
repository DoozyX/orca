import type { RpcEnvelopeMeta, RpcFailure } from '../core'
import { errorResponse } from './rpc-response'

export const APP_UPDATED_RESTART_REQUIRED_CODE = 'app_updated_restart_required'

const APP_CHUNK_PATH = /(?:^|[\\/])out[\\/]main[\\/]chunks[\\/]([^\\/]+\.js)$/

function missingAppChunkName(error: unknown): string | undefined {
  if (!(error instanceof Error) || !('code' in error) || !('path' in error)) {
    return undefined
  }
  if (error.code !== 'ENOENT' || typeof error.path !== 'string') {
    return undefined
  }
  return APP_CHUNK_PATH.exec(error.path)?.[1]
}

/** A lazy import failed because an app update replaced the bundle on disk under this running process. */
export function missingAppChunkResponse(
  id: string,
  meta: RpcEnvelopeMeta,
  error: unknown
): RpcFailure | undefined {
  const chunkName = missingAppChunkName(error)
  if (!chunkName) {
    return undefined
  }
  return errorResponse(
    id,
    meta,
    APP_UPDATED_RESTART_REQUIRED_CODE,
    `Orca was updated or replaced while it was running, so a part of it (${chunkName}) is no longer on disk. Restart Orca and retry.`
  )
}
