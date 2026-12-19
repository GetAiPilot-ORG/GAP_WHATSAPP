import NumberQualityHistory from "../components/NumberQualityHistory";
import InfoHelp from '../components/InfoHelp'
import React, { Component, createElement, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
    AlertCircle,
    ArrowRight,
    BadgeCheck,
    Building2,
    CheckCircle2,
    ChevronDown,
    FileCheck2,
    HelpCircle,
    KeyRound,
    Loader2,
    MessageSquareText,
    PhoneCall,
    QrCode,
    ShieldCheck,
    Smartphone,
    Wallet,
    X,
} from 'lucide-react'
import WhatsAppLogin from '../components/WhatsAppLogin'
import { useAuth } from '../context/AuthContext'
import { useDialog } from '../context/DialogContext'
import { useWhatsAppAccounts } from '../context/WhatsAppAccountContext'
import { formatINRFromPaise } from '../config/whatsappPricing'
import TourButton from '../onboarding/TourButton'
import WhatsAppMessagingGuideModal from '../components/WhatsAppMessagingGuideModal'
import { loadFacebookSDK } from '../services/facebookSdkLoader'
import { BACKEND_URL as API_URL, API_BASE } from '../config/api'
const META_APP_ID = import.meta.env.VITE_META_APP_ID || '1459710399100167'
const META_CONFIG_ID = import.meta.env.VITE_META_CONFIG_ID || '1108075894853600'
const META_EMBEDDED_SIGNUP_VERSION = import.meta.env.VITE_META_EMBEDDED_SIGNUP_VERSION || 'v4'
const META_EMBEDDED_SESSION_INFO_VERSION = import.meta.env.VITE_META_EMBEDDED_SESSION_INFO_VERSION || '3'

function SafeIcon({ icon, className = "h-4 w-4", fallback: Fallback = HelpCircle }) {
    const candidate = icon || Fallback
    if (!candidate) return null
    const resolved = (typeof candidate === 'object' && candidate !== null && candidate.default) ? candidate.default : candidate
    if (typeof resolved === 'function' || (typeof resolved === 'object' && resolved !== null && (resolved.$$typeof || resolved.render))) {
        return createElement(resolved, { className })
    }
    if (HelpCircle && (typeof HelpCircle === 'function' || (typeof HelpCircle === 'object' && HelpCircle !== null && (HelpCircle.$$typeof || HelpCircle.render)))) {
        return createElement(HelpCircle, { className })
    }
    return null
}

