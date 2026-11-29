import { Profile, UserRole } from '../types/database'

export const SAVED_ACCOUNTS_KEY = 'hitune_saved_accounts_v1'
export const RECENT_ACCOUNTS_KEY = 'hitune_recent_accounts_v1'
export const CURRENT_USER_KEY = 'hitune_active_user_id_v2'
export const CURRENT_ROLE_KEY = 'hitune_active_role_v2'

export interface SessionTokens {
  access_token?: string | null
  refresh_token?: string | null
}

/**
 * Represents a logged-in account held in the in-app multi-account switcher.
 */
export interface SavedAccount {
  id: string
  email: string
  full_name: string
  bengali_name: string | null
  phone: string | null
  avatar_url: string | null
  role: UserRole
  roles: UserRole[]
  department: string | null
  access_token?: string | null
  refresh_token?: string | null
  preferred_role?: UserRole
  last_active_at: string
  added_at: string
}

/**
 * Lightweight display-only record (zero tokens/secrets) shown on LoginPage
 * for Facebook-style "Recent Logins" email quick-fill after full logout.
 */
export interface RecentAccount {
  id: string
  email: string
  full_name: string
  bengali_name: string | null
  avatar_url: string | null
  role: UserRole
  last_used_at: string
}

function safeReadJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return parsed ?? fallback
  } catch {
    return fallback
  }
}

function safeWriteJson<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch (err) {
    console.warn(`Failed to persist ${key}:`, err)
  }
}

function normalizeRoles(profile: Pick<Profile, 'role' | 'roles'>): UserRole[] {
  const list = Array.isArray(profile.roles) && profile.roles.length > 0
    ? profile.roles
    : [profile.role]
  return Array.from(new Set(list))
}

export function savedAccountToProfile(account: SavedAccount): Profile {
  return {
    id: account.id,
    email: account.email,
    full_name: account.full_name,
    bengali_name: account.bengali_name,
    phone: account.phone,
    avatar_url: account.avatar_url,
    role: account.role,
    roles: normalizeRoles(account),
    department: account.department,
    is_active: true,
    created_at: account.added_at,
    updated_at: account.last_active_at,
  }
}

export function loadSavedAccounts(): SavedAccount[] {
  const list = safeReadJson<SavedAccount[]>(SAVED_ACCOUNTS_KEY, [])
  if (!Array.isArray(list)) return []
  return list
    .filter((item) => item && typeof item.id === 'string' && typeof item.email === 'string')
    .sort((a, b) => (b.last_active_at || '').localeCompare(a.last_active_at || ''))
}

export function saveSavedAccounts(accounts: SavedAccount[]): SavedAccount[] {
  const sorted = [...accounts].sort((a, b) =>
    (b.last_active_at || '').localeCompare(a.last_active_at || '')
  )
  safeWriteJson(SAVED_ACCOUNTS_KEY, sorted)
  return sorted
}

export function upsertSavedAccount(
  profile: Profile,
  tokens?: SessionTokens,
  preferredRole?: UserRole
): SavedAccount[] {
  const existing = loadSavedAccounts()
  const now = new Date().toISOString()
  const emailLower = (profile.email || '').trim().toLowerCase()
  const matchIdx = existing.findIndex(
    (a) => a.id === profile.id || (emailLower && a.email.toLowerCase() === emailLower)
  )
  const prev = matchIdx >= 0 ? existing[matchIdx] : undefined

  const resolvedPreferred =
    preferredRole ||
    (prev?.preferred_role && (profile.roles?.includes(prev.preferred_role) || profile.role === 'SUPER_ADMIN')
      ? prev.preferred_role
      : profile.role)

  const entry: SavedAccount = {
    id: profile.id,
    email: profile.email,
    full_name: profile.full_name,
    bengali_name: profile.bengali_name ?? profile.full_name,
    phone: profile.phone ?? null,
    avatar_url: profile.avatar_url ?? null,
    role: profile.role,
    roles: normalizeRoles(profile),
    department: profile.department ?? null,
    access_token: tokens?.access_token !== undefined ? tokens.access_token : prev?.access_token ?? null,
    refresh_token: tokens?.refresh_token !== undefined ? tokens.refresh_token : prev?.refresh_token ?? null,
    preferred_role: resolvedPreferred,
    added_at: prev?.added_at || profile.created_at || now,
    last_active_at: now,
  }

  const next = existing.filter((_, idx) => idx !== matchIdx)
  next.unshift(entry)
  return saveSavedAccounts(next)
}

export function updateSavedAccountTokens(
  userId: string,
  accessToken: string | null,
  refreshToken: string | null
): SavedAccount[] {
  const existing = loadSavedAccounts()
  let changed = false
  const next = existing.map((acc) => {
    if (acc.id !== userId) return acc
    changed = true
    return {
      ...acc,
      access_token: accessToken,
      refresh_token: refreshToken,
    }
  })
  return changed ? saveSavedAccounts(next) : existing
}

export function updateSavedAccountPreferredRole(
  userId: string,
  preferredRole: UserRole
): SavedAccount[] {
  const existing = loadSavedAccounts()
  let changed = false
  const next = existing.map((acc) => {
    if (acc.id !== userId) return acc
    changed = true
    return {
      ...acc,
      preferred_role: preferredRole,
    }
  })
  return changed ? saveSavedAccounts(next) : existing
}

