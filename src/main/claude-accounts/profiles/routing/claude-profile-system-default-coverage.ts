import type { ClaudeProfileRouter } from './claude-profile-router'
import { isSameClaudeLogin } from '../../sign-in/claude-account-folder'

/** Reuse a matching System default login until a legacy account signs in separately. */
export function claudeCoveredBySystemDefault(
  router: Pick<ClaudeProfileRouter, 'accountLogin' | 'savedAccount' | 'systemDefaultLogin'>,
  accountId: string
): boolean {
  if (router.accountLogin(accountId)) {
    return false
  }
  const saved = router.savedAccount(accountId)
  const systemDefault = router.systemDefaultLogin()
  return Boolean(saved && systemDefault && isSameClaudeLogin(saved, systemDefault))
}
