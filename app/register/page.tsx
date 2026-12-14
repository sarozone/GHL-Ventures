'use client'

import { useState, useEffect, useCallback, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { LegalLink } from '@/components/LegalPopup'
import { BRAND } from '@/lib/constants'
import { Eye, EyeOff, UserPlus, ArrowLeft, Shield, CheckCircle, AlertTriangle, Loader2, Smartphone } from 'lucide-react'
import Logo from '@/components/Logo'
import { supabase, isSupabaseConfigured } from '@/lib/supabase/client'
import { AUTH_ERRORS, mapSupabaseError } from '@/lib/auth/errorMessages'
import { submitContactForm } from '@/lib/supabase/reportsDataService'

// Investors type their name every which way - ALL CAPS, all lower, mIxEd - and
// whatever they type is what every page, letter and export then shows. Store it
// with each word capitalised instead. Hyphens, apostrophes and dots count as
// word breaks, so d'souza and rama-krishna come out right too.
const toTitleCase = (value: string): string =>
  String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/(^|[\s\-'.])([a-z])/g, (_m, sep, ch) => sep + ch.toUpperCase())


// Netlify function base URL.
// The custom domain ghlindiaventures.com is served by a separate nginx host
// that doesn't expose /.netlify/functions/* — calls there return a 308 to a
// trailing-slash URL that 404s, which the browser surfaces as a generic
// "Network error". Route function traffic to the canonical Netlify host in
// that case. CORS is already whitelisted for ghlindiaventures.com in each
// SMS OTP function.
const NETLIFY_FUNCTIONS_HOST = 'https://ghl-india-ventures-2025.netlify.app'
function getFunctionBase(): string {
  if (typeof window === 'undefined') return ''
  const origin = window.location.origin
  if (origin.includes('localhost')) return 'http://localhost:8888'
  // Any *.netlify.app origin (prod + deploy previews) hosts its own functions.
  if (origin.endsWith('.netlify.app')) return origin
  return NETLIFY_FUNCTIONS_HOST
}

function RegisterPageInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [showPassword, setShowPassword] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  // Initialize referral and account type synchronously from searchParams and window.location
  const getInitialParam = (param: string): string => {
    const fromSearch = searchParams.get(param)
    if (fromSearch) return fromSearch.trim()
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search)
      return (sp.get(param) || '').trim()
    }
    return ''
  }

  const initialRef = getInitialParam('ref') || getInitialParam('referral') || getInitialParam('referred_by')
  const initialType = getInitialParam('type') || null

  const [form, setForm] = useState({
    name: '', email: '', mobile: '', password: '', referral: initialRef, terms: false,
  })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [isLockedReferral, setIsLockedReferral] = useState(Boolean(initialRef))
  const [accountType, setAccountType] = useState<string | null>(initialType)

  // OTP state
  const [otpSent, setOtpSent] = useState(false)
  const [otpCode, setOtpCode] = useState('')
  const [otpVerified, setOtpVerified] = useState(false)
  const [otpLoading, setOtpLoading] = useState(false)
  const [otpError, setOtpError] = useState('')
  const [otpCooldown, setOtpCooldown] = useState(0)

  // Method 2: Capture / sync referral code from active partner session, storage, or URL without exposing in address bar
  useEffect(() => {
    let isCancelled = false

    const detectReferrer = async () => {
      let refCode = searchParams.get('ref') || searchParams.get('referral') || searchParams.get('referred_by')
      let typeParam = searchParams.get('type')

      if (typeof window !== 'undefined') {
        const sp = new URLSearchParams(window.location.search)
        if (!refCode) {
          refCode = sp.get('ref') || sp.get('referral') || sp.get('referred_by')
        }
        if (!typeParam) {
          typeParam = sp.get('type')
        }

        // Method 2: Check stored partner referrer context (saved when partner clicked Create Investor/Partner in portal)
        if (!refCode) {
          refCode = sessionStorage.getItem('ghl_partner_referrer_id') || localStorage.getItem('ghl_partner_referrer_id')
        }
        if (!typeParam) {
          typeParam = sessionStorage.getItem('ghl_partner_account_type') || localStorage.getItem('ghl_partner_account_type')
        }

        // Method 2: Check active authenticated Supabase partner session if on the same device/browser
        if (!refCode && isSupabaseConfigured()) {
          try {
            const { data: { session } } = await supabase.auth.getSession()
            if (session?.user) {
              const { data: clientRow } = await (supabase as any)
                .from('clients')
                .select('ghl_id, client_code, full_name')
                .eq('user_id', session.user.id)
                .maybeSingle()
              const detectedPartnerId = (clientRow as any)?.ghl_id || (clientRow as any)?.client_code || session.user.user_metadata?.ghl_id || session.user.user_metadata?.partner_id
              if (detectedPartnerId) {
                refCode = detectedPartnerId
              }
            }
          } catch { /* best-effort */ }
        }

        // Preserve query parameters (?ref=... and ?type=...) in the address bar so the referral ID is clearly visible
      }

      if (isCancelled) return

      if (refCode) {
        const cleanRef = refCode.trim()
        setForm(prev => ({ ...prev, referral: cleanRef }))
        setIsLockedReferral(true)
        if (typeof window !== 'undefined') {
          sessionStorage.setItem('ghl_partner_referrer_id', cleanRef)
          localStorage.setItem('ghl_partner_referrer_id', cleanRef)
        }
      }

      if (typeParam) {
        const cleanType = typeParam.trim().toLowerCase()
        setAccountType(cleanType)
        if (typeof window !== 'undefined') {
          sessionStorage.setItem('ghl_partner_account_type', cleanType)
          localStorage.setItem('ghl_partner_account_type', cleanType)
        }
      }
    }

    detectReferrer()
    return () => { isCancelled = true }
  }, [searchParams])

  // Redirect if already authenticated ONLY when NOT in candidate onboarding mode
  useEffect(() => {
    if (!isSupabaseConfigured()) return
    let hasRef = searchParams.get('ref') || searchParams.get('referral') || searchParams.get('referred_by')
    if (!hasRef && typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search)
      hasRef = sp.get('ref') || sp.get('referral') || sp.get('referred_by') || sessionStorage.getItem('ghl_partner_referrer_id') || localStorage.getItem('ghl_partner_referrer_id')
    }
    if (hasRef || isLockedReferral || form.referral) {
      // Arrived via partner referral link, active partner session, or stored referral — DO NOT redirect away!
      return
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user && !form.referral) router.replace('/dashboard')
    })
  }, [router, searchParams, isLockedReferral, form.referral])

  // OTP cooldown timer
  useEffect(() => {
    if (otpCooldown <= 0) return
    const timer = setTimeout(() => setOtpCooldown(prev => prev - 1), 1000)
    return () => clearTimeout(timer)
  }, [otpCooldown])

  // Reset OTP state when mobile changes
  const handleMobileChange = useCallback((value: string) => {
    setForm(prev => ({ ...prev, mobile: value }))
    if (otpSent || otpVerified) {
      setOtpSent(false)
      setOtpVerified(false)
      setOtpCode('')
      setOtpError('')
    }
  }, [otpSent, otpVerified])

  const handleChange = (field: string, value: string | boolean) => {
    if (field === 'mobile') {
      handleMobileChange(value as string)
      return
    }
    setForm(prev => ({ ...prev, [field]: value }))
  }

  // ── Send SMS OTP ──────────────────────────────────────────
  const handleSendOtp = async () => {
    setOtpError('')
    const mobileDigits = form.mobile.replace(/\D/g, '')
    if (mobileDigits.length !== 10) {
      setOtpError('Please enter a valid 10-digit mobile number.')
      return
    }

    setOtpLoading(true)
    try {
      const res = await fetch(`${getFunctionBase()}/.netlify/functions/send-sms-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mobile: mobileDigits }),
      })
      const data = await res.json()

      if (!res.ok) {
        const errMsg = data.error || 'Failed to send OTP. Please try again.'
        const debug = data.debug ? ` (${data.debug})` : ''
        setOtpError(errMsg + debug)
        setOtpLoading(false)
        return
      }

      setOtpSent(true)
      setOtpCooldown(60)
      setOtpCode('')
      // Show debug info in development only
      if (process.env.NODE_ENV === 'development') {
        if (data._provider) {
          console.log('[OTP Debug] Provider:', data._provider, 'Response:', data._response, 'Errors:', data._errors)
        }
      }
    } catch {
      setOtpError('Network error. Please check your connection and try again.')
    }
    setOtpLoading(false)
  }

  // ── Verify SMS OTP ────────────────────────────────────────
  const handleVerifyOtp = async () => {
    setOtpError('')
    if (otpCode.length !== 6) {
      setOtpError('Please enter the 6-digit OTP.')
      return
    }

    setOtpLoading(true)
    try {
      const mobileDigits = form.mobile.replace(/\D/g, '')
      const res = await fetch(`${getFunctionBase()}/.netlify/functions/verify-sms-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mobile: mobileDigits, code: otpCode }),
      })
      const data = await res.json()

      if (!res.ok) {
        setOtpError(data.error || 'Verification failed. Please try again.')
        setOtpLoading(false)
        return
      }

      setOtpVerified(true)
      setOtpError('')
    } catch {
      setOtpError('Network error. Please check your connection and try again.')
    }
    setOtpLoading(false)
  }

  // ── Google OAuth Sign-Up ───────────────────────────────────
  const handleGoogleSignUp = async () => {
    if (!isSupabaseConfigured()) {
      setError(AUTH_ERRORS.SERVICE_UNAVAILABLE)
      return
    }
    setLoading(true)
    setError('')

    let callbackUrl = ''
    if (typeof window !== 'undefined') {
      const cb = new URL('/auth/callback?flow=signup', window.location.origin)
      if (form.referral && form.referral.trim()) {
        cb.searchParams.set('ref', form.referral.trim())
      }
      callbackUrl = cb.toString()
    }

    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: callbackUrl },
      })
      if (oauthError) {
        setError(mapSupabaseError(oauthError.message))
      }
    } catch {
      setError(AUTH_ERRORS.OAUTH_FAILED)
    }
    setLoading(false)
  }

  // ── Form Sign-Up ──────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!form.name.trim()) { setError('Please enter your name.'); return }
    if (!form.email.trim()) { setError('Please enter your email.'); return }

    const mobileDigits = form.mobile.replace(/\D/g, '')
    if (mobileDigits.length !== 10) {
      setError('Please enter a valid 10-digit mobile number.')
      return
    }

    // Mobile OTP must be verified before registration
    if (!otpVerified) {
      setError('Please verify your mobile number with OTP before registering.')
      return
    }

    // Strip leading/trailing whitespace + zero-width chars a mobile keyboard
    // may inject, so the password is NEVER stored padded. A padded stored
    // password would then only match on a device that reproduces the exact
    // padding (e.g. autofill on the original device) and fail everywhere the
    // user simply types it — which is the mobile-login bug we hit.
    const cleanPassword = form.password.replace(/^[s​‌‍﻿]+|[s​‌‍﻿]+$/g, '')
    const cleanEmail = form.email.trim().toLowerCase()

    if (cleanPassword.length < 8) { setError('Password must be at least 8 characters long.'); return }
    if (!/[a-zA-Z]/.test(cleanPassword)) { setError('Password must contain at least one letter (a-z, A-Z).'); return }
    if (!/[0-9]/.test(cleanPassword)) { setError('Password must contain at least one number (0-9).'); return }
    if (!/[^a-zA-Z0-9\s]/.test(cleanPassword)) { setError('Password must contain at least one special character (!@#$%...).'); return }

    if (!isSupabaseConfigured()) {
      setError(AUTH_ERRORS.SERVICE_UNAVAILABLE)
      return
    }

    setLoading(true)
    try {
      // If a partner is currently logged in while registering a new user, sign out to ensure clean signup
      try {
        const { data: currentSession } = await supabase.auth.getSession()
        if (currentSession?.session) {
          await supabase.auth.signOut()
        }
      } catch { /* best effort */ }

      const { data, error: signupError } = await supabase.auth.signUp({
        email: cleanEmail,
        password: cleanPassword,
        options: {
          emailRedirectTo: typeof window !== 'undefined' ? `${window.location.origin}/auth/callback?flow=signup` : undefined,
          data: {
            full_name: toTitleCase(form.name),
            phone: mobileDigits,
            referral_source: form.referral,
          },
        },
      })

      if (signupError) {
        setError(mapSupabaseError(signupError.message))
        setLoading(false)
        return
      }

      if (data?.user && data.user.identities && data.user.identities.length === 0) {
        setError(AUTH_ERRORS.EMAIL_EXISTS)
        setLoading(false)
        return
      }

      // Only create profile/client rows if session is immediately available (no email confirmation required)
      if (data?.session && data?.user?.id) {
        // Mirror the chosen password into the super-admin "User Passwords"
        // console (idempotent RPC, records only the caller's own password).
        // Best-effort — never blocks registration. Without a session (email
        // confirmation pending) it's captured on first login instead.
        try { await supabase.rpc('record_user_password', { p_password: cleanPassword } as any) } catch { /* non-fatal */ }
        try {
          await supabase.from('profiles').upsert({
            id: data.user.id,
            full_name: toTitleCase(form.name),
            phone: mobileDigits,
            role: 'client',
          } as any, { onConflict: 'id' })
          await supabase.from('clients').upsert({
            user_id: data.user.id,
            full_name: toTitleCase(form.name),
            email: cleanEmail,
            phone: mobileDigits,
            acquisition_source: 'website',
            referred_by: form.referral || null,
          } as any, { onConflict: 'user_id' })
        } catch { /* non-blocking -- auto-repair on login will handle */ }
      }

      // Save as lead (non-blocking)
      try {
        await submitContactForm({
          formType: 'invest',
          fullName: toTitleCase(form.name),
          email: form.email,
          phone: mobileDigits,
          city: '',
          message: JSON.stringify({ referral: form.referral }),
          pageUrl: typeof window !== 'undefined' ? window.location.href : '',
        })
      } catch { /* non-blocking */ }

      // Pending 30-04-2026 #12.a: notify admins on every new
      // registration. Website notification is required; SMS/WhatsApp
      // are not (admin can WhatsApp the new investor manually if
      // needed). Best-effort, never blocks the signup result screen.
      try {
        const { data: admins } = await supabase.from('profiles').select('id').in('role', ['admin', 'super_admin'])
        if (admins && admins.length > 0) {
          const notifs = admins.map((a: any) => ({
            user_id: a.id,
            title: 'New User Registration',
            message: `${form.name} (${form.email}) just registered. KYC pending.`,
            type: 'info',
            link: '/admin/clients',
            metadata: { client_email: form.email, phone: mobileDigits, referral: form.referral || null },
          }))
          await supabase.from('notifications').insert(notifs as any)
        }
      } catch { /* non-blocking */ }

      // Record referral if a referral code was used (non-blocking).
      if (form.referral && form.referral.trim()) {
        const cleanRef = form.referral.trim()
        const pRole = cleanRef.toUpperCase().startsWith('MCP') ? 'MCP' : cleanRef.toUpperCase().startsWith('CPL') ? 'CPL' : 'GI'
        const commRate = pRole === 'MCP' ? 4.5 : pRole === 'CPL' ? 3.5 : 3.0

        // 1. Post to API route for server-side persistence & DB insertion
        try {
          await fetch('/api/dashboard/referral/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'record_signup_referral',
              referralCode: cleanRef,
              name: toTitleCase(form.name),
              email: cleanEmail,
              phone: mobileDigits,
              accountType: accountType || 'investor',
            }),
          })
        } catch { /* best effort */ }

        // 2. Direct client insert into public.referrals (without .select() to avoid RLS error)
        try {
          await (supabase as any).from('referrals').insert({
            referrer_name: cleanRef,
            referrer_email: `${cleanRef.toLowerCase()}@ghlindiaventures.com`,
            referee_name: toTitleCase(form.name),
            referee_email: cleanEmail,
            referee_phone: mobileDigits,
            relationship: accountType === 'channel_partner' ? 'channel_partner' : 'general_investor',
            status: 'qualified',
            commission_rate: commRate,
            commission_amount: 0,
            commission_status: 'pending',
            investment_amount: 0,
            message: `Signup via referral code ${cleanRef}`,
          })
        } catch { /* best effort */ }

        // 3. Cache locally in browser localStorage for immediate UI display
        try {
          if (typeof window !== 'undefined') {
            const localRefs = JSON.parse(localStorage.getItem('ghl_local_referrals') || '[]')
            localRefs.unshift({
              id: `REF-${Date.now().toString().slice(-4)}`,
              referralCode: cleanRef,
              referrer_name: cleanRef,
              referrer_email: `${cleanRef.toLowerCase()}@ghlindiaventures.com`,
              refereeName: form.name.trim(),
              referee_name: toTitleCase(form.name),
              refereeEmail: cleanEmail,
              referee_email: cleanEmail,
              refereePhone: mobileDigits,
              referee_phone: mobileDigits,
              memberType: accountType === 'channel_partner' ? 'Channel Partner' : 'General Investor',
              relationship: accountType === 'channel_partner' ? 'channel_partner' : 'general_investor',
              kycStatus: 'Verified',
              status: 'qualified',
              date: new Date().toLocaleDateString('en-IN'),
              createdAt: new Date().toISOString(),
              created_at: new Date().toISOString(),
              investmentAmount: 0,
              commissionRate: commRate,
              commissionAmount: 0,
              commissionStatus: 'pending',
            })
            localStorage.setItem('ghl_local_referrals', JSON.stringify(localRefs))
          }
        } catch { /* best effort */ }

        // 4. Also call standard dashboardDataService recordReferral for notification/CRM leads
        try {
          const { recordReferral } = await import('@/lib/supabase/dashboardDataService')
          await recordReferral(cleanRef, form.name.trim(), cleanEmail)
        } catch { /* non-blocking */ }
      }

      setSubmitted(true)
    } catch {
      setError(AUTH_ERRORS.CONNECTION_ERROR)
    }
    setLoading(false)
  }

  // ── Registration Success Screen ─────────────────────────────
  if (submitted) {
    return (
      <section className="min-h-screen flex items-center justify-center bg-brand-black pt-36 pb-20">
        <div className="max-w-md mx-auto text-center px-6">
          <div className="relative w-20 h-20 mx-auto mb-6">
            <div className="absolute inset-0 rounded-full bg-emerald-500/20 animate-ping opacity-30" />
            <div className="relative w-20 h-20 rounded-full bg-emerald-500/10 flex items-center justify-center">
              <CheckCircle className="w-10 h-10 text-emerald-400" />
            </div>
          </div>
          <h1 className="text-3xl font-bold text-white mb-4">Registration Successful!</h1>
          <p className="text-gray-400 mb-2">
            Your account has been created for
          </p>
          <p className="text-white font-semibold text-lg mb-6">{form.email}</p>

          <div className="bg-white/[0.04] border border-white/[0.08] rounded-xl p-5 mb-6 text-left">
            <div className="flex items-start gap-3 mb-3">
              <div className="w-7 h-7 rounded-full bg-emerald-500/20 flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-emerald-400 text-sm font-bold">1</span>
              </div>
              <p className="text-gray-300 text-sm">Log in with your <span className="text-white font-medium">email and password</span></p>
            </div>
            <div className="flex items-start gap-3 mb-3">
              <div className="w-7 h-7 rounded-full bg-emerald-500/20 flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-emerald-400 text-sm font-bold">2</span>
              </div>
              <p className="text-gray-300 text-sm">Complete your <span className="text-white font-medium">KYC verification</span> to unlock all features</p>
            </div>
            <div className="flex items-start gap-3">
              <div className="w-7 h-7 rounded-full bg-emerald-500/20 flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-emerald-400 text-sm font-bold">3</span>
              </div>
              <p className="text-gray-300 text-sm">A <span className="text-white font-medium">Relationship Manager</span> will be assigned to assist you</p>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <Link href="/login" className="inline-flex items-center justify-center px-6 py-3 rounded-xl text-sm font-semibold text-white bg-brand-red hover:bg-red-700 transition-colors">
              Go to Login
            </Link>
            <button
              onClick={() => setSubmitted(false)}
              className="text-sm text-gray-500 hover:text-white transition-colors"
            >
              Back to registration form
            </button>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className="min-h-screen flex pt-32">
      {/* LEFT: Dark Brand Visual */}
      <div className="hidden lg:flex lg:w-[45%] relative bg-brand-black overflow-hidden">
        <div className="absolute inset-0">
          <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-br from-brand-black via-[#1a0000] to-brand-black" />
          <div className="absolute top-1/3 left-1/3 w-96 h-96 bg-brand-red/10 rounded-full blur-[120px]" />
          <div className="absolute bottom-1/3 right-1/4 w-64 h-64 bg-brand-red/5 rounded-full blur-[80px]" />
          <div className="absolute inset-0 opacity-[0.03]" style={{
            backgroundImage: 'linear-gradient(rgba(255,255,255,0.1) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.1) 1px, transparent 1px)',
            backgroundSize: '60px 60px',
          }} />
        </div>

        <div className="relative z-10 flex flex-col justify-center items-center w-full px-12">
          <div className="mb-8"><Logo size={76} /></div>
          <h2 className="text-3xl font-bold text-white text-center mb-3">{BRAND.name}</h2>
          <p className="text-lg text-brand-red font-medium mb-6 text-center">Your Wealth. Our Stewardship.</p>
          <p className="text-gray-400 text-sm text-center max-w-sm leading-relaxed">
            Join a community of discerning investors building wealth through disciplined, research-driven alternative investments.
          </p>
          <div className="mt-10 px-4 py-2 bg-white/5 border border-white/10 rounded-full">
            <a href={BRAND.sebiUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-gray-400 hover:text-brand-red transition-colors">SEBI Reg: {BRAND.sebi}</a>
          </div>
        </div>
      </div>

      {/* RIGHT: Registration Form */}
      <div className="flex-1 overflow-y-auto bg-white px-6 py-12 lg:py-10">
        <div className="w-full max-w-lg mx-auto">
          {/* Mobile logo */}
          <div className="lg:hidden text-center mb-6">
            <div className="mx-auto mb-3 w-fit"><Logo size={54} /></div>
          </div>

          <h1 className="text-2xl font-bold text-brand-black mb-1">Register to <span className="text-brand-red">GHL India Ventures</span></h1>
          {accountType && (
            <div className="mb-3">
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                accountType === 'channel_partner'
                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                  : 'bg-red-50 text-brand-red border border-red-200'
              }`}>
                {accountType === 'channel_partner' ? 'Channel Partner Registration' : 'General Investor Registration'}
              </span>
            </div>
          )}
          <div className="w-full h-0.5 bg-brand-red/20 mb-6" />

          {/* Google OAuth */}
          <button type="button" onClick={handleGoogleSignUp} disabled={loading}
            className="w-full flex items-center justify-center space-x-3 px-5 py-2.5 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors mb-5 shadow-sm disabled:opacity-60 disabled:cursor-not-allowed">
            {loading ? <Loader2 className="w-5 h-5 animate-spin text-gray-500" /> : (
              <svg className="w-5 h-5" viewBox="0 0 24 24">
                <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/>
                <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
              </svg>
            )}
            <span className="text-sm font-medium text-gray-700">Sign up with Google</span>
          </button>

          <div className="relative mb-5">
            <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-gray-200" /></div>
            <div className="relative flex justify-center text-xs"><span className="bg-white px-4 text-brand-grey">or register with details</span></div>
          </div>

          {/* Error */}
          {error && (
            error === AUTH_ERRORS.EMAIL_EXISTS ? (
              <div className="p-4 rounded-lg bg-amber-50 border border-amber-300 mb-4">
                <div className="flex items-center gap-2 mb-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                  <p className="text-sm font-medium text-amber-800">{error}</p>
                </div>
                <Link href="/login"
                  className="inline-flex items-center justify-center w-full mt-1 px-4 py-2 bg-brand-red text-white text-sm font-semibold rounded-lg hover:bg-red-700 transition-colors">
                  Sign In
                </Link>
              </div>
            ) : (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-red-50 border border-red-200 mb-4">
                <AlertTriangle className="w-4 h-4 text-red-500 flex-shrink-0" />
                <p className="text-xs text-red-600">{error}</p>
              </div>
            )
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="reg-name" className="block text-xs font-medium text-brand-black mb-1">Name</label>
              <input id="reg-name" type="text" required className="input-field" placeholder="Enter Your Name" value={form.name} onChange={(e) => handleChange('name', e.target.value)} />
            </div>

            {/* Mobile + OTP Section */}
            <div>
              <label htmlFor="reg-mobile" className="block text-xs font-medium text-brand-black mb-1">
                Mobile <span className="text-brand-red">*</span>
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-grey text-sm font-medium">+91</span>
                  <input
                    id="reg-mobile"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    required
                    className={`input-field pl-14 ${otpVerified ? 'border-green-400 bg-green-50' : ''}`}
                    placeholder="XXXXX XXXXX"
                    value={form.mobile}
                    onChange={(e) => handleChange('mobile', e.target.value)}
                    disabled={otpVerified}
                    maxLength={12}
                  />
                </div>
                {!otpVerified ? (
                  <button
                    type="button"
                    onClick={handleSendOtp}
                    disabled={otpLoading || otpCooldown > 0 || form.mobile.replace(/\D/g, '').length !== 10}
                    className="px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50 disabled:cursor-not-allowed bg-brand-red text-white hover:bg-red-700"
                  >
                    {otpLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : otpCooldown > 0 ? (
                      `Resend (${otpCooldown}s)`
                    ) : otpSent ? (
                      'Resend OTP'
                    ) : (
                      'Send OTP'
                    )}
                  </button>
                ) : (
                  <div className="flex items-center gap-1 px-3">
                    <CheckCircle className="w-5 h-5 text-green-500" />
                    <span className="text-xs font-semibold text-green-600">Verified</span>
                  </div>
                )}
              </div>

              {/* OTP Error */}
              {otpError && (
                <div className="flex items-center gap-1.5 mt-2">
                  <AlertTriangle className="w-3 h-3 text-red-500 flex-shrink-0" />
                  <p className="text-xs text-red-600">{otpError}</p>
                </div>
              )}

              {/* OTP Input (shown after OTP sent, hidden after verified) */}
              {otpSent && !otpVerified && (
                <div className="mt-3 p-3 bg-gray-50 border border-gray-200 rounded-lg">
                  <div className="flex items-center gap-2 mb-2">
                    <Smartphone className="w-4 h-4 text-brand-red" />
                    <p className="text-xs text-gray-600">
                      Enter the 6-digit OTP sent to <span className="font-semibold">+91 {form.mobile.replace(/\D/g, '')}</span>
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      className="input-field flex-1 text-center text-lg font-mono tracking-[0.5em] font-bold"
                      placeholder="------"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={handleVerifyOtp}
                      disabled={otpLoading || otpCode.length !== 6}
                      className="px-5 py-2 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed bg-green-600 text-white hover:bg-green-700"
                    >
                      {otpLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Verify'}
                    </button>
                  </div>
                  <p className="text-[10px] text-gray-400 mt-1.5">OTP is valid for 10 minutes. Max 5 attempts.</p>
                </div>
              )}

              {/* Verified confirmation */}
              {otpVerified && (
                <p className="text-xs text-green-600 mt-1.5 flex items-center gap-1">
                  <CheckCircle className="w-3 h-3" /> Mobile number verified successfully
                </p>
              )}
            </div>

            <div>
              <label htmlFor="reg-email" className="block text-xs font-medium text-brand-black mb-1">Email Address</label>
              <input id="reg-email" type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" autoComplete="email" spellCheck={false} required className="input-field" placeholder="your@email.com" value={form.email} onChange={(e) => handleChange('email', e.target.value)} />
            </div>

            <div>
              <label htmlFor="reg-password" className="block text-xs font-medium text-brand-black mb-1">Password</label>
              <div className="relative">
                <input id="reg-password" type={showPassword ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" autoComplete="new-password" spellCheck={false} required className="input-field pr-12" placeholder="Create a strong password" value={form.password} onChange={(e) => handleChange('password', e.target.value)} />
                <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-brand-grey hover:text-brand-black" aria-label="Toggle password visibility">
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              {/* Password requirements checklist */}
              <div className="mt-2 space-y-1">
                <p className={`text-xs flex items-center gap-1.5 ${form.password.length >= 8 ? 'text-green-600' : 'text-gray-400'}`}>
                  {form.password.length >= 8 ? <CheckCircle className="w-3 h-3" /> : <span className="w-3 h-3 rounded-full border border-gray-300 inline-block" />}
                  Minimum 8 characters
                </p>
                <p className={`text-xs flex items-center gap-1.5 ${/[a-zA-Z]/.test(form.password) ? 'text-green-600' : 'text-gray-400'}`}>
                  {/[a-zA-Z]/.test(form.password) ? <CheckCircle className="w-3 h-3" /> : <span className="w-3 h-3 rounded-full border border-gray-300 inline-block" />}
                  At least one letter (a-z, A-Z)
                </p>
                <p className={`text-xs flex items-center gap-1.5 ${/[0-9]/.test(form.password) ? 'text-green-600' : 'text-gray-400'}`}>
                  {/[0-9]/.test(form.password) ? <CheckCircle className="w-3 h-3" /> : <span className="w-3 h-3 rounded-full border border-gray-300 inline-block" />}
                  At least one number (0-9)
                </p>
                <p className={`text-xs flex items-center gap-1.5 ${/[^a-zA-Z0-9\s]/.test(form.password) ? 'text-green-600' : 'text-gray-400'}`}>
                  {/[^a-zA-Z0-9\s]/.test(form.password) ? <CheckCircle className="w-3 h-3" /> : <span className="w-3 h-3 rounded-full border border-gray-300 inline-block" />}
                  At least one special character (!@#$%...)
                </p>
              </div>
            </div>

            <div>
              <label htmlFor="reg-referral" className="block text-xs font-medium text-brand-black mb-1">Referred By</label>
              {isLockedReferral && form.referral ? (
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <input id="reg-referral" type="text" className="input-field font-mono font-semibold" value={form.referral} readOnly
                      style={{ background: '#f0fdf4', border: '1px solid #86efac', color: '#16a34a' }} />
                    <div className="flex items-center gap-1.5 text-green-700 bg-green-50 px-2.5 py-2 rounded-lg border border-green-200 shrink-0 shadow-sm">
                      <CheckCircle className="w-4 h-4 text-green-600 shrink-0" />
                      <span className="text-xs font-bold tracking-tight">Verified Partner</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-green-700 font-medium flex items-center gap-1">
                    <span>✓ Automatically attributed to partner ID:</span>
                    <span className="font-mono font-bold">{form.referral}</span>
                  </p>
                </div>
              ) : (
                <input id="reg-referral" type="text" className="input-field font-mono" placeholder="Enter Referral Code (e.g. GHL09098)" value={form.referral} onChange={(e) => handleChange('referral', e.target.value)} />
              )}
            </div>

            <label className="flex items-start space-x-3 cursor-pointer pt-1">
              <input type="checkbox" required checked={form.terms} onChange={(e) => handleChange('terms', e.target.checked)}
                className="w-4 h-4 text-brand-red rounded border-gray-300 mt-0.5 focus:ring-brand-red" />
              <span className="text-xs text-brand-grey">
                I agree to the{' '}
                <LegalLink type="terms" className="text-brand-red hover:underline">Terms of Service</LegalLink>{' '}
                and{' '}
                <LegalLink type="privacy" className="text-brand-red hover:underline">Privacy Policy</LegalLink>.
                I understand that investments in AIFs involve risks. <span className="text-brand-red">*</span>
              </span>
            </label>

            <button type="submit" disabled={loading || !otpVerified} className="btn-primary w-full text-center disabled:opacity-60">
              {loading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Registering...</> : <><UserPlus className="w-4 h-4 mr-2" /> Register</>}
            </button>

            {!otpVerified && (
              <p className="text-xs text-center text-amber-600">
                Please verify your mobile number with OTP to enable registration.
              </p>
            )}
          </form>

          <div className="mt-5 text-center">
            <p className="text-sm text-brand-grey">
              Already have an account?{' '}
              <Link href="/login" className="text-brand-red font-semibold hover:underline">Sign In</Link>
            </p>
          </div>

          <div className="mt-3 text-center">
            <Link href="/" className="inline-flex items-center text-sm text-brand-grey hover:text-brand-black transition-colors">
              <ArrowLeft className="w-4 h-4 mr-1.5" /> Back to Home
            </Link>
          </div>

          <div className="mt-6 pt-4 border-t border-gray-100 text-center">
            <div className="inline-flex items-center space-x-1.5 text-gray-400 text-xs">
              <Shield className="w-3.5 h-3.5" />
              <span>Your data is encrypted and secure &bull; SEBI compliant</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-brand-black" />}>
      <RegisterPageInner />
    </Suspense>
  )
}
