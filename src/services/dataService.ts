import { supabase, isSupabaseConfigured, checkSupabaseHealth } from '../integrations/supabase/client'
import { getLocalDateString } from '../lib/utils'
import { dispatchPushNotifications, dismissOsNotificationsByIds } from '../lib/pushNotifications'
import {
  Order,
  Profile,
  OrderCategory,
  Expense,
  ExpenseCategory,
  Payment,
  NotificationItem,
  OrderComment,
  Revision,
  TaskSubmission,
  OrderOverallStatus,
  PaymentMethod,
  UserRole,
  SongTitleItem,
} from '../types/database'
import {
  INITIAL_STAFF,
  INITIAL_CATEGORIES,
  INITIAL_EXPENSE_CATEGORIES,
  INITIAL_ORDERS,
  INITIAL_PAYMENTS,
  INITIAL_EXPENSES,
  INITIAL_NOTIFICATIONS,
} from './mockData'

// Fresh production storage keys
const STORAGE_KEYS = {
  ORDERS: 'hitune_prod_orders_v2',
  DELETED_ORDERS: 'hitune_prod_deleted_orders_v1',
  STAFF: 'hitune_prod_staff_v2',
  CATEGORIES: 'hitune_prod_categories_v2',
  PAYMENTS: 'hitune_prod_payments_v2',
  EXPENSES: 'hitune_prod_expenses_v2',
  EXPENSE_CATEGORIES: 'hitune_prod_expcat_v2',
  NOTIFICATIONS: 'hitune_prod_notifications_v2',
  NOTIF_READ_DAY: 'hitune_prod_notif_read_day_v1',
  NOTIF_DISMISSED: 'hitune_prod_notif_dismissed_v1',
  COMMENTS: 'hitune_prod_comments_v2',
  SUBMISSIONS: 'hitune_prod_submissions_v2',
  REVISIONS: 'hitune_prod_revisions_v2',
  SONG_TITLES: 'hitune_prod_song_titles_v1',
  SONG_TITLES_DIRTY: 'hitune_prod_song_titles_dirty_v1',
}

// Purge any legacy dummy keys
try {
  ['hitune_orders_v1', 'hitune_staff_v1', 'hitune_payments_v1', 'hitune_expenses_v1', 'hitune_notifications_v1'].forEach((k) => {
    localStorage.removeItem(k)
  })
} catch {}

function loadLocal<T>(key: string, defaultVal: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return defaultVal
    return JSON.parse(raw) as T
  } catch (err) {
    console.error(`Failed to load ${key} from localStorage`, err)
    return defaultVal
  }
}

function saveLocal<T>(key: string, val: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(val))
  } catch (err) {
    console.error(`Failed to save ${key} to localStorage`, err)
  }
}

export const isUuid = (val?: string | null): boolean => {
  if (!val || typeof val !== 'string') return false
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim())
}

class DataService {
  private orders: Order[] = loadLocal(STORAGE_KEYS.ORDERS, INITIAL_ORDERS)
  private staff: Profile[] = loadLocal(STORAGE_KEYS.STAFF, INITIAL_STAFF)
  private categories: OrderCategory[] = loadLocal(STORAGE_KEYS.CATEGORIES, INITIAL_CATEGORIES)
  private payments: Payment[] = loadLocal(STORAGE_KEYS.PAYMENTS, INITIAL_PAYMENTS)
  private expenses: Expense[] = loadLocal(STORAGE_KEYS.EXPENSES, INITIAL_EXPENSES)
  private expenseCategories: ExpenseCategory[] = loadLocal(STORAGE_KEYS.EXPENSE_CATEGORIES, INITIAL_EXPENSE_CATEGORIES)
  private notifications: NotificationItem[] = loadLocal(STORAGE_KEYS.NOTIFICATIONS, INITIAL_NOTIFICATIONS)
  private comments: Record<string, OrderComment[]> = loadLocal(STORAGE_KEYS.COMMENTS, {})
  private submissions: Record<string, TaskSubmission[]> = loadLocal(STORAGE_KEYS.SUBMISSIONS, {})
  private revisions: Record<string, Revision[]> = loadLocal(STORAGE_KEYS.REVISIONS, {})
  private songTitles: SongTitleItem[] = loadLocal(STORAGE_KEYS.SONG_TITLES, [])
  private songTitlesDirty: boolean = loadLocal(STORAGE_KEYS.SONG_TITLES_DIRTY, false)

  private liveTablesAvailable: boolean | null = null
  private realtimeChannel: any = null
  private deletedOrderKeys: Set<string> = new Set(loadLocal<string[]>(STORAGE_KEYS.DELETED_ORDERS, []))
  private syncingOrderIds: Set<string> = new Set()
  private syncingPaymentIds: Set<string> = new Set()
  private paymentsFetchPromise: Promise<Payment[]> | null = null

  private saveDeletedOrderKeys(): void {
    const bounded = Array.from(this.deletedOrderKeys).slice(-500)
    this.deletedOrderKeys = new Set(bounded)
    saveLocal(STORAGE_KEYS.DELETED_ORDERS, bounded)
  }

  private isOrderDeleted(id?: string | null, orderNumber?: string | null): boolean {
    if (id && this.deletedOrderKeys.has(id)) return true
    if (orderNumber && this.deletedOrderKeys.has(orderNumber)) return true
    return false
  }

  private markOrderDeleted(ids: Array<string | null | undefined>, orderNumbers: Array<string | null | undefined> = []): void {
    let changed = false
    for (const id of ids) {
      if (id && !this.deletedOrderKeys.has(id)) {
        this.deletedOrderKeys.add(id)
        changed = true
      }
    }
    for (const num of orderNumbers) {
      if (num && !this.deletedOrderKeys.has(num)) {
        this.deletedOrderKeys.add(num)
        changed = true
      }
    }
    if (changed) this.saveDeletedOrderKeys()
  }

  private unmarkOrderDeleted(ids: Array<string | null | undefined>, orderNumbers: Array<string | null | undefined> = []): void {
    let changed = false
    for (const key of [...ids, ...orderNumbers]) {
      if (key && this.deletedOrderKeys.delete(key)) {
        changed = true
      }
    }
    if (changed) this.saveDeletedOrderKeys()
  }

  private purgeOrderLocalArtifacts(orderIds: string[], orderNumbers: string[]): void {
    const idSet = new Set(orderIds.filter(Boolean))
    const numSet = new Set(orderNumbers.filter(Boolean))
    if (idSet.size === 0 && numSet.size === 0) return

    let commentsChanged = false
    let subsChanged = false
    let revsChanged = false
    idSet.forEach((oid) => {
      if (this.comments[oid]) {
        delete this.comments[oid]
        commentsChanged = true
      }
      if (this.submissions[oid]) {
        delete this.submissions[oid]
        subsChanged = true
      }
      if (this.revisions[oid]) {
        delete this.revisions[oid]
        revsChanged = true
      }
    })
    if (commentsChanged) saveLocal(STORAGE_KEYS.COMMENTS, this.comments)
    if (subsChanged) saveLocal(STORAGE_KEYS.SUBMISSIONS, this.submissions)
    if (revsChanged) saveLocal(STORAGE_KEYS.REVISIONS, this.revisions)

    const prevPaymentsLen = this.payments.length
    this.payments = this.payments.filter(
      (p) => !idSet.has(p.order_id) && (!p.order_number || !numSet.has(p.order_number))
    )
    if (this.payments.length !== prevPaymentsLen) {
      saveLocal(STORAGE_KEYS.PAYMENTS, this.payments)
    }

    const removedNotifIds: string[] = []
    this.notifications = this.notifications.filter((n) => {
      const matchesId = Boolean(n.link && Array.from(idSet).some((oid) => n.link!.includes(oid)))
      const matchesNum = Boolean(n.message && Array.from(numSet).some((num) => n.message!.includes(num)))
      if (matchesId || matchesNum) {
        removedNotifIds.push(n.id)
        return false
      }
      return true
    })
    if (removedNotifIds.length > 0) {
      saveLocal(STORAGE_KEYS.NOTIFICATIONS, this.notifications)
      const dismissed = new Set(loadLocal<string[]>(STORAGE_KEYS.NOTIF_DISMISSED, []))
      removedNotifIds.forEach((rid) => dismissed.add(rid))
      saveLocal(STORAGE_KEYS.NOTIF_DISMISSED, Array.from(dismissed).slice(-500))
      this.emitNotificationsUpdated()
    }
  }

