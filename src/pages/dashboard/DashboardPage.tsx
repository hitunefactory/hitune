import React, { useState, useEffect, useMemo, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import {
  FolderKanban,
  Sparkles,
  Clock,
  Headphones,
  CheckCircle,
  Video,
  AlertCircle,
  Truck,
  CheckCheck,
  XCircle,
  Wallet,
  ArrowUpRight,
  TrendingUp,
  Calendar,
  Layers,
  ArrowRight,
  Plus,
  Filter,
  CalendarDays,
  Coins,
  ChevronDown,
  Phone,
  Eye,
  Bell,
} from 'lucide-react'
import { StatCard } from '../../components/dashboard/StatCard'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { dataService } from '../../services/dataService'
import { Order, Payment } from '../../types/database'
import { formatBengaliNumber, formatBengaliDate, formatCurrency, getLocalDateString, getOrderDisplayNames } from '../../lib/utils'
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts'

type DateFilterType = 'TODAY' | 'YESTERDAY' | 'DAY_BEFORE' | 'CUSTOM' | 'ALL'

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate()
  const { hasRole, user, currentRole } = useAuth()
  const [lifetimeStats, setLifetimeStats] = useState<any>(null)
  const [allOrders, setAllOrders] = useState<Order[]>([])
  const [allPayments, setAllPayments] = useState<Payment[]>([])
  const [loading, setLoading] = useState(true)

  // Date Filter State (Default: TODAY in local timezone, collapsed into clean dropdown)
  const [dateFilter, setDateFilter] = useState<DateFilterType>('TODAY')
  const [customDate, setCustomDate] = useState<string>(() => getLocalDateString(new Date()))
  const [showDateFilter, setShowDateFilter] = useState(false)
  const [showLifetimeSection, setShowLifetimeSection] = useState(false)
  const filterMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (filterMenuRef.current && !filterMenuRef.current.contains(event.target as Node)) {
        setShowDateFilter(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const loadDashboardData = async (isSilent = false) => {
    // Only set loading true on initial page load if no data exists yet
    if (!isSilent && !lifetimeStats) {
      setLoading(true)
    }

    try {
      const [stats, orders, payments] = await Promise.all([
        dataService.getDashboardStats(),
        dataService.getOrders(),
        dataService.getPayments(),
      ])

      setLifetimeStats(stats)
      setAllOrders(orders)
      setAllPayments(payments)
    } catch (err) {
      console.error('Failed to load dashboard data:', err)
    } finally {
      if (!isSilent) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    loadDashboardData()

    // Silent background refresh on real-time sync (NO screen reload or flicker!)
    const handleSync = () => {
      loadDashboardData(true)
    }

    window.addEventListener('hitune:data-synced', handleSync)
    return () => window.removeEventListener('hitune:data-synced', handleSync)
  }, [])

  // Calculate active role view cleanly (so role switching & department IDs never cross-count each other)
  const isAudioView = currentRole === 'AUDIO_DESIGNER'
  const isVideoView = currentRole === 'VIDEO_EDITOR'

  // Calculate target date string in local timezone (YYYY-MM-DD)
  const targetDateStr = useMemo(() => {
    const d = new Date()
    if (dateFilter === 'TODAY') {
      return getLocalDateString(d)
    }
    if (dateFilter === 'YESTERDAY') {
      d.setDate(d.getDate() - 1)
      return getLocalDateString(d)
    }
    if (dateFilter === 'DAY_BEFORE') {
      d.setDate(d.getDate() - 2)
      return getLocalDateString(d)
    }
    if (dateFilter === 'CUSTOM') {
      return customDate
    }
    return null // 'ALL'
  }, [dateFilter, customDate])

  // Filter orders according to local date
  const filteredOrders = useMemo(() => {
    if (!targetDateStr) return allOrders
    return allOrders.filter((o) => getLocalDateString(o.created_at) === targetDateStr)
  }, [allOrders, targetDateStr])

  // Filter payments according to local date
  const filteredPayments = useMemo(() => {
    if (!targetDateStr) return allPayments
    return allPayments.filter((p) => getLocalDateString(p.payment_date) === targetDateStr)
  }, [allPayments, targetDateStr])

  // Dynamic daily/filtered statistics
  const currentStats = useMemo(() => {
    const totalOrders = filteredOrders.length
    const newOrders = isAudioView
      ? filteredOrders.filter((o) => o.audio_required && o.overall_status === 'NEW').length
      : isVideoView
      ? filteredOrders.filter((o) => o.video_required && o.overall_status === 'NEW').length
      : filteredOrders.filter((o) => o.overall_status === 'NEW').length

    const pendingOrders = isAudioView
      ? filteredOrders.filter((o) => o.audio_required && o.overall_status === 'AUDIO_PENDING').length
      : isVideoView
      ? filteredOrders.filter((o) => o.video_required && o.overall_status === 'VIDEO_PENDING').length
      : filteredOrders.filter(
          (o) => o.overall_status === 'AUDIO_PENDING' || o.overall_status === 'VIDEO_PENDING'
        ).length

    const audioInProgress = filteredOrders.filter((o) => o.overall_status === 'AUDIO_IN_PROGRESS').length
    const audioCompleted = filteredOrders.filter(
      (o) =>
        o.audio_required &&
        [
          'AUDIO_QC',
          'VIDEO_PENDING',
          'VIDEO_IN_PROGRESS',
          'VIDEO_SUBMITTED',
          'VIDEO_QC',
          'READY_FOR_DELIVERY',
          'DELIVERED',
        ].includes(o.overall_status)
    ).length
    const videoInProgress = filteredOrders.filter((o) => o.overall_status === 'VIDEO_IN_PROGRESS').length
    const videoCompleted = filteredOrders.filter(
      (o) => o.video_required && ['READY_FOR_DELIVERY', 'DELIVERED'].includes(o.overall_status)
    ).length
    const revisionNeeded = isAudioView
      ? filteredOrders.filter((o) => o.overall_status === 'AUDIO_REVISION').length
      : isVideoView
      ? filteredOrders.filter((o) => o.overall_status === 'VIDEO_REVISION').length
      : filteredOrders.filter(
          (o) => o.overall_status === 'AUDIO_REVISION' || o.overall_status === 'VIDEO_REVISION'
        ).length
    const readyForDelivery = filteredOrders.filter((o) => o.overall_status === 'READY_FOR_DELIVERY').length
    const delivered = filteredOrders.filter((o) => o.overall_status === 'DELIVERED').length
    const cancelled = filteredOrders.filter((o) => o.overall_status === 'CANCELLED').length

    const totalContractAmount = filteredOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0)
    const totalAdvanceReceived = filteredOrders.reduce((sum, o) => sum + Number(o.advance_amount || 0), 0)
    const totalPaidAmount = filteredOrders.reduce((sum, o) => sum + Number(o.paid_amount || 0), 0)
    const totalDueAmount = filteredOrders.reduce((sum, o) => sum + Number(o.due_amount || 0), 0)
    const paymentsReceivedOnDate = filteredPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0)

    return {
      totalOrders,
      newOrders,
      pendingOrders,
      audioInProgress,
      audioCompleted,
      videoInProgress,
      videoCompleted,
      revisionNeeded,
      readyForDelivery,
      delivered,
      cancelled,
      totalContractAmount,
      totalAdvanceReceived,
      totalPaidAmount,
      totalDueAmount,
      paymentsReceivedOnDate: paymentsReceivedOnDate || totalAdvanceReceived,
    }
  }, [filteredOrders, filteredPayments, isAudioView, isVideoView])

  // Category breakdown for filtered orders
  const categoryBreakdown = useMemo(() => {
    const catCountMap: Record<string, number> = {}
    filteredOrders.forEach((o) => {
      const catName = o.category?.name_bn || 'অন্যান্য'
      catCountMap[catName] = (catCountMap[catName] || 0) + 1
    })

    const colors = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4']
    return Object.entries(catCountMap).map(([name, count], idx) => ({
      name,
      value: count,
      color: colors[idx % colors.length],
    }))
  }, [filteredOrders])

  // Bengali Date Display Label
  const dateDisplayTitle = useMemo(() => {
    if (dateFilter === 'TODAY') {
      return `আজকের রিপোর্ট — ${formatBengaliDate(targetDateStr)}`
    }
    if (dateFilter === 'YESTERDAY') {
      return `গতকালের রিপোর্ট — ${formatBengaliDate(targetDateStr)}`
    }
    if (dateFilter === 'DAY_BEFORE') {
      return `গত পরশুর রিপোর্ট — ${formatBengaliDate(targetDateStr)}`
    }
    if (dateFilter === 'CUSTOM') {
      return `নির্দিষ্ট তারিখের রিপোর্ট — ${formatBengaliDate(customDate)}`
    }
    return 'সার্বিক স্টুডিও রিপোর্ট (লাইফটাইম সর্বমোট)'
  }, [dateFilter, customDate, targetDateStr])

  const shortDateLabel = useMemo(() => {
    if (dateFilter === 'TODAY') return 'আজকের রিপোর্ট'
    if (dateFilter === 'YESTERDAY') return 'গতকাল'
    if (dateFilter === 'DAY_BEFORE') return 'গত পরশু'
    if (dateFilter === 'CUSTOM') return formatBengaliDate(customDate)
    return 'সকল সময়'
  }, [dateFilter, customDate])

  if (loading || !lifetimeStats) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3">
        <div className="h-9 w-9 border-3 border-blue-500 border-t-transparent rounded-full animate-spin" />
        <span className="text-sm text-slate-400">ড্যাশবোর্ড তথ্য লোড হচ্ছে...</span>
      </div>
    )
  }

  // ── Pending tasks for AUDIO_DESIGNER / VIDEO_EDITOR ──
  const audioPendingStatuses = ['AUDIO_PENDING', 'NEW', 'AUDIO_REVISION']
  const videoPendingStatuses = ['VIDEO_PENDING', 'VIDEO_REVISION']
  const audioPriority: Record<string, number> = { AUDIO_REVISION: 0, AUDIO_PENDING: 1, NEW: 2 }
  const videoPriority: Record<string, number> = { VIDEO_REVISION: 0, VIDEO_PENDING: 1 }

  type PendingTask = Order & { _taskType: 'audio' | 'video'; _priority: number }

  const audioTasks: PendingTask[] = (isAudioView || currentRole === 'SUPER_ADMIN') && user
    ? allOrders
        .filter(
          (o) =>
            audioPendingStatuses.includes(o.overall_status) &&
            o.audio_required &&
            (o.assigned_audio_staff_id === user.id || (isAudioView && !o.assigned_audio_staff_id))
        )
        .map((o) => ({ ...o, _taskType: 'audio' as const, _priority: audioPriority[o.overall_status] ?? 3 }))
    : []

  const videoTasks: PendingTask[] = (isVideoView || currentRole === 'SUPER_ADMIN') && user
    ? allOrders
        .filter(
          (o) =>
            videoPendingStatuses.includes(o.overall_status) &&
            o.video_required &&
            (o.assigned_video_staff_id === user.id || (isVideoView && !o.assigned_video_staff_id))
        )
        .map((o) => ({ ...o, _taskType: 'video' as const, _priority: videoPriority[o.overall_status] ?? 3 }))
    : []

  const myPendingTasks = [...audioTasks, ...videoTasks].sort((a, b) => a._priority - b._priority)
  const displayedPendingTasks = myPendingTasks.slice(0, 5)
  const hiddenPendingCount = myPendingTasks.length - displayedPendingTasks.length

  // Ready-for-delivery queue across all dates for Order Manager / Delivery Manager / Super Admin
  const readyForDeliveryOrders = ['SUPER_ADMIN', 'ORDER_MANAGER', 'DELIVERY_MANAGER'].includes(currentRole)
    ? allOrders.filter((o) => o.overall_status === 'READY_FOR_DELIVERY')
    : []
  const displayedDeliveryOrders = readyForDeliveryOrders.slice(0, 5)
  const hiddenDeliveryCount = readyForDeliveryOrders.length - displayedDeliveryOrders.length

  // Chart data for current date selection (scoped to department role so Sound Designers don't see Video queue)
  const productionChartData = isAudioView
    ? [
        { name: 'নতুন', count: currentStats.newOrders },
        { name: 'পেন্ডিং অডিও', count: currentStats.pendingOrders },
        { name: 'অডিও কাজ', count: currentStats.audioInProgress },
        { name: 'অডিও সম্পন্ন', count: currentStats.audioCompleted },
        { name: 'রিভিশন', count: currentStats.revisionNeeded },
        { name: 'ডেলিভার্ড', count: currentStats.delivered },
      ]
    : isVideoView
    ? [
        { name: 'নতুন', count: currentStats.newOrders },
        { name: 'পেন্ডিং ভিডিও', count: currentStats.pendingOrders },
        { name: 'ভিডিও কাজ', count: currentStats.videoInProgress },
        { name: 'ভিডিও সম্পন্ন', count: currentStats.videoCompleted },
        { name: 'রিভিশন', count: currentStats.revisionNeeded },
        { name: 'ডেলিভার্ড', count: currentStats.delivered },
      ]
    : [
        { name: 'নতুন', count: currentStats.newOrders },
        { name: 'পেন্ডিং', count: currentStats.pendingOrders },
        { name: 'অডিও কাজ', count: currentStats.audioInProgress },
        { name: 'ভিডিও কাজ', count: currentStats.videoInProgress },
        { name: 'রিভিশন', count: currentStats.revisionNeeded },
        { name: 'ডেলিভারি অপেক্ষা', count: currentStats.readyForDelivery },
        { name: 'ডেলিভার্ড', count: currentStats.delivered },
      ]

  return (
    <div className="space-y-6">
      {/* ── Pending Tasks Banner (AUDIO_DESIGNER / VIDEO_EDITOR only) ── */}
      {myPendingTasks.length > 0 && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/5 overflow-hidden shadow-lg shadow-amber-900/10">
          {/* Banner header */}
          <div className="flex items-center gap-2.5 px-4 py-3 bg-amber-500/10 border-b border-amber-500/20">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-400" />
            </span>
            <Bell className="h-4 w-4 text-amber-400 shrink-0" />
            <span className="text-sm font-bold text-amber-300">
              আমার অপেক্ষামান কাজ
            </span>
            <span className="ml-auto text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
              {myPendingTasks.length} টি
            </span>
          </div>

          {/* Task rows */}
          <div className="divide-y divide-slate-800/60">
            {displayedPendingTasks.map((task) => {
              const isRevision = task.overall_status === 'AUDIO_REVISION' || task.overall_status === 'VIDEO_REVISION'
              const dest = task._taskType === 'audio'
                ? `/audio?orderId=${task.id}`
                : `/video?orderId=${task.id}`
              const { primaryName, songTitle } = getOrderDisplayNames(task)
              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => navigate(dest)}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-slate-800/40 active:bg-slate-800/60 transition group"
                >
                  {/* Icon */}
                  <div className={`shrink-0 h-9 w-9 rounded-xl flex items-center justify-center ${
                    task._taskType === 'audio'
                      ? 'bg-blue-600/20 text-blue-400'
                      : 'bg-cyan-600/20 text-cyan-400'
                  }`}>
                    {task._taskType === 'audio'
                      ? <Headphones className="h-4 w-4" />
                      : <Video className="h-4 w-4" />
                    }
                  </div>

                  {/* Info */}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-white leading-snug truncate">{primaryName}</div>
                    <div className="text-xs text-slate-400 mt-0.5 truncate">
                      {songTitle && (
                        <>
                          <span className="text-slate-300">{songTitle}</span>
                          <span className="mx-1.5 text-slate-600">•</span>
                        </>
                      )}
                      <span className="font-mono">{task.order_number}</span>
                    </div>
                  </div>

                  {/* Status badge */}
                  <div className={`shrink-0 text-xs font-bold px-2.5 py-1 rounded-full border ${
                    isRevision
                      ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  }`}>
                    {isRevision ? '🔁 রিভিশন' : '⏳ পেন্ডিং'}
                  </div>

                  <ArrowRight className="h-4 w-4 text-slate-500 group-hover:text-slate-300 shrink-0 transition" />
                </button>
              )
            })}
          </div>

          {/* "More" link */}
          {hiddenPendingCount > 0 && (
            <button
              type="button"
              onClick={() =>
                navigate(
                  isAudioView
                    ? '/audio?status=AUDIO_PENDING'
                    : isVideoView
                    ? '/video?status=VIDEO_PENDING'
                    : audioTasks.length > 0
                    ? '/audio?status=AUDIO_PENDING'
                    : '/video?status=VIDEO_PENDING'
                )
              }
              className="w-full px-4 py-2.5 text-xs text-amber-400 hover:text-amber-300 font-semibold text-center border-t border-amber-500/20 hover:bg-amber-500/5 transition"
            >
              আরো {hiddenPendingCount} টি কাজ আছে — সব দেখুন →
            </button>
          )}
        </div>
      )}

      {/* ── Ready For Delivery Banner (ORDER_MANAGER / DELIVERY_MANAGER / SUPER_ADMIN) ── */}
      {readyForDeliveryOrders.length > 0 && (
        <div className="rounded-2xl border border-teal-500/40 bg-teal-500/5 overflow-hidden shadow-lg shadow-teal-900/10">
          <div className="flex items-center gap-2.5 px-4 py-3 bg-teal-500/10 border-b border-teal-500/20">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-teal-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-teal-400" />
            </span>
            <Truck className="h-4 w-4 text-teal-400 shrink-0" />
            <span className="text-sm font-bold text-teal-300">
              ডেলিভারির জন্য প্রস্তুত
            </span>
            <span className="ml-auto text-xs font-bold px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/30">
              {formatBengaliNumber(readyForDeliveryOrders.length)} টি
            </span>
          </div>

          <div className="divide-y divide-slate-800/60">
            {displayedDeliveryOrders.map((ord) => {
              const { primaryName, songTitle } = getOrderDisplayNames(ord)
              return (
                <button
                  key={ord.id}
                  type="button"
                  onClick={() => navigate(`/delivery?orderId=${ord.id}`)}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-slate-800/40 active:bg-slate-800/60 transition group cursor-pointer"
                >
                  <div className="shrink-0 h-9 w-9 rounded-xl bg-teal-600/20 text-teal-400 flex items-center justify-center">
                    <Truck className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-white leading-snug truncate">{primaryName}</div>
                    <div className="text-xs text-slate-400 mt-0.5 truncate">
                      {songTitle && (
                        <>
                          <span className="text-slate-300">{songTitle}</span>
                          <span className="mx-1.5 text-slate-600">•</span>
                        </>
                      )}
                      <span className="font-mono">{ord.order_number}</span>
                    </div>
                  </div>
                  <div className="shrink-0 text-xs font-bold px-2.5 py-1 rounded-full bg-teal-500/15 text-teal-300 border border-teal-500/30">
                    ডেলিভারি দিন
                  </div>
                  <ArrowRight className="h-4 w-4 text-slate-500 group-hover:text-slate-300 shrink-0 transition" />
                </button>
              )
            })}
          </div>

          {hiddenDeliveryCount > 0 && (
            <button
              type="button"
              onClick={() => navigate('/delivery')}
              className="w-full px-4 py-2.5 text-xs text-teal-400 hover:text-teal-300 font-semibold text-center border-t border-teal-500/20 hover:bg-teal-500/5 transition cursor-pointer"
            >
              আরো {formatBengaliNumber(hiddenDeliveryCount)} টি ডেলিভারির অপেক্ষায় — সব দেখুন →
            </button>
          )}
        </div>
      )}

      {/* Welcome & Action Banner (Desktop only — mobile already has clean + button in Header) */}
      <div className="hidden md:block relative overflow-hidden rounded-3xl bg-gradient-to-r from-blue-900/60 via-slate-900 to-[#0b1120] border border-blue-500/20 p-5 sm:p-6 shadow-2xl">
        <div className="absolute right-0 top-0 bottom-0 w-1/3 bg-radial from-blue-500/10 to-transparent pointer-events-none" />
        <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
            এইচ আই টিউন ফ্যাক্টরি ড্যাশবোর্ড
          </h1>

          {hasRole(['SUPER_ADMIN', 'ORDER_MANAGER']) && (
            <div className="flex items-center gap-3 w-full sm:w-auto">
              <Link
                to="/orders/new"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold rounded-2xl shadow-lg shadow-blue-600/30 transition transform active:scale-95"
              >
                <Plus className="h-4 w-4" />
                <span>নতুন অর্ডার গ্রহণ</span>
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Daily/Filtered Production Status Metric Grid */}
      <div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5">
          <StatCard
            title={dateFilter === 'ALL' ? 'মোট সর্বমোট অর্ডার' : 'নির্বাচিত দিনে অর্ডার'}
            value={currentStats.totalOrders}
            icon={FolderKanban}
            colorScheme="blue"
            onClick={() =>
              navigate(
                dateFilter === 'CUSTOM'
                  ? `/orders?date=CUSTOM&customDate=${encodeURIComponent(customDate)}`
                  : `/orders?date=${dateFilter}`
              )
            }
          />
          <StatCard
            title="নতুন অর্ডার"
            value={currentStats.newOrders}
            icon={Sparkles}
            colorScheme="cyan"
            onClick={() => navigate('/orders?status=NEW')}
          />
          <StatCard
            title={
              isAudioView
                ? 'পেন্ডিং অডিও কাজ'
                : isVideoView
                ? 'পেন্ডিং ভিডিও কাজ'
                : 'পেন্ডিং অর্ডার'
            }
            value={currentStats.pendingOrders}
            icon={Clock}
            colorScheme="amber"
            onClick={() =>
              navigate(
                isAudioView
                  ? '/audio?status=AUDIO_PENDING'
                  : isVideoView
                  ? '/video?status=VIDEO_PENDING'
                  : '/orders?status=PENDING'
              )
            }
          />
          {!isVideoView && (
            <StatCard
              title="অডিও কাজ চলমান"
              value={currentStats.audioInProgress}
              icon={Headphones}
              colorScheme="blue"
              onClick={() =>
                navigate(
                  hasRole(['SUPER_ADMIN', 'AUDIO_DESIGNER'])
                    ? '/audio?status=AUDIO_IN_PROGRESS'
                    : '/orders?status=AUDIO_IN_PROGRESS'
                )
              }
            />
          )}
          {isAudioView && (
            <StatCard
              title="অডিও সম্পন্ন"
              value={currentStats.audioCompleted}
              icon={CheckCircle}
              colorScheme="cyan"
              onClick={() => navigate('/audio?status=COMPLETED')}
            />
          )}
          {!isAudioView && (
            <StatCard
              title="ভিডিও কাজ চলমান"
              value={currentStats.videoInProgress}
              icon={Video}
              colorScheme="cyan"
              onClick={() =>
                navigate(
                  hasRole(['SUPER_ADMIN', 'VIDEO_EDITOR'])
                    ? '/video?status=VIDEO_IN_PROGRESS'
                    : '/orders?status=VIDEO_IN_PROGRESS'
                )
              }
            />
          )}
          {isVideoView && (
            <StatCard
              title="ভিডিও সম্পন্ন"
              value={currentStats.videoCompleted}
              icon={CheckCircle}
              colorScheme="blue"
              onClick={() => navigate('/video?status=COMPLETED')}
            />
          )}
          <StatCard
            title="ডেলিভারি সম্পন্ন"
            value={currentStats.delivered}
            icon={CheckCheck}
            colorScheme="emerald"
            onClick={() =>
              navigate(
                !isAudioView && !isVideoView && hasRole(['SUPER_ADMIN', 'ORDER_MANAGER', 'DELIVERY_MANAGER'])
                  ? '/delivery?section=completed'
                  : '/orders?status=DELIVERED'
              )
            }
          />
        </div>
      </div>

      {/* Daily Financial Cards for Selected Date */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          title="চুক্তি মূল্য"
          value={currentStats.totalContractAmount}
          icon={Coins}
          colorScheme="blue"
          isCurrency
          onClick={() =>
            navigate(
              dateFilter === 'CUSTOM'
                ? `/orders?date=CUSTOM&customDate=${encodeURIComponent(customDate)}`
                : `/orders?date=${dateFilter}`
            )
          }
        />
        <StatCard
          title="আদায়কৃত পেমেন্ট"
          value={currentStats.paymentsReceivedOnDate}
          icon={Wallet}
          colorScheme="emerald"
          isCurrency
          onClick={
            hasRole(['SUPER_ADMIN', 'ACCOUNTANT', 'ORDER_MANAGER'])
              ? () => navigate('/accounting?tab=income')
              : undefined
          }
        />
        <StatCard
          title="বকেয়া প্রাপ্য"
          value={currentStats.totalDueAmount}
          icon={AlertCircle}
          colorScheme="amber"
          isCurrency
          onClick={
            hasRole(['SUPER_ADMIN', 'ACCOUNTANT', 'ORDER_MANAGER'])
              ? () => navigate('/accounting')
              : undefined
          }
        />
      </div>

      {/* Orders Table for the Selected Date */}
      <div className="rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl overflow-hidden">
        <div className="p-5 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarDays className="h-4 w-4 text-blue-400" />
            <h3 className="font-bold text-white text-base">
              <span className="hidden sm:inline">{dateFilter === 'ALL' ? 'সকল অর্ডার তালিকা' : `${dateDisplayTitle} (${formatBengaliNumber(filteredOrders.length)} টি)`}</span>
              <span className="sm:hidden">অর্ডার তালিকা</span>
            </h3>
          </div>
          <Link
            to="/orders"
            className="text-xs text-blue-400 hover:text-blue-300 font-semibold inline-flex items-center gap-1"
          >
            <span>সব দেখুন</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {filteredOrders.length === 0 ? (
          <div className="py-12 px-4 text-center text-slate-400 text-xs">
            <div className="space-y-3">
              <p className="text-slate-300 font-medium">
                {dateFilter === 'TODAY'
                  ? 'আজকে এখনও কোনো নতুন অর্ডার এন্ট্রি করা হয়নি।'
                  : 'নির্বাচিত এই তারিখে কোনো অর্ডার পাওয়া যায়নি।'}
              </p>
              <div className="flex items-center justify-center gap-2 flex-wrap">
                {dateFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setDateFilter('ALL')}
                    className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold transition cursor-pointer"
                  >
                    সকল সময়ের অর্ডার দেখুন
                  </button>
                )}
                <Link
                  to="/orders/new"
                  className="px-3.5 py-1.5 rounded-xl bg-blue-600/20 hover:bg-blue-600 text-blue-400 hover:text-white border border-blue-500/30 font-semibold transition"
                >
                  + নতুন অর্ডার গ্রহণ
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <div>
            {/* Mobile Cards View (sm:hidden) */}
            <div className="block sm:hidden divide-y divide-slate-800/80">
              {filteredOrders.map((ord) => {
                const { primaryName, songTitle } = getOrderDisplayNames(ord)
                return (
                  <div key={ord.id} className="p-4 space-y-3 hover:bg-slate-800/30 transition">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-white text-sm leading-snug">{primaryName}</div>
                        {songTitle && (
                          <div className="text-xs text-slate-300 mt-0.5 line-clamp-2">{songTitle}</div>
                        )}
                        <div className="text-xs text-blue-400 mt-0.5">
                          {ord.category?.name_bn || 'কাস্টম'} • <span className="font-mono text-slate-300">{ord.order_number}</span>
                        </div>
                      </div>
                      <div className="shrink-0">
                        <StatusBadge status={ord.overall_status} />
                      </div>
                    </div>

                    <div className="flex items-start justify-between text-xs text-slate-300 pt-1">
                      <div>
                        {ord.client_phone ? (
                          <a
                            href={`https://wa.me/88${ord.client_phone.replace(/\D/g, '')}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] text-emerald-400 hover:underline flex items-center gap-1 font-mono mt-0.5"
                          >
                            <Phone className="h-3 w-3" />
                            <span>{ord.client_phone}</span>
                          </a>
                        ) : (
                          <span className="text-[11px] text-slate-500">নম্বর নেই</span>
                        )}
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-white">{formatCurrency(ord.total_amount)}</div>
                        {ord.due_amount > 0 ? (
                          <div className="text-[11px] text-amber-400">বকেয়া: {formatCurrency(ord.due_amount)}</div>
                        ) : (
                          <div className="text-[11px] text-emerald-400">পরিশোধিত</div>
                        )}
                      </div>
                    </div>

                    <div className="pt-2 flex items-center justify-end border-t border-slate-800/60">
                      <Link
                        to={`/orders/${ord.id}`}
                        className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs shadow-md transition inline-flex items-center gap-1.5"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>বিস্তারিত দেখুন</span>
                      </Link>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Desktop Table View (hidden sm:block) */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#0b1120]/70 text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">ক্লায়েন্ট ও গানের নাম</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">ক্যাটাগরি ও মোবাইল</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">স্ট্যাটাস</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">অর্ডার নং</th>
                    <th className="py-3 px-4 font-semibold text-right whitespace-nowrap">মোট / বকেয়া</th>
                    <th className="py-3 px-4 font-semibold whitespace-nowrap">ডেডলাইন</th>
                    <th className="py-3 px-4 font-semibold text-center whitespace-nowrap">অ্যাকশন</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-slate-300">
                  {filteredOrders.map((ord) => {
                    const { primaryName, songTitle } = getOrderDisplayNames(ord)
                    return (
                      <tr key={ord.id} className="hover:bg-slate-800/40 transition">
                        <td className="py-3.5 px-4 max-w-[240px]" title={songTitle ? `${primaryName} — ${songTitle}` : primaryName}>
                          <div className="font-semibold text-slate-100 truncate">{primaryName}</div>
                          {songTitle && (
                            <div className="text-[11px] text-slate-400 truncate mt-0.5">{songTitle}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="text-[11px] text-blue-400/90 font-medium">{ord.category?.name_bn || 'কাস্টম'}</div>
                          {ord.client_phone && (
                            <a
                              href={`https://wa.me/88${ord.client_phone.replace(/\D/g, '')}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11px] text-emerald-400 hover:underline flex items-center gap-1 font-mono mt-0.5"
                            >
                              <Phone className="h-3 w-3" />
                              <span>{ord.client_phone}</span>
                            </a>
                          )}
                        </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <StatusBadge status={ord.overall_status} />
                      </td>
                      <td className="py-3.5 px-4 font-bold text-white whitespace-nowrap">
                        {ord.order_number}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="font-semibold text-slate-200">{formatCurrency(ord.total_amount)}</div>
                        {ord.due_amount > 0 ? (
                          <div className="text-[11px] text-amber-400">বকেয়া: {formatCurrency(ord.due_amount)}</div>
                        ) : (
                          <div className="text-[11px] text-emerald-400">পরিশোধিত</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap text-slate-400">
                        {formatBengaliDate(ord.deadline)}
                      </td>
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <Link
                          to={`/orders/${ord.id}`}
                          className="px-3 py-1.5 rounded-xl bg-blue-600/20 text-blue-400 hover:bg-blue-600 hover:text-white transition font-medium text-xs inline-flex items-center gap-1"
                        >
                          <span>বিস্তারিত</span>
                        </Link>
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Analytics & Lifetime Studio Accounts (hidden for Order Manager to keep dashboard clean) */}
      {currentRole !== 'ORDER_MANAGER' && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Production Stage Bar Chart */}
            <div className="lg:col-span-2 p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-white text-base">প্রোডাকশন পর্যায়ভিত্তিক বিশ্লেষণ</h3>
                <span className="text-xs text-slate-400">{dateDisplayTitle}</span>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={productionChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="name" stroke="#64748b" fontSize={11} />
                    <YAxis stroke="#64748b" fontSize={11} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '12px',
                        color: '#fff',
                        fontSize: '12px',
                      }}
                      formatter={(val: any) => [`${formatBengaliNumber(val)} টি`, 'সংখ্যা']}
                    />
                    <Bar dataKey="count" fill="#3b82f6" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Category Breakdown Donut */}
            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl flex flex-col justify-between">
              <div>
                <h3 className="font-bold text-white text-base mb-1">অর্ডার ক্যাটাগরি বণ্টন</h3>
                <span className="text-xs text-slate-400">
                  {categoryBreakdown.length > 0 ? dateDisplayTitle : 'এই সময়ে অর্ডার নেই'}
                </span>
              </div>
              <div className="h-48 w-full flex items-center justify-center">
                {categoryBreakdown.length === 0 ? (
                  <div className="text-center text-xs text-slate-500 py-8">
                    নির্বাচিত তারিখে অর্ডার যুক্ত থাকলে ক্যাটাগরি অনুযায়ী গ্রাফ দেখা যাবে।
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={categoryBreakdown}
                        cx="50%"
                        cy="50%"
                        innerRadius={50}
                        outerRadius={75}
                        paddingAngle={4}
                        dataKey="value"
                      >
                        {categoryBreakdown.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          borderColor: '#334155',
                          borderRadius: '12px',
                          color: '#fff',
                        }}
                        formatter={(val: any) => [`${formatBengaliNumber(val)} টি`, 'অর্ডার']}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800/80 min-h-[40px]">
                {categoryBreakdown.map((item) => (
                  <div key={item.name} className="flex items-center gap-1.5 text-xs text-slate-300">
                    <div className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                    <span className="truncate">{item.name}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Lifetime Studio Accounts Accordion (Expandable) */}
          <div className="rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl overflow-hidden">
            <button
              onClick={() => setShowLifetimeSection(!showLifetimeSection)}
              className="w-full p-5 flex items-center justify-between text-left hover:bg-slate-800/30 transition cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Coins className="h-5 w-5 text-emerald-400" />
                <h3 className="font-bold text-white text-base">স্টুডিও লাইফটাইম হিসাব</h3>
              </div>
              <div className="flex items-center gap-2 text-xs text-blue-400 font-medium">
                <span>{showLifetimeSection ? 'বন্ধ করুন' : 'দেখুন'}</span>
                <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${showLifetimeSection ? 'rotate-180' : ''}`} />
              </div>
            </button>

            {showLifetimeSection && (
              <div className="p-5 pt-0 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-4">
                <StatCard
                  title="মোট পেমেন্ট"
                  value={lifetimeStats.totalReceivedPayments}
                  icon={Wallet}
                  colorScheme="emerald"
                  isCurrency
                  onClick={
                    hasRole(['SUPER_ADMIN', 'ACCOUNTANT', 'ORDER_MANAGER'])
                      ? () => navigate('/accounting?tab=income')
                      : undefined
                  }
                />
                <StatCard
                  title="মোট বকেয়া"
                  value={lifetimeStats.totalOutstandingBalances}
                  icon={AlertCircle}
                  colorScheme="amber"
                  isCurrency
                  onClick={
                    hasRole(['SUPER_ADMIN', 'ACCOUNTANT', 'ORDER_MANAGER'])
                      ? () => navigate('/accounting')
                      : undefined
                  }
                />
                <StatCard
                  title="মোট খরচ"
                  value={lifetimeStats.totalExpenses}
                  icon={TrendingUp}
                  colorScheme="rose"
                  isCurrency
                  onClick={
                    hasRole(['SUPER_ADMIN', 'ACCOUNTANT', 'ORDER_MANAGER'])
                      ? () => navigate('/accounting?tab=expenses')
                      : undefined
                  }
                />
                <StatCard
                  title="নেট ব্যালেন্স"
                  value={lifetimeStats.netCashBalance}
                  icon={ArrowUpRight}
                  colorScheme="blue"
                  isCurrency
                  onClick={
                    hasRole(['SUPER_ADMIN', 'ACCOUNTANT', 'ORDER_MANAGER'])
                      ? () => navigate('/accounting')
                      : undefined
                  }
                />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
