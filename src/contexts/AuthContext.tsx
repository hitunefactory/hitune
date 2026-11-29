import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react'
import { Profile, UserRole } from '../types/database'
import { dataService } from '../services/dataService'
import { supabase, isSupabaseConfigured } from '../integrations/supabase/client'
import {
  CURRENT_USER_KEY,
  CURRENT_ROLE_KEY,
  SAVED_ACCOUNTS_KEY,
  RECENT_ACCOUNTS_KEY,
  SavedAccount,
  RecentAccount,
  SessionTokens,
  loadSavedAccounts,
  upsertSavedAccount,
  updateSavedAccountTokens,
  updateSavedAccountPreferredRole,
  removeSavedAccount,
  clearSavedAccounts,
  syncSavedAccountsWithProfiles,
  savedAccountToProfile,
  loadRecentAccounts,
  upsertRecentAccount,
  removeRecentAccount,
} from '../lib/accountStorage'
import {
  syncExistingPushSubscription,
  unlinkPushEndpointOnLogout,
} from '../lib/pushNotifications'

interface RegisterPayload {
  email: string
  password: string
  fullName: string
  bengaliName: string
  phone: string
  role: UserRole
  department: string
}

interface UpdateProfilePayload {
  fullName?: string
  bengaliName?: string
  phone?: string
  avatarUrl?: string
}

interface SwitchResult {
  success: boolean
  profile?: Profile
  switchedRole?: UserRole
  error?: string
}

interface AuthContextType {
  user: Profile | null
  currentRole: UserRole
  availableRoles: UserRole[]
  savedAccounts: SavedAccount[]
  recentAccounts: RecentAccount[]
  isLoading: boolean
  switchingAccountId: string | null
  hasRole: (role: UserRole | UserRole[]) => boolean
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>
  addAccount: (email: string, password: string) => Promise<{ success: boolean; profile?: Profile; error?: string }>
  switchAccount: (accountId: string) => Promise<SwitchResult>
  removeAccount: (accountId: string) => Promise<{ switchedTo?: Profile | null; error?: string }>
  logoutCurrentAccount: () => Promise<{ switchedTo?: Profile | null }>
  forgetRecentAccount: (accountId: string) => void
  register: (payload: RegisterPayload) => Promise<{ success: boolean; error?: string }>
  updateUserProfile: (updates: UpdateProfilePayload) => Promise<{ success: boolean; error?: string }>
  logout: () => Promise<void>
  switchRole: (role: UserRole) => void
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

// Persistent storage helpers — write to both sessionStorage (tab) and localStorage (cross-session)
const setTabUser = (userId: string, role: UserRole) => {
  sessionStorage.setItem(CURRENT_USER_KEY, userId)
  sessionStorage.setItem(CURRENT_ROLE_KEY, role)
  localStorage.setItem(CURRENT_USER_KEY, userId)
  localStorage.setItem(CURRENT_ROLE_KEY, role)
}

const clearTabUser = () => {
  sessionStorage.removeItem(CURRENT_USER_KEY)
  sessionStorage.removeItem(CURRENT_ROLE_KEY)
  localStorage.removeItem(CURRENT_USER_KEY)
  localStorage.removeItem(CURRENT_ROLE_KEY)
}

function resolveValidRole(profile: Profile, candidate?: UserRole | null): UserRole {
  if (candidate && (profile.roles?.includes(candidate) || profile.role === 'SUPER_ADMIN')) {
    return candidate
  }
  return profile.role
}

async function fetchLiveProfile(userId: string, email?: string): Promise<Profile | null> {
  if (isSupabaseConfigured) {
    try {
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single()
      if (data) return data as Profile
    } catch {}
  }

  try {
    const staffList = await dataService.getStaff()
    const emailLower = (email || '').trim().toLowerCase()
    const matched = staffList.find(
      (s) => s.id === userId || (emailLower && s.email.toLowerCase() === emailLower)
    )
    if (matched) return matched
  } catch {}

  return null
}

function buildFallbackProfileFromAuthUser(authUser: any): Profile {
  const meta = authUser?.user_metadata || {}
  const role: UserRole = meta.role || 'AUDIO_DESIGNER'
  return {
    id: authUser.id,
    email: authUser.email || '',
    full_name: meta.full_name || authUser.email?.split('@')[0] || 'স্টাফ',
    bengali_name: meta.bengali_name || meta.full_name || authUser.email?.split('@')[0] || 'স্টাফ',
    phone: meta.phone || '',
    avatar_url: '',
    role,
    roles: [role],
    department: meta.department || 'AUDIO',
    is_active: true,
    created_at: authUser.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<Profile | null>(null)
  const [currentRole, setCurrentRole] = useState<UserRole>('AUDIO_DESIGNER')
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>(() => loadSavedAccounts())
  const [recentAccounts, setRecentAccounts] = useState<RecentAccount[]>(() => loadRecentAccounts())
  const [isLoading, setIsLoading] = useState(true)
  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(null)

  const activeUserRef = useRef<Profile | null>(null)
  const currentRoleRef = useRef<UserRole>('AUDIO_DESIGNER')
  const suppressAuthCounterRef = useRef(0)

  useEffect(() => {
    activeUserRef.current = user
    if (user?.id) {
      syncExistingPushSubscription(user.id).catch(() => {})
    }
  }, [user])

  useEffect(() => {
    currentRoleRef.current = currentRole
  }, [currentRole])

  const withSuppressedAuthEvents = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    suppressAuthCounterRef.current += 1
    try {
      return await fn()
    } finally {
      window.setTimeout(() => {
        suppressAuthCounterRef.current = Math.max(0, suppressAuthCounterRef.current - 1)
      }, 150)
    }
  }, [])