function WhatsAppConnectContent() {
    const { session, apiCall, userRole } = useAuth()
    const canOffboard = ['owner', 'admin'].includes(userRole)
    const { alertDialog, confirmDialog } = useDialog()
    const { accounts, numberCapacity, numberPlanStatus, refreshNumberPlan, isLoading: loadingAccounts, error: accountsLoadError, refetchAccounts: fetchAccounts, mergeConnectedAccounts } = useWhatsAppAccounts()
    const [recentCampaigns, setRecentCampaigns] = useState(null)
    useEffect(() => {
        let cancelled = false
        if (session?.access_token) apiCall(`${API_BASE}/broadcasts/campaigns?page_size=100`)
            .then(async response => { if (response.ok) { const data = await response.json(); if (!cancelled) setRecentCampaigns(data.campaigns || []) } })
            .catch(() => {})
        return () => { cancelled = true }
    }, [session?.access_token, apiCall])
    const [embedStatus, setEmbedStatus] = useState('idle')
    const [embedError, setEmbedError] = useState('')
    const [metaSignupFinished, setMetaSignupFinished] = useState(false)
    const [connectionSetupOpen, setConnectionSetupOpen] = useState(false)
    const [manualOpen, setManualOpen] = useState(false)
    const [manualCreds, setManualCreds] = useState({ businessAccountId: '', accessToken: '' })
    const [manualPhoneNumbers, setManualPhoneNumbers] = useState([])
    const [manualSelectedPhoneId, setManualSelectedPhoneId] = useState('')
    const [manualStatus, setManualStatus] = useState('idle')
    const [manualError, setManualError] = useState('')
    const [diagnostics, setDiagnostics] = useState({})
    const [diagnosticsLoadingId, setDiagnosticsLoadingId] = useState(null)
    const [disconnectingId, setDisconnectingId] = useState(null)
    const [isGuideModalOpen, setIsGuideModalOpen] = useState(false)
    const capturedMetaSessionRef = useRef(null)
    const [hasIntegrationConsent, setHasIntegrationConsent] = useState(() => {
        if (import.meta.env.VITE_ENABLE_COOKIE_CONSENT !== 'true') return true
        try {
            const stored = localStorage.getItem('gap_cookie_consent')
            if (stored) {
                const parsed = JSON.parse(stored)
                return !!parsed.integrations
            }
        } catch (e) {
            console.error(e)
        }
        return false
    })
    const [isSdkLoading, setIsSdkLoading] = useState(false)
    const [activeAccordion, setActiveAccordion] = useState(0)

    const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
    const isSecureForMetaLogin = window.location.protocol === 'https:' || isLocalHost
    const activeConnections = useMemo(() => accounts, [accounts])

    useEffect(() => {
        if (embedStatus !== 'loading' || !metaSignupFinished) return
        const timer = setTimeout(() => {
            setEmbedError('Meta signup has not returned a result. Close the signup window and try again.')
            setEmbedStatus('error')
        }, 30000)
        return () => clearTimeout(timer)
    }, [embedStatus, metaSignupFinished])

    useEffect(() => {
        const handleMetaMessage = (event) => {
            if (!/^https:\/\/([a-z0-9-]+\.)*(facebook\.com|fb\.com)$/i.test(event.origin)) return
            try {
                const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
                if (data?.type === 'WA_EMBEDDED_SIGNUP') {
                    if (String(data.event || '').startsWith('FINISH')) setMetaSignupFinished(true)
                    if (data.event === 'CANCEL' || data.event === 'ERROR') {
                        setEmbedStatus(current => current === 'loading' ? 'idle' : current)
                        return
                    }
                    const sessionData = data.data || {}
                    if (sessionData.phone_number_id || sessionData.waba_id) {
                        capturedMetaSessionRef.current = {
                            phone_number_id: sessionData.phone_number_id || null,
                            waba_id: sessionData.waba_id || null,
                        }
                    }
                }
            } catch { }
        }
        window.addEventListener('message', handleMetaMessage)
        return () => window.removeEventListener('message', handleMetaMessage)
    }, [])

    useEffect(() => {
        if (!session?.access_token) return
        fetchBilling()
    }, [session?.access_token])

    useEffect(() => {
        if (import.meta.env.VITE_ENABLE_COOKIE_CONSENT === 'true') {
            if (hasIntegrationConsent) {
                setIsSdkLoading(true)
                loadFacebookSDK()
                    .then(() => setIsSdkLoading(false))
                    .catch((err) => {
                        console.error('Failed to load Facebook SDK:', err)
                        setIsSdkLoading(false)
                    })
            }
        } else {
            // Rollback safety: load SDK automatically when compliance is disabled
            loadFacebookSDK().catch((err) => {
                console.error('Failed to load Facebook SDK (compliance disabled):', err)
            })
        }
    }, [hasIntegrationConsent])

    useEffect(() => {
        const checkConsent = () => {
            if (import.meta.env.VITE_ENABLE_COOKIE_CONSENT === 'true') {
                try {
                    const stored = localStorage.getItem('gap_cookie_consent')
                    if (stored) {
                        const parsed = JSON.parse(stored)
                        if (!!parsed.integrations !== hasIntegrationConsent) {
                            setHasIntegrationConsent(!!parsed.integrations)
                        }
                    }
                } catch (e) { }
            }
        }

        window.addEventListener('focus', checkConsent)
        const interval = setInterval(checkConsent, 1000)

        return () => {
            window.removeEventListener('focus', checkConsent)
            clearInterval(interval)
        }
    }, [hasIntegrationConsent])

    const getAuthHeader = () => {
        const token = session?.access_token
        return token ? { Authorization: `Bearer ${token}` } : {}
    }

    const fetchBilling = refreshNumberPlan

    const runAccountDiagnostics = async (id, options = {}) => {
        if (!options.silent) setDiagnosticsLoadingId(id)
        try {
            const res = await fetch(`${API_BASE}/whatsapp/accounts/${id}/diagnostics`, {
                headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(data.error || 'Failed to inspect account')
            setDiagnostics(prev => ({ ...prev, [id]: data }))
            fetchAccounts().catch(() => {})
        } catch (err) {
            setDiagnostics(prev => ({ ...prev, [id]: { send_ready: false, issues: [err.message] } }))
        } finally {
            if (!options.silent) setDiagnosticsLoadingId(null)
        }
    }

    const handleDeleteAccount = async (id) => {
        const confirmed = await confirmDialog('Disconnect this WhatsApp account?', {
            title: 'Disconnect account',
            tone: 'danger',
            confirmLabel: 'Disconnect',
        })
        if (!confirmed) return

        setDisconnectingId(id)
        try {
            const res = await apiCall(`${API_BASE}/whatsapp/accounts/${id}`, {
                method: 'DELETE',
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(data?.error || 'Failed to disconnect account')

            await fetchAccounts()
            await fetchBilling()
        } catch (err) {
            console.error('[WhatsAppConnect] Disconnect error:', err)
            alertDialog(err?.message || 'Failed to disconnect account', { title: 'Disconnect failed', tone: 'danger' })
        } finally {
            setDisconnectingId(null)
        }
    }

    const handleEmbeddedSignupResponse = async (response) => {
        if (!response.authResponse?.code) {
            setEmbedStatus('idle')
            return
        }

        setEmbedStatus('saving')
        setEmbedError('')
        const controller = new AbortController()
        const timeoutMessage = 'Meta connection could not finish within 45 seconds. Refresh your accounts before retrying; your number may already be saved.'
        // A UI timer is necessary as well as aborting fetch: a stalled transport
        // must never leave the button spinning indefinitely.
        const saveTimer = setTimeout(() => {
            controller.abort()
            setEmbedError(timeoutMessage)
            setEmbedStatus('error')
        }, 45000)
        try {
            // Meta may deliver the FINISH message just after the login callback.
            if (!capturedMetaSessionRef.current?.phone_number_id) {
                await new Promise(resolve => setTimeout(resolve, 500))
            }
            const payload = {
                code: response.authResponse.code,
                phone_number_id: capturedMetaSessionRef.current?.phone_number_id || undefined,
                waba_id: capturedMetaSessionRef.current?.waba_id || undefined,
            }
            const res = await fetch(`${API_BASE}/wa/connect/callback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
                body: JSON.stringify(payload),
                signal: controller.signal,
            })
            const data = await res.json().catch(() => ({}))
            if (controller.signal.aborted) throw new DOMException('Connection timed out', 'AbortError')
            if (!res.ok) throw new Error(data.error || 'Connection failed')
            if (!data.success || !Array.isArray(data.accounts) || !data.accounts.length) {
                throw new Error('No connected account was returned. Refresh your accounts before retrying.')
            }
            mergeConnectedAccounts(data.accounts)
            capturedMetaSessionRef.current = null
            setConnectionSetupOpen(false)
            setEmbedStatus('saved')
            setEmbedError('')
            // Billing refresh must not hold up connection success.
            void fetchBilling().catch(() => {})
            setTimeout(() => setEmbedStatus('idle'), 5000)
        } catch (err) {
            // Show errors immediately, including an ambiguous timeout after a server save.
            const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError'
            setEmbedError(timedOut
                ? timeoutMessage
                : (err.message || 'Connection failed'))
            setEmbedStatus('error')
        } finally {
            clearTimeout(saveTimer)
        }
    }

    const handleEnableAndConnect = async () => {
        const consent = {
            necessary: true,
            analytics: false,
            integrations: true,
            version: 1
        }
        try {
            const stored = localStorage.getItem('gap_cookie_consent')
            if (stored) {
                const parsed = JSON.parse(stored)
                Object.assign(consent, parsed, { integrations: true })
            }
        } catch (e) { }

        localStorage.setItem('gap_cookie_consent', JSON.stringify(consent))
        setHasIntegrationConsent(true)

        setIsSdkLoading(true)
        try {
            await loadFacebookSDK()
            setIsSdkLoading(false)
            // Trigger login immediately
            capturedMetaSessionRef.current = null
            setMetaSignupFinished(false)
            setEmbedStatus('loading')
            setEmbedError('')
            window.FB.login((response) => handleEmbeddedSignupResponse(response), {
                config_id: META_CONFIG_ID,
                response_type: 'code',
                override_default_response_type: true,
                extras: {
                    setup: {},
                version: META_EMBEDDED_SIGNUP_VERSION,
                    sessionInfoVersion: META_EMBEDDED_SESSION_INFO_VERSION,
                },
            })
        } catch (err) {
            setIsSdkLoading(false)
            alertDialog(err.message || 'Failed to load Facebook SDK. Check connection.', { title: 'Load failed', tone: 'danger' })
        }
    }

    const handleEmbeddedSignup = () => {
        if (!isSecureForMetaLogin) {
            setEmbedStatus('error')
            setEmbedError('Meta login requires HTTPS. Use your deployed URL or HTTPS ngrok URL.')
            return
        }
        if (!window.FB) {
            if (import.meta.env.VITE_ENABLE_COOKIE_CONSENT === 'true' && !hasIntegrationConsent) {
                handleEnableAndConnect()
                return
            }
            alertDialog('Facebook SDK is loading. Try again in a moment.', { title: 'Meta login not ready', tone: 'warning' })
            return
        }

        capturedMetaSessionRef.current = null
        setMetaSignupFinished(false)
        setEmbedStatus('loading')
        setEmbedError('')
        window.FB.login((response) => handleEmbeddedSignupResponse(response), {
            config_id: META_CONFIG_ID,
            response_type: 'code',
            override_default_response_type: true,
            extras: {
                setup: {},
                version: META_EMBEDDED_SIGNUP_VERSION,
                sessionInfoVersion: META_EMBEDDED_SESSION_INFO_VERSION,
            },
        })
    }

    const handleManualConnect = async (event) => {
        event.preventDefault()
        const businessAccountId = manualCreds.businessAccountId.trim()
        const accessToken = manualCreds.accessToken.trim()
        if (!businessAccountId || !accessToken) {
            setManualError('Please enter both WABA ID and access token.')
            return
        }

        if (manualPhoneNumbers.length === 0) {
            setManualStatus('validating')
            setManualError('')
            try {
                const res = await fetch(`https://graph.facebook.com/v21.0/${businessAccountId}/phone_numbers?access_token=${encodeURIComponent(accessToken)}`)
                const data = await res.json()
                if (data.error) throw new Error(data.error.message)
                if (!data.data?.length) throw new Error('No phone numbers found for this WABA.')
                setManualPhoneNumbers(data.data)
                setManualSelectedPhoneId(data.data[0].id)
                setManualStatus('idle')
            } catch (err) {
                setManualError(err.message)
                setManualStatus('error')
            }
            return
        }

        setManualStatus('saving')
        setManualError('')
        try {
            const selectedPhone = manualPhoneNumbers.find(p => p.id === manualSelectedPhoneId)
            const res = await fetch(`${API_BASE}/whatsapp/accounts/meta`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
                body: JSON.stringify({
                    phone_number_id: manualSelectedPhoneId,
                    waba_id: businessAccountId,
                    access_token: accessToken,
                    display_phone_number: selectedPhone?.display_phone_number || '',
                    name: selectedPhone?.verified_name || 'WhatsApp Business',
                }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(data.error || 'Failed to save account')
            setManualStatus('saved')
            setConnectionSetupOpen(false)
            setManualCreds({ businessAccountId: '', accessToken: '' })
            setManualPhoneNumbers([])
            setManualSelectedPhoneId('')
            await fetchAccounts()
            void fetchBilling().catch(() => {})
        } catch (err) {
            setManualError(err.message)
            setManualStatus('error')
        }
    }

    const showConnectionSetup = !loadingAccounts && !accountsLoadError && numberCapacity?.canConnect && (accounts.length === 0 || connectionSetupOpen)

    return (
        <div className="mx-auto max-w-7xl space-y-4 sm:space-y-6 pb-12 sm:pb-20">
            <header className="flex flex-wrap items-start justify-between gap-3">
                <div><div className="flex items-center gap-2"><h1 className="text-[22px] font-semibold text-gray-950">WhatsApp accounts</h1><InfoHelp tutorial="accounts" /></div>
                    <p className="mt-1 text-[13px] text-gray-600">Manage your connected numbers, readiness and messaging access.</p></div>
                <div className="text-right text-sm text-gray-700"><p className="font-semibold">{numberCapacity?.planName}</p>
                    <p>{numberCapacity?.limit !== null
                        ? `${numberCapacity.used} / ${numberCapacity.limit < 0 ? 'Unlimited' : numberCapacity.limit} numbers connected`
                        : numberPlanStatus === 'loading'
                            ? 'Checking number allowance…'
                            : numberPlanStatus === 'loaded'
                                ? 'No active WhatsApp plan'
                                : 'Number allowance unavailable'}</p></div>
            </header>
            {!loadingAccounts && !accountsLoadError && numberCapacity?.canConnect && accounts.length > 0 && <button type="button" aria-expanded={connectionSetupOpen} onClick={() => setConnectionSetupOpen(open => !open)} className="rounded-lg bg-[#0b74c9] px-4 py-2 text-sm font-semibold text-white hover:bg-[#095da1]">{connectionSetupOpen ? 'Hide connection setup' : 'Connect another number'}</button>}
            {!loadingAccounts && !accountsLoadError && numberCapacity?.limit !== null && !numberCapacity?.canConnect && <p className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-600">Your plan’s number allowance is in use. Manage or reconnect your existing number below. <Link to="/billing" className="font-medium text-[#0b74c9] hover:underline">View plans</Link></p>}
            {accountsLoadError && <p role="alert" className="rounded-lg border border-red-200 p-4 text-sm text-red-700">{accountsLoadError} <button onClick={fetchAccounts} className="underline">Retry</button></p>}
            {!showConnectionSetup && embedStatus === 'error' && <Notice tone="danger" title="Reconnect failed" text={embedError} />}
            {!showConnectionSetup && embedStatus === 'saved' && <Notice tone="success" title="Number reconnected" text="Your account has been refreshed." />}
            {loadingAccounts && <p role="status" className="p-4 text-sm text-gray-600">Loading your WhatsApp accounts…</p>}
            {numberCapacity?.limit === null && !loadingAccounts && numberPlanStatus === 'loaded' && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Your Free Trial or WhatsApp plan is inactive or expired. Upgrade to connect a WhatsApp number. <Link to="/billing" className="font-semibold text-[#0b74c9] hover:underline">View plans</Link></p>}
            {numberCapacity?.limit === null && !loadingAccounts && numberPlanStatus === 'error' && <p role="status" className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-600">Number allowance is temporarily unavailable. <button type="button" onClick={refreshNumberPlan} className="font-medium text-[#0b74c9] hover:underline">Retry</button> — existing numbers can still be managed below.</p>}
            {showConnectionSetup && accounts.length === 0 && <>
            <section className="rounded-lg border border-[#b9dcfb] bg-[#eef7ff] p-4 sm:p-5">
                <div className="inline-flex items-center rounded-full border border-[#b9dcfb] bg-white px-2 py-0.5 text-[10px] sm:text-xs font-semibold text-[#0064b7]">
                    Start here
                </div>
                <h1 className="mt-2.5 sm:mt-3 max-w-2xl text-base sm:text-2xl font-semibold leading-normal sm:leading-snug text-gray-950">Connect WhatsApp so your dashboard, chats, broadcasts and automations can start working.</h1>
                <p className="mt-1.5 sm:mt-2 max-w-2xl text-[11px] sm:text-[13px] leading-relaxed text-gray-600">
                    Simple meaning: aapka business WhatsApp number is platform se link hoga. Connection ke baad messages sync honge, templates create honge, wallet billing track hogi, and AI/flows ko real inbox access milega.
                </p>
                <div className="mt-3 sm:mt-4 flex flex-col gap-2 sm:flex-row">
                    <button
                        type="button"
                        onClick={hasIntegrationConsent ? handleEmbeddedSignup : handleEnableAndConnect}
                        data-tour="connect-primary"
                        disabled={embedStatus === 'loading' || embedStatus === 'saving' || isSdkLoading}
                        className="inline-flex min-h-9 sm:min-h-10 items-center justify-center gap-2 rounded-full bg-[#0070d1] px-4 sm:px-5 text-xs sm:text-sm font-semibold text-white transition-colors hover:bg-[#0064b7] disabled:cursor-not-allowed disabled:bg-[#79b8ef]"
                    >
                        {embedStatus === 'loading' || embedStatus === 'saving' || isSdkLoading ? (
                            <>
                                <Loader2 className="h-4 w-4 animate-spin" />
                                {isSdkLoading ? 'Enabling...' : embedStatus === 'saving' ? 'Saving account...' : 'Opening Meta signup...'}
                            </>
                        ) : (
                            <>
                                <Smartphone className="h-4 w-4" />
                                {hasIntegrationConsent ? 'Connect WhatsApp account' : 'Enable & Connect'}
                            </>
                        )}
                    </button>
                    <button
                        type="button"
                        disabled
                        title="Virtual number service is coming soon"
                        className="inline-flex min-h-9 sm:min-h-10 items-center justify-center gap-2 rounded-full border border-gray-200 bg-gray-100 px-4 sm:px-5 text-xs sm:text-sm font-semibold text-gray-400 cursor-not-allowed select-none"
                    >
                        <PhoneCall className="h-4 w-4" />
                        I need a new number
                        <span className="rounded-full bg-gray-200 px-1.5 py-0.5 text-[10px] font-medium text-gray-500">Coming Soon</span>
                    </button>
                </div>
            </section>

            {/* Meta WhatsApp Rules & Messaging Guide Banner */}
            <section className="overflow-hidden rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50/80 via-teal-50/40 to-white p-4 sm:p-6 shadow-sm">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="max-w-3xl">
                        <h2 className="mt-3 text-base sm:text-xl font-bold text-gray-950">
                            How messaging works after connecting your number
                            <InfoHelp tutorial="accounts" text="Meta WhatsApp Cloud API enforces a 24-hour customer service window for freeform chat and template approval for business-initiated conversations." />
                        </h2>
                        <p className="mt-1.5 text-xs sm:text-sm leading-relaxed text-gray-600">
                            Meta WhatsApp Cloud API has specific rules: You can only send freeform text messages within the <strong>24-Hour Customer Care Window</strong> after a customer texts you. To initiate a chat with a new contact, an approved <strong>Template Message</strong> is required.
                        </p>
                        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                            <div className="rounded-xl border border-emerald-100 bg-white/90 p-3 shadow-2xs">
                                <div className="text-xs font-bold text-emerald-900">1. Inbound 24h Window</div>
                                <div className="mt-1 text-[11px] text-gray-600">Customer texts you &rarr; 24 hours of unlimited free chat opens.</div>
                            </div>
                            <div className="rounded-xl border border-blue-100 bg-white/90 p-3 shadow-2xs">
                                <div className="text-xs font-bold text-blue-900">2. Template Outreach</div>
                                <div className="mt-1 text-[11px] text-gray-600">Reaching new contacts requires a Meta-approved Template.</div>
                            </div>
                            <div className="rounded-xl border border-purple-100 bg-white/90 p-3 shadow-2xs">
                                <div className="text-xs font-bold text-purple-900">3. Inbound QR / Link</div>
                                <div className="mt-1 text-[11px] text-gray-600">Share your wa.me link &amp; QR code so users message you first.</div>
                            </div>
                        </div>
                    </div>
                    <div className="flex flex-col sm:flex-row lg:flex-col gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={() => setIsGuideModalOpen(true)}
                            className="inline-flex items-center justify-center rounded-xl bg-emerald-600 px-5 py-3 text-xs sm:text-sm font-bold text-white shadow-sm hover:bg-emerald-700 transition-colors"
                        >
                            Open Messaging Manual
                        </button>
                        <Link
                            to="/templates"
                            className="inline-flex items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-gray-700 shadow-2xs hover:bg-gray-50 transition-colors"
                        >
                            Manage Templates &rarr;
                        </Link>
                    </div>
                </div>
            </section>

            </>}
            {showConnectionSetup && activeConnections.length === 0 && (
                <section className="grid grid-cols-1 gap-1.5 md:gap-4 md:grid-cols-3">
                    <GuideCard
                        icon={Building2}
                        title="Before you start"
                        stepNumber={1}
                        isExpanded={activeAccordion === 0}
                        onToggle={() => setActiveAccordion(prev => prev === 0 ? -1 : 0)}
                        items={[
                            'Facebook/Meta admin login ready rakhein.',
                            'Business name, website and email accurate honi chahiye.',
                            'Number par SMS/call OTP receive kar paana zaroori hai.',
                        ]}
                    />
                    <GuideCard
                        icon={BadgeCheck}
                        title="Meta will verify"
                        stepNumber={2}
                        isExpanded={activeAccordion === 1}
                        onToggle={() => setActiveAccordion(prev => prev === 1 ? -1 : 1)}
                        items={[
                            'Business portfolio select ya create hoga.',
                            'WhatsApp Business Account and phone number link hoga.',
                            'Some accounts may need Meta review before full sending.',
                        ]}
                    />
                    <GuideCard
                        icon={MessageSquareText}
                        title="After connection"
                        stepNumber={3}
                        isExpanded={activeAccordion === 2}
                        onToggle={() => setActiveAccordion(prev => prev === 2 ? -1 : 2)}
                        items={[
                            'Dashboard zero values real message data se replace honge.',
                            'Templates, broadcasts, live chat and flows unlock honge.',
                            'Diagnostics batayega number send-ready hai ya kya pending hai.',
                        ]}
                    />
                </section>
            )}

            {showConnectionSetup && <>
            <section className="rounded-lg border border-gray-200 bg-white p-3.5 sm:p-6">
                <div className="flex flex-col gap-3.5 sm:gap-5 lg:flex-row lg:items-start lg:justify-between">
                    <div className="max-w-3xl">
                        <h1 className="mt-2.5 sm:mt-4 text-lg sm:text-2xl font-semibold text-gray-950">{accounts.length ? 'Connect another WhatsApp number' : 'Connect your business WhatsApp number'}</h1>
                        <p className="mt-1.5 sm:mt-2 text-xs sm:text-sm leading-5 sm:leading-6 text-gray-600">
                            Existing business number connect karo, ya fresh dedicated number request karo. Meta admin login, OTP verification aur policy approval official process ka part hai; platform setup ko guided aur trackable banata hai.
                        </p>
                    </div>
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 sm:p-4 text-xs sm:text-sm leading-5 sm:leading-6 text-amber-900 lg:max-w-sm">
                        <p className="font-semibold">Tip for first-time users</p>
                        <p className="mt-1">Agar aapko WABA, token, phone number ID jaise words confusing lag rahe hain, bas recommended Meta button use karein. Manual token setup advanced users ke liye hai.</p>
                    </div>
                </div>
            </section>

            <section className="grid grid-cols-1 gap-2.5 sm:gap-4 lg:grid-cols-5">
                <div data-tour="connect-primary" className="rounded-lg border border-[#b9dcfb] bg-white lg:col-span-3">
                    <div className="border-b border-green-100 bg-green-50/80 p-3.5 sm:p-6">
                       
                        <h2 className="text-base sm:text-lg font-semibold text-gray-950">Connect with Meta</h2>
                        <p className="mt-1 text-xs sm:text-sm leading-5 sm:leading-6 text-gray-600">Templates, campaigns, live chat, flows and reliable delivery ke liye official Cloud API use hoga.</p>
                    </div>
                    <div className="space-y-3.5 sm:space-y-5 p-3.5 sm:p-6">
                        {embedStatus === 'saved' && <Notice tone="success" title="Number connected" text="Account save ho gaya. Neeche readiness status automatically refresh ho jayega." />}
                        {embedStatus === 'error' && embedError && (
                            <Notice tone="danger" title="Connection failed" text={embedError} onClose={() => { setEmbedStatus('idle'); setEmbedError('') }} />
                        )}
                        {!isSecureForMetaLogin && (
                            <Notice tone="danger" title="HTTPS required" text="Meta login deployed HTTPS ya ngrok HTTPS URL par test karein. Localhost bhi allowed hai." />
                        )}

                        {!hasIntegrationConsent ? (
                            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 sm:p-5 space-y-3 sm:space-y-4">
                                <div className="flex items-start gap-2.5 sm:gap-3">
                                    <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                                    <div>
                                        <h3 className="text-xs sm:text-sm font-semibold text-amber-900">Meta Integration Cookie Permission Required</h3>
                                        <p className="text-[11px] sm:text-xs text-amber-800 mt-1 leading-relaxed">
                                            To connect your WhatsApp business numbers, please enable integration cookies. This allows official Meta signup SDK elements to load securely.
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={handleEnableAndConnect}
                                    disabled={isSdkLoading}
                                    className="inline-flex items-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs px-4 py-2.5 transition-colors shadow-sm disabled:bg-amber-400 disabled:cursor-not-allowed"
                                >
                                    {isSdkLoading ? (
                                        <>
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            Enabling...
                                        </>
                                    ) : (
                                        'Enable & Connect'
                                    )}
                                </button>
                            </div>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    onClick={handleEmbeddedSignup}
                                    disabled={embedStatus === 'loading' || embedStatus === 'saving'}
                                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] px-3.5 py-2.5 sm:py-3.5 text-xs sm:text-sm font-bold text-white shadow-md shadow-green-100 transition hover:bg-[#20b956] disabled:cursor-not-allowed disabled:bg-green-400"
                                >
                                    {embedStatus === 'loading' || embedStatus === 'saving' ? (
                                        <>
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                            {embedStatus === 'saving' ? 'Saving account...' : 'Opening Meta signup...'}
                                        </>
                                    ) : (
                                        <>
                                            <Smartphone className="h-4 w-4" />
                                            Connect WhatsApp with Meta
                                        </>
                                    )}
                                </button>

                                <div className="grid grid-cols-2 gap-2 sm:gap-3 sm:grid-cols-4">
                                    {[
                                        ['1', 'Prepare business', 'Legal name, website and admin access ready rakhein.'],
                                        ['2', 'Login with Meta', 'Business portfolio select/create karein.'],
                                        ['3', 'Verify number', 'Fresh/dedicated number OTP complete karein.'],
                                        ['4', 'Start setup', 'Templates, wallet and automations unlock honge.'],
                                    ].map(([step, title, text]) => (
                                        <div key={step} className="rounded-xl border border-gray-200 bg-gray-50 p-3 sm:p-4">
                                            <div className="flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-full bg-green-600 text-[10px] sm:text-xs font-bold text-white">{step}</div>
                                            <p className="mt-2 sm:mt-3 text-xs sm:text-sm font-semibold text-gray-950">{title}</p>
                                            <p className="mt-0.5 sm:mt-1 text-[11px] sm:text-xs leading-4 sm:leading-5 text-gray-500">{text}</p>
                                        </div>
                                    ))}
                                </div>
                            </>
                        )}
                    </div>
                </div>

                <div className="rounded-lg border border-gray-200 bg-white p-3.5 sm:p-6 lg:col-span-2">
                    <div className="flex items-start justify-between gap-4">
                        <div>
                            <h2 className="text-base sm:text-lg font-semibold text-gray-950">Need a new business number?</h2>
                            <p className="mt-1 text-xs sm:text-sm leading-5 sm:leading-6 text-gray-600">Fresh number best hota hai production WhatsApp API ke liye. Request submit karo; team number sourcing aur Meta onboarding assist karegi.</p>
                        </div>
                        <PhoneCall className="h-5 w-5 text-green-600" />
                    </div>
                    <div className="mt-3.5 rounded-xl border border-blue-100 bg-blue-50 p-3 sm:p-4 text-xs sm:text-sm leading-5 sm:leading-6 text-blue-900">
                        Official process me number ownership/OTP, business details aur Meta policy approval required hota hai. Hum isko guided service ke form me manage karenge.
                    </div>
                    <button
                        type="button"
                        disabled
                        title="Number request is coming soon"
                        className="mt-3.5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gray-200 px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-semibold text-gray-400 cursor-not-allowed select-none"
                    >
                        Request new number
                        <span className="rounded-full bg-gray-300 px-1.5 py-0.5 text-[10px] font-medium text-gray-600">Coming Soon</span>
                    </button>
                </div>
            </section>

            {activeConnections.length === 0 && (
                <section data-tour="connect-accounts" className="rounded-lg border border-gray-200 bg-white">
                    <div className="flex flex-col gap-2 border-b border-gray-100 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
                        <div>
                            <h2 className="text-base sm:text-lg font-semibold text-gray-950">Connected numbers</h2>
                            <p className="mt-0.5 text-xs sm:text-sm text-gray-500">Connection ke baad yahan send readiness, wallet and next actions visible rahenge.</p>
                        </div>
                    </div>
                    <div className="p-3.5 sm:p-6">
                        {loadingAccounts ? (
                            <div className="flex min-h-32 items-center justify-center text-sm text-gray-500">
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                Loading accounts...
                            </div>
                        ) : accountsLoadError ? (
                            <div className="flex min-h-32 flex-col items-center justify-center text-center">
                                <p className="text-sm font-semibold text-gray-900">Couldn&apos;t load connected numbers</p>
                                <p className="mt-1 text-xs text-gray-500">{accountsLoadError}</p>
                                <button type="button" onClick={fetchAccounts} className="mt-3 rounded-full border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-50">
                                    Retry
                                </button>
                            </div>
                        ) : (
                            <div className="rounded-lg border border-dashed border-[#b9dcfb] bg-[#eef7ff] p-4 sm:p-6 text-center">
                                <p className="text-sm font-semibold text-gray-950">No official Cloud API number connected yet.</p>
                                <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-gray-500">Connect with Meta for existing number, ya new dedicated number request karein.</p>
                                <div className="mt-3.5 flex flex-col justify-center gap-2 sm:flex-row">
                                    <button
                                        type="button"
                                        onClick={hasIntegrationConsent ? handleEmbeddedSignup : handleEnableAndConnect}
                                        disabled={embedStatus === 'loading' || embedStatus === 'saving' || isSdkLoading}
                                        className="inline-flex items-center justify-center gap-2 rounded-full bg-[#0070d1] px-4 py-2 sm:py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-[#0064b7] disabled:bg-[#79b8ef]"
                                    >
                                        <Smartphone className="h-4 w-4" />
                                        {isSdkLoading ? 'Enabling...' : hasIntegrationConsent ? 'Connect now' : 'Enable & Connect'}
                                    </button>
                                    <button
                                        type="button"
                                        disabled
                                        title="Virtual number service is coming soon"
                                        className="inline-flex items-center justify-center gap-2 rounded-full border border-gray-200 bg-gray-100 px-4 py-2 sm:py-2.5 text-xs sm:text-sm font-semibold text-gray-400 cursor-not-allowed select-none"
                                    >
                                        <PhoneCall className="h-4 w-4" />
                                        New number
                                        <span className="rounded-full bg-gray-200 px-1.5 py-0.5 text-[10px] font-medium text-gray-500">Coming Soon</span>
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </section>
            )}

            <section className="grid grid-cols-1 gap-2.5 sm:gap-4 lg:grid-cols-5">
                <div data-tour="connect-manual" className="rounded-none border border-zinc-200 bg-white p-3.5 sm:p-6 lg:col-span-3">
                    <button
                        type="button"
                        aria-expanded={manualOpen}
                        onClick={() => setManualOpen(prev => !prev)}
                        className="flex w-full items-center justify-between gap-4 text-left"
                    >
                        <span>
                            <span className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-gray-950">
                                <KeyRound className="h-4 w-4 text-zinc-650" />
                                Advanced manual token setup
                            </span>
                            <span className="mt-0.5 block text-xs sm:text-sm text-gray-500">Only for teams who already have WABA ID, phone number ID and permanent token.</span>
                        </span>
                        <ArrowRight className={`h-4 w-4 text-zinc-400 transition ${manualOpen ? 'rotate-90' : ''}`} />
                    </button>
                    {manualOpen && (
                        <form onSubmit={handleManualConnect} className="mt-5 space-y-3">
                            {manualStatus === 'error' && manualError && <Notice tone="danger" title="Manual setup failed" text={manualError} />}
                            {manualStatus === 'saved' && <Notice tone="success" title="Account saved" text="Manual Cloud API account connected successfully." />}
                            <input
                                type="text"
                                autoComplete="off"
                                placeholder="WhatsApp Business Account ID"
                                value={manualCreds.businessAccountId}
                                onChange={e => setManualCreds(prev => ({ ...prev, businessAccountId: e.target.value }))}
                                disabled={manualPhoneNumbers.length > 0}
                                className="w-full rounded-none border border-zinc-200 px-2.5 py-2 text-xs sm:text-sm focus:border-zinc-400 focus:outline-none focus:ring-1 focus:ring-zinc-200 disabled:bg-gray-50"
                            />
                            <input
                                type="text"
                                autoComplete="new-password"
                                placeholder="Access Token"
                                value={manualCreds.accessToken}
                                onChange={e => setManualCreds(prev => ({ ...prev, accessToken: e.target.value }))}
                                disabled={manualPhoneNumbers.length > 0}
                                className="w-full rounded-none border border-zinc-200 px-2.5 py-2 text-xs sm:text-sm focus:border-zinc-400 focus:outline-none focus:ring-1 focus:ring-zinc-200 disabled:bg-gray-50"
                            />
                            {manualPhoneNumbers.length > 0 && (
                                <select
                                    value={manualSelectedPhoneId}
                                    onChange={e => setManualSelectedPhoneId(e.target.value)}
                                    className="w-full rounded-none border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs sm:text-sm focus:outline-none focus:ring-1 focus:ring-zinc-200"
                                >
                                    {manualPhoneNumbers.map(phone => (
                                        <option key={phone.id} value={phone.id}>{phone.verified_name} ({phone.display_phone_number})</option>
                                    ))}
                                </select>
                            )}
                            <button
                                type="submit"
                                disabled={manualStatus === 'validating' || manualStatus === 'saving'}
                                className="inline-flex items-center justify-center gap-2 rounded-none bg-zinc-950 px-4 py-2 sm:py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-zinc-400"
                            >
                                {(manualStatus === 'validating' || manualStatus === 'saving') && <Loader2 className="h-4 w-4 animate-spin" />}
                                {manualPhoneNumbers.length > 0 ? 'Link to platform' : 'Validate access'}
                            </button>
                        </form>
                    )}
                            <div className="mt-5">
                                <div className="overflow-hidden rounded-none border border-zinc-200 shadow-sm">
                                    <video
                                        src="https://v1.pinimg.com/videos/iht/expMp4/f0/9b/a6/f09ba694033f34eb5017ec4a8101ef5f_720w.mp4"
                                        autoPlay
                                        loop
                                        muted
                                        playsInline
                                        className="w-full h-auto object-cover"
                                    />
                                </div>
                            </div>

                </div>

                <div className="rounded-none border border-zinc-200 bg-white p-3.5 sm:p-6 lg:col-span-2 border-l-4 border-l-amber-500">
                    <div className="inline-flex items-center gap-1.5 rounded-none bg-amber-50 border border-amber-200 px-2 py-0.5 sm:px-3 sm:py-1 text-[10px] sm:text-xs font-bold uppercase text-amber-805">
                        <QrCode className="h-3.5 w-3.5" />
                        Testing only
                    </div>
                    <h2 className="mt-2.5 sm:mt-4 text-base sm:text-lg font-semibold text-gray-950">QR session connection</h2>
                    <p className="mt-1 text-xs sm:text-sm leading-5 sm:leading-6 text-gray-600">Internal demo/testing ke liye QR use ho sakta hai. Production campaigns, approved templates, reliable delivery aur compliance ke liye official Cloud API hi recommended hai.</p>
                    <div className="mt-5">
                        <WhatsAppLogin onAccountConnected={() => { setDiagnostics({}); setConnectionSetupOpen(false); fetchAccounts(); void fetchBilling().catch(() => {}); }} />
                    </div>
                </div>
            </section>

            <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <InfoBox title="Can I use my existing number?" text="Haan, but number WhatsApp Cloud API me migrate/link hoga. Agar number already WhatsApp mobile app me active hai, Meta flow ke during instructions follow karni padengi." />
                <InfoBox title="Why templates are needed?" text="Customer ko first message ya broadcast bhejne ke liye Meta-approved templates required hote hain. Customer reply kare to normal service conversation open hoti hai." />
                <InfoBox title="What if I am not technical?" text="Recommended Meta signup button use karein. Manual token section ko ignore kar sakte hain unless support team specifically bole." />
            </section>
            </>}

            {activeConnections.length > 0 && (
                <section data-tour="connect-accounts" className="mb-6 mt-4 sm:mb-10 sm:mt-6">
                    {/* Mobile Compact Status Row */}
                    <div className="flex items-center justify-between gap-2.5 rounded-xl border border-emerald-100 bg-emerald-50/40 p-2.5 md:hidden mb-3">
                        <div className="flex items-center gap-2 min-w-0">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600">
                                <ShieldCheck className="h-4 w-4" />
                            </span>
                            <div className="min-w-0">
                                <p className="text-xs font-bold text-gray-950">Live Status</p>
                                <p className="text-[10px] text-emerald-700 font-semibold">{activeConnections.length} active connection{activeConnections.length > 1 ? 's' : ''}</p>
                            </div>
                        </div>
                        <Link to="/billing" className="inline-flex shrink-0 h-7 items-center justify-center gap-1.5 rounded-full bg-white px-3 text-[10px] font-semibold text-gray-900 shadow-sm ring-1 ring-gray-200 hover:bg-gray-50">
                            <Wallet className="h-3 w-3" />
                            Recharge
                        </Link>
                    </div>

                    {/* Desktop/Tablet Header */}
                    <div className="hidden md:flex md:items-start md:justify-between md:mb-8">
                        <div>
                            <div className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1.5 text-[11px] font-semibold text-gray-800">
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Live Status
                            </div>
                            <h2 className="mt-4 text-[22px] font-semibold tracking-tight text-gray-950">Connected numbers</h2>
                            <p className="mt-1 text-[15px] text-gray-500">Your connected numbers are ready for messaging, templates, and automations.</p>
                        </div>
                        <Link to="/billing" className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-gray-900 shadow-sm ring-1 ring-inset ring-gray-200 hover:bg-gray-50">
                            <Wallet className="h-4 w-4" />
                            Recharge wallet
                        </Link>
                    </div>
                    <div className={`grid grid-cols-1 gap-3.5 sm:gap-6 ${activeConnections.length > 1 ? 'lg:grid-cols-2' : ''}`}>
                        {activeConnections.map(account => (
                            <AccountCard
                                key={account.id}
                                account={account}
                                campaigns={recentCampaigns?.filter(campaign => String(campaign.wa_account_id) === String(account.id))}
                                diagnostics={diagnostics[account.id]}
                                loading={diagnosticsLoadingId === account.id}
                                disconnecting={disconnectingId === account.id}
                                onCheck={() => runAccountDiagnostics(account.id)}
                                onReconnect={handleEmbeddedSignup}
                                onDisconnect={canOffboard ? () => handleDeleteAccount(account.id) : null}
                                canOffboard={canOffboard}
                            />
                        ))}
                    </div>
                </section>
            )}
            <WhatsAppMessagingGuideModal isOpen={isGuideModalOpen} onClose={() => setIsGuideModalOpen(false)} />
        </div>
    )
}

function mergeAccounts(currentAccounts, incomingAccounts) {
    const byId = new Map(currentAccounts.map(account => [account.id, account]))
    incomingAccounts.forEach(account => {
        if (!account?.id) return
        byId.set(account.id, { ...byId.get(account.id), ...account })
    })
    return Array.from(byId.values()).sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
}

function GuideCard({ icon, title, items, stepNumber, isExpanded, onToggle }) {
    return (
        <div className="rounded-xl border border-gray-200 bg-white transition-all duration-300 md:rounded-lg md:p-3.5 md:sm:p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            {/* Header row: clickable only on mobile (< md) */}
            <button
                type="button"
                onClick={onToggle}
                className="flex w-full items-center justify-between gap-2 text-left focus:outline-none md:cursor-default md:pointer-events-none p-2.5 sm:p-3 md:p-0"
            >
                <div className="flex items-center gap-2 md:gap-2.5 sm:gap-3 min-w-0">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#eef7ff] text-[#0064b7] md:h-8 md:w-8 md:sm:h-10 md:sm:w-10">
                        <SafeIcon icon={icon} className="h-3.5 w-3.5 sm:h-4 sm:w-4 md:h-4 md:w-4 md:sm:h-5 md:sm:w-5" fallback={Building2} />
                    </span>
                    {/* Step badge */}
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0064b7] text-[10px] font-bold text-white md:hidden">
                        {stepNumber}
                    </span>
                    <h2 className="text-xs sm:text-sm font-semibold tracking-tight text-gray-950 md:text-sm md:sm:text-base">{title}</h2>
                </div>
                {/* Chevron */}
                <div className="flex items-center md:hidden shrink-0">
                    <ChevronDown
                        className={`h-4 w-4 text-gray-400 transition-transform duration-300 ${isExpanded ? 'rotate-180' : ''}`}
                    />
                </div>
            </button>

            {/* Content list with smooth CSS grid height transition */}
            <div
                className={`grid transition-all duration-300 ease-in-out md:block md:opacity-100 ${isExpanded ? 'grid-rows-[1fr] opacity-100 border-t border-gray-100/60 md:border-t-0' : 'grid-rows-[0fr] opacity-0'
                    }`}
            >
                <div className="overflow-hidden">
                    <div className="p-2.5 pt-2 sm:p-3 sm:pt-2.5 md:p-0 md:mt-3 md:sm:mt-4">
                        <ul className="space-y-1 sm:space-y-1.5 md:space-y-1.5 md:sm:space-y-2">
                            {items.map((item, index) => (
                                <li key={index} className="flex gap-1.5 md:gap-2 text-[11px] sm:text-xs leading-4 sm:leading-5 text-gray-600 md:text-xs md:sm:text-sm md:leading-5 md:sm:leading-6">
                                    <CheckCircle2 className="mt-0.5 h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0 text-emerald-600 md:h-3.5 md:w-3.5" />
                                    <span>{item}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                </div>
            </div>
        </div>
    )
}

function InfoBox({ title, text }) {
    return (
        <div className="rounded-lg border border-gray-200 bg-white p-3.5 sm:p-5">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-gray-950">
                <HelpCircle className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#0064b7]" />
                {title}
            </div>
            <p className="mt-1.5 text-xs sm:text-sm leading-5 sm:leading-6 text-gray-600">{text}</p>
        </div>
    )
}

function MiniMetric({ icon, label, value, tone }) {
    const toneClass = tone === 'green' ? 'text-emerald-600 bg-emerald-50' : 'text-blue-600 bg-blue-50'
    return (
        <div className="rounded-xl border border-gray-200 bg-white p-2.5 sm:p-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            <div className="flex items-center justify-between gap-1.5">
                <p className="text-[10px] sm:text-xs font-semibold tracking-tight text-gray-500 truncate">{label}</p>
                <span className={`flex h-6 w-6 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg ${toneClass}`}>
                    <SafeIcon icon={icon} className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                </span>
            </div>
            <p className="mt-1.5 sm:mt-3 text-sm sm:text-xl font-bold tracking-tight text-gray-900 truncate">{value}</p>
        </div>
    )
}

function Notice({ tone, title, text, onClose }) {
    const classes = tone === 'success'
        ? 'border-green-200 bg-green-50 text-green-800'
        : 'border-red-200 bg-red-50 text-red-800'
    const Icon = tone === 'success' ? CheckCircle2 : AlertCircle
    return (
        <div className={`flex items-start gap-2 rounded-xl border p-3 text-xs sm:text-sm ${classes}`}>
            <Icon className="mt-0.5 h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
            <div className="min-w-0 flex-1">
                <p className="font-semibold">{title}</p>
                <p className="mt-0.5 text-[11px] sm:text-xs leading-4 sm:leading-5">{text}</p>
            </div>
            {onClose && (
                <button type="button" onClick={onClose} className="rounded p-1 hover:bg-white/60">
                    <X className="h-4 w-4" />
                </button>
            )}
        </div>
    )
}

const STATUS_CONFIG = {
    connected: {
        label: 'Connected',
        badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-100',
        dotClass: 'bg-emerald-500',
        bannerClass: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    },
    pending: {
        label: 'Pending Verification',
        badgeClass: 'bg-amber-50 text-amber-700 border border-amber-100',
        dotClass: 'bg-amber-500',
        bannerClass: 'border-amber-200 bg-amber-50 text-amber-800',
    },
    failed: {
        label: 'Disconnected',
        badgeClass: 'bg-red-50 text-red-700 border border-red-100',
        dotClass: 'bg-red-500',
        bannerClass: 'border-red-200 bg-red-50 text-red-800',
    }
};

function getAccountStatus(account, diagnostics) {
    const isMeta = account.connection_type !== 'qr_session';
    const isReady = diagnostics?.send_ready ?? account.send_ready ?? true;
    const issueCodes = diagnostics?.issue_codes || [];
    const tokenExpired = isMeta && (diagnostics?.reconnect_required || issueCodes.includes('token_expired'));
    const hasToken = Boolean(account.has_access_token || account.access_token_encrypted || diagnostics?.has_access_token);
    const tokenMissing = isMeta && (issueCodes.includes('token_missing') || !hasToken);

    if (tokenExpired || account.status === 'failed' || account.status === 'disconnected') {
        return 'failed';
    }

    if (!isMeta) {
        const isReconnecting = Boolean(diagnostics?.reconnecting || account.reconnecting || account.status === 'connecting');
        if (isReconnecting) return 'pending';
        return isReady ? 'connected' : 'failed';
    }

    // Check Meta strict verification status
    const isCodeNotVerified = isMeta && diagnostics?.phone_number_access?.code_verification_status === 'NOT_VERIFIED';

    const isPending =
        tokenMissing ||
        account.status === 'pending' ||
        account.status === 'connecting' ||
        (isMeta && !account.whatsapp_business_account_id) ||
        isCodeNotVerified;

    if (isPending) {
        return 'pending';
    }

    return 'connected';
}

function AccountCard({ account, campaigns, diagnostics, loading, disconnecting, onCheck, onReconnect, onDisconnect, canOffboard }) {
    const isMeta = account.connection_type !== 'qr_session';
    const hasToken = Boolean(account.has_access_token || account.access_token_encrypted || diagnostics?.has_access_token);
    const issueCodes = diagnostics?.issue_codes || [];
    const tokenMissing = isMeta && (issueCodes.includes('token_missing') || !hasToken);
    const tokenExpired = isMeta && (diagnostics?.reconnect_required || issueCodes.includes('token_expired'));
    const reconnectRequired = tokenExpired || tokenMissing;
    const isQrReconnecting = !isMeta && Boolean(diagnostics?.reconnecting || account.reconnecting || account.status === 'connecting');
    const summary = getAccountSummary(account, diagnostics, tokenExpired, tokenMissing);

    const currentStatus = getAccountStatus(account, diagnostics);
    const config = STATUS_CONFIG[currentStatus];

    const statusLabel = currentStatus === 'connected' ? 'Connected' : isQrReconnecting ? 'Reconnecting' : tokenMissing ? 'Not Connected' : 'Disconnected';
    const messagingStatus = currentStatus === 'connected' ? 'Send Ready' : isQrReconnecting ? 'Reconnecting' : 'Paused';
    const templateStatus = currentStatus === 'connected' ? 'Unlocked' : tokenMissing ? 'Link Required' : 'Reconnect Required';
    const noticeClass = config.bannerClass;
    const businessVerification = diagnostics?.business_verification;
    const verificationStatus = String(businessVerification?.status || account.business_verification_status || 'unknown').toLowerCase();
    const businessVerified = verificationStatus === 'verified';
    const verificationUnknown = ['unknown', 'pending', 'in_review'].includes(verificationStatus);
    const verificationUrl = businessVerification?.business_id
        ? `https://business.facebook.com/settings/security?business_id=${encodeURIComponent(businessVerification.business_id)}`
        : 'https://business.facebook.com/settings/security'

    const [showFullWarning, setShowFullWarning] = useState(false)
    const isLongSummary = summary && summary.length > 80
    const displayedSummary = isLongSummary && !showFullWarning
        ? `${summary.slice(0, 80)}...`
        : summary

    return (
        <div className="flex flex-col justify-between rounded-2xl border border-gray-200 bg-white p-5 sm:p-6 shadow-sm">
            <div className="flex items-start justify-between gap-4 mb-4">
                <div className="flex items-center gap-3.5">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-green-50 border border-green-100 text-green-600">
                        <MessageSquareText className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                        <p className="break-all text-[16px] sm:text-[20px] font-bold tracking-tight text-gray-900">
                            {account.display_phone_number || account.phone_number_id || 'WhatsApp number'}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1 truncate text-xs font-medium text-gray-500">
                            {account.connection_type === 'qr_session' ? 'QR Session Connection' : `WABA: ${maskId(account.whatsapp_business_account_id) || 'Pending'}`}
                        </p>
                    </div>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${config.badgeClass}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${config.dotClass}`} />
                    {statusLabel}
                </span>
            </div>

            <div className="flex flex-wrap items-center gap-y-2 gap-x-4 mb-4 text-xs font-medium text-gray-600">
                <div className="flex items-center gap-1.5 border-r border-gray-200 pr-4">
                    <span className="uppercase text-[10px] font-bold text-gray-400 whitespace-nowrap">Messaging:</span>
                    <span className="text-gray-900 whitespace-nowrap">{messagingStatus}</span>
                </div>
                <div className="flex items-center gap-1.5 border-r border-gray-200 pr-4">
                    <span className="uppercase text-[10px] font-bold text-gray-400 whitespace-nowrap">Templates:</span>
                    <span className="text-gray-900 whitespace-nowrap">{account.connection_type === 'qr_session' ? 'N/A' : templateStatus}</span>
                </div>
                <div className="flex items-center gap-1.5">
                    <span className="uppercase text-[10px] font-bold text-gray-400 whitespace-nowrap">API:</span>
                    <span className="text-gray-900 whitespace-nowrap">{account.connection_type === 'qr_session' ? 'QR' : 'Cloud'}</span>
                </div>
            </div>

            {isMeta && <>
                <NumberQualityHistory key={account.id} accountId={account.id} diagnostics={diagnostics} />
                <div className="mb-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
                    <Link to="/dashboard" className="text-[#0b74c9] hover:underline">Workspace analytics</Link>
                    <Link to="/broadcast/history" className="text-[#0b74c9] hover:underline">Broadcast history &amp; counts</Link>
                </div>
            </>}
            <p className="mb-4 text-xs text-gray-600">Recent broadcasts for this number: <strong>{campaigns ? campaigns.length : 'Unavailable'}</strong> · Sent: <strong>{campaigns ? campaigns.reduce((total, item) => total + Number(item.sent_count || 0), 0) : 'Unavailable'}</strong><span className="mt-1 block">Based on the latest 100 workspace campaigns. Meta messaging tier is separate from your subscription’s number allowance.</span></p>
            {isMeta && !businessVerification && <p className="mb-4 rounded-lg border border-gray-200 p-3 text-xs text-gray-600">Business verification: {account.business_verification_status || 'Not checked — run Verify Check for live status.'}</p>}
            {account.connection_type !== 'qr_session' && businessVerification && (
                <div className={`mb-4 flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between ${businessVerified ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
                    <div className="flex min-w-0 items-start gap-2.5">
                        {businessVerified
                            ? <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                            : <SafeIcon icon={Building2} className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" fallback={ShieldCheck} />}
                        <div className="min-w-0">
                            <p className={`text-xs font-semibold ${businessVerified ? 'text-emerald-900' : 'text-amber-950'}`}>
                                Business verification: {businessVerified ? 'Verified' : verificationUnknown ? 'Check status' : 'Action required'}
                            </p>
                            <p className={`mt-0.5 truncate text-[10px] ${businessVerified ? 'text-emerald-700' : 'text-amber-800'}`}>
                                {businessVerification.business_name || 'Meta Business Portfolio'} · {String(businessVerification.status || 'unknown').replace(/_/g, ' ')}
                            </p>
                        </div>
                    </div>
                    {!businessVerified && (
                        <a
                            href={verificationUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 text-[10px] font-semibold text-white transition hover:bg-amber-700"
                        >
                            Start on Meta <ArrowRight className="h-3 w-3" />
                        </a>
                    )}
                </div>
            )}

            <div className={`flex items-start gap-2.5 rounded-xl p-3 text-[13px] font-medium border ${noticeClass}`}>
                {currentStatus === 'connected' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                <div className="min-w-0 flex-1">
                    <p className="leading-relaxed">
                        {displayedSummary || 'Run diagnostics to verify live Meta permissions.'}
                        {isLongSummary && (
                            <button
                                type="button"
                                onClick={() => setShowFullWarning(prev => !prev)}
                                className="ml-1 text-[11px] font-bold underline hover:opacity-80 inline-block focus:outline-none"
                            >
                                {showFullWarning ? 'Read less' : 'Read more'}
                            </button>
                        )}
                    </p>
                </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2 pt-5 border-t border-gray-100">
                {reconnectRequired ? (
                    <button
                        type="button"
                        onClick={onReconnect}
                        className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white transition-all hover:bg-blue-700 w-full sm:w-auto"
                    >
                        <Smartphone className="h-4 w-4" />
                        {tokenMissing ? 'Connect Meta' : 'Reconnect Meta'}
                    </button>
                ) : null}
                <button
                    type="button"
                    onClick={onCheck}
                    disabled={loading || disconnecting}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-white border border-gray-200 px-4 text-xs font-semibold text-gray-700 transition-all hover:bg-gray-50 disabled:opacity-50 w-full sm:w-auto"
                >
                    {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-500" /> : <ShieldCheck className="h-3.5 w-3.5 text-gray-500" />}
                    Verify Check
                </button>
                {!reconnectRequired && account.connection_type !== 'qr_session' && (
                    <Link
                        to="/templates"
                        className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-white border border-gray-200 px-4 text-xs font-semibold text-gray-700 transition-all hover:bg-gray-50 w-full sm:w-auto"
                    >
                        <MessageSquareText className="h-3.5 w-3.5 text-gray-500" />
                        Templates
                    </Link>
                )}
                {canOffboard && account.connection_type === 'qr_session' && (
                <button
                    type="button"
                    onClick={onDisconnect}
                    disabled={disconnecting || loading}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-white border border-gray-200 px-4 text-xs font-semibold text-red-600 transition-all hover:bg-red-50 hover:border-red-200 disabled:opacity-50 w-full sm:w-auto"
                >
                    {disconnecting ? <Loader2 className="h-3.5 w-3.5 animate-spin text-red-500" /> : null}
                    {disconnecting ? 'Disconnecting...' : 'Disconnect'}
                </button>
                )}
            </div>
        </div>
    )
}

function getAccountSummary(account, diagnostics, tokenExpired, tokenMissing) {
    if (account.connection_type === 'qr_session') {
        if (diagnostics?.send_ready ?? account.send_ready) {
            return 'QR testing session is connected and ready for messaging.'
        }
        if (diagnostics?.reconnecting || account.reconnecting || account.status === 'connecting') {
            return 'QR testing session is reconnecting automatically...'
        }
        return 'QR testing session is disconnected. Scan the QR code below to reconnect.'
    }
    if (diagnostics?.send_ready) return 'Cloud API send access verified. Ready for production.'
    if (tokenMissing) {
        return 'Is WhatsApp number ke saath Meta API permissions linked nahi hain. "Connect Meta" click karke is account ko Connect with Meta se link karein.'
    }
    if (tokenExpired) {
        return 'Is connected account ka Meta token expire ho gaya hai. "Reconnect Meta" click karke same number ko fresh permission ke saath link karein.'
    }
    const cleanIssues = (diagnostics?.issues || []).filter(issue =>
        !issue.toLowerCase().includes('column') &&
        !issue.toLowerCase().includes('does not exist') &&
        !issue.toLowerCase().includes('w_wa_accounts')
    )
    if (cleanIssues.length) return cleanIssues.join(', ')
    return account.diagnostics_summary || 'Cloud API send access verified. Ready for production.'
}

function StatusTile({ label, value }) {
    return (
        <div className="flex flex-col items-center justify-center rounded-[8px] sm:rounded-[12px] border border-gray-100 bg-white p-1.5 sm:p-3 text-center shadow-sm">
            <p className="text-[8px] sm:text-[10px] font-semibold uppercase tracking-wider text-gray-500">{label}</p>
            <p className="mt-1 w-full truncate text-xs sm:text-[13px] font-bold text-gray-900">{value}</p>
        </div>
    )
}

function maskId(value) {
    if (!value) return ''
    const text = String(value)
    if (text.length <= 8) return text
    return `${text.slice(0, 4)}...${text.slice(-4)}`
}

class WhatsAppErrorBoundary extends Component {
    constructor(props) {
        super(props)
        this.state = { hasError: false, error: null }
    }

    static getDerivedStateFromError(error) {
        return { hasError: true, error }
    }

    componentDidCatch(error, errorInfo) {
        console.error('WhatsAppConnect caught error:', error, errorInfo)
    }

    render() {
        if (this.state.hasError) {
            return (
                <div className="mx-auto max-w-4xl p-6">
                    <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
                        <AlertCircle className="mx-auto h-12 w-12 text-red-500" />
                        <h2 className="mt-3 text-lg font-bold text-red-900">WhatsApp Account Manager load nahi ho paya</h2>
                        <p className="mt-1 text-sm text-red-700">
                            Browser script issue ya cache ki wajah se load nahi hua. Kripya page ko refresh karein.
                        </p>
                        <button
                            type="button"
                            onClick={() => window.location.reload()}
                            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 transition"
                        >
                            Page Refresh Karein
                        </button>
                    </div>
                </div>
            )
        }
        return this.props.children
    }
}

export default function WhatsAppConnect() {
    return (
        <WhatsAppErrorBoundary>
            <WhatsAppConnectContent />
        </WhatsAppErrorBoundary>
    )
}
