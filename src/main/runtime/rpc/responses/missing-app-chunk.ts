import { resolveMainBundleDir } from '../../../worker-threads/worker-thread-entry-path'
import type { RpcEnvelopeMeta, RpcFailure } from '../core'
import { errorResponse } from './rpc-response'

export const APP_UPDATED_RESTART_REQUIRED_CODE = 'app_updated_restart_required'

// Fs errors name app.asar.unpacked while __dirname names app.asar; compare them as one root.
function comparable(path: string): string {
  return path.replace(/\\/g, '/').replace('app.asar.unpacked', 'app.asar').replace(/\/+$/, '')
}

function isErrnoPath(error: unknown): error is Error & { code: unknown; path: unknown } {
  return error instanceof Error && 'code' in error && 'path' in error
}

/** The chunk file name when `error` is ENOENT on a file directly inside this running bundle's chunks dir. */
function missingAppChunkName(error: unknown, bundleDir: string): string | undefined {
  if (!isErrnoPath(error) || error.code !== 'ENOENT' || typeof error.path !== 'string') {
    return undefined
  }
  const chunksPrefix = `${comparable(bundleDir)}/chunks/`
  const path = comparable(error.path)
  const name = path.slice(chunksPrefix.length)
  return path.startsWith(chunksPrefix) && /^[^/]+\.js$/.test(name) ? name : undefined
}

/** A lazy import failed because an app update replaced the bundle on disk under this running process. */
export function missingAppChunkResponse(
  id: string,
  meta: RpcEnvelopeMeta,
  error: unknown,
  bundleDir: string = resolveMainBundleDir(__dirname)
): RpcFailure | undefined {
  const chunkName = missingAppChunkName(error, bundleDir)
  if (!chunkName) {
    return undefined
  }
  return errorResponse(
    id,
    meta,
    APP_UPDATED_RESTART_REQUIRED_CODE,
    `Orca was updated or replaced while it was running, so a part of it (${chunkName}) is no longer on disk. Restart Orca on the host that reported this and retry.`
  )
}
