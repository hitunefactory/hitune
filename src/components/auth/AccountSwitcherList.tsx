import React, { useState } from 'react'
import {
  CheckCircle2,
  UserPlus,
  X,
  Check,
  Loader2,
  ArrowLeftRight,
} from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { ROLE_LABELS_BN } from '../../lib/constants'
import { UserAvatar } from '../ui/UserAvatar'
import { useAccountActions } from '../../hooks/useAccountActions'
import { cn, formatBengaliNumber } from '../../lib/utils'

interface AccountSwitcherListProps {
  variant?: 'dropdown' | 'compact'
  onCloseMenu?: () => void
  onOpenAddAccount: () => void
}

export const AccountSwitcherList: React.FC<AccountSwitcherListProps> = ({
  variant = 'dropdown',
  onCloseMenu,
  onOpenAddAccount,
}) => {
  const { user, currentRole, savedAccounts, switchingAccountId } = useAuth()
  const { handleSwitchAccount, handleRemoveAccount } = useAccountActions()
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null)

  if (!user) return null

  const otherAccounts = savedAccounts.filter((acc) => acc.id !== user.id)
  const isCompact = variant === 'compact'

  return (
    <div
      className={cn(
        'rounded-xl border border-slate-800/90 overflow-hidden',
        isCompact ? 'bg-slate-900/90' : 'bg-slate-900/80 shadow-inner'
      )}
    >
      {/* Active Account Row (shown prominently in Facebook dropdown style) */}
      {!isCompact && (
        <div className="p-3 bg-gradient-to-r from-blue-950/40 via-slate-900 to-slate-900 border-b border-slate-800/80 flex items-start gap-3">
          <div className="relative shrink-0">
            <UserAvatar
              src={user.avatar_url}
              name={user.bengali_name || user.full_name}
              size="md"
              className="h-10 w-10 ring-2 ring-emerald-500/60"
            />
            <span
              className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-[#0f172a]"
              title="সক্রিয় অ্যাকাউন্ট"
            />
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-sm font-bold text-white truncate">
                {user.bengali_name || user.full_name}
              </span>
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[9px] font-bold shrink-0">
                <CheckCircle2 className="h-2.5 w-2.5" />
                সক্রিয়
              </span>
            </div>
            <div className="text-[11px] text-slate-400 truncate mt-0.5">{user.email}</div>
            <div className="mt-1.5 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-500/20 text-blue-400 border border-blue-500/30">
              {ROLE_LABELS_BN[currentRole]?.title || currentRole}
            </div>
          </div>
        </div>
      )}

      {/* Other Logged-In Accounts */}
      {otherAccounts.length > 0 && (
        <div className="border-b border-slate-800/80">
          <div className="px-3 py-1.5 flex items-center justify-between bg-slate-950/60 border-b border-slate-800/60">
            <span className="text-[10px] font-semibold text-slate-400 flex items-center gap-1.5">
              <ArrowLeftRight className="h-3 w-3 text-blue-400" />
              <span>অন্যান্য অ্যাকাউন্টে সুইচ করুন</span>
            </span>
            <span className="text-[10px] font-bold text-blue-400">
              {formatBengaliNumber(otherAccounts.length)} টি
            </span>
          </div>

          <div className={cn('divide-y divide-slate-800/50 overflow-y-auto', isCompact ? 'max-h-40' : 'max-h-52')}>
            {otherAccounts.map((acc) => {
              const displayName = acc.bengali_name || acc.full_name
              const activeRole = acc.preferred_role || acc.role
              const roleConf = ROLE_LABELS_BN[activeRole] || ROLE_LABELS_BN[acc.role]
              const isSwitching = switchingAccountId === acc.id
              const isConfirmingRemove = confirmRemoveId === acc.id

              return (
                <div
                  key={acc.id}
                  className={cn(
                    'flex items-center gap-2 transition group',
                    isCompact ? 'px-2.5 py-2' : 'px-3 py-2.5',
                    'hover:bg-slate-800/70'
                  )}
                >
                  <button
                    type="button"
                    disabled={Boolean(switchingAccountId)}
                    onClick={() => {
                      setConfirmRemoveId(null)
                      handleSwitchAccount(acc.id, onCloseMenu)
                    }}
                    className="flex-1 flex items-center gap-2.5 min-w-0 text-left cursor-pointer disabled:opacity-60"
                  >
                    <UserAvatar
                      src={acc.avatar_url}
                      name={displayName}
                      size="sm"
                      className={cn(isCompact ? 'h-7 w-7' : 'h-8 w-8', 'ring-1 ring-slate-700')}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold text-slate-100 group-hover:text-white truncate">
                        {displayName}
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400 truncate">
                        <span className="text-blue-400/90 font-medium truncate">
                          {roleConf?.title || acc.role}
                        </span>
                        {!isCompact && (
                          <>
                            <span className="text-slate-600">•</span>
                            <span className="truncate">{acc.email}</span>
                          </>
                        )}
                      </div>
                    </div>

                    {isSwitching && (
                      <Loader2 className="h-3.5 w-3.5 text-blue-400 animate-spin shrink-0" />
                    )}
                  </button>

                  {/* 2-tap remove button prevents accidental sign-out on mobile */}
                  {isConfirmingRemove ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmRemoveId(null)
                          handleRemoveAccount(acc.id, onCloseMenu)
                        }}
                        className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold flex items-center gap-0.5 cursor-pointer"
                        title="অ্যাকাউন্ট সরানো নিশ্চিত করুন"
                      >
                        <Check className="h-2.5 w-2.5" />
                        <span>সরান</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveId(null)}
                        className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] cursor-pointer"
                        title="বাতিল"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setConfirmRemoveId(acc.id)
                      }}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition shrink-0 cursor-pointer"
                      title="তালিকা থেকে অ্যাকাউন্ট সরান"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Add Another Account Button */}
      <button
        type="button"
        onClick={() => {
          onCloseMenu?.()
          onOpenAddAccount()
        }}
        className={cn(
          'w-full flex items-center gap-2.5 text-left hover:bg-slate-800/70 transition cursor-pointer',
          isCompact ? 'px-2.5 py-2' : 'px-3 py-2.5'
        )}
      >
        <div
          className={cn(
            'rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/30 flex items-center justify-center shrink-0',
            isCompact ? 'h-7 w-7' : 'h-8 w-8'
          )}
        >
          <UserPlus className={cn(isCompact ? 'h-3.5 w-3.5' : 'h-4 w-4')} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-xs font-semibold text-blue-400">
            আরেকটি অ্যাকাউন্ট যোগ করুন
          </div>
          {!isCompact && (
            <div className="text-[10px] text-slate-400 truncate">
              একাধিক আইডি লগইন রেখে এক ক্লিকে সুইচ করুন
            </div>
          )}
        </div>
      </button>
    </div>
  )
}
