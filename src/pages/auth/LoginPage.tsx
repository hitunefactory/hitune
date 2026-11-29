import React, { useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Music2,
  Lock,
  Mail,
  User,
  Phone,
  ArrowRight,
  UserPlus,
  LogIn,
  CheckCircle2,
  Eye,
  EyeOff,
  X,
} from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { UserRole } from '../../types/database'
import { ROLE_LABELS_BN } from '../../lib/constants'
import { InstallAppButton } from '../../components/pwa/InstallAppButton'
import { UserAvatar } from '../../components/ui/UserAvatar'
import { CustomSelect } from '../../components/ui/CustomSelect'
import { cn } from '../../lib/utils'

export const LoginPage: React.FC = () => {
  const { user, login, register, recentAccounts, forgetRecentAccount } = useAuth()
  const navigate = useNavigate()
  const passwordInputRef = useRef<HTMLInputElement>(null)

  // Mode: 'login' | 'register'
  const [mode, setMode] = useState<'login' | 'register'>('login')

  // Login form state
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [showLoginPassword, setShowLoginPassword] = useState(false)
  const [showRegPassword, setShowRegPassword] = useState(false)

  // Register form state
  const [fullName, setFullName] = useState('')
  const [bengaliName, setBengaliName] = useState('')
  const [regEmail, setRegEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [regPassword, setRegPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [role, setRole] = useState<UserRole>('AUDIO_DESIGNER')
  const [department, setDepartment] = useState('AUDIO')

  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // Handle Login
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccessMsg('')
    setSubmitting(true)

    try {
      const res = await login(loginEmail, loginPassword)
      if (res.success) {
        navigate('/', { replace: true })
      } else {
        setError(res.error || 'ইমেইল বা পাসওয়ার্ড সঠিক নয়।')
      }
    } catch (err: any) {
      setError(err?.message || 'লগইন করতে সমস্যা হয়েছে')
    } finally {
      setSubmitting(false)
    }
  }

  // Handle Manual Registration
  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccessMsg('')

    if (regPassword.length < 6) {
      setError('পাসওয়ার্ড ন্যূনতম ৬ অক্ষরের হতে হবে।')
      return
    }

    if (regPassword !== confirmPassword) {
      setError('পাসওয়ার্ড ও কনফার্ম পাসওয়ার্ড মিলছে না।')
      return
    }

    setSubmitting(true)

    try {
      const res = await register({
        email: regEmail.trim(),
        password: regPassword,
        fullName: fullName.trim(),
        bengaliName: bengaliName.trim() || fullName.trim(),
        phone: phone.trim(),
        role,
        department,
      })

      if (res.success) {
        setSuccessMsg('অ্যাকাউন্ট সফলভাবে তৈরি হয়েছে! ড্যাশবোর্ডে প্রবেশ করা হচ্ছে...')
        setTimeout(() => {
          navigate('/', { replace: true })
        }, 1200)
      } else {
        setError(res.error || 'অ্যাকাউন্ট তৈরি করতে সমস্যা হয়েছে।')
      }
    } catch (err: any) {
      setError(err?.message || 'নিবন্ধন সম্পন্ন করা যায়নি')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#070b14] flex flex-col justify-center items-center p-4 relative overflow-hidden font-sans">
      {/* Background Ambience */}
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-purple-600/10 rounded-full blur-3xl pointer-events-none" />

      <div className="w-full max-w-lg relative z-10 space-y-6">
        {/* Studio Branding */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center h-14 w-14 rounded-2xl bg-gradient-to-tr from-blue-700 via-blue-600 to-sky-400 text-white shadow-xl shadow-blue-500/30 ring-2 ring-blue-400/30 mb-1">
            <Music2 className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-black text-white tracking-tight">HI Tune Factory</h1>
          <p className="text-sm font-semibold text-blue-400">
            স্মার্ট অর্ডার ও প্রোডাকশন ম্যানেজমেন্ট সিস্টেম
          </p>
          <p className="text-xs text-slate-500">জামালপুর, বাংলাদেশ</p>
        </div>

        {/* Auth Box */}
        <div className="bg-[#0b1120]/95 backdrop-blur-xl border border-slate-800 p-6 sm:p-8 rounded-3xl shadow-2xl space-y-5">
          {user && (
            <button
              type="button"
              onClick={() => navigate('/', { replace: true })}
              className="w-full p-2.5 px-3 rounded-2xl bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-between gap-2 text-left transition cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <UserAvatar
                  src={user.avatar_url}
                  name={user.bengali_name || user.full_name}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-emerald-300 truncate">
                    {user.bengali_name || user.full_name} হিসেবে লগইন আছেন
                  </div>
                  <div className="text-[10px] text-slate-400">ড্যাশবোর্ডে ফিরে যেতে ক্লিক করুন</div>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-emerald-400 shrink-0" />
            </button>
          )}

          {/* Mode Switcher Tabs */}
          <div className="flex rounded-2xl bg-slate-950 p-1.5 border border-slate-800">
            <button
              type="button"
              onClick={() => { setMode('login'); setError(''); }}
              className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 ${
                mode === 'login'
                  ? 'bg-blue-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <LogIn className="h-4 w-4" />
              <span>লগইন করুন</span>
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setError(''); }}
              className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 ${
                mode === 'register'
                  ? 'bg-blue-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <UserPlus className="h-4 w-4" />
              <span>নতুন অ্যাকাউন্ট তৈরি</span>
            </button>
          </div>

          {/* Feedback Alerts */}
          {error && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs leading-relaxed">
              {error}
            </div>
          )}

          {successMsg && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs leading-relaxed flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* 1. LOGIN FORM */}
          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              {/* Facebook-Style Recent Accounts Quick-Select */}
              {recentAccounts.length > 0 && (
                <div className="space-y-2 pb-1">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400">
                    <span>সাম্প্রতিক অ্যাকাউন্ট (ট্যাপ করে নির্বাচন করুন)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {recentAccounts.slice(0, 4).map((acc) => {
                      const isSelected =
                        loginEmail.trim().toLowerCase() === acc.email.toLowerCase()
                      const displayName = acc.bengali_name || acc.full_name
                      const roleInfo = ROLE_LABELS_BN[acc.role]

                      return (
                        <div
                          key={acc.id}
                          className={cn(
                            'relative group flex items-center gap-2.5 p-2 rounded-2xl border transition',
                            isSelected
                              ? 'bg-blue-600/15 border-blue-500/60 ring-1 ring-blue-500/30'
                              : 'bg-slate-900/80 border-slate-800 hover:border-slate-700 hover:bg-slate-900'
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setLoginEmail(acc.email)
                              setError('')
                              window.setTimeout(() => passwordInputRef.current?.focus(), 20)
                            }}
                            className="flex-1 flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                          >
                            <UserAvatar
                              src={acc.avatar_url}
                              name={displayName}
                              size="sm"
                              className="h-9 w-9 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-white truncate">
                                {displayName}
                              </div>
                              <div className="text-[10px] text-blue-400 truncate">
                                {roleInfo?.title || acc.role}
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              forgetRecentAccount(acc.id)
                            }}
                            className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition shrink-0 cursor-pointer"
                            title="তালিকা থেকে সরান"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-300">ইমেইল ঠিকানা</label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                  <input
                    type="email"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="your-email@hitunefactory.com"
                    required
                    className="w-full pl-10 pr-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 transition"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-300">পাসওয়ার্ড</label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                  <input
                    ref={passwordInputRef}
                    type={showLoginPassword ? 'text' : 'password'}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    className="w-full pl-10 pr-10 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword(!showLoginPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 p-1 cursor-pointer"
                    title={showLoginPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                  >
                    {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm rounded-xl shadow-lg shadow-blue-600/30 transition transform active:scale-98 flex items-center justify-center gap-2"
              >
                <span>{submitting ? 'যাচাই করা হচ্ছে...' : 'লগইন করুন'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <div className="text-center pt-2">
                <span className="text-xs text-slate-400">অ্যাকাউন্ট নেই? </span>
                <button
                  type="button"
                  onClick={() => setMode('register')}
                  className="text-xs text-blue-400 hover:underline font-semibold"
                >
                  নতুন স্টাফ অ্যাকাউন্ট তৈরি করুন
                </button>
              </div>
            </form>
          )}

          {/* 2. REGISTRATION FORM (Manual Account Creation) */}
          {mode === 'register' && (
            <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-300">
                    ইংরেজি নাম <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Abdullah Al Mamun"
                      required
                      className="w-full pl-9 pr-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-300">
                    বাংলা নাম <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={bengaliName}
                    onChange={(e) => setBengaliName(e.target.value)}
                    placeholder="আব্দুল্লাহ আল মামুন"
                    required
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-300">
                    ইমেইল <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                    <input
                      type="email"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      placeholder="admin@hitunefactory.com"
                      required
                      className="w-full pl-9 pr-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-300">মোবাইল নম্বর</label>
                  <div className="relative">
                    <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="017xxxxxxxx"
                      className="w-full pl-9 pr-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-300">
                    স্টুডিও ভূমিকা (Role) <span className="text-rose-500">*</span>
                  </label>
                  <CustomSelect
                    value={role}
                    onChange={(val) => setRole(val as UserRole)}
                    title="স্টুডিও ভূমিকা নির্বাচন করুন"
                    searchable={false}
                    className="bg-slate-900"
                    options={Object.entries(ROLE_LABELS_BN).map(([k, v]) => ({
                      value: k as UserRole,
                      label: v.title,
                    }))}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-300">বিভাগ</label>
                  <CustomSelect
                    value={department}
                    onChange={setDepartment}
                    title="বিভাগ নির্বাচন করুন"
                    searchable={false}
                    className="bg-slate-900"
                    options={[
                      { value: 'MANAGEMENT', label: 'ম্যানেজমেন্ট' },
                      { value: 'AUDIO', label: 'অডিও বিভাগ' },
                      { value: 'VIDEO', label: 'ভিডিও বিভাগ' },
                      { value: 'QC', label: 'কোয়ালিটি কন্ট্রোল' },
                      { value: 'DELIVERY', label: 'ডেলিভারি বিভাগ' },
                      { value: 'ACCOUNTS', label: 'হিসাব বিভাগ' },
                    ]}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-300">
                    পাসওয়ার্ড <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showRegPassword ? 'text' : 'password'}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      placeholder="কমপক্ষে ৬ অক্ষর"
                      required
                      className="w-full pl-3 pr-9 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegPassword(!showRegPassword)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                    >
                      {showRegPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-300">
                    পাসওয়ার্ড নিশ্চিত করুন <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="পুনরায় পাসওয়ার্ড লিখুন"
                    required
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm rounded-xl shadow-lg shadow-blue-600/30 transition transform active:scale-98 flex items-center justify-center gap-2 mt-2"
              >
                <span>{submitting ? 'নিবন্ধন করা হচ্ছে...' : 'অ্যাকাউন্ট তৈরি করুন'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <div className="text-center pt-2">
                <span className="text-xs text-slate-400">ইতিমধ্যে অ্যাকাউন্ট আছে? </span>
                <button
                  type="button"
                  onClick={() => setMode('login')}
                  className="text-xs text-blue-400 hover:underline font-semibold"
                >
                  লগইন করুন
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="flex flex-col items-center gap-3 text-center text-xs text-slate-500">
          <InstallAppButton variant="login" />
          <div>HI Tune Factory &copy; ২০২৬ | জামালপুর, বাংলাদেশ</div>
        </div>
      </div>
    </div>
  )
}
