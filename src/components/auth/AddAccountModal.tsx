import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import {
  X,
  Mail,
  Lock,
  Eye,
  EyeOff,
  UserPlus,
  ArrowRight,
  CheckCircle2,
  Users,
} from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { ROLE_LABELS_BN } from '../../lib/constants'
import { UserAvatar } from '../ui/UserAvatar'
import { useBackOverlay } from '../../hooks/useBackOverlay'
import { dispatchAccountToast } from '../../hooks/useAccountActions'

interface AddAccountModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess?: () => void
}

const AddAccountModalBody: React.FC<Omit<AddAccountModalProps, 'isOpen'>> = ({
  onClose,
  onSuccess,
}) => {
  const { user, savedAccounts, addAccount } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useBackOverlay(true, onClose)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)

    try {
      const res = await addAccount(email, password)
      if (res.success && res.profile) {
        const displayName = res.profile.bengali_name || res.profile.full_name
        const roleTitle = ROLE_LABELS_BN[res.profile.role]?.title || res.profile.role
        onClose()
        onSuccess?.()
        dispatchAccountToast(`নতুন অ্যাকাউন্ট যুক্ত ও সক্রিয় হয়েছে: ${displayName} (${roleTitle})`)
      } else {
        setError(res.error || 'অ্যাকাউন্ট যুক্ত করা যায়নি। তথ্য যাচাই করে আবার চেষ্টা করুন।')
      }
    } catch (err: any) {
      setError(err?.message || 'অ্যাকাউন্ট যোগ করতে সমস্যা হয়েছে')
    } finally {
      setSubmitting(false)
    }
  }

  const modalContent = (
    <div
      className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div
        className="bg-[#0f172a] border border-slate-700/80 rounded-3xl max-w-md w-full my-auto shadow-2xl shadow-black/80 overflow-hidden animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between bg-[#0b1120]">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-blue-500/20 text-blue-400 flex items-center justify-center ring-1 ring-blue-500/30 shrink-0">
              <UserPlus className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                আরেকটি অ্যাকাউন্ট যোগ করুন
              </h2>
              <p className="text-[11px] text-slate-400">
                বর্তমান অ্যাকাউন্ট লগআউট ছাড়াই নতুন আইডি যুক্ত করুন
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-4">
          {/* Active & Linked Info Banner */}
          {user && (
            <div className="p-3 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-2">
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <Users className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                <span>
                  বর্তমানে <strong className="text-white">{user.bengali_name || user.full_name}</strong> সক্রিয় আছেন
                  {savedAccounts.length > 1 ? ` (মোট ${savedAccounts.length}টি আইডি যুক্ত)` : ''}
                </span>
              </div>
              {savedAccounts.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  {savedAccounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-full bg-slate-950 border border-slate-800 text-[10px] text-slate-300"
                    >
                      <UserAvatar
                        src={acc.avatar_url}
                        name={acc.bengali_name || acc.full_name}
                        size="sm"
                        className="h-4 w-4 text-[9px] ring-1"
                      />
                      <span className="truncate max-w-[110px]">
                        {acc.bengali_name || acc.full_name}
                      </span>
                      {acc.id === user.id && (
                        <CheckCircle2 className="h-3 w-3 text-emerald-400 shrink-0" />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs leading-relaxed">
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">অ্যাকাউন্টের ইমেইল</label>
            <div className="relative">
              <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="staff-email@hitunefactory.com"
                required
                autoFocus
                className="w-full pl-10 pr-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 transition"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">পাসওয়ার্ড</label>
            <div className="relative">
              <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                className="w-full pl-10 pr-10 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 transition"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 p-1 cursor-pointer"
                title={showPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold rounded-xl border border-slate-800 transition cursor-pointer"
            >
              বাতিল
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl shadow-lg shadow-blue-600/30 transition transform active:scale-95 cursor-pointer disabled:opacity-50"
            >
              <span>{submitting ? 'যাচাই করা হচ্ছে...' : 'লগইন ও অ্যাকাউন্ট যোগ করুন'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </form>
      </div>
    </div>
  )

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body)
  }

  return modalContent
}

export const AddAccountModal: React.FC<AddAccountModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  if (!isOpen) return null
  return <AddAccountModalBody onClose={onClose} onSuccess={onSuccess} />
}
