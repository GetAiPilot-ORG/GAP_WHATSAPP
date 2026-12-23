import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
    ArrowRight,
    CalendarDays,
    Check,
    CheckCircle2,
    Code2,
    ExternalLink,
    FileSpreadsheet,
    Loader2,
    RefreshCw,
    ShoppingBag,
    Smartphone,
    Video,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../context/AuthContext'
import { API_BASE, BACKEND_URL } from '../../config/api'
import { PLATFORMS, validateMeetingUrl } from '../booking/MeetingPlatformSelector'

const MEETING_CONFIG_KEY = 'gap_whatsapp_meeting_config'

function readMeetingConfig() {
    try {
        const raw = localStorage.getItem(MEETING_CONFIG_KEY)
        return raw ? JSON.parse(raw) : { provider: 'jitsi', customUrl: '' }
    } catch {
        return { provider: 'jitsi', customUrl: '' }
    }
}

function saveMeetingConfig(next) {
    try {
        localStorage.setItem(MEETING_CONFIG_KEY, JSON.stringify(next))
    } catch {
        // Ignore storage errors
    }
}

export default function IntegrationsTab() {
    const { apiCall } = useAuth()

    // Google Calendar (real backend OAuth endpoints shared with Agents & Scheduled Meetings)
    const [calendars, setCalendars] = useState([])
    const [loadingCalendars, setLoadingCalendars] = useState(false)
    const [connectingGoogle, setConnectingGoogle] = useState(false)
    const [calendarError, setCalendarError] = useState('')
    const popupRef = useRef(null)
    const mountedRef = useRef(true)

    // Meeting Platform default config (shared with ScheduledMeetings.jsx)
    const [meetingConfig, setMeetingConfig] = useState(() => readMeetingConfig())
    const [draftUrl, setDraftUrl] = useState(() => readMeetingConfig()?.customUrl || '')
    const [editingPlatformId, setEditingPlatformId] = useState(null)
    const [urlError, setUrlError] = useState('')

    const loadCalendars = useCallback(async () => {
        setLoadingCalendars(true)
        setCalendarError('')
        try {
            const response = await apiCall(`${API_BASE}/agents/calendar/calendars`)
            const data = await response.json().catch(() => ({}))
            if (!response.ok) throw new Error(data.error || 'Could not load Google calendars')
            if (mountedRef.current) setCalendars(data.calendars || [])
        } catch (err) {
            if (mountedRef.current) setCalendarError(err.message || 'Google Calendar not connected yet')
        } finally {
            if (mountedRef.current) setLoadingCalendars(false)
        }
    }, [apiCall])

    useEffect(() => {
        mountedRef.current = true
        loadCalendars()

        const handleAuthMessage = (event) => {
            try {
                const backendOrigin = new URL(BACKEND_URL, window.location.origin).origin
                if (event.origin !== backendOrigin) return
            } catch {
                return
            }
            if (event.source !== popupRef.current || event.data?.type !== 'GOOGLE_AUTH_SUCCESS') return
            toast.success('Google Calendar connected!')
            loadCalendars()
        }

        window.addEventListener('message', handleAuthMessage)
        return () => {
            mountedRef.current = false
            window.removeEventListener('message', handleAuthMessage)
            popupRef.current?.close()
        }
    }, [loadCalendars])

    const handleConnectGoogle = async () => {
        const win = window.open('about:blank', 'gap-google-calendar-connect', 'width=600,height=720')
        if (!win) {
            setCalendarError('Please allow popups in your browser, then click Connect Google again.')
            return
        }
        popupRef.current = win
        setConnectingGoogle(true)
        setCalendarError('')
        try {
            const response = await apiCall(`${API_BASE}/agents/calendar/auth-url`)
            const data = await response.json().catch(() => ({}))
            if (!response.ok || !data.url) throw new Error(data.error || 'Could not start Google OAuth flow')
            win.location.href = data.url
        } catch (err) {
            win.close()
            setCalendarError(err.message || 'Could not connect Google Calendar')
        } finally {
            if (mountedRef.current) setConnectingGoogle(false)
        }
    }

    const isGoogleConnected = calendars.length > 0
    const activeProvider = meetingConfig?.provider || 'jitsi'

    const handleSelectDefaultPlatform = (platform) => {
        setUrlError('')
        if (platform.id === 'jitsi') {
            const next = { ...meetingConfig, provider: 'jitsi' }
            setMeetingConfig(next)
            saveMeetingConfig(next)
            setEditingPlatformId(null)
            toast.success('Jitsi Meet set as default meeting platform')
            return
        }
        setEditingPlatformId(platform.id)
        setDraftUrl(activeProvider === platform.id ? meetingConfig?.customUrl || '' : '')
    }

    const handleSavePlatformUrl = (platform) => {
        const trimmed = draftUrl.trim()
        if (!trimmed) {
            setUrlError(`Enter your ${platform.name} meeting link to set it as default.`)
            return
        }
        const validation = validateMeetingUrl(trimmed)
        if (!validation.isValid) {
            setUrlError(validation.error)
            return
        }
        const next = {
            ...meetingConfig,
            provider: platform.id,
            customUrl: validation.normalizedUrl,
        }
        setMeetingConfig(next)
        saveMeetingConfig(next)
        setEditingPlatformId(null)
        setUrlError('')
        toast.success(`${platform.name} saved as default meeting platform`)
    }

    return (
        <div data-tour="settings-integrations" className="p-4 sm:p-8 space-y-8">
            {/* Header */}
            <div className="flex flex-col gap-3 border-b border-[#e8edf3] pb-5 sm:flex-row sm:items-end sm:justify-between">
                <div>
                    <h2 className="text-lg font-medium text-gray-900">Integrations</h2>
                    <p className="mt-1 max-w-2xl text-sm text-gray-500">
                        Connect Google Calendar, choose your default video meeting platform, and jump to data &amp; automation integrations across WhatsApp Pilot.
                    </p>
                </div>
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#cfe5fb] bg-[#eef7ff] px-3 py-1 text-xs font-medium text-[#0064b7]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#0070d1]" />
                    {isGoogleConnected ? 'Google Calendar connected' : 'Ready to connect'}
                </span>
            </div>

            {/* Section 1: Google Calendar */}
            <section className="space-y-3">
                <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                        Calendar Sync
                    </h3>
                    <Link
                        to="/scheduled-meetings"
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#0070d1] hover:text-[#0064b7]"
                    >
                        Scheduled Meetings
                        <ArrowRight className="h-3 w-3" />
                    </Link>
                </div>

                <div className="rounded-lg border border-[#e8edf3] bg-white p-5">
                    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                        <div className="flex items-start gap-3.5 min-w-0">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#cfe5fb] bg-[#eef7ff] text-[#0070d1]">
                                <CalendarDays className="h-5 w-5" />
                            </div>
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h4 className="text-sm font-semibold text-gray-900">Google Calendar</h4>
                                    {isGoogleConnected ? (
                                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                                            <CheckCircle2 className="h-3 w-3" />
                                            Connected ({calendars.length})
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                                            <span className="h-1.5 w-1.5 rounded-full bg-gray-400" />
                                            Not connected
                                        </span>
                                    )}
                                </div>
                                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-gray-500">
                                    Shared across <strong className="font-medium text-gray-700">AI Agents</strong> (live upcoming session answers) and <strong className="font-medium text-gray-700">Scheduled Meetings</strong> (appointments &amp; availability sync).
                                </p>

                                {isGoogleConnected && (
                                    <div className="mt-3 flex flex-wrap gap-1.5">
                                        {calendars.slice(0, 5).map((cal) => (
                                            <span
                                                key={cal.id}
                                                className="inline-flex items-center gap-1 rounded border border-[#e8edf3] bg-[#f5f7fa] px-2 py-0.5 text-[11px] text-gray-700"
                                            >
                                                <Check className="h-3 w-3 text-emerald-600" />
                                                {cal.name}
                                                {cal.primary ? ' (primary)' : ''}
                                            </span>
                                        ))}
                                        {calendars.length > 5 && (
                                            <span className="px-1 py-0.5 text-[11px] text-gray-400">
                                                +{calendars.length - 5} more
                                            </span>
                                        )}
                                    </div>
                                )}

                                {calendarError && !isGoogleConnected && (
                                    <p className="mt-2 text-xs text-gray-500">
                                        {calendarError}
                                    </p>
                                )}
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={handleConnectGoogle}
                                disabled={connectingGoogle}
                                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0070d1] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0064b7] disabled:opacity-60"
                            >
                                {connectingGoogle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarDays className="h-3.5 w-3.5" />}
                                {isGoogleConnected ? 'Reconnect Google' : 'Connect Google'}
                            </button>
                            <button
                                type="button"
                                onClick={loadCalendars}
                                disabled={loadingCalendars}
                                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#e8edf3] bg-white px-3.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-60"
                            >
                                <RefreshCw className={`h-3.5 w-3.5 text-gray-500 ${loadingCalendars ? 'animate-spin' : ''}`} />
                                Refresh
                            </button>
                            <Link
                                to="/bot-agents"
                                className="inline-flex h-9 items-center gap-1 rounded-full border border-[#e8edf3] bg-white px-3.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50"
                            >
                                Configure in AI Agents
                                <ExternalLink className="h-3 w-3 text-gray-400" />
                            </Link>
                        </div>
                    </div>
                </div>
            </section>

            {/* Section 2: Video Meeting Platforms (Google Meet, Zoom, MS Teams, Jitsi) */}
            <section className="space-y-3 border-t border-[#e8edf3] pt-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Video className="h-4 w-4 text-[#0070d1]" />
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                            Video Meeting Platforms
                        </h3>
                    </div>
                    <span className="text-xs text-gray-500">
                        Default used in Scheduled Meetings
                    </span>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {PLATFORMS.map((platform) => {
                        const isActive = activeProvider === platform.id
                        const isEditing = editingPlatformId === platform.id
                        const savedUrl = isActive && platform.id !== 'jitsi' ? meetingConfig?.customUrl : ''

                        return (
                            <div
                                key={platform.id}
                                className={`rounded-lg border p-4 transition-colors ${
                                    isActive
                                        ? 'border-[#0070d1] bg-[#eef7ff]/40'
                                        : 'border-[#e8edf3] bg-white hover:border-[#cfe5fb]'
                                }`}
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#e8edf3] bg-white">
                                            {platform.logo}
                                        </div>
                                        <div className="min-w-0">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <h4 className="text-sm font-semibold text-gray-900">{platform.name}</h4>
                                                {isActive && (
                                                    <span className="inline-flex items-center gap-1 rounded-full bg-[#eef7ff] px-2 py-0.5 text-[10px] font-semibold text-[#0064b7]">
                                                        <Check className="h-3 w-3" />
                                                        Default
                                                    </span>
                                                )}
                                            </div>
                                            <p className="mt-0.5 truncate text-xs text-gray-500">
                                                {platform.id === 'jitsi'
                                                    ? 'Instant auto-generated room link — no login required.'
                                                    : savedUrl || platform.domain}
                                            </p>
                                        </div>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => handleSelectDefaultPlatform(platform)}
                                        className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                                            isActive && platform.id === 'jitsi'
                                                ? 'border border-[#cfe5fb] bg-white text-[#0064b7]'
                                                : isActive
                                                ? 'border border-[#cfe5fb] bg-white text-[#0064b7] hover:bg-[#eef7ff]'
                                                : 'border border-[#e8edf3] bg-white text-gray-700 hover:border-[#0070d1] hover:text-[#0064b7]'
                                        }`}
                                    >
                                        {isActive
                                            ? platform.id === 'jitsi'
                                                ? 'Active'
                                                : 'Edit link'
                                            : platform.id === 'jitsi'
                                            ? 'Set default'
                                            : 'Connect'}
                                    </button>
                                </div>

                                {isEditing && platform.id !== 'jitsi' && (
                                    <div className="mt-3 border-t border-[#e8edf3] pt-3">
                                        <label className="mb-1 block text-[11px] font-medium text-gray-700">
                                            Your {platform.name} meeting link
                                        </label>
                                        <div className="flex flex-col gap-2 sm:flex-row">
                                            <input
                                                type="url"
                                                autoFocus
                                                value={draftUrl}
                                                onChange={(e) => {
                                                    setDraftUrl(e.target.value)
                                                    setUrlError('')
                                                }}
                                                placeholder={platform.placeholder}
                                                className="flex-1 rounded-lg border border-[#e8edf3] bg-white px-3 py-1.5 text-xs text-gray-900 outline-none focus:border-[#0070d1] focus:ring-2 focus:ring-[#0070d1]/10"
                                            />
                                            <div className="flex gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => handleSavePlatformUrl(platform)}
                                                    className="rounded-lg bg-[#0070d1] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0064b7]"
                                                >
                                                    Save
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setEditingPlatformId(null)
                                                        setUrlError('')
                                                    }}
                                                    className="rounded-lg border border-[#e8edf3] bg-white px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
                                                >
                                                    Cancel
                                                </button>
                                            </div>
                                        </div>
                                        {urlError && (
                                            <p className="mt-1.5 text-[11px] text-rose-600">{urlError}</p>
                                        )}
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </div>
            </section>

            {/* Section 3: Other Built-in WhatsApp Pilot Integrations */}
            <section className="space-y-3 border-t border-[#e8edf3] pt-6">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Channels, Data &amp; Automation
                </h3>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {[
                        {
                            icon: Smartphone,
                            title: 'WhatsApp Business',
                            status: 'Available',
                            desc: 'Meta Cloud API & QR device connections for messaging.',
                            to: '/whatsapp-connect',
                            cta: 'Manage accounts',
                        },
                        {
                            icon: FileSpreadsheet,
                            title: 'Google Sheets',
                            status: 'In Flows',
                            desc: 'Append leads, read rows & sync replies inside Flow Builder.',
                            to: '/flow-builder',
                            cta: 'Open Flow Builder',
                        },
                        {
                            icon: Code2,
                            title: 'HTTP API & Webhooks',
                            status: 'Active',
                            desc: 'Connect CRMs, ERPs, Zapier, Make or n8n via REST API v1.',
                            to: '/developer-api',
                            cta: 'Open Developer API',
                        },
                    ].map((item) => {
                        const ItemIcon = item.icon
                        return (
                            <div
                                key={item.title}
                                className="flex flex-col justify-between rounded-lg border border-[#e8edf3] bg-white p-4"
                            >
                                <div>
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#eef7ff] text-[#0070d1]">
                                            <ItemIcon className="h-4 w-4" />
                                        </div>
                                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                                            {item.status}
                                        </span>
                                    </div>
                                    <h4 className="mt-3 text-sm font-semibold text-gray-900">{item.title}</h4>
                                    <p className="mt-1 text-xs leading-relaxed text-gray-500">{item.desc}</p>
                                </div>

                                <Link
                                    to={item.to}
                                    className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#0070d1] hover:text-[#0064b7]"
                                >
                                    {item.cta}
                                    <ArrowRight className="h-3.5 w-3.5" />
                                </Link>
                            </div>
                        )
                    })}
                </div>
            </section>

            {/* Section 4: Upcoming E-commerce Integrations (Honest status) */}
            <section className="space-y-3 border-t border-[#e8edf3] pt-6">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                    E-commerce (Coming Soon)
                </h3>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {[
                        {
                            letter: 'S',
                            tint: 'bg-[#95BF47]/15 text-[#4d6b18]',
                            title: 'Shopify',
                            desc: 'Order confirmations, shipping updates, and abandoned cart recovery.',
                        },
                        {
                            letter: 'W',
                            tint: 'bg-[#96588a]/15 text-[#6b3c62]',
                            title: 'WooCommerce',
                            desc: 'WordPress store sync for order alerts and COD confirmations.',
                        },
                    ].map((store) => (
                        <div
                            key={store.title}
                            className="flex items-start justify-between gap-3 rounded-lg border border-[#e8edf3] bg-[#f5f7fa]/60 p-4"
                        >
                            <div className="flex items-start gap-3">
                                <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ${store.tint}`}>
                                    {store.letter}
                                </div>
                                <div>
                                    <h4 className="text-sm font-medium text-gray-800">{store.title}</h4>
                                    <p className="mt-0.5 text-xs text-gray-500">{store.desc}</p>
                                </div>
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#e8edf3] bg-white px-2.5 py-0.5 text-[10px] font-medium text-gray-500">
                                <ShoppingBag className="h-3 w-3" />
                                Coming soon
                            </span>
                        </div>
                    ))}
                </div>
            </section>
        </div>
    )
}
