import React, { useState, useEffect, useRef, useCallback } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import {
  Menu,
  Bell,
  BellRing,
  Search,
  Plus,
  ChevronDown,
  Layers,
  CheckCircle,
  CheckCheck,
  Check,
  Trash2,
  RotateCcw,
  Send,
} from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { dataService } from '../../services/dataService'
import { NotificationItem, UserRole } from '../../types/database'
import { ROLE_LABELS_BN } from '../../lib/constants'
import { cn, formatBengaliNumber } from '../../lib/utils'
import {
  playNotificationChime,
  showNativeNotification,
} from '../../lib/notificationSound'
import {
  getPushStatus,
  subscribeUserToPush,
  unsubscribeDeviceFromPush,
  sendTestPushNotification,
  syncExistingPushSubscription,
  dismissOsNotificationsByIds,
  type PushStatusInfo,
} from '../../lib/pushNotifications'
import { UserAvatar } from '../ui/UserAvatar'
import { InstallAppButton } from '../pwa/InstallAppButton'
import { AccountSwitcherList } from '../auth/AccountSwitcherList'
import { useBackOverlay } from '../../hooks/useBackOverlay'

interface HeaderProps {
  setMobileOpen: (open: boolean) => void
  onOpenAddAccount?: () => void
}

export const Header: React.FC<HeaderProps> = ({ setMobileOpen, onOpenAddAccount }) => {
  const { user, currentRole, availableRoles, savedAccounts, switchRole, switchAccount, hasRole } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  const [showMobileSearch, setShowMobileSearch] = useState(false)
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [showNotifMenu, setShowNotifMenu] = useState(false)
  const [showRoleMenu, setShowRoleMenu] = useState(false)
  const [showUserMenu, setShowUserMenu] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [pushStatus, setPushStatus] = useState<PushStatusInfo | null>(null)
  const [pushBusy, setPushBusy] = useState(false)
  const [pushFeedback, setPushFeedback] = useState<string | null>(null)
  const actionsMenuRef = useRef<HTMLDivElement>(null)
  const baselineKeyRef = useRef<string | null>(null)
  const seenNotifKeysRef = useRef<Set<string>>(new Set())
  const pushHandledIdsRef = useRef<Set<string>>(new Set())

  useBackOverlay(showMobileSearch, () => setShowMobileSearch(false))
  useBackOverlay(showNotifMenu, () => setShowNotifMenu(false))
  useBackOverlay(showRoleMenu, () => setShowRoleMenu(false))
  useBackOverlay(showUserMenu, () => setShowUserMenu(false))

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(event.target as Node)) {
        setShowNotifMenu(false)
        setShowRoleMenu(false)
        setShowUserMenu(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const refreshPushStatus = useCallback(async () => {
    if (!user?.id) {
      setPushStatus(null)
      return
    }
    const status = await getPushStatus(user.id)
    setPushStatus(status)
  }, [user?.id])

  useEffect(() => {
    refreshPushStatus()
    window.addEventListener('hitune:push-status-changed', refreshPushStatus)
    return () => window.removeEventListener('hitune:push-status-changed', refreshPushStatus)
  }, [refreshPushStatus])

  const loadNotifications = useCallback(async () => {
    if (!user) return
    const sessionKey = `${user.id}:${currentRole}`
    const list = await dataService.getNotifications(user.id, currentRole)
    setNotifications(list)

    // Dismiss any OS tray banners whose notifications are now marked read (e.g. claimed on another device)
    const readIds = list.filter((n) => n.is_read).map((n) => n.id)
    if (readIds.length > 0) {
      dismissOsNotificationsByIds(readIds).catch(() => {})
    }

    if (baselineKeyRef.current !== sessionKey) {
      seenNotifKeysRef.current = new Set()
      list.forEach((n) => {
        seenNotifKeysRef.current.add(n.id)
        seenNotifKeysRef.current.add(`${n.title}|${n.message}`)
      })
      baselineKeyRef.current = sessionKey
      return
    }

    const freshUnread = list.filter(
      (n) =>
        !n.is_read &&
        !seenNotifKeysRef.current.has(n.id) &&
        !seenNotifKeysRef.current.has(`${n.title}|${n.message}`)
    )

    list.forEach((n) => {
      seenNotifKeysRef.current.add(n.id)
      seenNotifKeysRef.current.add(`${n.title}|${n.message}`)
    })

    if (freshUnread.length > 0) {
      playNotificationChime({ vibrate: true })
      const firstFresh = freshUnread[0]
      if (!pushHandledIdsRef.current.has(firstFresh.id)) {
        showNativeNotification(firstFresh)
      }
    }
  }, [user, currentRole])

  const resolveAccessibleLink = useCallback(
    (link: string, roleCheckFn: (roles: UserRole[]) => boolean) => {
      if (link.startsWith('/video') && !roleCheckFn(['SUPER_ADMIN', 'VIDEO_EDITOR'])) {
        const orderId = new URLSearchParams(link.split('?')[1] || '').get('orderId')
        if (orderId) return `/orders/${orderId}`
      }
      if (link.startsWith('/audio') && !roleCheckFn(['SUPER_ADMIN', 'AUDIO_DESIGNER'])) {
        const orderId = new URLSearchParams(link.split('?')[1] || '').get('orderId')
        if (orderId) return `/orders/${orderId}`
      }
      return link
    },
    []
  )

  const navigateToNotificationTarget = useCallback(
    async (rawLink?: string | null, notifId?: string, targetUserId?: string) => {
      if (notifId && !notifId.startsWith('test-')) {
        await dataService.markNotificationAsRead(notifId)
        loadNotifications()
      }

      let effectiveRoleCheck: (role: UserRole | UserRole[]) => boolean = hasRole
      if (targetUserId && user?.id !== targetUserId && savedAccounts.some((a) => a.id === targetUserId)) {
        const switched = await switchAccount(targetUserId)
        if (switched.success && switched.profile) {
          const p = switched.profile
          const roleVal = switched.switchedRole || p.role
          effectiveRoleCheck = (allowed: UserRole | UserRole[]) => {
            if (p.role === 'SUPER_ADMIN') return true
            const list = Array.isArray(allowed) ? allowed : [allowed]
            return list.includes(roleVal) || Boolean(p.roles?.some((r) => list.includes(r)))
          }
        }
      }

      if (rawLink) {
        setShowNotifMenu(false)
        navigate(resolveAccessibleLink(rawLink, effectiveRoleCheck))
      }
    },
    [hasRole, loadNotifications, navigate, resolveAccessibleLink, savedAccounts, switchAccount, user?.id]
  )

  // Handle cold-launch notification click (?notifId=...) cleanly and mark it read
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const notifId = params.get('notifId')
    if (!notifId || !user) return

    dataService.markNotificationAsRead(notifId).then(() => loadNotifications()).catch(() => {})
    params.delete('notifId')
    const cleanSearch = params.toString()
    navigate(`${location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`, { replace: true })
  }, [location.pathname, location.search, user, loadNotifications, navigate])

  useEffect(() => {
    loadNotifications()
    const timer = setInterval(loadNotifications, 5000)
    const handleRefresh = () => {
      loadNotifications()
    }
    const handleCustomNavigate = (e: Event) => {
      const targetUrl = (e as CustomEvent<{ url?: string }>).detail?.url
      if (targetUrl) navigateToNotificationTarget(targetUrl)
    }
    const handleSwMessage = (event: MessageEvent) => {
      const msg = event.data
      if (!msg) return
      if (msg.type === 'HITUNE_NAVIGATE' && msg.url) {
        navigateToNotificationTarget(msg.url, msg.notificationId, msg.targetUserId)
      } else if (msg.type === 'HITUNE_PUSH_RECEIVED') {
        if (msg.notificationId) {
          pushHandledIdsRef.current.add(msg.notificationId)
        }
        loadNotifications()
      } else if (msg.type === 'HITUNE_PUSH_RESUBSCRIBED' && user?.id) {
        syncExistingPushSubscription(user.id).then(() => refreshPushStatus()).catch(() => {})
      }
    }

    window.addEventListener('hitune:notifications-updated', handleRefresh)
    window.addEventListener('hitune:data-synced', handleRefresh)
    window.addEventListener('hitune:navigate', handleCustomNavigate)
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage)
    }

    return () => {
      clearInterval(timer)
      window.removeEventListener('hitune:notifications-updated', handleRefresh)
      window.removeEventListener('hitune:data-synced', handleRefresh)
      window.removeEventListener('hitune:navigate', handleCustomNavigate)
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage)
      }
    }
  }, [user, currentRole, loadNotifications, navigateToNotificationTarget, refreshPushStatus])

  const unreadCount = notifications.filter((n) => !n.is_read).length
  const readCount = notifications.filter((n) => n.is_read).length

  const handleMarkAsRead = async (id: string, link?: string | null) => {
    await navigateToNotificationTarget(link, id)
  }

  const handleEnablePush = async () => {
    if (!user?.id || pushBusy) return
    setPushBusy(true)
    setPushFeedback(null)
    const res = await subscribeUserToPush(user.id)
    setPushBusy(false)
    await refreshPushStatus()
    if (res.ok) {
      playNotificationChime({ force: true })
      setPushFeedback('ব্যাকগ্রাউন্ড পুশ চালু হয়েছে!')
    } else {
      setPushFeedback(res.error || 'পুশ চালু করা যায়নি')
    }
  }

  const handleDisablePush = async () => {
    if (!user?.id || pushBusy) return
    setPushBusy(true)
    setPushFeedback(null)
    await unsubscribeDeviceFromPush(user.id)
    setPushBusy(false)
    await refreshPushStatus()
    setPushFeedback('এই ডিভাইসে ব্যাকগ্রাউন্ড পুশ বন্ধ করা হয়েছে।')
  }

  const handleTestPush = async (delaySeconds = 0) => {
    if (!user?.id || pushBusy) return
    setPushBusy(true)
    setPushFeedback(null)
    const res = await sendTestPushNotification(user.id, delaySeconds)
    setPushBusy(false)
    await refreshPushStatus()
    setPushFeedback(res.message)
  }

  const handleToggleReadStatus = async (e: React.MouseEvent, notif: NotificationItem) => {
    e.stopPropagation()
    if (notif.is_read) {
      await dataService.markNotificationAsUnread(notif.id)
    } else {
      await dataService.markNotificationAsRead(notif.id)
    }
    loadNotifications()
  }

  const handleDeleteNotification = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation()
    await dataService.deleteNotification(id)
    loadNotifications()
  }

  const handleClearRead = async () => {
    if (!user) return
    await dataService.clearReadNotifications(user.id)
    loadNotifications()
  }

  const handleMarkAllRead = async () => {
    if (!user) return
    await dataService.markAllNotificationsAsRead(user.id)
    loadNotifications()
  }

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (searchQuery.trim()) {
      navigate(`/orders?q=${encodeURIComponent(searchQuery.trim())}`)
    }
  }

  return (
    <header className="sticky top-0 z-30 h-16 bg-[#0b1120]/90 backdrop-blur-md border-b border-slate-800/80 px-3 sm:px-4 lg:px-6 flex items-center justify-between transition-colors">
      {/* Left: Mobile hamburger & Global Search */}
      <div className="flex items-center gap-2 sm:gap-3 flex-1 max-w-lg">
        <button
          onClick={() => setMobileOpen(true)}
          className="lg:hidden p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          title="মেনু খুলুন"
        >
          <Menu className="h-5 w-5" />
        </button>

        {/* Mobile Search Toggle */}
        <button
          onClick={() => setShowMobileSearch(!showMobileSearch)}
          className="sm:hidden p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          title="খুঁজুন"
        >
          <Search className="h-4 w-4" />
        </button>

        <form onSubmit={handleSearchSubmit} className="relative w-full hidden sm:block">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="অর্ডার নম্বর, ক্লায়েন্টের নাম বা ফোন দিয়ে খুঁজুন..."
            className="w-full pl-10 pr-4 py-2 bg-slate-900/90 border border-slate-800 rounded-xl text-sm text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 transition"
          />
        </form>
      </div>

      {/* Mobile Search Bar Popup */}
      {showMobileSearch && (
        <div className="absolute top-16 left-0 right-0 p-3 bg-[#0b1120] border-b border-slate-800 sm:hidden z-40 animate-in slide-in-from-top-2">
          <form
            onSubmit={(e) => {
              handleSearchSubmit(e)
              setShowMobileSearch(false)
            }}
            className="relative w-full"
          >
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="অর্ডার নম্বর বা ক্লায়েন্টের নাম..."
              className="w-full pl-9 pr-4 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </form>
        </div>
      )}

      {/* Right: Actions, Notifications, Role Switcher, Profile */}
      <div ref={actionsMenuRef} className="flex items-center gap-1.5 sm:gap-2.5">
        <InstallAppButton variant="header" />

        {/* Quick Add Order Button - visible on mobile as icon, with label on sm */}
        {hasRole(['SUPER_ADMIN', 'ORDER_MANAGER']) && (
          <Link
            to="/orders/new"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-xl shadow-md shadow-blue-600/30 transition transform active:scale-95"
            title="নতুন অর্ডার তৈরি করুন"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">নতুন অর্ডার</span>
          </Link>
        )}

        {/* Role Switcher Pill (if user has multiple roles) */}
        {availableRoles.length > 1 && (
          <div className="relative">
            <button
              onClick={() => {
                setShowRoleMenu(!showRoleMenu)
                setShowNotifMenu(false)
                setShowUserMenu(false)
              }}
              className="hidden md:flex items-center gap-2 px-3 py-1.5 bg-slate-900/90 hover:bg-slate-800 border border-slate-800 rounded-xl text-xs font-medium text-slate-300 transition"
            >
              <Layers className="h-3.5 w-3.5 text-blue-400" />
              <span className="font-semibold text-white">
                {ROLE_LABELS_BN[currentRole]?.title || currentRole}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            </button>

            {showRoleMenu && (
              <div className="absolute right-0 mt-2 w-56 max-w-[calc(100vw-1.5rem)] bg-[#0f172a] border border-slate-800 rounded-2xl shadow-2xl p-2 z-50">
                <div className="px-3 py-1.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-800/80">
                  ভূমিকা পরিবর্তন করুন
                </div>
                <div className="mt-1 space-y-1">
                  {availableRoles.map((r) => (
                    <button
                      key={r}
                      onClick={() => {
                        switchRole(r as UserRole)
                        setShowRoleMenu(false)
                      }}
                      className={cn(
                        'w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition text-left',
                        currentRole === r
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'text-slate-300 hover:bg-slate-800'
                      )}
                    >
                      <span>{ROLE_LABELS_BN[r as UserRole]?.title || r}</span>
                      {currentRole === r && <CheckCircle className="h-3.5 w-3.5 text-white" />}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Notifications Bell */}
        <div className="sm:relative">
          <button
            onClick={() => {
              const next = !showNotifMenu
              setShowNotifMenu(next)
              setShowRoleMenu(false)
              setShowUserMenu(false)
              if (next) loadNotifications()
            }}
            className="relative p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
            title="বিজ্ঞপ্তি"
          >
            <Bell className="h-4 w-4" />
            {unreadCount > 0 && (
              <span className="absolute top-1 right-1 h-4 w-4 rounded-full bg-rose-500 text-[10px] font-bold text-white flex items-center justify-center animate-bounce">
                {formatBengaliNumber(unreadCount)}
              </span>
            )}
          </button>

          {showNotifMenu && (
            <div className="absolute left-3 right-3 top-full mt-2 max-w-md ml-auto sm:left-auto sm:right-0 sm:w-96 sm:ml-0 sm:max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-5.5rem)] flex flex-col bg-[#0f172a] border border-slate-800 rounded-2xl shadow-2xl overflow-hidden z-50">
              <div className="p-3 border-b border-slate-800/80 flex items-center justify-between gap-2 bg-slate-900/70 shrink-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-white text-sm">বিজ্ঞপ্তি</span>
                  {unreadCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-400 text-[11px] font-bold">
                      {formatBengaliNumber(unreadCount)} টি নতুন
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  {unreadCount > 0 && (
                    <button
                      onClick={handleMarkAllRead}
                      className="text-[11px] text-blue-400 hover:text-blue-300 font-semibold cursor-pointer"
                    >
                      সব পঠিত
                    </button>
                  )}
                  {readCount > 0 && (
                    <button
                      onClick={handleClearRead}
                      className="text-[11px] text-slate-400 hover:text-rose-400 font-medium cursor-pointer"
                      title="পঠিত বিজ্ঞপ্তি মুছে ফেলুন"
                    >
                      পঠিত মুছুন
                    </button>
                  )}
                </div>
              </div>

              {/* Background Push Notification Control Bar */}
              {pushStatus && (
                <div className="px-3 py-2 border-b border-slate-800/80 bg-slate-950/75 space-y-1.5 shrink-0">
                  {pushStatus.iosNeedsInstall ? (
                    <div className="text-[11px] text-blue-300 leading-snug">
                      আইফোনে অ্যাপ বন্ধ অবস্থায় নোটিফিকেশন পেতে Safari Share &gt; Add to Home Screen দিয়ে অ্যাপটি ইন্সটল করুন।
                    </div>
                  ) : !pushStatus.supported ? (
                    <div className="text-[11px] text-slate-400">
                      এই ব্রাউজারে ব্যাকগ্রাউন্ড পুশ সমর্থিত নয়।
                    </div>
                  ) : pushStatus.permission === 'denied' ? (
                    <div className="text-[11px] text-amber-300 leading-snug">
                      ব্রাউজারে নোটিফিকেশন ব্লক আছে — সাইট সেটিংস থেকে Notifications Allow করুন।
                    </div>
                  ) : pushStatus.subscribed ? (
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-400">
                        <span className="h-2 w-2 rounded-full bg-emerald-400" />
                        <span>ব্যাকগ্রাউন্ড পুশ চালু ({formatBengaliNumber(Math.max(1, pushStatus.deviceCount))}টি ডিভাইস)</span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleTestPush(0)}
                          disabled={pushBusy}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/30 text-blue-300 text-[10px] font-semibold transition cursor-pointer disabled:opacity-50"
                          title="এখনই একটি টেস্ট ব্যানার পাঠান"
                        >
                          <Send className="h-2.5 w-2.5" />
                          <span>টেস্ট</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTestPush(5)}
                          disabled={pushBusy}
                          className="px-2 py-0.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/30 text-indigo-300 text-[10px] font-semibold transition cursor-pointer disabled:opacity-50"
                          title="৫ সেকেন্ড পর পুশ আসবে (অ্যাপ বন্ধ করে পরীক্ষা করুন)"
                        >
                          ৫ সে. টেস্ট
                        </button>
                        <button
                          type="button"
                          onClick={handleDisablePush}
                          disabled={pushBusy}
                          className="px-1.5 py-0.5 rounded-lg text-[10px] text-slate-400 hover:text-rose-400 transition cursor-pointer disabled:opacity-50"
                        >
                          বন্ধ
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                        <BellRing className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                        <span>অ্যাপ বন্ধ থাকলেও নোটিফিকেশন পান</span>
                      </span>
                      <button
                        type="button"
                        onClick={handleEnablePush}
                        disabled={pushBusy}
                        className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold transition cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        {pushBusy ? 'চালু হচ্ছে...' : 'চালু করুন'}
                      </button>
                    </div>
                  )}

                  {pushFeedback && (
                    <div className="text-[10px] text-emerald-300 leading-snug">{pushFeedback}</div>
                  )}
                </div>
              )}

              <div className="min-h-0 flex-1 max-h-80 overflow-y-auto divide-y divide-slate-800/60">
                {notifications.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 text-xs">
                    কোনো বিজ্ঞপ্তি নেই
                  </div>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => handleMarkAsRead(n.id, n.link)}
                      className={cn(
                        'p-3 transition cursor-pointer flex items-start gap-2.5 border-l-4 group',
                        !n.is_read
                          ? 'bg-blue-950/35 hover:bg-blue-950/55 border-l-blue-500'
                          : 'bg-slate-900/30 hover:bg-slate-800/40 border-l-transparent opacity-65 hover:opacity-100'
                      )}
                    >
                      {/* Read vs Unread Visual Indicator */}
                      {!n.is_read ? (
                        <div className="h-2.5 w-2.5 rounded-full mt-1.5 shrink-0 bg-blue-400 ring-4 ring-blue-500/20" />
                      ) : (
                        <CheckCheck className="h-3.5 w-3.5 mt-1 shrink-0 text-emerald-500/80" />
                      )}

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={cn(
                              'text-xs truncate',
                              !n.is_read ? 'font-bold text-white' : 'font-medium text-slate-300'
                            )}
                          >
                            {n.title}
                          </span>
                          {!n.is_read ? (
                            <span className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 text-[9px] font-bold shrink-0">
                              নতুন
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400/90 text-[9px] font-semibold shrink-0">
                              পঠিত
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-300 mt-0.5 leading-snug">{n.message}</div>
                        <div className="flex items-center justify-between mt-1.5">
                          <span className="text-[10px] text-slate-500">
                            {new Date(n.created_at).toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => handleToggleReadStatus(e, n)}
                              className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-blue-400 transition cursor-pointer"
                              title={n.is_read ? 'অপঠিত করুন' : 'পঠিত করুন'}
                            >
                              {n.is_read ? <RotateCcw className="h-3 w-3" /> : <Check className="h-3 w-3 text-blue-400" />}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleDeleteNotification(e, n.id)}
                              className="p-1 rounded-lg hover:bg-slate-800 text-slate-500 hover:text-rose-400 transition cursor-pointer"
                              title="মুছে ফেলুন"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {notifications.length > 0 && (
                <div className="px-3 py-2 bg-slate-950/70 border-t border-slate-800/80 text-[10px] text-slate-500 text-center shrink-0">
                  পঠিত বিজ্ঞপ্তি রাত ১২টার পর স্বয়ংক্রিয়ভাবে মুছে যাবে (অপঠিতগুলো থাকবে)
                </div>
              )}
            </div>
          )}
        </div>

        {/* User Profile Pill — Direct Facebook-Style Account Switcher */}
        <div className="relative">
          <button
            onClick={() => {
              setShowUserMenu(!showUserMenu)
              setShowNotifMenu(false)
              setShowRoleMenu(false)
            }}
            className="flex items-center gap-2 p-1.5 pl-2 pr-2.5 rounded-xl bg-slate-900/80 hover:bg-slate-800 border border-slate-800 transition cursor-pointer"
            title="অ্যাকাউন্ট সুইচ করুন"
          >
            <div className="relative flex items-center">
              <UserAvatar
                src={user?.avatar_url}
                name={user?.bengali_name || user?.full_name}
                size="sm"
              />
              {savedAccounts.length > 1 && (() => {
                const secondary = savedAccounts.find((a) => a.id !== user?.id)
                if (!secondary) return null
                return (
                  <UserAvatar
                    src={secondary.avatar_url}
                    name={secondary.bengali_name || secondary.full_name}
                    size="sm"
                    className="-ml-2.5 h-4 w-4 text-[8px] ring-2 ring-[#0b1120]"
                  />
                )
              })()}
            </div>
            <span className="hidden sm:inline text-xs font-semibold text-white max-w-[120px] truncate">
              {user?.bengali_name || user?.full_name || 'স্টাফ'}
            </span>
            <ChevronDown className="h-3 w-3 text-slate-400" />
          </button>

          {showUserMenu && (
            <div className="absolute right-0 mt-2 w-[calc(100vw-1.5rem)] max-w-[320px] sm:w-80 max-h-[calc(100dvh-5rem)] overflow-y-auto bg-[#0f172a] border border-slate-800 rounded-2xl shadow-2xl p-2 z-50">
              <AccountSwitcherList
                variant="dropdown"
                onCloseMenu={() => setShowUserMenu(false)}
                onOpenAddAccount={() => {
                  setShowUserMenu(false)
                  onOpenAddAccount?.()
                }}
              />
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