  const snapshotOutgoingSession = useCallback(async () => {
    const current = activeUserRef.current
    if (!current) return

    let tokens: SessionTokens | undefined
    if (isSupabaseConfigured) {
      try {
        const { data } = await supabase.auth.getSession()
        if (data.session?.user?.id === current.id) {
          tokens = {
            access_token: data.session.access_token,
            refresh_token: data.session.refresh_token,
          }
        }
      } catch {}
    }

    const updated = upsertSavedAccount(current, tokens, currentRoleRef.current)
    setSavedAccounts(updated)
  }, [])

  const restoreSupabaseSession = useCallback(
    async (account: Pick<SavedAccount, 'id' | 'access_token' | 'refresh_token'>): Promise<SessionTokens | undefined> => {
      if (!isSupabaseConfigured) return undefined

      return withSuppressedAuthEvents(async () => {
        if (account.access_token && account.refresh_token) {
          try {
            const timeoutPromise = new Promise<null>((resolve) =>
              window.setTimeout(() => resolve(null), 4500)
            )
            const res = await Promise.race([
              supabase.auth.setSession({
                access_token: account.access_token,
                refresh_token: account.refresh_token,
              }),
              timeoutPromise,
            ])

            if (res && !res.error && res.data?.session?.user?.id === account.id) {
              const freshTokens: SessionTokens = {
                access_token: res.data.session.access_token,
                refresh_token: res.data.session.refresh_token,
              }
              setSavedAccounts(
                updateSavedAccountTokens(account.id, freshTokens.access_token || null, freshTokens.refresh_token || null)
              )
              return freshTokens
            }
          } catch {}
        }

        // Never leave another account's JWT active in sessionStorage
        try {
          await supabase.auth.signOut({ scope: 'local' })
        } catch {}
        return undefined
      })
    },
    [withSuppressedAuthEvents]
  )

  const activateUserSession = useCallback(
    (profile: Profile, tokens?: SessionTokens, desiredRole?: UserRole | null) => {
      const validRole = resolveValidRole(profile, desiredRole)
      setUser(profile)
      setCurrentRole(validRole)
      setTabUser(profile.id, validRole)
      setSavedAccounts(upsertSavedAccount(profile, tokens, validRole))
      setRecentAccounts(upsertRecentAccount(profile))
      return validRole
    },
    []
  )