export function removeSavedAccount(userId: string): SavedAccount[] {
  const next = loadSavedAccounts().filter((a) => a.id !== userId)
  return saveSavedAccounts(next)
}

export function clearSavedAccounts(): SavedAccount[] {
  if (typeof window !== 'undefined') {
    localStorage.removeItem(SAVED_ACCOUNTS_KEY)
  }
  return []
}

/**
 * Syncs cached display metadata (name, avatar, roles) from staff directory
 * without discarding stored tokens or reordering accounts.
 */
export function syncSavedAccountsWithProfiles(profiles: Profile[]): SavedAccount[] {
  if (!profiles.length) return loadSavedAccounts()
  const byId = new Map(profiles.map((p) => [p.id, p]))
  const existing = loadSavedAccounts()
  let changed = false

  const next: SavedAccount[] = []
  for (const acc of existing) {
    const fresh = byId.get(acc.id)
    if (!fresh) {
      next.push(acc)
      continue
    }
    if (fresh.is_active === false) {
      changed = true
      continue
    }
    const freshRoles = normalizeRoles(fresh)
    if (
      acc.full_name !== fresh.full_name ||
      acc.bengali_name !== fresh.bengali_name ||
      acc.avatar_url !== fresh.avatar_url ||
      acc.phone !== fresh.phone ||
      acc.role !== fresh.role ||
      acc.department !== fresh.department ||
      JSON.stringify(acc.roles) !== JSON.stringify(freshRoles)
    ) {
      changed = true
      next.push({
        ...acc,
        email: fresh.email || acc.email,
        full_name: fresh.full_name,
        bengali_name: fresh.bengali_name ?? fresh.full_name,
        phone: fresh.phone ?? null,
        avatar_url: fresh.avatar_url ?? null,
        role: fresh.role,
        roles: freshRoles,
        department: fresh.department ?? null,
      })
    } else {
      next.push(acc)
    }
  }

  return changed ? saveSavedAccounts(next) : existing
}

export function loadRecentAccounts(): RecentAccount[] {
  const list = safeReadJson<RecentAccount[]>(RECENT_ACCOUNTS_KEY, [])
  if (!Array.isArray(list)) return []
  return list
    .filter((item) => item && typeof item.id === 'string' && typeof item.email === 'string')
    .sort((a, b) => (b.last_used_at || '').localeCompare(a.last_used_at || ''))
}

export function upsertRecentAccount(profile: Profile): RecentAccount[] {
  const existing = loadRecentAccounts()
  const emailLower = (profile.email || '').trim().toLowerCase()
  const now = new Date().toISOString()

  const filtered = existing.filter(
    (item) => item.id !== profile.id && item.email.toLowerCase() !== emailLower
  )

  const entry: RecentAccount = {
    id: profile.id,
    email: profile.email,
    full_name: profile.full_name,
    bengali_name: profile.bengali_name ?? profile.full_name,
    avatar_url: profile.avatar_url ?? null,
    role: profile.role,
    last_used_at: now,
  }

  const next = [entry, ...filtered].slice(0, 8)
  safeWriteJson(RECENT_ACCOUNTS_KEY, next)
  return next
}

export function removeRecentAccount(userId: string): RecentAccount[] {
  const next = loadRecentAccounts().filter((a) => a.id !== userId)
  safeWriteJson(RECENT_ACCOUNTS_KEY, next)
  return next
}

const ROUTE_ROLE_REQUIREMENTS: Array<{ prefix: string; roles: UserRole[] }> = [
  { prefix: '/orders/new', roles: ['SUPER_ADMIN', 'ORDER_MANAGER'] },
  { prefix: '/audio', roles: ['SUPER_ADMIN', 'AUDIO_DESIGNER'] },
  { prefix: '/video', roles: ['SUPER_ADMIN', 'VIDEO_EDITOR'] },
  { prefix: '/quality-control', roles: ['SUPER_ADMIN', 'QUALITY_CONTROLLER'] },
  { prefix: '/delivery', roles: ['SUPER_ADMIN', 'ORDER_MANAGER', 'DELIVERY_MANAGER'] },
  { prefix: '/accounting', roles: ['SUPER_ADMIN', 'ACCOUNTANT', 'ORDER_MANAGER'] },
  { prefix: '/reports', roles: ['SUPER_ADMIN', 'ORDER_MANAGER', 'ACCOUNTANT'] },
  { prefix: '/staff', roles: ['SUPER_ADMIN'] },
  { prefix: '/settings', roles: ['SUPER_ADMIN'] },
]

export function canRoleAccessPath(
  pathname: string,
  activeRole: UserRole,
  profileRoles: UserRole[] = []
): boolean {
  if (activeRole === 'SUPER_ADMIN' || profileRoles.includes('SUPER_ADMIN')) {
    return true
  }
  const matched = ROUTE_ROLE_REQUIREMENTS.find(
    (rule) => pathname === rule.prefix || pathname.startsWith(`${rule.prefix}/`)
  )
  if (!matched) return true
  return matched.roles.some((r) => r === activeRole || profileRoles.includes(r))
}