  initRealtimeSubscription(onUpdate?: () => void): () => void {
    if (!isSupabaseConfigured) return () => {}
    if (this.realtimeChannel) return () => {}

    try {
      this.realtimeChannel = supabase
        .channel('hitune_live_cloud_sync')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'orders' },
          async () => {
            await this.getOrders()
            if (onUpdate) onUpdate()
            window.dispatchEvent(new CustomEvent('hitune:data-synced'))
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'payments' },
          async () => {
            await this.getPayments()
            if (onUpdate) onUpdate()
            window.dispatchEvent(new CustomEvent('hitune:data-synced'))
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'task_submissions' },
          async () => {
            if (onUpdate) onUpdate()
            window.dispatchEvent(new CustomEvent('hitune:data-synced'))
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'notifications' },
          async () => {
            if (onUpdate) onUpdate()
            window.dispatchEvent(new CustomEvent('hitune:data-synced'))
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'system_settings' },
          async () => {
            await this.getSongTitles()
            if (onUpdate) onUpdate()
            window.dispatchEvent(new CustomEvent('hitune:data-synced'))
          }
        )
        .subscribe()
    } catch (err) {
      console.warn('Realtime subscription error:', err)
    }

    return () => {
      if (this.realtimeChannel) {
        supabase.removeChannel(this.realtimeChannel)
        this.realtimeChannel = null
      }
    }
  }

  async checkLiveSupport(): Promise<boolean> {
    if (!isSupabaseConfigured) return false
    if (this.liveTablesAvailable !== null) return this.liveTablesAvailable
    const health = await checkSupabaseHealth()
    this.liveTablesAvailable = health.tablesCreated
    return this.liveTablesAvailable
  }

  // -------------------------------------------------------------
  // CLOUD SYNC ENGINE (PC <-> MOBILE AUTO-SYNC)
  // -------------------------------------------------------------
  async syncLocalOrderToCloud(order: Order): Promise<Order | null> {
    if (!isSupabaseConfigured) return null
    if (isUuid(order.id)) return null
    if (this.isOrderDeleted(order.id, order.order_number)) return null
    if (this.syncingOrderIds.has(order.id)) return null

    const originalOrderId = order.id
    this.syncingOrderIds.add(originalOrderId)
    try {
      // 1. Resolve safe category UUID
      await this.getCategories()
      let safeCatId: string | null = isUuid(order.category_id) ? order.category_id : null
      if (!safeCatId && order.category) {
        const matched = this.categories.find(
          (c) => isUuid(c.id) && (c.slug === order.category?.slug || c.id === order.category?.id)
        )
        if (matched) safeCatId = matched.id
      }
      if (!safeCatId && this.categories.length > 0) {
        const firstValid = this.categories.find((c) => isUuid(c.id))
        if (firstValid) safeCatId = firstValid.id
      }

      // 2. Resolve safe staff UUIDs
      const safeAudioId = isUuid(order.assigned_audio_staff_id) ? order.assigned_audio_staff_id : null
      const safeVideoId = isUuid(order.assigned_video_staff_id) ? order.assigned_video_staff_id : null
      const safeCreatedBy = isUuid(order.created_by) ? order.created_by : null

      const insertPayload: any = {
        title: order.title,
        client_name: order.client_name,
        client_phone: order.client_phone,
        client_address: order.client_address || '',
        category_id: safeCatId,
        priority: order.priority || 'NORMAL',
        deadline: order.deadline || null,
        audio_required: order.audio_required ?? true,
        video_required: order.video_required ?? false,
        overall_status: order.overall_status || 'NEW',
        total_amount: Number(order.total_amount) || 0,
        advance_amount: Number(order.advance_amount) || 0,
        paid_amount: Number(order.paid_amount) || 0,
        due_amount: Number(order.due_amount) || 0,
        payment_status: order.payment_status || 'UNPAID',
        description: order.description || '',
        internal_instructions: order.internal_instructions || '',
        assigned_audio_staff_id: safeAudioId,
        assigned_video_staff_id: safeVideoId,
        created_by: safeCreatedBy,
        created_at: order.created_at || new Date().toISOString(),
      }

      if (order.order_number && order.order_number.startsWith('HT-')) {
        insertPayload.order_number = order.order_number
      }

      const { data: createdRow, error: insertError } = await supabase
        .from('orders')
        .insert(insertPayload)
        .select('*, category:order_categories(*)')
        .single()

      if (!insertError && createdRow) {
        // If deleted while upload was in-flight, undo the cloud insert immediately
        if (this.isOrderDeleted(order.id, order.order_number) || this.isOrderDeleted(createdRow.id, createdRow.order_number)) {
          await supabase.from('orders').delete().eq('id', createdRow.id)
          return null
        }

        const oldId = order.id
        order.id = createdRow.id
        order.order_number = createdRow.order_number || order.order_number
        if (createdRow.category) order.category = createdRow.category

        // Sync order details if available
        if (order.details && Object.keys(order.details).length > 0) {
          try {
            await supabase.from('order_details').insert({
              order_id: createdRow.id,
              ...order.details,
            })
          } catch {}
        }

        // If order was delivered, record in deliveries
        if (order.overall_status === 'DELIVERED') {
          try {
            await supabase.from('deliveries').upsert({
              order_id: createdRow.id,
              delivery_method: 'ONLINE',
              recipient_name: order.client_name,
              recipient_phone: order.client_phone,
              confirmation_status: 'DELIVERED',
              notes: 'অর্ডার সম্পন্ন ও ডেলিভারি নিশ্চিত করা হয়েছে',
            })
          } catch {}
        }

        // Remap comments / submissions / revisions / payments keys in local memory
        if (this.comments[oldId]) {
          this.comments[createdRow.id] = this.comments[oldId]
          delete this.comments[oldId]
          saveLocal(STORAGE_KEYS.COMMENTS, this.comments)
        }
        if (this.submissions[oldId]) {
          this.submissions[createdRow.id] = this.submissions[oldId]
          delete this.submissions[oldId]
          saveLocal(STORAGE_KEYS.SUBMISSIONS, this.submissions)
        }
        if (this.revisions[oldId]) {
          this.revisions[createdRow.id] = this.revisions[oldId]
          delete this.revisions[oldId]
          saveLocal(STORAGE_KEYS.REVISIONS, this.revisions)
        }

        let paymentsRemapped = false
        for (const p of this.payments) {
          if (p.order_id === oldId || (order.order_number && p.order_number === order.order_number && !isUuid(p.order_id))) {
            p.order_id = createdRow.id
            p.order_number = createdRow.order_number || p.order_number
            paymentsRemapped = true
          }
        }
        if (paymentsRemapped) {
          saveLocal(STORAGE_KEYS.PAYMENTS, this.payments)
          await this.syncPendingLocalPaymentsForOrder(createdRow.id).catch(() => {})
        }

        saveLocal(STORAGE_KEYS.ORDERS, this.orders)
        return order
      } else if (insertError) {
        console.warn('syncLocalOrderToCloud failed:', insertError.message)
      }
    } catch (err: any) {
      console.warn('syncLocalOrderToCloud exception:', err.message)
    } finally {
      this.syncingOrderIds.delete(originalOrderId)
    }

    return null
  }

  async syncAllToCloud(): Promise<{ syncedOrdersCount: number; success: boolean }> {
    if (!isSupabaseConfigured) return { syncedOrdersCount: 0, success: false }

    let syncedCount = 0
    try {
      const { data: remoteOrders, error } = await supabase.from('orders').select('id, order_number')
      if (error) {
        console.warn('syncAllToCloud fetch error:', error.message)
        return { syncedOrdersCount: 0, success: false }
      }
      const remoteIds = new Set((remoteOrders || []).map((r: any) => r.id))
      const remoteNumbers = new Set((remoteOrders || []).map((r: any) => r.order_number))

      // Only upload genuinely offline-created orders (non-UUID & not previously deleted)
      const unsynced = this.orders.filter(
        (o) =>
          !isUuid(o.id) &&
          !this.isOrderDeleted(o.id, o.order_number) &&
          !remoteIds.has(o.id) &&
          (!o.order_number || !remoteNumbers.has(o.order_number))
      )

      for (const ord of unsynced) {
        const res = await this.syncLocalOrderToCloud(ord)
        if (res) syncedCount++
      }

      // Ensure latest staff list is synced so workflow notifications always reach newly added team members
      await this.getStaff()

      // Re-fetch all orders & reconcile payments to ensure full sync and purge stale entries
      await this.getOrders()
      await this.getPayments()
      if (this.songTitlesDirty) {
        await this.saveSongTitles(this.songTitles)
      } else {
        await this.getSongTitles()
      }
      return { syncedOrdersCount: syncedCount, success: true }
    } catch (err) {
      console.warn('syncAllToCloud error:', err)
      return { syncedOrdersCount: syncedCount, success: false }
    }
  }

  // -------------------------------------------------------------
  // ORDERS
  // -------------------------------------------------------------
  async getOrders(): Promise<Order[]> {
    // 1. Ensure staff & categories are loaded
    if (this.staff.length === 0) {
      await this.getStaff()
    }
    if (this.categories.length === 0 || !this.categories.some((c) => isUuid(c.id))) {
      await this.getCategories()
    }

    if (await this.checkLiveSupport()) {
      try {
        const { data, error } = await supabase
          .from('orders')
          .select(`
            *,
            category:order_categories(*)
          `)
          .order('created_at', { ascending: false })

        if (!error && Array.isArray(data)) {
          const liveOrders: Order[] = data
            .filter((o: any) => !this.isOrderDeleted(o.id, o.order_number))
            .map((o: any) => ({
              ...o,
              category: o.category || this.categories.find((c) => c.id === o.category_id) || null,
              assigned_audio_staff: this.staff.find((s) => s.id === o.assigned_audio_staff_id) || null,
              assigned_video_staff: this.staff.find((s) => s.id === o.assigned_video_staff_id) || null,
              comments: this.comments[o.id] || [],
              revisions: this.revisions[o.id] || [],
            }))

          const liveIds = new Set(liveOrders.map((o) => o.id))
          const liveNumbers = new Set(liveOrders.map((o) => o.order_number))

          // Any cached UUID order missing from Supabase was deleted on another device/session — purge it cleanly!
          const droppedIds: string[] = []
          const droppedNumbers: string[] = []
          this.orders.forEach((loc) => {
            const existsRemotely = liveIds.has(loc.id) || (loc.order_number && liveNumbers.has(loc.order_number))
            if (!existsRemotely && (isUuid(loc.id) || this.isOrderDeleted(loc.id, loc.order_number))) {
              droppedIds.push(loc.id)
              if (loc.order_number) droppedNumbers.push(loc.order_number)
            }
          })
          if (droppedIds.length > 0 || droppedNumbers.length > 0) {
            this.purgeOrderLocalArtifacts(droppedIds, droppedNumbers)
          }

          // Only keep genuinely offline-created local orders (!isUuid) not marked as deleted
          const localOnly = this.orders.filter(
            (loc) =>
              !isUuid(loc.id) &&
              !this.isOrderDeleted(loc.id, loc.order_number) &&
              !liveIds.has(loc.id) &&
              (!loc.order_number || !liveNumbers.has(loc.order_number))
          )

          // Background upload any offline-created local orders to Supabase
          if (localOnly.length > 0) {
            for (const locOrder of localOnly) {
              this.syncLocalOrderToCloud(locOrder).catch(() => {})
            }
          }

          const merged = [...liveOrders, ...localOnly]
          this.orders = merged
          saveLocal(STORAGE_KEYS.ORDERS, this.orders)
          return merged
        } else if (error) {
          console.warn('Supabase getOrders query error, falling back to local storage:', error.message)
        }
      } catch (err) {
        console.warn('Supabase getOrders query exception, using local fallback:', err)
      }
    }

    // Always filter out deleted tombstones and enrich local orders with staff before returning
    return this.orders
      .filter((o) => !this.isOrderDeleted(o.id, o.order_number))
      .map((o) => ({
        ...o,
        assigned_audio_staff: o.assigned_audio_staff || this.staff.find((s) => s.id === o.assigned_audio_staff_id) || null,
        assigned_video_staff: o.assigned_video_staff || this.staff.find((s) => s.id === o.assigned_video_staff_id) || null,
      }))
  }

  async getOrderById(id: string): Promise<Order | null> {
    if (this.isOrderDeleted(id, id)) return null

    if (this.staff.length === 0) {
      await this.getStaff()
    }

    if (await this.checkLiveSupport()) {
      try {
        let query = supabase
          .from('orders')
          .select(`
            *,
            category:order_categories(*),
            details:order_details(*)
          `)

        if (isUuid(id)) {
          query = query.eq('id', id)
        } else {
          query = query.eq('order_number', id)
        }

        const { data, error } = await query.maybeSingle()

        if (!error && data) {
          if (this.isOrderDeleted(data.id, data.order_number)) return null
          const liveOrder: Order = {
            ...data,
            category: data.category || this.categories.find((c) => c.id === data.category_id) || null,
            assigned_audio_staff: this.staff.find((s) => s.id === data.assigned_audio_staff_id) || null,
            assigned_video_staff: this.staff.find((s) => s.id === data.assigned_video_staff_id) || null,
            comments: this.comments[data.id] || [],
            revisions: this.revisions[data.id] || [],
          }
          return liveOrder
        }

        // If cloud responded cleanly with null, remove stale cached UUID copies instead of serving a deleted order
        if (!error && !data) {
          const cached = this.orders.find((o) => o.id === id || o.order_number === id)
          if (cached && isUuid(cached.id)) {
            this.orders = this.orders.filter((o) => o.id !== cached.id)
            saveLocal(STORAGE_KEYS.ORDERS, this.orders)
            this.purgeOrderLocalArtifacts([cached.id], cached.order_number ? [cached.order_number] : [])
            return null
          }
          if (isUuid(id)) {
            return null
          }
        }
      } catch (err) {
        console.warn('Supabase getOrderById error, using local fallback:', err)
      }
    }

    const found = this.orders.find((o) => o.id === id || o.order_number === id)
    if (!found || this.isOrderDeleted(found.id, found.order_number)) return null

    return {
      ...found,
      assigned_audio_staff: found.assigned_audio_staff || this.staff.find((s) => s.id === found.assigned_audio_staff_id) || null,
      assigned_video_staff: found.assigned_video_staff || this.staff.find((s) => s.id === found.assigned_video_staff_id) || null,
      comments: this.comments[found.id] || [],
      revisions: this.revisions[found.id] || [],
    }
  }

  async createOrder(payload: Partial<Order> & { dynamic_details?: any }): Promise<Order> {
    const currentYear = new Date().getFullYear()
    const nextSeq = this.orders.length + 1
    const localOrderNumber = `HT-${currentYear}-${String(nextSeq).padStart(4, '0')}`
    const localOrderId = `ord-${Date.now()}`

    // 1. Resolve Category
    await this.getCategories() // ensure categories are loaded from Supabase
    let matchedCat = this.categories.find((c) => c.id === payload.category_id || c.slug === (payload.category as any)?.slug)
    if (!matchedCat && this.categories.length > 0) {
      matchedCat = this.categories[0]
    }

    const totalAmount = Number(payload.total_amount) || 0
    const advanceAmount = Number(payload.advance_amount) || 0
    const paidAmount = advanceAmount
    const dueAmount = Math.max(0, totalAmount - paidAmount)
    const paymentStatus = paidAmount <= 0 ? 'UNPAID' : dueAmount <= 0 ? 'PAID' : 'PARTIAL'
    const audioRequired = payload.audio_required ?? true
    const videoRequired = payload.video_required ?? false

    // Initial overall status
    const initialStatus: OrderOverallStatus = audioRequired
      ? 'AUDIO_PENDING'
      : videoRequired
      ? 'VIDEO_PENDING'
      : 'NEW'

    const newOrder: Order = {
      id: localOrderId,
      order_number: localOrderNumber,
      title: payload.title || 'নতুন অর্ডার',
      client_name: payload.client_name || '',
      client_phone: payload.client_phone || '',
      client_address: payload.client_address || '',
      category_id: matchedCat?.id || 'cat-general',
      category: matchedCat,
      priority: payload.priority || 'NORMAL',
      deadline: payload.deadline || null,
      audio_required: audioRequired,
      video_required: videoRequired,
      overall_status: initialStatus,
      total_amount: totalAmount,
      advance_amount: advanceAmount,
      discount_amount: 0,
      paid_amount: paidAmount,
      due_amount: dueAmount,
      payment_status: paymentStatus,
      description: payload.description || '',
      internal_instructions: payload.internal_instructions || '',
      assigned_audio_staff_id: payload.assigned_audio_staff_id || null,
      assigned_video_staff_id: payload.assigned_video_staff_id || null,
      created_by: payload.created_by || null,
      details: payload.dynamic_details ? { ...payload.dynamic_details } : {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }

    // Attach staff references
    if (payload.assigned_audio_staff_id) {
      newOrder.assigned_audio_staff = this.staff.find((s) => s.id === payload.assigned_audio_staff_id) || null
    }
    if (payload.assigned_video_staff_id) {
      newOrder.assigned_video_staff = this.staff.find((s) => s.id === payload.assigned_video_staff_id) || null
    }

    // 2. Sync to Supabase directly
    if (await this.checkLiveSupport()) {
      try {
        const safeCategoryId = isUuid(matchedCat?.id) ? matchedCat?.id : null
        const safeAudioStaffId = isUuid(newOrder.assigned_audio_staff_id) ? newOrder.assigned_audio_staff_id : null
        const safeVideoStaffId = isUuid(newOrder.assigned_video_staff_id) ? newOrder.assigned_video_staff_id : null
        const safeCreatedBy = isUuid(newOrder.created_by) ? newOrder.created_by : null

        const insertPayload: any = {
          title: newOrder.title,
          client_name: newOrder.client_name,
          client_phone: newOrder.client_phone,
          client_address: newOrder.client_address,
          category_id: safeCategoryId,
          priority: newOrder.priority,
          deadline: newOrder.deadline,
          audio_required: newOrder.audio_required,
          video_required: newOrder.video_required,
          overall_status: newOrder.overall_status,
          total_amount: newOrder.total_amount,
          advance_amount: newOrder.advance_amount,
          paid_amount: newOrder.paid_amount,
          due_amount: newOrder.due_amount,
          payment_status: newOrder.payment_status,
          description: newOrder.description,
          internal_instructions: newOrder.internal_instructions,
          assigned_audio_staff_id: safeAudioStaffId,
          assigned_video_staff_id: safeVideoStaffId,
          created_by: safeCreatedBy,
        }

        const { data: createdRow, error: insertError } = await supabase
          .from('orders')
          .insert(insertPayload)
          .select('*, category:order_categories(*)')
          .single()

        if (!insertError && createdRow) {
          // Adopt Supabase's generated UUID and sequential order number
          newOrder.id = createdRow.id
          newOrder.order_number = createdRow.order_number || localOrderNumber
          if (createdRow.category) {
            newOrder.category = createdRow.category
          }

          // Insert dynamic order details if provided
          if (payload.dynamic_details && Object.keys(payload.dynamic_details).length > 0) {
            try {
              await supabase.from('order_details').insert({
                order_id: createdRow.id,
                ...payload.dynamic_details,
              })
            } catch (detailErr) {
              console.warn('Could not save order_details to Supabase:', detailErr)
            }
          }
        } else if (insertError) {
          console.warn('Supabase insert orders failed (saved to local fallback):', insertError.message)
        }
      } catch (e: any) {
        console.warn('Could not insert to live Supabase, local copy saved:', e.message)
      }
    }

    // Save to local storage
    this.orders.unshift(newOrder)
    saveLocal(STORAGE_KEYS.ORDERS, this.orders)

    // 3. Record Advance Payment if any
    if (advanceAmount > 0) {
      await this.recordPayment({
        order_id: newOrder.id,
        order_number: newOrder.order_number,
        amount: advanceAmount,
        payment_method: 'CASH',
        notes: 'অর্ডার শুরুর সময় গৃহীত অগ্রিম পেমেন্ট',
        recorded_by: payload.created_by || undefined,
      })
    }

    // 4. Send Role-Targeted Notifications
    if (audioRequired) {
      if (newOrder.assigned_audio_staff_id) {
        this.createNotification({
          user_id: newOrder.assigned_audio_staff_id,
          title: 'নতুন অডিও কাজ বরাদ্দ করা হয়েছে',
          message: `${newOrder.order_number}: ${newOrder.title} এর অডিও প্রোডাকশন আপনাকে দেয়া হয়েছে।`,
          link: `/audio?orderId=${newOrder.id}`,
          type: 'INFO',
        })
      } else {
        const audioDesigners = this.staff.filter((s) => s.role === 'AUDIO_DESIGNER' || s.roles?.includes('AUDIO_DESIGNER'))
        audioDesigners.forEach((designer) => {
          this.createNotification({
            user_id: designer.id,
            title: 'নতুন অডিও কাজ এসেছে',
            message: `${newOrder.order_number}: ${newOrder.title} কাজের দায়িত্ব নিন।`,
            link: `/audio?orderId=${newOrder.id}`,
            type: 'INFO',
          })
        })
      }
    } else if (videoRequired) {
      // Pure video work (no audio needed)
      if (newOrder.assigned_video_staff_id) {
        this.createNotification({
          user_id: newOrder.assigned_video_staff_id,
          title: 'নতুন ভিডিও কাজ বরাদ্দ করা হয়েছে',
          message: `${newOrder.order_number}: ${newOrder.title} এর ভিডিও এডিটিং আপনাকে দেয়া হয়েছে।`,
          link: `/video?orderId=${newOrder.id}`,
          type: 'INFO',
        })
      } else {
        const videoEditors = this.staff.filter((s) => s.role === 'VIDEO_EDITOR' || s.roles?.includes('VIDEO_EDITOR'))
        videoEditors.forEach((editor) => {
          this.createNotification({
            user_id: editor.id,
            title: 'নতুন ভিডিও কাজ এসেছে',
            message: `${newOrder.order_number}: ${newOrder.title} ভিডিও কাজের দায়িত্ব নিন।`,
            link: `/video?orderId=${newOrder.id}`,
            type: 'INFO',
          })
        })
      }
    }

    return newOrder
  }

  async claimAudioOrder(orderId: string, staffId: string): Promise<Order> {
    await this.ensureFreshStaff()
    let idx = this.orders.findIndex((o) => o.id === orderId)
    if (idx === -1) {
      await this.getOrders()
      idx = this.orders.findIndex((o) => o.id === orderId)
    }
    if (idx === -1) throw new Error('Order not found')

    const staffMember = this.staff.find((s) => s.id === staffId)
    this.orders[idx].assigned_audio_staff_id = staffId
    this.orders[idx].assigned_audio_staff = staffMember || null
    if (this.orders[idx].overall_status === 'AUDIO_PENDING' || this.orders[idx].overall_status === 'NEW') {
      this.orders[idx].overall_status = 'AUDIO_IN_PROGRESS'
    }
    this.orders[idx].updated_at = new Date().toISOString()
    saveLocal(STORAGE_KEYS.ORDERS, this.orders)

    if (await this.checkLiveSupport()) {
      try {
        const safeStaffId = isUuid(staffId) ? staffId : null
        let updateQuery = supabase
          .from('orders')
          .update({
            assigned_audio_staff_id: safeStaffId,
            overall_status: this.orders[idx].overall_status,
            updated_at: new Date().toISOString(),
          })

        if (isUuid(orderId)) {
          await updateQuery.eq('id', orderId)
        } else if (this.orders[idx].order_number) {
          await updateQuery.eq('order_number', this.orders[idx].order_number)
        }
      } catch (err) {
        console.warn('Supabase claimAudioOrder failed:', err)
      }
    }

    await this.addComment(orderId, staffId, `[অডিও দায়িত্ব গ্রহণ]: ${staffMember?.bengali_name || staffMember?.full_name || 'অডিও ডিজাইনার'} কাজের দায়িত্ব নিয়েছেন এবং কাজ শুরু করেছেন।`)
    await this.markOrderNotificationsAsRead(orderId, this.orders[idx].order_number, '/audio')
    try {
      window.dispatchEvent(new CustomEvent('hitune:data-synced'))
    } catch {}
    try {
      window.dispatchEvent(new CustomEvent('hitune:data-synced'))
    } catch {}

    return this.orders[idx]
  }

  async claimVideoOrder(orderId: string, staffId: string): Promise<Order> {
    await this.ensureFreshStaff()
    let idx = this.orders.findIndex((o) => o.id === orderId)
    if (idx === -1) {
      await this.getOrders()
      idx = this.orders.findIndex((o) => o.id === orderId)
    }
    if (idx === -1) throw new Error('Order not found')

    const staffMember = this.staff.find((s) => s.id === staffId)
    this.orders[idx].assigned_video_staff_id = staffId
    this.orders[idx].assigned_video_staff = staffMember || null
    if (this.orders[idx].overall_status === 'VIDEO_PENDING' || this.orders[idx].overall_status === 'NEW') {
      this.orders[idx].overall_status = 'VIDEO_IN_PROGRESS'
    }
    this.orders[idx].updated_at = new Date().toISOString()
    saveLocal(STORAGE_KEYS.ORDERS, this.orders)

    if (await this.checkLiveSupport()) {
      try {
        const safeStaffId = isUuid(staffId) ? staffId : null
        let updateQuery = supabase
          .from('orders')
          .update({
            assigned_video_staff_id: safeStaffId,
            overall_status: this.orders[idx].overall_status,
            updated_at: new Date().toISOString(),
          })

        if (isUuid(orderId)) {
          await updateQuery.eq('id', orderId)
        } else if (this.orders[idx].order_number) {
          await updateQuery.eq('order_number', this.orders[idx].order_number)
        }
      } catch (err) {
        console.warn('Supabase claimVideoOrder failed:', err)
      }
    }

    await this.addComment(orderId, staffId, `[ভিডিও দায়িত্ব গ্রহণ]: ${staffMember?.bengali_name || staffMember?.full_name || 'ভিডিও এডিটর'} ভিডিও কাজের দায়িত্ব নিয়েছেন।`)
    await this.markOrderNotificationsAsRead(orderId, this.orders[idx].order_number, '/video')
    try {
      window.dispatchEvent(new CustomEvent('hitune:data-synced'))
    } catch {}
    try {
      window.dispatchEvent(new CustomEvent('hitune:data-synced'))
    } catch {}

    return this.orders[idx]
  }

  async updateOrderStatus(orderId: string, status: OrderOverallStatus, notes?: string): Promise<Order> {
    const idx = this.orders.findIndex((o) => o.id === orderId)
    if (idx === -1) throw new Error('Order not found')

    this.orders[idx].overall_status = status
    this.orders[idx].updated_at = new Date().toISOString()
    saveLocal(STORAGE_KEYS.ORDERS, this.orders)

    if (await this.checkLiveSupport()) {
      try {
        let updateQuery = supabase
          .from('orders')
          .update({
            overall_status: status,
            updated_at: new Date().toISOString(),
          })

        if (isUuid(orderId)) {
          await updateQuery.eq('id', orderId)
        } else if (this.orders[idx].order_number) {
          await updateQuery.eq('order_number', this.orders[idx].order_number)
        }
      } catch (e) {
        console.warn('Could not update order status in Supabase:', e)
      }
    }

    if (notes) {
      await this.addComment(orderId, 'system', `[স্ট্যাটাস পরিবর্তন]: ${status}. মন্তব্য: ${notes}`)
    }

    // Automatically mark obsolete unread notifications as read once work starts or progresses
    const ord = this.orders[idx]
    if (status === 'DELIVERED' || status === 'CANCELLED') {
      await this.markOrderNotificationsAsRead(ord.id, ord.order_number)
    } else if (
      [
        'AUDIO_IN_PROGRESS',
        'AUDIO_SUBMITTED',
        'AUDIO_QC',
        'VIDEO_PENDING',
        'VIDEO_IN_PROGRESS',
        'VIDEO_SUBMITTED',
        'VIDEO_QC',
        'READY_FOR_DELIVERY',
      ].includes(status)
    ) {
      await this.markOrderNotificationsAsRead(ord.id, ord.order_number, '/audio')

      if (
        [
          'VIDEO_IN_PROGRESS',
          'VIDEO_SUBMITTED',
          'VIDEO_QC',
          'READY_FOR_DELIVERY',
        ].includes(status)
      ) {
        await this.markOrderNotificationsAsRead(ord.id, ord.order_number, '/video')
      }

      if (['VIDEO_PENDING', 'VIDEO_IN_PROGRESS', 'READY_FOR_DELIVERY'].includes(status)) {
        await this.markOrderNotificationsAsRead(ord.id, ord.order_number, '/quality-control')
      }
    } else if (status === 'AUDIO_REVISION' || status === 'VIDEO_REVISION') {
      await this.markOrderNotificationsAsRead(ord.id, ord.order_number, '/quality-control')
    }

    try {
      window.dispatchEvent(new CustomEvent('hitune:data-synced'))
    } catch {}

    try {
      window.dispatchEvent(new CustomEvent('hitune:data-synced'))
    } catch {}

    return this.orders[idx]
  }

  async updateOrderDetails(orderId: string, updates: Partial<Order>): Promise<Order> {
    const idx = this.orders.findIndex((o) => o.id === orderId)
    if (idx === -1) throw new Error('Order not found')

    const existing = this.orders[idx]
    const updatedTotal = updates.total_amount !== undefined ? Number(updates.total_amount) : existing.total_amount
    const updatedPaid = updates.paid_amount !== undefined ? Number(updates.paid_amount) : existing.paid_amount
    const updatedDue = Math.max(0, updatedTotal - Number(existing.discount_amount || 0) - updatedPaid)
    const updatedPaymentStatus = updatedPaid <= 0 ? 'UNPAID' : updatedDue <= 0 ? 'PAID' : 'PARTIAL'

    const nextAudioStaffId =
      updates.assigned_audio_staff_id !== undefined
        ? updates.assigned_audio_staff_id || null
        : existing.assigned_audio_staff_id
    const nextVideoStaffId =
      updates.assigned_video_staff_id !== undefined
        ? updates.assigned_video_staff_id || null
        : existing.assigned_video_staff_id

    this.orders[idx] = {
      ...existing,
      ...updates,
      assigned_audio_staff_id: nextAudioStaffId,
      assigned_video_staff_id: nextVideoStaffId,
      assigned_audio_staff: nextAudioStaffId
        ? this.staff.find((s) => s.id === nextAudioStaffId) || null
        : null,
      assigned_video_staff: nextVideoStaffId
        ? this.staff.find((s) => s.id === nextVideoStaffId) || null
        : null,
      total_amount: updatedTotal,
      paid_amount: updatedPaid,
      due_amount: updatedDue,
      payment_status: updatedPaymentStatus,
      updated_at: new Date().toISOString(),
    }
    saveLocal(STORAGE_KEYS.ORDERS, this.orders)

    if (await this.checkLiveSupport()) {
      try {
        const updatePayload: any = {
          updated_at: new Date().toISOString(),
        }
        if (updates.title !== undefined) updatePayload.title = updates.title
        if (updates.client_name !== undefined) updatePayload.client_name = updates.client_name
        if (updates.client_phone !== undefined) updatePayload.client_phone = updates.client_phone
        if (updates.client_address !== undefined) updatePayload.client_address = updates.client_address
        if (updates.deadline !== undefined) updatePayload.deadline = updates.deadline
        if (updates.priority !== undefined) updatePayload.priority = updates.priority
        if (updates.total_amount !== undefined) updatePayload.total_amount = updatedTotal
        if (updates.paid_amount !== undefined) updatePayload.paid_amount = updatedPaid
        if (updates.due_amount !== undefined || updates.total_amount !== undefined || updates.paid_amount !== undefined) {
          updatePayload.due_amount = updatedDue
          updatePayload.payment_status = updatedPaymentStatus
        }
        if (updates.description !== undefined) updatePayload.description = updates.description
        if (updates.internal_instructions !== undefined) updatePayload.internal_instructions = updates.internal_instructions
        if (updates.assigned_audio_staff_id !== undefined) {
          updatePayload.assigned_audio_staff_id = isUuid(updates.assigned_audio_staff_id) ? updates.assigned_audio_staff_id : null
        }
        if (updates.assigned_video_staff_id !== undefined) {
          updatePayload.assigned_video_staff_id = isUuid(updates.assigned_video_staff_id) ? updates.assigned_video_staff_id : null
        }

        let updateQuery = supabase.from('orders').update(updatePayload)
        if (isUuid(orderId)) {
          await updateQuery.eq('id', orderId)
        } else if (existing.order_number) {
          await updateQuery.eq('order_number', existing.order_number)
        }
      } catch (e) {
        console.warn('Could not update order in Supabase:', e)
      }
    }

    // If audio or video staff assignment changed, clear stale pending alerts for previous/other staff
    const nextOrder = this.orders[idx]
    if (
      updates.assigned_audio_staff_id &&
      updates.assigned_audio_staff_id !== existing.assigned_audio_staff_id
    ) {
      await this.markOrderNotificationsAsRead(
        nextOrder.id,
        nextOrder.order_number,
        '/audio',
        updates.assigned_audio_staff_id
      )
    }
    if (
      updates.assigned_video_staff_id &&
      updates.assigned_video_staff_id !== existing.assigned_video_staff_id
    ) {
      await this.markOrderNotificationsAsRead(
        nextOrder.id,
        nextOrder.order_number,
        '/video',
        updates.assigned_video_staff_id
      )
    }

    try {
      window.dispatchEvent(new CustomEvent('hitune:data-synced'))
    } catch {}

    return this.orders[idx]
  }

  async deleteOrder(orderId: string): Promise<boolean> {
    const matched = this.orders.filter((o) => o.id === orderId || o.order_number === orderId)
    const allIdsToDelete = Array.from(new Set([orderId, ...matched.map((o) => o.id)].filter(Boolean)))
    const allNumbersToDelete = Array.from(
      new Set(
        [
          ...matched.map((o) => o.order_number),
          !isUuid(orderId) && orderId.startsWith('HT-') ? orderId : null,
        ].filter((n): n is string => Boolean(n))
      )
    )

    if (matched.length === 0 && !isUuid(orderId) && allNumbersToDelete.length === 0) {
      return false
    }

    // Mark deleted tombstones immediately so concurrent sync/realtime cannot resurrect it
    this.markOrderDeleted(allIdsToDelete, allNumbersToDelete)

    const idSet = new Set(allIdsToDelete)
    const numSet = new Set(allNumbersToDelete)
    this.orders = this.orders.filter(
      (o) => !idSet.has(o.id) && (!o.order_number || !numSet.has(o.order_number))
    )
    saveLocal(STORAGE_KEYS.ORDERS, this.orders)
    this.purgeOrderLocalArtifacts(allIdsToDelete, allNumbersToDelete)

    if (await this.checkLiveSupport()) {
      const targetUuid = isUuid(orderId) ? orderId : allIdsToDelete.find((id) => isUuid(id))
      const targetOrderNumber = allNumbersToDelete[0]

      const childCleanups: PromiseLike<any>[] = []
      if (targetUuid) {
        childCleanups.push(
          supabase.from('income_records').delete().eq('order_id', targetUuid),
          supabase.from('deliveries').delete().eq('order_id', targetUuid),
          supabase.from('order_details').delete().eq('order_id', targetUuid),
          supabase.from('order_tasks').delete().eq('order_id', targetUuid),
          supabase.from('task_submissions').delete().eq('order_id', targetUuid),
          supabase.from('order_attachments').delete().eq('order_id', targetUuid),
          supabase.from('file_versions').delete().eq('order_id', targetUuid),
          supabase.from('order_comments').delete().eq('order_id', targetUuid),
          supabase.from('revisions').delete().eq('order_id', targetUuid),
          supabase.from('payments').delete().eq('order_id', targetUuid),
          supabase.from('notifications').delete().ilike('link', `%${targetUuid}%`)
        )
      }
      if (targetOrderNumber) {
        childCleanups.push(
          supabase.from('notifications').delete().ilike('message', `%${targetOrderNumber}%`)
        )
      }
      if (childCleanups.length > 0) {
        await Promise.allSettled(childCleanups)
      }

      const deleteTargets: Array<{ column: 'id' | 'order_number'; value: string }> = []
      if (targetUuid) deleteTargets.push({ column: 'id', value: targetUuid })
      if (targetOrderNumber) deleteTargets.push({ column: 'order_number', value: targetOrderNumber })

      for (const target of deleteTargets) {
        const { error: deleteErr } = await supabase
          .from('orders')
          .delete()
          .eq(target.column, target.value)
        const { data: stillThere, error: verifyErr } = await supabase
          .from('orders')
          .select('id')
          .eq(target.column, target.value)
          .maybeSingle()

        const isNetworkErr = Boolean(deleteErr?.message?.toLowerCase().includes('fetch'))
        if ((!verifyErr && stillThere) || (deleteErr && !isNetworkErr)) {
          this.unmarkOrderDeleted(allIdsToDelete, allNumbersToDelete)
          await this.getOrders().catch(() => {})
          throw new Error(
            deleteErr?.message ||
              'ডাটাবেস পারমিশন (RLS) বা সীমাবদ্ধতার কারণে অর্ডারটি সার্ভার থেকে মুছে ফেলা যায়নি।'
          )
        }
      }
    }

    window.dispatchEvent(new CustomEvent('hitune:data-synced'))
    return true
  }

  // -------------------------------------------------------------
  // SUBMISSIONS & QUALITY CONTROL
  // -------------------------------------------------------------
  async submitWork(payload: {
    order_id: string
    department: 'AUDIO' | 'VIDEO'
    submitted_by: string
    submission_type: 'PREVIEW' | 'FINAL'
    file_name: string
    file_url?: string
    google_drive_link?: string
    file_type?: string
    file_size?: number
    notes?: string
  }): Promise<TaskSubmission> {
    const order = await this.getOrderById(payload.order_id)
    if (!order) throw new Error('Order not found')

    const existingList = this.submissions[payload.order_id] || []
    const versionNumber = existingList.filter((s) => s.file_type === payload.department).length + 1

    const newSub: TaskSubmission = {
      id: `sub-${Date.now()}`,
      task_id: `task-${payload.department.toLowerCase()}-${payload.order_id}`,
      order_id: payload.order_id,
      submitted_by: payload.submitted_by,
      submitter: this.staff.find((s) => s.id === payload.submitted_by),
      submission_type: payload.submission_type,
      file_name: payload.file_name,
      file_url: payload.file_url || null,
      google_drive_link: payload.google_drive_link || null,
      file_type: payload.file_type || (payload.department === 'AUDIO' ? 'audio/mpeg' : 'video/mp4'),
      file_size: payload.file_size || 5242880,
      notes: payload.notes || null,
      version_number: versionNumber,
      status: 'PENDING_REVIEW',
      created_at: new Date().toISOString(),
    }

    if (!this.submissions[payload.order_id]) {
      this.submissions[payload.order_id] = []
    }
    this.submissions[payload.order_id].unshift(newSub)
    saveLocal(STORAGE_KEYS.SUBMISSIONS, this.submissions)

    // Sync to Supabase if order is stored in cloud
    if (await this.checkLiveSupport()) {
      try {
        const targetId = isUuid(payload.order_id) ? payload.order_id : order.id
        if (isUuid(targetId)) {
          const safeSubmitter = isUuid(payload.submitted_by) ? payload.submitted_by : null
          const { data: subRow } = await supabase.from('task_submissions').insert({
            order_id: targetId,
            submitted_by: safeSubmitter,
            submission_type: payload.submission_type,
            file_name: payload.file_name,
            file_url: payload.file_url || null,
            google_drive_link: payload.google_drive_link || null,
            file_type: newSub.file_type,
            file_size: newSub.file_size,
            notes: payload.notes || null,
            version_number: versionNumber,
            status: 'PENDING_REVIEW',
          }).select().maybeSingle()

          if (subRow) {
            newSub.id = subRow.id
          }
        }
      } catch (err) {
        console.warn('Supabase submitWork sync error:', err)
      }
    }

    const nextStatus: OrderOverallStatus = payload.department === 'AUDIO' ? 'AUDIO_QC' : 'VIDEO_QC'
    await this.updateOrderStatus(payload.order_id, nextStatus)

    await this.ensureFreshStaff()
    const qcStaff = this.staff.filter((s) => s.role === 'QUALITY_CONTROLLER' || s.roles?.includes('QUALITY_CONTROLLER'))
    await Promise.allSettled(
      qcStaff.map((qc) =>
        this.createNotificationAsync({
          user_id: qc.id,
          title: `${payload.department === 'AUDIO' ? 'অডিও' : 'ভিডিও'} কোয়ালিটি চেকের জন্য প্রস্তুত`,
          message: `${order.order_number}: সংস্করণ v${versionNumber} সাবমিট করা হয়েছে। পর্যালোচনা করুন।`,
          link: `/quality-control?orderId=${order.id}`,
          type: 'WARNING',
        })
      )
    )

    return newSub
  }

  async getSubmissions(orderId: string): Promise<TaskSubmission[]> {
    if (await this.checkLiveSupport()) {
      try {
        const ord = await this.getOrderById(orderId)
        const targetId = isUuid(orderId) ? orderId : ord?.id
        if (targetId && isUuid(targetId)) {
          const { data, error } = await supabase
            .from('task_submissions')
            .select('*')
            .eq('order_id', targetId)
            .order('version_number', { ascending: false })

          if (!error && data && data.length > 0) {
            const mapped: TaskSubmission[] = data.map((s: any) => ({
              ...s,
              submitter: this.staff.find((st) => st.id === s.submitted_by) || null,
            }))
            this.submissions[orderId] = mapped
            saveLocal(STORAGE_KEYS.SUBMISSIONS, this.submissions)
            return mapped
          }
        }
      } catch (err) {
        console.warn('Supabase getSubmissions error:', err)
      }
    }
    return this.submissions[orderId] || []
  }

  async approveSubmission(
    orderId: string,
    submissionId: string,
    qcUserId: string,
    notes?: string
  ): Promise<{ nextStatus: OrderOverallStatus }> {
    const order = await this.getOrderById(orderId)
    if (!order) throw new Error('Order not found')

    const subs = this.submissions[orderId] || []
    const sub = subs.find((s) => s.id === submissionId)
    if (sub) {
      sub.status = 'APPROVED'
      saveLocal(STORAGE_KEYS.SUBMISSIONS, this.submissions)
    }

    if (await this.checkLiveSupport() && isUuid(submissionId)) {
      try {
        await supabase.from('task_submissions').update({ status: 'APPROVED' }).eq('id', submissionId)
      } catch {}
    }

    let nextStatus: OrderOverallStatus
    if (order.overall_status === 'AUDIO_QC' || order.overall_status === 'AUDIO_SUBMITTED') {
      if (order.video_required) {
        nextStatus = 'VIDEO_PENDING'
        if (order.assigned_video_staff_id) {
          await this.createNotificationAsync({
            user_id: order.assigned_video_staff_id,
            title: 'অডিও অনুমোদিত - ভিডিও এডিটিং শুরু করুন',
            message: `${order.order_number} এর অডিও অনুমোদিত হয়েছে। অডিও ফাইল ডাউনলোড করে ভিডিও তৈরি শুরু করুন।`,
            link: `/video?orderId=${order.id}`,
            type: 'INFO',
          })
        }
      } else {
        nextStatus = 'READY_FOR_DELIVERY'
        await this.notifyDeliveryTeam(order)
      }
    } else {
      nextStatus = 'READY_FOR_DELIVERY'
      await this.notifyDeliveryTeam(order)
    }

    await this.updateOrderStatus(orderId, nextStatus, `কিউসি অনুমোদন সম্পন্ন। মন্তব্য: ${notes || 'মানসম্মত হয়েছে'}`)
    return { nextStatus }
  }

  async requestRevision(
    orderId: string,
    submissionId: string,
    department: 'AUDIO' | 'VIDEO',
    requestedBy: string,
    instructions: string
  ): Promise<Revision> {
    const order = await this.getOrderById(orderId)
    if (!order) throw new Error('Order not found')

    const subs = this.submissions[orderId] || []
    const sub = subs.find((s) => s.id === submissionId)
    if (sub) {
      sub.status = 'REVISION_REQUESTED'
      saveLocal(STORAGE_KEYS.SUBMISSIONS, this.submissions)
    }

    const existingRevs = this.revisions[orderId] || []
    const revNumber = existingRevs.length + 1

    const newRev: Revision = {
      id: `rev-${Date.now()}`,
      order_id: orderId,
      department,
      requested_by: requestedBy,
      requester: this.staff.find((s) => s.id === requestedBy),
      revision_number: revNumber,
      instructions,
      status: 'PENDING',
      created_at: new Date().toISOString(),
    }

    if (!this.revisions[orderId]) this.revisions[orderId] = []
    this.revisions[orderId].unshift(newRev)
    saveLocal(STORAGE_KEYS.REVISIONS, this.revisions)

    if (await this.checkLiveSupport()) {
      try {
        const targetOrderId = isUuid(orderId) ? orderId : order.id
        if (isUuid(targetOrderId)) {
          const safeReq = isUuid(requestedBy) ? requestedBy : null
          await supabase.from('revisions').insert({
            order_id: targetOrderId,
            department,
            revision_number: revNumber,
            instructions,
            requested_by: safeReq,
            status: 'PENDING',
          })
        }
      } catch (err) {
        console.warn('Supabase requestRevision sync error:', err)
      }
    }

    const revStatus: OrderOverallStatus = department === 'AUDIO' ? 'AUDIO_REVISION' : 'VIDEO_REVISION'
    await this.updateOrderStatus(orderId, revStatus, `রিভিশন অনুরোধ #${revNumber}: ${instructions}`)

    const targetStaffId = department === 'AUDIO' ? order.assigned_audio_staff_id : order.assigned_video_staff_id
    if (targetStaffId) {
      this.createNotification({
        user_id: targetStaffId,
        title: `রিভিশন প্রয়োজন (${department === 'AUDIO' ? 'অডিও' : 'ভিডিও'})`,
        message: `${order.order_number}: ${instructions}`,
        link: department === 'AUDIO' ? `/audio?orderId=${order.id}` : `/video?orderId=${order.id}`,
        type: 'ALERT',
      })
    }

    return newRev
  }

  private async ensureFreshStaff(): Promise<void> {
    if (await this.checkLiveSupport()) {
      try {
        await this.getStaff()
      } catch {}
    }
  }

  async notifyAudioCompleted(order: Order): Promise<void> {
    await this.ensureFreshStaff()

    if (order.video_required) {
      if (order.assigned_video_staff_id) {
        await this.createNotificationAsync({
          user_id: order.assigned_video_staff_id,
          title: 'অডিও সম্পন্ন — ভিডিও এডিটিং শুরু করুন',
          message: `${order.order_number}: ${order.title} এর অডিও কাজ শেষ হয়েছে। এখন ভিডিও এডিটিং শুরু করুন।`,
          link: `/video?orderId=${order.id}`,
          type: 'INFO',
        })
      } else {
        const videoStaff = this.staff.filter(
          (s) => s.is_active !== false && (s.role === 'VIDEO_EDITOR' || s.roles?.includes('VIDEO_EDITOR'))
        )
        await Promise.allSettled(
          videoStaff.map((v) =>
            this.createNotificationAsync({
              user_id: v.id,
              title: 'অডিও সম্পন্ন — ভিডিও কাজ প্রস্তুত',
              message: `${order.order_number}: ${order.title} এর অডিও কাজ সম্পন্ন। ভিডিও কাজের দায়িত্ব নিন।`,
              link: `/video?orderId=${order.id}`,
              type: 'INFO',
            })
          )
        )
      }
    } else {
      await this.notifyDeliveryTeam(order)
    }
  }

  async notifyVideoCompleted(order: Order): Promise<void> {
    await this.notifyDeliveryTeam(order)
  }

  private async notifyDeliveryTeam(order: Order): Promise<void> {
    await this.ensureFreshStaff()

    const recipientIds = new Set<string>()
    this.staff.forEach((s) => {
      if (s.is_active === false) return
      const isDeliveryRole =
        ['DELIVERY_MANAGER', 'ORDER_MANAGER', 'SUPER_ADMIN'].includes(s.role) ||
        s.roles?.some((r) => ['DELIVERY_MANAGER', 'ORDER_MANAGER', 'SUPER_ADMIN'].includes(r))
      if (isDeliveryRole) {
        recipientIds.add(s.id)
      }
    })

    // Also notify the order creator (e.g. Order Manager ID) if active and valid
    if (order.created_by && isUuid(order.created_by)) {
      recipientIds.add(order.created_by)
    }

    await Promise.allSettled(
      Array.from(recipientIds).map((userId) =>
        this.createNotificationAsync({
          user_id: userId,
          title: 'অর্ডার ডেলিভারির জন্য প্রস্তুত!',
          message: `${order.order_number}: ${order.title} এর কাজ সম্পন্ন হয়েছে। ক্লায়েন্ট ডেলিভারি নিশ্চিত করুন।`,
          link: `/delivery?orderId=${order.id}`,
          type: 'SUCCESS',
        })
      )
    )
  }

  async markDelivered(
    orderId: string,
    payload: {
      delivered_by: string
      delivery_method: 'ONLINE' | 'PENDRIVE' | 'WHATSAPP' | 'EMAIL' | 'OTHER'
      recipient_name: string
      recipient_phone: string
      notes?: string
    }
  ): Promise<Order> {
    const updated = await this.updateOrderStatus(
      orderId,
      'DELIVERED',
      `ডেলিভারি সম্পন্ন হয়েছে (${payload.delivery_method})। গ্রহণকারী: ${payload.recipient_name} (${payload.recipient_phone})`
    )

    // Automatically mark ready-for-delivery notifications for this order as read
    await this.markOrderNotificationsAsRead(orderId, updated.order_number, '/delivery')

    if (await this.checkLiveSupport()) {
      try {
        const ord = await this.getOrderById(orderId)
        const targetId = isUuid(orderId) ? orderId : ord?.id
        if (targetId && isUuid(targetId)) {
          const safeDeliveredBy = isUuid(payload.delivered_by) ? payload.delivered_by : null
          await supabase.from('deliveries').upsert({
            order_id: targetId,
            delivered_by: safeDeliveredBy,
            delivery_method: payload.delivery_method,
            recipient_name: payload.recipient_name,
            recipient_phone: payload.recipient_phone,
            notes: payload.notes || null,
            confirmation_status: 'DELIVERED',
          })
        }
      } catch (err) {
        console.warn('Supabase markDelivered sync error:', err)
      }
    }

    return updated
  }

  // -------------------------------------------------------------
  // COMMENTS
  // -------------------------------------------------------------
  async getComments(orderId: string): Promise<OrderComment[]> {
    if (await this.checkLiveSupport()) {
      try {
        const ord = await this.getOrderById(orderId)
        const targetId = isUuid(orderId) ? orderId : ord?.id
        if (targetId && isUuid(targetId)) {
          const { data, error } = await supabase
            .from('order_comments')
            .select('*')
            .eq('order_id', targetId)
            .order('created_at', { ascending: true })

          if (!error && data && data.length > 0) {
            const mapped: OrderComment[] = data.map((c: any) => ({
              ...c,
              user: this.staff.find((st) => st.id === c.user_id) || undefined,
            }))
            this.comments[orderId] = mapped
            saveLocal(STORAGE_KEYS.COMMENTS, this.comments)
            return mapped
          }
        }
      } catch (err) {
        console.warn('Supabase getComments error:', err)
      }
    }
    return this.comments[orderId] || []
  }

  async addComment(orderId: string, userId: string, message: string): Promise<OrderComment> {
    const user = this.staff.find((s) => s.id === userId)
    const newComment: OrderComment = {
      id: `comment-${Date.now()}`,
      order_id: orderId,
      user_id: userId,
      user: user || undefined,
      message,
      created_at: new Date().toISOString(),
    }

    if (!this.comments[orderId]) this.comments[orderId] = []
    this.comments[orderId].push(newComment)
    saveLocal(STORAGE_KEYS.COMMENTS, this.comments)

    if (await this.checkLiveSupport()) {
      try {
        const ord = await this.getOrderById(orderId)
        const targetId = isUuid(orderId) ? orderId : ord?.id
        if (targetId && isUuid(targetId)) {
          const safeUserId = isUuid(userId) ? userId : null
          await supabase.from('order_comments').insert({
            order_id: targetId,
            user_id: safeUserId,
            message,
          })
        }
      } catch (err) {
        console.warn('Supabase addComment failed:', err)
      }
    }

    return newComment
  }

  // -------------------------------------------------------------
  // PAYMENTS & EXPENSES
  // -------------------------------------------------------------
  private async syncPendingLocalPaymentsForOrder(orderId: string): Promise<void> {
    if (!isUuid(orderId) || !(await this.checkLiveSupport())) return
    const pending = this.payments.filter(
      (p) =>
        (p as any).local_unsynced === true &&
        !isUuid(p.id) &&
        p.order_id === orderId &&
        !this.syncingPaymentIds.has(p.id)
    )
    if (pending.length === 0) return

    for (const loc of pending) {
      const tempId = loc.id
      this.syncingPaymentIds.add(tempId)
      try {
        const { data: insertedRow, error } = await supabase
          .from('payments')
          .insert({
            order_id: orderId,
            amount: Number(loc.amount),
            payment_method: loc.payment_method || 'CASH',
            transaction_reference: loc.transaction_reference || null,
            notes: loc.notes || null,
            recorded_by: isUuid(loc.recorded_by) ? loc.recorded_by : null,
          })
          .select('*')
          .single()

        if (!error && insertedRow) {
          loc.id = insertedRow.id
          loc.payment_date = insertedRow.payment_date || loc.payment_date
          loc.created_at = insertedRow.created_at || loc.created_at
          delete (loc as any).local_unsynced
        }
      } catch (err) {
        console.warn('Failed to sync offline payment:', err)
      } finally {
        this.syncingPaymentIds.delete(tempId)
      }
    }

    // Deduplicate by ID before saving
    const seen = new Set<string>()
    this.payments = this.payments.filter((p) => {
      if (seen.has(p.id)) return false
      seen.add(p.id)
      return true
    })
    saveLocal(STORAGE_KEYS.PAYMENTS, this.payments)
  }

  async getPayments(): Promise<Payment[]> {
    if (this.paymentsFetchPromise) {
      return this.paymentsFetchPromise
    }
    this.paymentsFetchPromise = this._fetchAndReconcilePayments().finally(() => {
      this.paymentsFetchPromise = null
    })
    return this.paymentsFetchPromise
  }

  private async _fetchAndReconcilePayments(): Promise<Payment[]> {
    if (await this.checkLiveSupport()) {
      try {
        if (this.orders.length === 0) {
          await this.getOrders()
        }

        const { data, error } = await supabase.from('payments').select('*').order('created_at', { ascending: false })
        if (!error && Array.isArray(data)) {
          const ordersById = new Map(this.orders.map((o) => [o.id, o]))
          const ordersByNum = new Map(this.orders.filter((o) => o.order_number).map((o) => [o.order_number, o]))

          const livePayments: Payment[] = data
            .filter((p: any) => {
              const ord = ordersById.get(p.order_id)
              return !this.isOrderDeleted(p.order_id, ord?.order_number)
            })
            .map((p: any) => {
              const ord = ordersById.get(p.order_id)
              return {
                ...p,
                order_number: p.order_number || ord?.order_number,
                recorder: this.staff.find((s) => s.id === p.recorded_by) || null,
              }
            })

          const liveIds = new Set(livePayments.map((p) => p.id))
          // Track unmatched live payments 1-to-1 so pre-fix stale `pay-...` entries in localStorage
          // are purged once their cloud counterpart exists, preventing double-counting.
          const unmatchedLive = [...livePayments]
          const localOnly: Payment[] = []
          const ordersWithUnsynced = new Set<string>()

          for (const loc of this.payments) {
            if (isUuid(loc.id) || liveIds.has(loc.id) || this.isOrderDeleted(loc.order_id, loc.order_number)) {
              continue
            }

            if (this.syncingPaymentIds.has(loc.id)) {
              localOnly.push(loc)
              continue
            }

            const matchedOrder =
              ordersById.get(loc.order_id) ||
              (loc.order_number ? ordersByNum.get(loc.order_number) : undefined)
            const resolvedOrderId = matchedOrder?.id || loc.order_id
            const isExplicitlyUnsynced = (loc as any).local_unsynced === true

            if (!isExplicitlyUnsynced) {
              const matchIdx = unmatchedLive.findIndex((live) => {
                const sameOrder =
                  live.order_id === resolvedOrderId ||
                  (loc.order_number && live.order_number === loc.order_number)
                if (!sameOrder) return false
                if (Number(live.amount) !== Number(loc.amount)) return false
                return !loc.payment_method || live.payment_method === loc.payment_method
              })
              if (matchIdx !== -1) {
                unmatchedLive.splice(matchIdx, 1)
                continue
              }
            }

            if (isExplicitlyUnsynced && isUuid(resolvedOrderId)) {
              loc.order_id = resolvedOrderId
              loc.order_number = matchedOrder?.order_number || loc.order_number
              ordersWithUnsynced.add(resolvedOrderId)
            }
            localOnly.push(loc)
          }

          const mergedRaw = [...livePayments, ...localOnly]
          const seenIds = new Set<string>()
          const merged = mergedRaw.filter((p) => {
            if (seenIds.has(p.id)) return false
            seenIds.add(p.id)
            return true
          })

          this.payments = merged
          saveLocal(STORAGE_KEYS.PAYMENTS, this.payments)

          if (ordersWithUnsynced.size > 0) {
            for (const oid of ordersWithUnsynced) {
              await this.syncPendingLocalPaymentsForOrder(oid)
            }
            return this.payments.filter((p) => !this.isOrderDeleted(p.order_id, p.order_number))
          }

          return merged
        }
      } catch (err) {
        console.warn('Supabase getPayments error:', err)
      }
    }
    return this.payments.filter((p) => !this.isOrderDeleted(p.order_id, p.order_number))
  }

  async recordPayment(payload: {
    order_id: string
    order_number?: string
    amount: number
    payment_method: PaymentMethod
    transaction_reference?: string
    notes?: string
    recorded_by?: string
  }): Promise<Payment> {
    const tempId = `pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const nowIso = new Date().toISOString()
    const newPayment: Payment & { local_unsynced?: boolean } = {
      id: tempId,
      order_id: payload.order_id,
      order_number: payload.order_number,
      amount: Number(payload.amount),
      payment_date: nowIso,
      payment_method: payload.payment_method,
      transaction_reference: payload.transaction_reference || null,
      notes: payload.notes || null,
      recorded_by: payload.recorded_by || null,
      recorder: this.staff.find((s) => s.id === payload.recorded_by),
      created_at: nowIso,
      local_unsynced: true,
    }

    this.syncingPaymentIds.add(tempId)
    this.payments.unshift(newPayment)
    saveLocal(STORAGE_KEYS.PAYMENTS, this.payments)

    try {
      const orderIdx = this.orders.findIndex(
        (o) => o.id === payload.order_id || (payload.order_number && o.order_number === payload.order_number)
      )
      const order = orderIdx !== -1 ? this.orders[orderIdx] : undefined
      const targetOrderId = order && isUuid(order.id) ? order.id : isUuid(payload.order_id) ? payload.order_id : null

      let syncedToCloud = false
      if (targetOrderId && (await this.checkLiveSupport())) {
        try {
          const { data: insertedRow, error: insertError } = await supabase
            .from('payments')
            .insert({
              order_id: targetOrderId,
              amount: newPayment.amount,
              payment_method: newPayment.payment_method,
              transaction_reference: newPayment.transaction_reference,
              notes: newPayment.notes,
              recorded_by: isUuid(newPayment.recorded_by) ? newPayment.recorded_by : null,
            })
            .select('*')
            .single()

          if (!insertError && insertedRow) {
            syncedToCloud = true
            newPayment.id = insertedRow.id
            newPayment.order_id = insertedRow.order_id || targetOrderId
            newPayment.order_number = order?.order_number || payload.order_number
            newPayment.payment_date = insertedRow.payment_date || nowIso
            newPayment.created_at = insertedRow.created_at || nowIso
            delete newPayment.local_unsynced

            // Deduplicate in case realtime already fetched the inserted UUID row
            const seen = new Set<string>()
            this.payments = this.payments.filter((p) => {
              if (seen.has(p.id)) return false
              seen.add(p.id)
              return true
            })
            saveLocal(STORAGE_KEYS.PAYMENTS, this.payments)

            if (order) {
              const { data: dbOrderPayments } = await supabase
                .from('payments')
                .select('amount')
                .eq('order_id', targetOrderId)

              const totalPaid = Array.isArray(dbOrderPayments)
                ? dbOrderPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0)
                : Number(order.paid_amount || 0) + newPayment.amount
              const orderTotal = Number(order.total_amount) || 0
              const orderDiscount = Number(order.discount_amount) || 0
              const due = Math.max(0, orderTotal - orderDiscount - totalPaid)

              order.paid_amount = totalPaid
              order.due_amount = due
              order.payment_status = totalPaid <= 0 ? 'UNPAID' : due <= 0 ? 'PAID' : 'PARTIAL'
              order.updated_at = new Date().toISOString()
              saveLocal(STORAGE_KEYS.ORDERS, this.orders)

              await supabase
                .from('orders')
                .update({
                  paid_amount: totalPaid,
                  due_amount: due,
                  payment_status: order.payment_status,
                  updated_at: order.updated_at,
                })
                .eq('id', targetOrderId)
            }
          }
        } catch (err) {
          console.warn('Could not sync payment to Supabase:', err)
        }
      }

      if (!syncedToCloud && order) {
        const orderTotal = Number(order.total_amount) || 0
        const orderDiscount = Number(order.discount_amount) || 0
        const seenPayIds = new Set<string>()
        const allOrderPayments = this.payments.filter((p) => {
          if (seenPayIds.has(p.id)) return false
          const belongsToOrder =
            p.order_id === order.id || (order.order_number && p.order_number === order.order_number)
          if (belongsToOrder) seenPayIds.add(p.id)
          return belongsToOrder
        })
        const totalPaid = allOrderPayments.reduce((sum, p) => sum + Number(p.amount), 0)
        const due = Math.max(0, orderTotal - orderDiscount - totalPaid)

        order.paid_amount = totalPaid
        order.due_amount = due
        order.payment_status = totalPaid <= 0 ? 'UNPAID' : due <= 0 ? 'PAID' : 'PARTIAL'
        order.updated_at = new Date().toISOString()
        saveLocal(STORAGE_KEYS.ORDERS, this.orders)
      }
    } finally {
      this.syncingPaymentIds.delete(tempId)
    }

    try {
      window.dispatchEvent(new CustomEvent('hitune:data-synced'))
    } catch {}

    return newPayment
  }

  async getExpenses(): Promise<Expense[]> {
    if (await this.checkLiveSupport()) {
      try {
        const { data, error } = await supabase.from('expenses').select('*, category:expense_categories(*)').order('expense_date', { ascending: false })
        if (!error && Array.isArray(data)) {
          const liveExpenses: Expense[] = data.map((e: any) => ({
            ...e,
            category: e.category || this.expenseCategories.find((c) => c.id === e.category_id) || null,
            recorder: this.staff.find((s) => s.id === e.recorded_by) || null,
          }))
          const liveIds = new Set(liveExpenses.map((e) => e.id))
          const localOnly = this.expenses.filter((loc) => !isUuid(loc.id) && !liveIds.has(loc.id))
          const merged = [...liveExpenses, ...localOnly]
          this.expenses = merged
          saveLocal(STORAGE_KEYS.EXPENSES, this.expenses)
          return merged
        }
      } catch (err) {
        console.warn('Supabase getExpenses error:', err)
      }
    }
    return [...this.expenses]
  }

  async recordExpense(payload: {
    category_id: string
    title: string
    amount: number
    expense_date?: string
    payment_method: PaymentMethod
    reference_no?: string
    notes?: string
    recorded_by?: string
  }): Promise<Expense> {
    const cat = this.expenseCategories.find((c) => c.id === payload.category_id)
    const newExpense: Expense = {
      id: `exp-${Date.now()}`,
      category_id: payload.category_id,
      category: cat || null,
      title: payload.title,
      amount: Number(payload.amount),
      expense_date: payload.expense_date || getLocalDateString(new Date()),
      payment_method: payload.payment_method,
      reference_no: payload.reference_no || null,
      notes: payload.notes || null,
      recorded_by: payload.recorded_by || null,
      recorder: this.staff.find((s) => s.id === payload.recorded_by),
      created_at: new Date().toISOString(),
    }

    this.expenses.unshift(newExpense)
    saveLocal(STORAGE_KEYS.EXPENSES, this.expenses)

    if (await this.checkLiveSupport()) {
      try {
        await supabase.from('expenses').insert({
          category_id: isUuid(payload.category_id) ? payload.category_id : null,
          title: payload.title,
          amount: newExpense.amount,
          expense_date: newExpense.expense_date,
          payment_method: newExpense.payment_method,
          reference_no: newExpense.reference_no,
          notes: newExpense.notes,
          recorded_by: isUuid(payload.recorded_by) ? payload.recorded_by : null,
        })
      } catch (err) {
        console.warn('Supabase recordExpense failed:', err)
      }
    }

    return newExpense
  }

  async getExpenseCategories(): Promise<ExpenseCategory[]> {
    if (await this.checkLiveSupport()) {
      try {
        const { data, error } = await supabase.from('expense_categories').select('*').order('name_bn', { ascending: true })
        if (!error && data && data.length > 0) {
          this.expenseCategories = data as ExpenseCategory[]
          saveLocal(STORAGE_KEYS.EXPENSE_CATEGORIES, this.expenseCategories)
          return this.expenseCategories
        }
      } catch (err) {
        console.warn('Supabase getExpenseCategories error:', err)
      }
    }
    return [...this.expenseCategories]
  }

  async createExpenseCategory(name: string, name_bn: string): Promise<ExpenseCategory> {
    const newCat: ExpenseCategory = {
      id: `expcat-${Date.now()}`,
      name,
      name_bn,
      is_default: false,
    }
    this.expenseCategories.push(newCat)
    saveLocal(STORAGE_KEYS.EXPENSE_CATEGORIES, this.expenseCategories)

    if (await this.checkLiveSupport()) {
      try {
        const { data } = await supabase.from('expense_categories').insert({ name, name_bn }).select().maybeSingle()
        if (data) newCat.id = data.id
      } catch {}
    }

    return newCat
  }

  // -------------------------------------------------------------
  // DASHBOARD METRICS (ALWAYS FRESH FROM CLOUD & LOCAL MERGE)
  // -------------------------------------------------------------
  async getDashboardStats() {
    const orders = await this.getOrders()
    const payments = await this.getPayments()
    const expenses = await this.getExpenses()

    const totalOrders = orders.length
    const newOrders = orders.filter((o) => o.overall_status === 'NEW').length
    const pendingOrders = orders.filter((o) => 
      o.overall_status === 'AUDIO_PENDING' || o.overall_status === 'VIDEO_PENDING'
    ).length
    const audioInProgress = orders.filter((o) => o.overall_status === 'AUDIO_IN_PROGRESS').length
    const audioCompleted = orders.filter((o) => 
      ['VIDEO_PENDING', 'VIDEO_IN_PROGRESS', 'VIDEO_SUBMITTED', 'VIDEO_QC', 'READY_FOR_DELIVERY', 'DELIVERED'].includes(o.overall_status)
    ).length
    const videoInProgress = orders.filter((o) => o.overall_status === 'VIDEO_IN_PROGRESS').length
    const videoCompleted = orders.filter((o) => ['READY_FOR_DELIVERY', 'DELIVERED'].includes(o.overall_status)).length
    const revisionNeeded = orders.filter((o) => 
      o.overall_status === 'AUDIO_REVISION' || o.overall_status === 'VIDEO_REVISION'
    ).length
    const readyForDelivery = orders.filter((o) => o.overall_status === 'READY_FOR_DELIVERY').length
    const delivered = orders.filter((o) => o.overall_status === 'DELIVERED').length
    const cancelled = orders.filter((o) => o.overall_status === 'CANCELLED').length

    const todayStr = getLocalDateString(new Date())
    const todayOrders = orders.filter((o) => o.created_at && getLocalDateString(o.created_at) === todayStr)

    const totalReceivedPayments = payments.reduce((sum, p) => sum + Number(p.amount), 0)
    const totalOutstandingBalances = orders.reduce((sum, o) => sum + Number(o.due_amount || 0), 0)
    const totalExpenses = expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0)
    const netCashBalance = totalReceivedPayments - totalExpenses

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
      todayOrdersCount: todayOrders.length,
      totalReceivedPayments,
      totalOutstandingBalances,
      totalExpenses,
      netCashBalance,
    }
  }

  // -------------------------------------------------------------
  // NOTIFICATIONS
  // -------------------------------------------------------------
  private emitNotificationsUpdated(): void {
    try {
      window.dispatchEvent(new CustomEvent('hitune:notifications-updated'))
    } catch {}
  }

  /** Marks unread notifications tied to a given order (and optional route prefix) as read. */
  private async markOrderNotificationsAsRead(
    orderId: string,
    orderNumber?: string,
    linkPrefix?: string,
    excludeUserId?: string
  ): Promise<void> {
    const todayStr = getLocalDateString(new Date())
    const readDayMap = loadLocal<Record<string, string>>(STORAGE_KEYS.NOTIF_READ_DAY, {})
    const matchedAllIds: string[] = []
    const matchedUuids: string[] = []
    let changed = false

    this.notifications.forEach((n) => {
      if (excludeUserId && n.user_id === excludeUserId) return
      const matchesLink = Boolean(
        n.link && n.link.includes(orderId) && (!linkPrefix || n.link.startsWith(linkPrefix))
      )
      const matchesOrderNum = Boolean(
        orderNumber && n.message?.includes(orderNumber) && (!linkPrefix || (n.link || '').startsWith(linkPrefix))
      )
      if (matchesLink || matchesOrderNum) {
        matchedAllIds.push(n.id)
        if (!n.is_read) {
          n.is_read = true
          readDayMap[n.id] = todayStr
          if (isUuid(n.id)) matchedUuids.push(n.id)
          changed = true
        }
      }
    })

    if (changed) {
      saveLocal(STORAGE_KEYS.NOTIFICATIONS, this.notifications)
      saveLocal(STORAGE_KEYS.NOTIF_READ_DAY, readDayMap)
      this.emitNotificationsUpdated()
    }

    if (matchedAllIds.length > 0) {
      dismissOsNotificationsByIds(matchedAllIds).catch(() => {})
    }

    if (await this.checkLiveSupport()) {
      try {
        if (matchedUuids.length > 0) {
          await supabase.from('notifications').update({ is_read: true }).in('id', matchedUuids)
        }
        if (isUuid(orderId)) {
          let linkQuery = supabase.from('notifications').update({ is_read: true }).eq('is_read', false)
          if (excludeUserId && isUuid(excludeUserId)) {
            linkQuery = linkQuery.neq('user_id', excludeUserId)
          }
          if (linkPrefix) {
            await linkQuery.ilike('link', `${linkPrefix}?orderId=${orderId}%`)
          } else {
            await linkQuery.ilike('link', `%${orderId}%`)
          }
        }
        if (orderNumber) {
          let msgQuery = supabase
            .from('notifications')
            .update({ is_read: true })
            .eq('is_read', false)
            .ilike('message', `%${orderNumber}%`)
          if (excludeUserId && isUuid(excludeUserId)) {
            msgQuery = msgQuery.neq('user_id', excludeUserId)
          }
          if (linkPrefix) {
            msgQuery = msgQuery.ilike('link', `${linkPrefix}%`)
          }
          await msgQuery
        }
      } catch (err) {
        console.warn('Supabase markOrderNotificationsAsRead failed:', err)
      }
    }
  }

  private extractOrderRefFromNotification(n: NotificationItem): { orderId?: string; orderNumber?: string } {
    let orderId: string | undefined
    if (n.link) {
      const qIdx = n.link.indexOf('?')
      if (qIdx >= 0) {
        const val = new URLSearchParams(n.link.slice(qIdx + 1)).get('orderId')
        if (val) orderId = val
      }
    }
    const numMatch = n.message?.match(/HT-\d{4}-\d+/)
    return {
      orderId,
      orderNumber: numMatch ? numMatch[0] : undefined,
    }
  }

  private isNotificationObsoleteForOrder(n: NotificationItem, ord: Order, viewerUserId?: string): boolean {
    const st = ord.overall_status
    if (st === 'DELIVERED' || st === 'CANCELLED') return true

    const link = (n.link || '').toLowerCase()
    const isRevisionNotif = n.title?.includes('রিভিশন') || n.type === 'ALERT'

    if (link.startsWith('/audio')) {
      if (isRevisionNotif) {
        return st !== 'AUDIO_REVISION'
      }
      if (!['NEW', 'AUDIO_PENDING'].includes(st)) return true
      if (viewerUserId && ord.assigned_audio_staff_id && ord.assigned_audio_staff_id !== viewerUserId) {
        return true
      }
      return false
    }

    if (link.startsWith('/video')) {
      if (isRevisionNotif) {
        return st !== 'VIDEO_REVISION'
      }
      if (['VIDEO_IN_PROGRESS', 'VIDEO_SUBMITTED', 'VIDEO_QC', 'READY_FOR_DELIVERY'].includes(st)) {
        return true
      }
      if (viewerUserId && ord.assigned_video_staff_id && ord.assigned_video_staff_id !== viewerUserId) {
        return true
      }
      return false
    }

    if (link.startsWith('/quality-control')) {
      return st !== 'AUDIO_QC' && st !== 'VIDEO_QC'
    }

    if (link.startsWith('/delivery')) {
      return st !== 'READY_FOR_DELIVERY'
    }

    return false
  }

  private autoResolveObsoleteOrderNotifications(list: NotificationItem[], viewerUserId?: string): {
    updated: NotificationItem[]
    resolvedUuids: string[]
    resolvedIds: string[]
  } {
    if (this.orders.length === 0) {
      return { updated: list, resolvedUuids: [], resolvedIds: [] }
    }

    const todayStr = getLocalDateString(new Date())
    const readDayMap = loadLocal<Record<string, string>>(STORAGE_KEYS.NOTIF_READ_DAY, {})
    const resolvedUuids: string[] = []
    const resolvedIds: string[] = []
    let changed = false

    const updated = list.map((n) => {
      if (n.is_read) return n
      const { orderId, orderNumber } = this.extractOrderRefFromNotification(n)
      if (!orderId && !orderNumber) return n

      const ord = this.orders.find(
        (o) => (orderId && o.id === orderId) || (orderNumber && o.order_number === orderNumber)
      )
      if (!ord) return n

      if (!this.isNotificationObsoleteForOrder(n, ord, viewerUserId)) return n

      changed = true
      readDayMap[n.id] = todayStr
      resolvedIds.push(n.id)
      if (isUuid(n.id)) resolvedUuids.push(n.id)
      return { ...n, is_read: true }
    })

    if (changed) {
      saveLocal(STORAGE_KEYS.NOTIF_READ_DAY, readDayMap)
    }

    return { updated, resolvedUuids, resolvedIds }
  }

  private cleanupExpiredNotifications(list: NotificationItem[]): {
    cleaned: NotificationItem[]
    expiredUuids: string[]
  } {
    const todayStr = getLocalDateString(new Date())
    const readDayMap = loadLocal<Record<string, string>>(STORAGE_KEYS.NOTIF_READ_DAY, {})
    const dismissedSet = new Set(loadLocal<string[]>(STORAGE_KEYS.NOTIF_DISMISSED, []))
    const expiredUuids: string[] = []
    let readMapChanged = false
    let dismissedChanged = false

    // Also deduplicate notifications (in case a temporary local ID and cloud UUID share the same content)
    const seenKeys = new Set<string>()

    const cleaned = list.filter((n) => {
      if (dismissedSet.has(n.id)) return false

      const dedupKey = `${n.user_id || ''}|${n.title}|${n.message}`
      if (seenKeys.has(dedupKey)) return false
      seenKeys.add(dedupKey)

      if (n.is_read) {
        const effectiveReadDate = readDayMap[n.id] || getLocalDateString(n.created_at)
        // Purge read notifications from previous days (past midnight 12:00 AM)
        if (effectiveReadDate < todayStr) {
          dismissedSet.add(n.id)
          dismissedChanged = true
          if (isUuid(n.id)) expiredUuids.push(n.id)
          if (readDayMap[n.id]) {
            delete readDayMap[n.id]
            readMapChanged = true
          }
          return false
        }
      }
      // Keep ALL unread notifications regardless of date!
      return true
    })

    if (readMapChanged) saveLocal(STORAGE_KEYS.NOTIF_READ_DAY, readDayMap)
    if (dismissedChanged) {
      // Keep dismissed list bounded to last 500 IDs
      const bounded = Array.from(dismissedSet).slice(-500)
      saveLocal(STORAGE_KEYS.NOTIF_DISMISSED, bounded)
    }

    return { cleaned, expiredUuids }
  }

  async getNotifications(userId?: string, userRole?: UserRole): Promise<NotificationItem[]> {
    let merged: NotificationItem[] = [...this.notifications]

    if (await this.checkLiveSupport()) {
      try {
        let q = supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(50)
        if (userId && isUuid(userId)) {
          // user_id is a UUID column in Supabase; querying 'all' causes PostgreSQL error 22P02
          q = q.eq('user_id', userId)
        }
        const { data, error } = await q
        if (!error && data) {
          const liveList = data as NotificationItem[]
          const liveIds = new Set(liveList.map((n) => n.id))
          const liveSignatures = new Set(liveList.map((n) => `${n.user_id}|${n.title}|${n.message}`))
          const canTrustExhaustiveLive = liveList.length < 50
          const localOnly = this.notifications.filter((n) => {
            if (liveIds.has(n.id) || liveSignatures.has(`${n.user_id}|${n.title}|${n.message}`)) {
              return false
            }
            // If Supabase returned fewer than the 50-row cap cleanly, drop stale cloud UUIDs deleted on other devices
            if (canTrustExhaustiveLive && isUuid(n.id) && (!userId || n.user_id === userId)) {
              return false
            }
            return true
          })
          merged = [...liveList, ...localOnly]
        } else if (error) {
          console.warn('Supabase getNotifications query warning:', error.message)
        }
      } catch (err) {
        console.warn('Supabase getNotifications error:', err)
      }
    }

    // Apply midnight cleanup for previous days' read notifications (keep unread ones!)
    const { cleaned, expiredUuids } = this.cleanupExpiredNotifications(merged)
    const {
      updated: resolvedList,
      resolvedUuids,
      resolvedIds,
    } = this.autoResolveObsoleteOrderNotifications(cleaned, userId)
    this.notifications = resolvedList
    saveLocal(STORAGE_KEYS.NOTIFICATIONS, this.notifications)

    if (resolvedIds.length > 0) {
      dismissOsNotificationsByIds(resolvedIds).catch(() => {})
    }

    if (await this.checkLiveSupport()) {
      if (expiredUuids.length > 0) {
        Promise.resolve(supabase.from('notifications').delete().in('id', expiredUuids)).catch(() => {})
      }
      if (resolvedUuids.length > 0) {
        Promise.resolve(supabase.from('notifications').update({ is_read: true }).in('id', resolvedUuids)).catch(() => {})
      }
    }

    // Role-specific filtering
    return resolvedList.filter((n) => {
      // 1. User check (if item is tagged for a specific user, ensure match)
      if (userId && n.user_id && n.user_id !== 'all' && n.user_id !== userId) {
        return false
      }

      const link = (n.link || '').toLowerCase()
      const title = n.title || ''
      const message = n.message || ''

      // 2. Strict Role Segregation
      if (userRole === 'AUDIO_DESIGNER') {
        const isAudio =
          link.includes('/audio') ||
          title.includes('অডিও') ||
          message.includes('অডিও') ||
          title.includes('সাউন্ড') ||
          message.includes('সাউন্ড')

        const isVideoOnlyOrDelivery =
          link.includes('/video') ||
          title.includes('ভিডিও') ||
          message.includes('ভিডিও এডিটিং') ||
          link.includes('/delivery') ||
          title.includes('ডেলিভারি') ||
          message.includes('ডেলিভারি')

        return isAudio && !isVideoOnlyOrDelivery
      }

      if (userRole === 'VIDEO_EDITOR') {
        const isVideo =
          link.includes('/video') ||
          title.includes('ভিডিও') ||
          message.includes('ভিডিও')

        const isAudioOnlyOrDelivery =
          (link.includes('/audio') || link.includes('/delivery') || title.includes('ডেলিভারি')) &&
          !title.includes('ভিডিও') &&
          !message.includes('ভিডিও')

        return isVideo && !isAudioOnlyOrDelivery
      }

      if (userRole === 'DELIVERY_MANAGER') {
        return (
          link.includes('/delivery') ||
          title.includes('ডেলিভারি') ||
          message.includes('ডেলিভারি')
        )
      }

      // SUPER_ADMIN and other management roles can view all notifications
      return true
    })
  }

  async markNotificationAsRead(id: string): Promise<void> {
    const todayStr = getLocalDateString(new Date())
    const readDayMap = loadLocal<Record<string, string>>(STORAGE_KEYS.NOTIF_READ_DAY, {})
    const notif = this.notifications.find((n) => n.id === id)
    const targetIds: string[] = [id]

    if (notif) {
      notif.is_read = true
      readDayMap[notif.id] = todayStr
      // Also mark any identical duplicate
      this.notifications.forEach((other) => {
        if (other.id !== notif.id && other.user_id === notif.user_id && other.title === notif.title && other.message === notif.message) {
          other.is_read = true
          readDayMap[other.id] = todayStr
          targetIds.push(other.id)
        }
      })
      saveLocal(STORAGE_KEYS.NOTIFICATIONS, this.notifications)
      saveLocal(STORAGE_KEYS.NOTIF_READ_DAY, readDayMap)
      this.emitNotificationsUpdated()
    }

    if (await this.checkLiveSupport()) {
      const uuidTargets = targetIds.filter((tid) => isUuid(tid))
      if (uuidTargets.length > 0) {
        try {
          await supabase.from('notifications').update({ is_read: true }).in('id', uuidTargets)
        } catch (e) {
          console.warn('Supabase markNotificationAsRead failed:', e)
        }
      }
    }
  }

  async markNotificationAsUnread(id: string): Promise<void> {
    const readDayMap = loadLocal<Record<string, string>>(STORAGE_KEYS.NOTIF_READ_DAY, {})
    const notif = this.notifications.find((n) => n.id === id)
    if (notif) {
      notif.is_read = false
      delete readDayMap[notif.id]
      saveLocal(STORAGE_KEYS.NOTIFICATIONS, this.notifications)
      saveLocal(STORAGE_KEYS.NOTIF_READ_DAY, readDayMap)
      this.emitNotificationsUpdated()
    }

    if (await this.checkLiveSupport() && isUuid(id)) {
      try {
        await supabase.from('notifications').update({ is_read: false }).eq('id', id)
      } catch (e) {
        console.warn('Supabase markNotificationAsUnread failed:', e)
      }
    }
  }

  async deleteNotification(id: string): Promise<void> {
    this.notifications = this.notifications.filter((n) => n.id !== id)
    saveLocal(STORAGE_KEYS.NOTIFICATIONS, this.notifications)

    const dismissed = new Set(loadLocal<string[]>(STORAGE_KEYS.NOTIF_DISMISSED, []))
    dismissed.add(id)
    saveLocal(STORAGE_KEYS.NOTIF_DISMISSED, Array.from(dismissed).slice(-500))
    this.emitNotificationsUpdated()

    if (await this.checkLiveSupport() && isUuid(id)) {
      try {
        await supabase.from('notifications').delete().eq('id', id)
      } catch (e) {
        console.warn('Supabase deleteNotification failed:', e)
      }
    }
  }

  async clearReadNotifications(userId: string): Promise<void> {
    const toRemoveIds: string[] = []
    this.notifications = this.notifications.filter((n) => {
      const belongsToUser = !n.user_id || n.user_id === 'all' || n.user_id === userId
      if (belongsToUser && n.is_read) {
        toRemoveIds.push(n.id)
        return false
      }
      return true
    })
    saveLocal(STORAGE_KEYS.NOTIFICATIONS, this.notifications)
    this.emitNotificationsUpdated()

    if (toRemoveIds.length > 0) {
      const dismissed = new Set(loadLocal<string[]>(STORAGE_KEYS.NOTIF_DISMISSED, []))
      toRemoveIds.forEach((id) => dismissed.add(id))
      saveLocal(STORAGE_KEYS.NOTIF_DISMISSED, Array.from(dismissed).slice(-500))

      const uuidTargets = toRemoveIds.filter((id) => isUuid(id))
      if (uuidTargets.length > 0 && await this.checkLiveSupport()) {
        try {
          await supabase.from('notifications').delete().in('id', uuidTargets)
        } catch (e) {
          console.warn('Supabase clearReadNotifications failed:', e)
        }
      }
    }
  }

  async markAllNotificationsAsRead(userId: string): Promise<void> {
    const todayStr = getLocalDateString(new Date())
    const readDayMap = loadLocal<Record<string, string>>(STORAGE_KEYS.NOTIF_READ_DAY, {})
    this.notifications.forEach((n) => {
      if (n.user_id === userId || n.user_id === 'all') {
        n.is_read = true
        readDayMap[n.id] = todayStr
      }
    })
    saveLocal(STORAGE_KEYS.NOTIFICATIONS, this.notifications)
    saveLocal(STORAGE_KEYS.NOTIF_READ_DAY, readDayMap)
    this.emitNotificationsUpdated()

    if (await this.checkLiveSupport() && isUuid(userId)) {
      try {
        await supabase.from('notifications').update({ is_read: true }).eq('user_id', userId)
      } catch (e) {
        console.warn('Supabase markAllNotificationsAsRead failed:', e)
      }
    }
  }

  private async persistNotificationToCloud(notif: NotificationItem): Promise<void> {
    if (isSupabaseConfigured && isUuid(notif.user_id)) {
      try {
        const { data, error } = await supabase
          .from('notifications')
          .insert({
            user_id: notif.user_id,
            title: notif.title,
            message: notif.message,
            link: notif.link || null,
            type: notif.type || 'INFO',
            is_read: false,
          })
          .select()
          .maybeSingle()

        if (error) {
          console.warn('Supabase createNotification notice:', error.message)
        } else if (data?.id) {
          const target = this.notifications.find((n) => n.id === notif.id)
          if (target) {
            target.id = data.id
            target.created_at = data.created_at || target.created_at
            saveLocal(STORAGE_KEYS.NOTIFICATIONS, this.notifications)
          }
          notif = { ...notif, id: data.id }
        }
      } catch {}
    }

    // Trigger real-time background Web Push to all installed mobile/desktop devices of this user
    if (notif.user_id) {
      await dispatchPushNotifications([
        {
          userId: notif.user_id,
          notificationId: notif.id,
          title: notif.title,
          message: notif.message,
          link: notif.link || '/',
          type: notif.type || 'INFO',
        },
      ])
    }
  }

  private buildLocalNotification(item: Omit<NotificationItem, 'id' | 'is_read' | 'created_at'>): {
    notif: NotificationItem
    isDuplicate: boolean
  } {
    // Prevent rapid accidental double-click duplicate notifications within 15 seconds
    const existing = this.notifications.find(
      (n) =>
        !n.is_read &&
        n.user_id === item.user_id &&
        n.title === item.title &&
        n.message === item.message &&
        Date.now() - new Date(n.created_at).getTime() < 15 * 1000
    )
    if (existing) {
      return { notif: existing, isDuplicate: true }
    }

    const tempId = `notif-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`
    const notif: NotificationItem = {
      ...item,
      id: tempId,
      is_read: false,
      created_at: new Date().toISOString(),
    }
    this.notifications.unshift(notif)
    saveLocal(STORAGE_KEYS.NOTIFICATIONS, this.notifications)
    this.emitNotificationsUpdated()
    return { notif, isDuplicate: false }
  }

  createNotification(item: Omit<NotificationItem, 'id' | 'is_read' | 'created_at'>): NotificationItem {
    const { notif, isDuplicate } = this.buildLocalNotification(item)
    if (!isDuplicate) {
      this.persistNotificationToCloud(notif)
    }
    return notif
  }

  async createNotificationAsync(item: Omit<NotificationItem, 'id' | 'is_read' | 'created_at'>): Promise<NotificationItem> {
    const { notif, isDuplicate } = this.buildLocalNotification(item)
    if (!isDuplicate) {
      await this.persistNotificationToCloud(notif)
    }
    return notif
  }

  // -------------------------------------------------------------
  // STAFF & CATEGORIES
  // -------------------------------------------------------------
  async getStaff(): Promise<Profile[]> {
    if (await this.checkLiveSupport()) {
      try {
        const { data, error } = await supabase.from('profiles').select('*').order('created_at', { ascending: true })
        if (!error && data && data.length > 0) {
          const liveStaff = data as Profile[]
          const liveIds = new Set(liveStaff.map((s) => s.id))
          const localOnly = this.staff.filter((s) => !liveIds.has(s.id))
          const merged = [...liveStaff, ...localOnly]
          this.staff = merged
          saveLocal(STORAGE_KEYS.STAFF, this.staff)
          return merged
        }
      } catch (err) {
        console.warn('Supabase getStaff error:', err)
      }
    }
    return [...this.staff]
  }

  async createStaff(payload: Partial<Profile>): Promise<Profile> {
    const newStaff: Profile = {
      id: payload.id || `usr-${Date.now()}`,
      email: payload.email || `staff${Date.now()}@hitunefactory.com`,
      full_name: payload.full_name || 'নতুন কর্মী',
      bengali_name: payload.bengali_name || payload.full_name || 'নতুন কর্মী',
      phone: payload.phone || '',
      avatar_url: payload.avatar_url || '',
      role: payload.role || 'AUDIO_DESIGNER',
      roles: payload.roles || [payload.role || 'AUDIO_DESIGNER'],
      department: payload.department || 'AUDIO',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }

    this.staff.push(newStaff)
    saveLocal(STORAGE_KEYS.STAFF, this.staff)

    if (await this.checkLiveSupport()) {
      try {
        await supabase.from('profiles').upsert({
          id: newStaff.id,
          email: newStaff.email,
          full_name: newStaff.full_name,
          bengali_name: newStaff.bengali_name,
          phone: newStaff.phone,
          role: newStaff.role,
          roles: newStaff.roles,
          department: newStaff.department,
          is_active: true,
        })
      } catch (e) {
        console.warn('Could not upsert profile to Supabase:', e)
      }
    }

    return newStaff
  }

  async updateStaffProfile(userId: string, updates: Partial<Profile>): Promise<Profile> {
    const idx = this.staff.findIndex((s) => s.id === userId)
    if (idx !== -1) {
      this.staff[idx] = {
        ...this.staff[idx],
        ...updates,
        updated_at: new Date().toISOString(),
      }
      saveLocal(STORAGE_KEYS.STAFF, this.staff)
    } else {
      const created: Profile = {
        id: userId,
        email: updates.email || '',
        full_name: updates.full_name || '',
        bengali_name: updates.bengali_name || updates.full_name || '',
        phone: updates.phone || '',
        avatar_url: updates.avatar_url || '',
        role: updates.role || 'AUDIO_DESIGNER',
        roles: updates.roles || ['AUDIO_DESIGNER'],
        department: updates.department || 'AUDIO',
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...updates,
      }
      this.staff.push(created)
      saveLocal(STORAGE_KEYS.STAFF, this.staff)
    }

    if (await this.checkLiveSupport()) {
      try {
        await supabase
          .from('profiles')
          .update({
            full_name: updates.full_name,
            bengali_name: updates.bengali_name,
            phone: updates.phone,
            avatar_url: updates.avatar_url,
            department: updates.department,
            updated_at: new Date().toISOString(),
          })
          .eq('id', userId)
      } catch (e) {
        console.warn('Could not update profile in Supabase:', e)
      }
    }

    const updated = this.staff.find((s) => s.id === userId)
    return updated || (updates as Profile)
  }

  async getCategories(): Promise<OrderCategory[]> {
    if (await this.checkLiveSupport()) {
      try {
        const { data, error } = await supabase
          .from('order_categories')
          .select('*')
          .order('sort_order', { ascending: true })

        if (!error && data && data.length > 0) {
          this.categories = data as OrderCategory[]
          saveLocal(STORAGE_KEYS.CATEGORIES, this.categories)
          return this.categories
        }
      } catch (err) {
        console.warn('Supabase getCategories error:', err)
      }
    }
    return [...this.categories]
  }

  async createCategory(payload: { name: string; name_bn: string; slug: string; dynamic_form_type: any }): Promise<OrderCategory> {
    const newCat: OrderCategory = {
      id: `cat-${Date.now()}`,
      name: payload.name,
      name_bn: payload.name_bn,
      slug: payload.slug,
      dynamic_form_type: payload.dynamic_form_type || 'GENERAL',
      icon: 'Folder',
      is_active: true,
      sort_order: this.categories.length + 1,
    }

    if (await this.checkLiveSupport()) {
      try {
        const { data, error } = await supabase
          .from('order_categories')
          .insert({
            name: payload.name,
            name_bn: payload.name_bn,
            slug: payload.slug,
            dynamic_form_type: payload.dynamic_form_type || 'GENERAL',
            sort_order: newCat.sort_order,
          })
          .select()
          .single()

        if (!error && data) {
          newCat.id = data.id
        }
      } catch (err) {
        console.warn('Supabase createCategory error:', err)
      }
    }

    this.categories.push(newCat)
    saveLocal(STORAGE_KEYS.CATEGORIES, this.categories)
    return newCat
  }

  // -------------------------------------------------------------
  // ELECTION SONG TITLES (MANAGED BY SUPER ADMIN)
  // -------------------------------------------------------------
  private normalizeSongTitles(raw: unknown): SongTitleItem[] {
    if (!Array.isArray(raw)) return []
    const seen = new Set<string>()
    const result: SongTitleItem[] = []
    for (const item of raw) {
      const title =
        typeof item === 'string'
          ? item.trim()
          : typeof item === 'object' && item !== null && typeof (item as any).title === 'string'
          ? (item as any).title.trim()
          : ''
      if (!title) continue
      const key = title.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      result.push({
        id:
          typeof item === 'object' && item !== null && typeof (item as any).id === 'string' && (item as any).id
            ? (item as any).id
            : `song-${Date.now()}-${result.length}`,
        title,
        created_at:
          typeof item === 'object' && item !== null && typeof (item as any).created_at === 'string'
            ? (item as any).created_at
            : new Date().toISOString(),
      })
    }
    return result
  }

  async getSongTitles(): Promise<SongTitleItem[]> {
    if (await this.checkLiveSupport()) {
      try {
        const { data, error } = await supabase
          .from('system_settings')
          .select('value')
          .eq('key', 'election_song_titles')
          .maybeSingle()

        if (!error && data && Array.isArray(data.value)) {
          const parsed = this.normalizeSongTitles(data.value)
          // Only preserve local list if there is an unsynced local change and cloud is still empty
          if (!this.songTitlesDirty || parsed.length > 0) {
            this.songTitles = parsed
            saveLocal(STORAGE_KEYS.SONG_TITLES, this.songTitles)
            if (parsed.length > 0 && this.songTitlesDirty) {
              this.songTitlesDirty = false
              saveLocal(STORAGE_KEYS.SONG_TITLES_DIRTY, false)
            }
          }
          return [...this.songTitles]
        }
      } catch (err) {
        console.warn('Supabase getSongTitles error:', err)
      }
    }
    return [...this.songTitles]
  }

  async saveSongTitles(
    songs: SongTitleItem[]
  ): Promise<{ songs: SongTitleItem[]; cloudSynced: boolean; error?: string }> {
    const cleaned = this.normalizeSongTitles(songs)
    this.songTitles = cleaned
    saveLocal(STORAGE_KEYS.SONG_TITLES, cleaned)

    let cloudSynced = false
    let errorMessage: string | undefined

    if (await this.checkLiveSupport()) {
      try {
        const { error } = await supabase.from('system_settings').upsert(
          {
            key: 'election_song_titles',
            value: cleaned,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'key' }
        )
        if (error) {
          console.warn('Supabase saveSongTitles error:', error.message)
          errorMessage = error.message
        } else {
          cloudSynced = true
        }
      } catch (err: any) {
        errorMessage = err?.message || 'Cloud sync failed'
      }
    } else {
      errorMessage = 'অফলাইন বা সুপাবেস সংযুক্ত নয়'
    }

    this.songTitlesDirty = !cloudSynced
    saveLocal(STORAGE_KEYS.SONG_TITLES_DIRTY, this.songTitlesDirty)
    try {
      window.dispatchEvent(new CustomEvent('hitune:data-synced'))
    } catch {}

    return { songs: cleaned, cloudSynced, ...(errorMessage ? { error: errorMessage } : {}) }
  }
}

export const dataService = new DataService()