  useEffect(() => {
    async function initAuth() {
      setIsLoading(true)
      try {
        // 1. Check Supabase session if configured in this tab's sessionStorage
        if (isSupabaseConfigured) {
          const { data: { session } } = await supabase.auth.getSession()
          if (session?.user) {
            const profile =
              (await fetchLiveProfile(session.user.id, session.user.email)) ||
              buildFallbackProfileFromAuthUser(session.user)

            if (profile.is_active !== false) {
              const storedRole = (sessionStorage.getItem(CURRENT_ROLE_KEY) ||
                localStorage.getItem(CURRENT_ROLE_KEY)) as UserRole | null
              activateUserSession(
                profile,
                {
                  access_token: session.access_token,
                  refresh_token: session.refresh_token,
                },
                storedRole
              )
              // Sync remaining saved accounts in background
              dataService.getStaff().then((staffList) => {
                setSavedAccounts(syncSavedAccountsWithProfiles(staffList))
              }).catch(() => {})
              setIsLoading(false)
              return
            }
          }
        }

        // 2. Check tab-specific saved user first, then fallback to localStorage if fresh tab / PWA restart
        const savedList = loadSavedAccounts()
        const staffList = await dataService.getStaff()
        const syncedSavedList = syncSavedAccountsWithProfiles(staffList)
        setSavedAccounts(syncedSavedList)

        let savedUserId = sessionStorage.getItem(CURRENT_USER_KEY)
        let savedRole = sessionStorage.getItem(CURRENT_ROLE_KEY) as UserRole | null

        if (!savedUserId) {
          savedUserId = localStorage.getItem(CURRENT_USER_KEY)
          savedRole = localStorage.getItem(CURRENT_ROLE_KEY) as UserRole | null
        }

        const matchedSaved = syncedSavedList.find((a) => a.id === savedUserId) ||
          savedList.find((a) => a.id === savedUserId)
        const staffUser = staffList.find((s) => s.id === savedUserId)
        const activeUser = staffUser && staffUser.is_active !== false
          ? staffUser
          : matchedSaved
          ? savedAccountToProfile(matchedSaved)
          : null

        if (activeUser) {
          const resolvedTokens = matchedSaved
            ? await restoreSupabaseSession(matchedSaved)
            : undefined
          activateUserSession(
            activeUser,
            resolvedTokens || (matchedSaved
              ? { access_token: matchedSaved.access_token, refresh_token: matchedSaved.refresh_token }
              : undefined),
            savedRole || matchedSaved?.preferred_role
          )
        }
      } catch (err) {
        console.error('Failed to init auth:', err)
      } finally {
        setIsLoading(false)
      }
    }

    initAuth()

    // Keep saved/recent accounts synchronized across browser tabs
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === SAVED_ACCOUNTS_KEY) {
        setSavedAccounts(loadSavedAccounts())
      } else if (e.key === RECENT_ACCOUNTS_KEY) {
        setRecentAccounts(loadRecentAccounts())
      }
    }
    window.addEventListener('storage', handleStorageChange)

