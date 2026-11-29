import React, { useState, useEffect } from 'react'
import { BellRing, Smartphone, X, CheckCircle2 } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import {
  isWebPushSupported,
  isIosNeedsInstallForPush,
  isPushOptedOut,
  isPushPromptDismissed,
  dismissPushPromptForSession,
  subscribeUserToPush,
} from '../../lib/pushNotifications'
import { playNotificationChime } from '../../lib/notificationSound'

export const PushNotificationBanner: React.FC = () => {
  const { user } = useAuth()
  const [visible, setVisible] = useState(false)
  const [iosGuide, setIosGuide] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  useEffect(() => {
    const evaluateVisibility = () => {
      if (!user) {
        setVisible(false)
        return
      }
      if (isIosNeedsInstallForPush()) {
        setIosGuide(true)
        setVisible(!isPushPromptDismissed())
        return
      }
      setIosGuide(false)
      if (!isWebPushSupported() || isPushOptedOut() || isPushPromptDismissed()) {
        setVisible(false)
        return
      }
      setVisible(Notification.permission === 'default')
    }

    evaluateVisibility()
    window.addEventListener('hitune:push-status-changed', evaluateVisibility)
    return () => window.removeEventListener('hitune:push-status-changed', evaluateVisibility)
  }, [user])

  if (!visible && !successMsg) return null

  const handleEnable = async () => {
    if (!user || loading) return
    setLoading(true)
    setErrorMsg(null)
    const res = await subscribeUserToPush(user.id)
    setLoading(false)

    if (res.ok) {
      playNotificationChime({ force: true })
      setVisible(false)
      setSuccessMsg('পুশ নোটিফিকেশন চালু হয়েছে! এখন অ্যাপ বন্ধ থাকলেও নোটিফিকেশন পাবেন।')
      window.setTimeout(() => setSuccessMsg(null), 4500)
    } else {
      setErrorMsg(res.error || 'পুশ চালু করা যায়নি')
    }
  }

  const handleDismiss = () => {
    dismissPushPromptForSession()
    setVisible(false)
  }

  if (successMsg) {
    return (
      <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 flex items-center gap-2.5 text-xs text-emerald-300 shadow-lg animate-in fade-in">
        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
        <span className="font-medium">{successMsg}</span>
      </div>
    )
  }

  return (
    <div className="rounded-2xl bg-gradient-to-r from-blue-950/75 via-slate-900/90 to-indigo-950/75 border border-blue-500/35 px-3.5 py-2.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-lg shadow-blue-950/30">
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        <div className="h-8 w-8 rounded-xl bg-blue-500/20 border border-blue-500/30 text-blue-400 flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
          {iosGuide ? <Smartphone className="h-4 w-4" /> : <BellRing className="h-4 w-4 animate-pulse" />}
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white leading-snug">
            {iosGuide
              ? 'আইফোনে ব্যাকগ্রাউন্ড নোটিফিকেশন পেতে Safari Share > Add to Home Screen করে অ্যাপ ইন্সটল করুন'
              : 'অ্যাপ বন্ধ থাকলেও সাউন্ড ও ব্যানারসহ নোটিফিকেশন পেতে পুশ চালু করুন'}
          </div>
          {errorMsg && (
            <div className="text-[11px] text-rose-400 mt-0.5">{errorMsg}</div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
        {!iosGuide && (
          <button
            type="button"
            onClick={handleEnable}
            disabled={loading}
            className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-md shadow-blue-600/30 transition cursor-pointer disabled:opacity-60"
          >
            {loading ? 'চালু হচ্ছে...' : 'চালু করুন'}
          </button>
        )}
        <button
          type="button"
          onClick={handleDismiss}
          className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/80 transition cursor-pointer"
          title="পরে"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
