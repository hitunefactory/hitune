import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { canRoleAccessPath } from '../lib/accountStorage'
import { ROLE_LABELS_BN } from '../lib/constants'

export function dispatchAccountToast(message: string) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent('hitune:account-toast', { detail: { message } }))
}

/**
 * Shared multi-account navigation & session actions used by Header and Sidebar.
 */
export function useAccountActions() {
  const {
    user,
    savedAccounts,
    switchingAccountId,
    switchAccount,
    removeAccount,
    logoutCurrentAccount,
    logout,
  } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  const navigateIfRestricted = (targetRole: string, targetRoles: string[]) => {
    if (!canRoleAccessPath(location.pathname, targetRole as any, targetRoles as any)) {
      navigate('/', { replace: true })
    }
  }

  const handleSwitchAccount = async (accountId: string, onDone?: () => void) => {
    const res = await switchAccount(accountId)
    if (res.success && res.profile) {
      const displayName = res.profile.bengali_name || res.profile.full_name
      const activeRole = res.switchedRole || res.profile.role
      const roleTitle = ROLE_LABELS_BN[activeRole]?.title || activeRole
      navigateIfRestricted(activeRole, res.profile.roles)
      onDone?.()
      dispatchAccountToast(`অ্যাকাউন্ট পরিবর্তন হয়েছে: ${displayName} (${roleTitle})`)
      return { success: true }
    }

    if (res.error) {
      dispatchAccountToast(res.error)
    }
    return { success: false, error: res.error }
  }

  const handleRemoveAccount = async (accountId: string, onDone?: () => void) => {
    const wasActive = user?.id === accountId
    const res = await removeAccount(accountId)

    if (!wasActive) {
      dispatchAccountToast('অ্যাকাউন্টটি তালিকা থেকে সরানো হয়েছে')
      return
    }

    if (res.switchedTo) {
      const displayName = res.switchedTo.bengali_name || res.switchedTo.full_name
      navigateIfRestricted(res.switchedTo.role, res.switchedTo.roles)
      onDone?.()
      dispatchAccountToast(`বর্তমান আইডি লগআউট — ${displayName} চালু হয়েছে`)
    } else {
      onDone?.()
      navigate('/login', { replace: true })
    }
  }

  const handleLogoutCurrent = async (onDone?: () => void) => {
    const res = await logoutCurrentAccount()
    if (res.switchedTo) {
      const displayName = res.switchedTo.bengali_name || res.switchedTo.full_name
      navigateIfRestricted(res.switchedTo.role, res.switchedTo.roles)
      onDone?.()
      dispatchAccountToast(`অ্যাকাউন্ট লগআউট হয়েছে — ${displayName} এ সুইচ করা হয়েছে`)
    } else {
      onDone?.()
      navigate('/login', { replace: true })
    }
  }

  const handleLogoutAll = async (onDone?: () => void) => {
    await logout()
    onDone?.()
    navigate('/login', { replace: true })
  }

  return {
    user,
    savedAccounts,
    switchingAccountId,
    handleSwitchAccount,
    handleRemoveAccount,
    handleLogoutCurrent,
    handleLogoutAll,
  }
}