    // Supabase auth state listener (scoped cleanly so account switches never race)
    if (isSupabaseConfigured) {
      const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
        if (suppressAuthCounterRef.current > 0) return

        if (event === 'TOKEN_REFRESHED' && session?.user) {
          setSavedAccounts(
            updateSavedAccountTokens(
              session.user.id,
              session.access_token,
              session.refresh_token
            )
          )
          return
        }

        if (event === 'SIGNED_IN' && session?.user) {
          if (activeUserRef.current?.id === session.user.id) {
            setSavedAccounts(
              updateSavedAccountTokens(
                session.user.id,
                session.access_token,
                session.refresh_token
              )
            )
            return
          }

          const profile = await fetchLiveProfile(session.user.id, session.user.email)
          if (profile && profile.is_active !== false) {
            activateUserSession(profile, {
              access_token: session.access_token,
              refresh_token: session.refresh_token,
            })
          }
        } else if (event === 'SIGNED_OUT') {
          // Only clear session if there is no active custom staff session keeping user logged in
          const savedId = localStorage.getItem(CURRENT_USER_KEY)
          if (savedId?.startsWith('usr-') || !savedId) {
            return
          }
          // Avoid unexpectedly booting multi-account users unless explicitly logged out
          if (activeUserRef.current && loadSavedAccounts().some((a) => a.id === activeUserRef.current?.id)) {
            return
          }
          setUser(null)
          clearTabUser()
        }
      })

      return () => {
        window.removeEventListener('storage', handleStorageChange)
        subscription.unsubscribe()
      }
    }

    return () => {
      window.removeEventListener('storage', handleStorageChange)
    }
  }, [activateUserSession, restoreSupabaseSession])

  const authenticateWithCredentials = useCallback(
    async (
      email: string,
      password: string
    ): Promise<{ success: boolean; profile?: Profile; tokens?: SessionTokens; error?: string }> => {
      const cleanEmail = email.trim()

      if (isSupabaseConfigured) {
        return withSuppressedAuthEvents(async () => {
          const { data, error } = await supabase.auth.signInWithPassword({
            email: cleanEmail,
            password,
          })
          if (error) {
            return {
              success: false,
              error: 'ইমেইল বা পাসওয়ার্ড সঠিক নয়। দয়া করে পুনরায় চেষ্টা করুন।',
            }
          }

          if (data.user) {
            const profile =
              (await fetchLiveProfile(data.user.id, data.user.email || cleanEmail)) ||
              buildFallbackProfileFromAuthUser(data.user)

            if (profile.is_active === false) {
              try {
                await supabase.auth.signOut({ scope: 'local' })
              } catch {}
              return {
                success: false,
                error: 'এই অ্যাকাউন্টটি বর্তমানে নিষ্ক্রিয় করা হয়েছে। অ্যাডমিনের সাথে যোগাযোগ করুন।',
              }
            }

            return {
              success: true,
              profile,
              tokens: {
                access_token: data.session?.access_token,
                refresh_token: data.session?.refresh_token,
              },
            }
          }

          return {
            success: false,
            error: 'লগইন সম্পন্ন করা যায়নি। আবার চেষ্টা করুন।',
          }
        })
      }

      // Local offline fallback when Supabase is not configured
      const staffList = await dataService.getStaff()
      const matched = staffList.find(
        (s) => s.email.toLowerCase() === cleanEmail.toLowerCase()
      )
      if (matched) {
        if (matched.is_active === false) {
          return {
            success: false,
            error: 'এই অ্যাকাউন্টটি বর্তমানে নিষ্ক্রিয় করা হয়েছে।',
          }
        }
        return { success: true, profile: matched }
      }

      return {
        success: false,
        error: 'এই ইমেইল দিয়ে কোনো অ্যাকাউন্ট পাওয়া যায়নি। অনুগ্রহ করে নিবন্ধন করুন।',
      }
    },
    [withSuppressedAuthEvents]
  )

  const hasRole = (role: UserRole | UserRole[]): boolean => {
    if (!user) return false
    if (user.role === 'SUPER_ADMIN' || user.roles.includes('SUPER_ADMIN')) return true
    const targets = Array.isArray(role) ? role : [role]
    return targets.some((r) => user.roles.includes(r) || currentRole === r)
  }

  const switchRole = (newRole: UserRole) => {
    if (!user) return
    if (user.roles.includes(newRole) || user.role === 'SUPER_ADMIN') {
      setCurrentRole(newRole)
      sessionStorage.setItem(CURRENT_ROLE_KEY, newRole)
      localStorage.setItem(CURRENT_ROLE_KEY, newRole)
      setSavedAccounts(updateSavedAccountPreferredRole(user.id, newRole))
    }
  }

  const register = async (payload: RegisterPayload): Promise<{ success: boolean; error?: string }> => {
    try {
      await snapshotOutgoingSession()
      let createdId = `usr-${Date.now()}`
      let tokens: SessionTokens | undefined

      // Attempt Supabase live signup
      if (isSupabaseConfigured) {
        const signupResult = await withSuppressedAuthEvents(async () =>
          supabase.auth.signUp({
            email: payload.email,
            password: payload.password,
            options: {
              data: {
                full_name: payload.fullName,
                bengali_name: payload.bengaliName,
                phone: payload.phone,
                role: payload.role,
                department: payload.department,
              },
            },
          })
        )

        if (signupResult.error) {
          console.warn('Supabase signup error:', signupResult.error)
          return { success: false, error: signupResult.error.message }
        }

        if (signupResult.data.user) {
          createdId = signupResult.data.user.id
        }
        if (signupResult.data.session) {
          tokens = {
            access_token: signupResult.data.session.access_token,
            refresh_token: signupResult.data.session.refresh_token,
          }
        }
      }

      const newProfile: Profile = {
        id: createdId,
        email: payload.email,
        full_name: payload.fullName,
        bengali_name: payload.bengaliName,
        phone: payload.phone,
        avatar_url: '',
        role: payload.role,
        roles: [payload.role],
        department: payload.department,
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }

      await dataService.createStaff(newProfile)
      activateUserSession(newProfile, tokens, newProfile.role)

      return { success: true }
    } catch (err: any) {
      console.error('Registration failed:', err)
      return { success: false, error: err.message || 'অ্যাকাউন্ট তৈরি করতে ব্যর্থ হয়েছে' }
    }
  }

  const login = async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
    try {
      await snapshotOutgoingSession()
      const auth = await authenticateWithCredentials(email, password)
      if (!auth.success || !auth.profile) {
        return { success: false, error: auth.error || 'লগইন করতে সমস্যা হয়েছে' }
      }

      const existingSaved = loadSavedAccounts().find((a) => a.id === auth.profile!.id)
      activateUserSession(auth.profile, auth.tokens, existingSaved?.preferred_role || auth.profile.role)
      return { success: true }
    } catch (err: any) {
      console.error('Login error:', err)
      return { success: false, error: err.message || 'লগইন করতে সমস্যা হয়েছে' }
    }
  }

  const addAccount = async (
    email: string,
    password: string
  ): Promise<{ success: boolean; profile?: Profile; error?: string }> => {
    try {
      // Snapshot outgoing account BEFORE attempting login so a failed or successful attempt never loses its tokens
      await snapshotOutgoingSession()
      const auth = await authenticateWithCredentials(email, password)
      if (!auth.success || !auth.profile) {
        // Restore active user's Supabase session if deactivated-account check cleared local storage
        const prevActive = activeUserRef.current
          ? loadSavedAccounts().find((a) => a.id === activeUserRef.current?.id)
          : undefined
        if (prevActive) {
          await restoreSupabaseSession(prevActive)
        }
        return { success: false, error: auth.error || 'অ্যাকাউন্ট যোগ করা যায়নি' }
      }

      const existingSaved = loadSavedAccounts().find((a) => a.id === auth.profile!.id)
      activateUserSession(auth.profile, auth.tokens, existingSaved?.preferred_role || auth.profile.role)
      return { success: true, profile: auth.profile }
    } catch (err: any) {
      console.error('Add account error:', err)
      return { success: false, error: err.message || 'অ্যাকাউন্ট যোগ করতে সমস্যা হয়েছে' }
    }
  }

  const switchAccount = async (accountId: string): Promise<SwitchResult> => {
    if (activeUserRef.current?.id === accountId) {
      return {
        success: true,
        profile: activeUserRef.current,
        switchedRole: currentRoleRef.current,
      }
    }

    const freshSaved = loadSavedAccounts()
    const target = freshSaved.find((a) => a.id === accountId)
    if (!target) {
      return { success: false, error: 'এই অ্যাকাউন্টটি আর সংরক্ষিত তালিকায় নেই।' }
    }

    setSwitchingAccountId(accountId)
    try {
      await snapshotOutgoingSession()

      // Quick live profile check (with short timeout so slow network never stalls switching)
      let resolvedProfile = savedAccountToProfile(target)
      if (isSupabaseConfigured) {
        try {
          const timeoutPromise = new Promise<null>((resolve) =>
            window.setTimeout(() => resolve(null), 2500)
          )
          const liveCheck = await Promise.race([
            supabase.from('profiles').select('*').eq('id', target.id).single(),
            timeoutPromise,
          ])
          if (liveCheck && liveCheck.data) {
            const p = liveCheck.data as Profile
            if (p.is_active === false) {
              setSavedAccounts(removeSavedAccount(target.id))
              return { success: false, error: 'এই অ্যাকাউন্টটি বর্তমানে নিষ্ক্রিয় করা হয়েছে।' }
            }
            resolvedProfile = p
          }
        } catch {}
      }

      const freshTokens = await restoreSupabaseSession(target)
      const switchedRole = activateUserSession(
        resolvedProfile,
        freshTokens || { access_token: target.access_token, refresh_token: target.refresh_token },
        target.preferred_role
      )

      return {
        success: true,
        profile: resolvedProfile,
        switchedRole,
      }
    } catch (err: any) {
      console.error('Account switch failed:', err)
      return { success: false, error: err?.message || 'অ্যাকাউন্ট পরিবর্তন করা যায়নি' }
    } finally {
      setSwitchingAccountId(null)
    }
  }

  const removeAccount = async (
    accountId: string
  ): Promise<{ switchedTo?: Profile | null; error?: string }> => {
    unlinkPushEndpointOnLogout(accountId).catch(() => {})
    const isRemovingActive = activeUserRef.current?.id === accountId
    const remaining = removeSavedAccount(accountId)
    setSavedAccounts(remaining)

    if (!isRemovingActive) {
      return { switchedTo: activeUserRef.current }
    }

    // Active account removed: switch seamlessly to next saved account if available
    if (remaining.length > 0) {
      const nextAccount = remaining[0]
      const freshTokens = await restoreSupabaseSession(nextAccount)
      const nextProfile = savedAccountToProfile(nextAccount)
      activateUserSession(
        nextProfile,
        freshTokens || { access_token: nextAccount.access_token, refresh_token: nextAccount.refresh_token },
        nextAccount.preferred_role
      )
      return { switchedTo: nextProfile }
    }

    // No remaining logged-in accounts: clear active session cleanly
    if (isSupabaseConfigured) {
      await withSuppressedAuthEvents(async () => {
        try {
          await supabase.auth.signOut({ scope: 'local' })
        } catch {}
      })
    }
    setUser(null)
    clearTabUser()
    return { switchedTo: null }
  }

  const logoutCurrentAccount = async (): Promise<{ switchedTo?: Profile | null }> => {
    if (!activeUserRef.current) return { switchedTo: null }
    const res = await removeAccount(activeUserRef.current.id)
    return { switchedTo: res.switchedTo || null }
  }

  const forgetRecentAccount = (accountId: string) => {
    setRecentAccounts(removeRecentAccount(accountId))
  }

  const updateUserProfile = async (updates: UpdateProfilePayload): Promise<{ success: boolean; error?: string }> => {
    if (!user) return { success: false, error: 'ইউজার লগইন করা নেই' }
    try {
      const updatedUser = await dataService.updateStaffProfile(user.id, {
        full_name: updates.fullName !== undefined ? updates.fullName : user.full_name,
        bengali_name: updates.bengaliName !== undefined ? updates.bengaliName : user.bengali_name,
        phone: updates.phone !== undefined ? updates.phone : user.phone,
        avatar_url: updates.avatarUrl !== undefined ? updates.avatarUrl : user.avatar_url,
      })

      const merged = { ...user, ...updatedUser }
      setUser(merged)
      setSavedAccounts(upsertSavedAccount(merged, undefined, currentRoleRef.current))
      setRecentAccounts(upsertRecentAccount(merged))
      return { success: true }
    } catch (err: any) {
      console.error('Profile update failed:', err)
      return { success: false, error: err.message || 'প্রোফাইল আপডেট করতে সমস্যা হয়েছে' }
    }
  }

  const logout = async () => {
    const currentAccounts = loadSavedAccounts()
    const targetIds = new Set(currentAccounts.map((a) => a.id))
    if (activeUserRef.current?.id) targetIds.add(activeUserRef.current.id)
    targetIds.forEach((id) => {
      unlinkPushEndpointOnLogout(id).catch(() => {})
    })
    if (isSupabaseConfigured) {
      await withSuppressedAuthEvents(async () => {
        try {
          await supabase.auth.signOut({ scope: 'local' })
        } catch {}
      })
    }
    setSavedAccounts(clearSavedAccounts())
    setUser(null)
    clearTabUser()
  }

  const availableRoles: UserRole[] = user ? (user.role === 'SUPER_ADMIN' ? [
    'SUPER_ADMIN',
    'ORDER_MANAGER',
    'AUDIO_DESIGNER',
    'VIDEO_EDITOR',
    'QUALITY_CONTROLLER',
    'DELIVERY_MANAGER',
    'ACCOUNTANT'
  ] : user.roles) : []

  return (
    <AuthContext.Provider
      value={{
        user,
        currentRole,
        availableRoles,
        savedAccounts,
        recentAccounts,
        isLoading,
        switchingAccountId,
        hasRole,
        login,
        addAccount,
        switchAccount,
        removeAccount,
        logoutCurrentAccount,
        forgetRecentAccount,
        register,
        updateUserProfile,
        logout,
        switchRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
