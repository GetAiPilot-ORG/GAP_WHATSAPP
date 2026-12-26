import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from "@headlessui/react";
import { TemplateQuickReplyCoverage } from "../components/flow-builder/QuickReplyTriggers";
import InfoHelp from '../components/InfoHelp'
import React, { useState, useEffect, useRef, useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Send, Users, FileText, Calendar, Check, ArrowRight, LayoutGrid, Loader2, RotateCw, Clock, Trash2, ChevronDown, ChevronUp, Upload, Link as LinkIcon, Info, Wallet, Pause, Play, Phone, MessageSquare, ShieldCheck, Search, X, Megaphone, Folder } from 'lucide-react'
import { format } from 'date-fns'
import { useAuth } from '../context/AuthContext'
import { useDialog } from '../context/DialogContext'
import { useWhatsAppAccounts } from '../context/WhatsAppAccountContext'
import { formatINRFromPaise } from '../config/whatsappPricing'
import { getMessagingTierLabel } from '../utils/messagingLimits'
import { getTemplateCategoryColor } from '../utils/templateCategoryColors'
import DateTimePicker from '../components/DateTimePicker'
import Modal from '../components/Modal'
import { BACKEND_URL as API_URL } from '../config/api'

const STEPS = [
    { id: 1, name: 'Setup', icon: LayoutGrid },
    { id: 2, name: 'Audience', icon: Users },
    { id: 3, name: 'Message', icon: FileText },
    { id: 4, name: 'Review', icon: Check },
]

function CampaignDeliveryCounts({ campaign, summary }) {
    const status = String(campaign.status || '').toLowerCase();
    const isInProgress = ['processing', 'queued', 'paused', 'sending'].includes(status);

    const total = Number(
        summary?.total ??
        campaign.total_contacts ??
        campaign.results?.length ??
        0
    );

    const sentRaw = Number(
        campaign.sent_count ??
        campaign.accepted_count ??
        campaign.results?.length ??
        0
    );
    const delivered = Number(summary?.delivered ?? campaign.delivered_count ?? 0);
    const failed = Number(summary?.failed ?? campaign.failed_count ?? 0);
    const cancelled = Number(campaign.cancelled_count ?? 0);
    const read = Number(campaign.read_count ?? 0);
    const unconfirmed = Number(summary?.unconfirmed ?? 0);

    // Best processed estimate across both v1 & v2 campaigns
    const processed = summary
        ? Math.max(sentRaw, delivered + failed + unconfirmed)
        : Math.max(sentRaw, delivered + failed + cancelled);
    const remaining = Math.max(0, total - processed);
    const percent = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;

    if (isInProgress) {
        return (
            <div className="min-w-[165px] space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                    <span className="font-semibold text-gray-900">
                        {processed.toLocaleString()}
                        {total > 0 ? (
                            <span className="font-normal text-gray-500"> / {total.toLocaleString()} sent</span>
                        ) : (
                            <span className="font-normal text-gray-500"> sent</span>
                        )}
                    </span>
                    {total > 0 && (
                        <span className="text-[11px] font-medium text-[#0070d1]">{percent}%</span>
                    )}
                </div>

                {total > 0 && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
                        <div
                            className="h-full rounded-full bg-[#0070d1] transition-all duration-500"
                            style={{ width: `${Math.max(percent, processed > 0 ? 3 : 0)}%` }}
                        />
                    </div>
                )}

                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums">
                    {total > 0 && (
                        <span className="font-medium text-amber-700">
                            {remaining.toLocaleString()} left
                        </span>
                    )}
                    {delivered > 0 && (
                        <span className="text-emerald-700">
                            {delivered.toLocaleString()} delivered
                        </span>
                    )}
                    {failed > 0 && (
                        <span className="text-rose-700">
                            {failed.toLocaleString()} failed
                        </span>
                    )}
                </div>
            </div>
        );
    }

    if (campaign.schema_version < 2 && !summary && delivered === 0 && failed === 0 && sentRaw === 0) {
        return <span className="text-xs tabular-nums text-slate-600">{total.toLocaleString()} recipients</span>;
    }

    const counts = summary ? [
        [delivered, 'delivered', 'text-emerald-800'],
        [failed, 'failed', 'text-rose-700'],
        ...(unconfirmed > 0 ? [[unconfirmed, 'unconfirmed', 'text-slate-600']] : []),
    ] : [
        ...(sentRaw > 0 && delivered === 0 && failed === 0 ? [[sentRaw, 'sent', 'text-slate-600']] : []),
        ...(delivered > 0 ? [[delivered, 'delivered', 'text-emerald-800']] : []),
        ...(read > 0 ? [[read, 'read', 'text-emerald-800']] : []),
        ...(failed > 0 ? [[failed, 'failed', 'text-rose-700']] : []),
    ];

    if (counts.length === 0) {
        return <span className="text-xs tabular-nums text-slate-600">{total.toLocaleString()} recipients</span>;
    }

    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
            {counts.map(([value, label, color]) => (
                <span key={label} className={`whitespace-nowrap ${color}`}><strong>{value.toLocaleString()}</strong> {label}</span>
            ))}
        </div>
    );
}

function RecipientReportPagination({ report, onPage }) {
    const pagination = report?.pagination;
    if (!pagination?.total) return null;
    const { page, page_size: pageSize, total } = pagination;
    const first = (page - 1) * pageSize + 1;
    const last = Math.min(page * pageSize, total);

    return (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 text-xs text-slate-600">
            <span aria-live="polite" className="tabular-nums">Showing {first}–{last} of {total.toLocaleString()} recipients</span>
            {total > pageSize && (
                <div className="flex gap-2">
                    <button type="button" disabled={report.loading || page <= 1} onClick={() => onPage(page - 1)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40">Previous</button>
                    <button type="button" disabled={report.loading || last >= total} onClick={() => onPage(page + 1)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40">Next</button>
                </div>
            )}
        </div>
    );
}

function RecipientSpending({ recipient }) {
    const { billing_status: status, settled_paise: settled, refunded_paise: refunded, reserved_paise: reserved } = recipient;
    const net = Math.max(0, Number(settled || 0) - Number(refunded || 0));
    let label = 'Spending unavailable';

    if (status === 'refunded' && Number(refunded) > 0) label = `${formatINRFromPaise(refunded)} refunded`;
    else if (status === 'charged' || status === 'settled') label = `${formatINRFromPaise(net)} charged`;
    else if (status === 'reserved') label = `${formatINRFromPaise(reserved)} reserved`;
    else if (status === 'free' || status === 'released') label = 'No charge';
    else if (status === 'pending' || status === 'estimated') label = 'Billing pending';

    return <span className="whitespace-nowrap text-xs font-medium tabular-nums text-slate-700">{label}</span>;
}

function CampaignRecipientReport({ report, onPage, onFilter }) {
    const summary = report?.summary;

    return (
        <section aria-label="Delivery report" aria-busy={Boolean(report?.loading)} className="grid w-full gap-4 xl:grid-cols-[minmax(0,900px)_minmax(188px,220px)]">
            <aside className="rounded-xl border border-slate-200 bg-white p-3.5 xl:col-start-2 xl:row-start-1 xl:self-start">
                <h4 className="text-sm font-semibold text-slate-900">Campaign breakdown</h4>
                {summary ? (
                    <>
                        <p className="mt-3 flex justify-between gap-2 px-2 text-xs text-emerald-800">
                            <span>Delivered</span><strong className="tabular-nums">{summary.delivered.toLocaleString()}</strong>
                        </p>
                        <div className="mt-1 space-y-0.5">
                            {[
                                ['failed', 'Failed', summary.failed],
                                ['unconfirmed', 'Unconfirmed', summary.unconfirmed],
                            ].map(([filter, label, count]) => (
                                <button key={filter} type="button" disabled={report.loading} aria-pressed={report.filter === filter}
                                    onClick={() => onFilter(report.filter === filter ? 'all' : filter)}
                                    className={`flex w-full justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs focus-visible:outline-2 focus-visible:outline-blue-600 ${report.filter === filter ? 'bg-blue-50 font-medium text-blue-800' : 'text-slate-700 hover:bg-slate-50'}`}>
                                    <span>{label}</span><strong className="tabular-nums">{count.toLocaleString()}</strong>
                                </button>
                            ))}
                        </div>
                        <dl className="mt-3 space-y-1.5 border-t border-slate-200 px-2 pt-3 text-xs text-slate-600">
                            <div className="flex justify-between gap-2"><dt>Net charged</dt><dd className="font-semibold tabular-nums text-slate-900">{formatINRFromPaise(summary.charged_paise)}</dd></div>
                            <div className="flex justify-between gap-2"><dt>Refunded</dt><dd className="font-semibold tabular-nums text-slate-900">{formatINRFromPaise(summary.refunded_paise)}</dd></div>
                        </dl>
                    </>
                ) : <p className="mt-2 text-xs text-slate-600">{report?.loading ? 'Loading totals…' : 'Totals unavailable'}</p>}
            </aside>
            <div className="min-w-0 xl:col-start-1 xl:row-start-1">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-900">Delivery report</h4>
                    {report?.filter && report.filter !== 'all' && (
                        <button type="button" disabled={report.loading} onClick={() => onFilter('all')} className="text-xs font-semibold text-blue-700 disabled:opacity-50">Show all recipients</button>
                    )}
                </div>
            {report?.error ? (
                <p role="alert" className="rounded-xl bg-white px-4 py-3 text-sm text-rose-700">{report.error}</p>
            ) : report?.recipients?.length ? (
                <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,23rem),1fr))] gap-x-3 gap-y-2">
                    {report.recipients.map(row => {
                        const confirmed = ['delivered', 'read'].includes(row.status);
                        const failed = row.status === 'failed';
                        const status = ['sent', 'accepted'].includes(row.status) ? 'Unconfirmed' : row.status || 'Unknown';

                        return (
                            <li key={row.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-xl bg-white px-3.5 py-2.5 ring-1 ring-inset ring-slate-200/80">
                                <div className="min-w-0">
                                    <p className="break-words text-sm font-medium leading-5 text-slate-900">{row.contact_name || 'Unknown recipient'}</p>
                                    {row.normalized_phone && <p className="text-xs leading-5 tabular-nums text-slate-600">{row.normalized_phone}</p>}
                                </div>
                                <div className="text-right leading-5">
                                    <p className={`text-xs font-semibold capitalize ${confirmed ? 'text-emerald-800' : failed ? 'text-rose-700' : 'text-slate-600'}`}>{status}</p>
                                    <RecipientSpending recipient={row} />
                                </div>
                                {failed && row.error_message && (
                                    <p className="col-span-full break-words border-t border-slate-100 pt-1 text-xs leading-5 text-slate-600">{row.error_message.split(' | ')[0]}</p>
                                )}
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <p role="status" className="flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-sm text-slate-600">
                    {report?.loading && <Loader2 className="size-4 animate-spin" />}
                    {report?.loading ? 'Loading recipients…' : report?.filter && report.filter !== 'all' ? 'No recipients match this filter.' : 'No recipient records.'}
                </p>
            )}
            <RecipientReportPagination report={report} onPage={onPage} />
            </div>
        </section>
    );
}

function parseVars(components) {
    const body = components?.find(c => c.type === 'BODY')?.text || ''
    const vars = []
    const seen = new Set()
    for (const match of body.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) {
        const key = String(match[1] || '').trim()
        if (!key || seen.has(key)) continue
        seen.add(key)
        vars.push({
            key,
            token: `{{${key}}}`,
            label: /^\d+$/.test(key) ? `Variable {{${key}}}` : key.replace(/[_-]/g, ' ')
        })
    }
    return vars
}



function cleanTemplateMapping(mapping = {}) {
    return Object.fromEntries(
        Object.entries(mapping).filter(([key]) => (
            !key.startsWith('_header_') &&
            !key.startsWith('header_media_') &&
            !key.startsWith('_button_url_') &&
            !key.startsWith('button_url_') &&
            !key.startsWith('_template_')
        ))
    )
}

function parseDynamicUrlButtons(components) {
    const buttons = components?.find(c => c.type === 'BUTTONS')?.buttons || []
    return buttons
        .map((button, index) => ({
            index,
            text: button.text || `Button ${index + 1}`,
            url: button.url || ''
        }))
        .filter(button => String(button.url).includes('{{'))
}

function normalizeDynamicUrlButtonValue(button, value) {
    let cleanValue = String(value || '').trim()
    const templateUrl = String(button?.url || '')
    const placeholderIndex = templateUrl.indexOf('{{')
    const staticPrefix = placeholderIndex >= 0 ? templateUrl.slice(0, placeholderIndex) : ''

    if (staticPrefix && cleanValue.startsWith(staticPrefix)) {
        cleanValue = cleanValue.slice(staticPrefix.length)
    }

    if (staticPrefix.endsWith('/') && cleanValue.startsWith('/')) {
        cleanValue = cleanValue.slice(1)
    }

    return cleanValue
}

function validateDynamicUrlButtonValue(button, value) {
    const rawValue = String(value || '').trim()
    if (rawValue.startsWith('field:')) {
        return {
            ok: true,
            value: rawValue,
            message: ''
        }
    }
    const templateUrl = String(button?.url || '')
    const placeholderIndex = templateUrl.indexOf('{{')
    const staticPrefix = placeholderIndex >= 0 ? templateUrl.slice(0, placeholderIndex) : ''
    const normalizedValue = normalizeDynamicUrlButtonValue(button, rawValue)
    const isAbsoluteUrl = /^https?:\/\//i.test(rawValue)

    if (staticPrefix && isAbsoluteUrl && !rawValue.startsWith(staticPrefix)) {
        return {
            ok: false,
            value: normalizedValue,
            message: `Button "${button.text}" is approved for ${staticPrefix}... Enter only the placeholder part for that approved URL, or select a contact field.`
        }
    }

    if (staticPrefix && /^https?:\/\//i.test(normalizedValue)) {
        return {
            ok: false,
            value: normalizedValue,
            message: `Button "${button.text}" needs only the URL placeholder value, not a full URL.`
        }
    }

    return {
        ok: !!normalizedValue,
        value: normalizedValue,
        message: `Button "${button.text}" needs a dynamic value or contact field.`
    }
}

export default function Broadcast({ defaultTab = 'new' }) {
    const { session, apiCall } = useAuth()
    const { alertDialog, confirmDialog } = useDialog()
    const token = session?.access_token
    const location = useLocation()
    const navigate = useNavigate()

    const getPreviewText = () => {
        if (!selectedTemplate) return '';
        const bodyComponent = selectedTemplate.components?.find(c => c.type === 'BODY');
        let text = bodyComponent?.text || '';

        variables.forEach(v => {
            const source = campaign.variable_mapping[v.key];
            let replacement = v.token;
            if (source === 'name') {
                replacement = '[Contact Name]';
            } else if (source === 'phone') {
                replacement = '[Contact Phone]';
            } else if (source === 'email') {
                replacement = '[Contact Email]';
            } else if (source?.startsWith('field:')) {
                replacement = `[${source.slice(6)}]`;
            } else if (source === 'custom') {
                replacement = customTexts[v.key] || v.token;
            }
            text = text.split(v.token).join(replacement);
        });
        return text;
    };

    const formatWhatsAppText = (text) => {
        if (!text) return '';
        let escaped = text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

        escaped = escaped.replace(/\*(.*?)\*/g, '<strong>$1</strong>');
        escaped = escaped.replace(/_(.*?)_/g, '<em>$1</em>');
        escaped = escaped.replace(/~(.*?)~/g, '<del>$1</del>');
        escaped = escaped.replace(/`(.*?)`/g, '<code class="bg-gray-100 px-1 rounded font-mono text-xs">$1</code>');
        escaped = escaped.replace(/\n/g, '<br />');

        return <span dangerouslySetInnerHTML={{ __html: escaped }} />;
    };


    const [activeTab, setActiveTab] = useState(defaultTab) // 'new' | 'history'

    useEffect(() => {
        setActiveTab(defaultTab)
    }, [defaultTab])
    const [campaignsList, setCampaignsList] = useState([])
    const [historySearch, setHistorySearch] = useState('')
    const [historyStatus, setHistoryStatus] = useState('all')
    const [isLoadingHistory, setIsLoadingHistory] = useState(false)
    const [historyLoadState, setHistoryLoadState] = useState('idle')
    const [expandedCampaignId, setExpandedCampaignId] = useState(null)
    const [recipientReports, setRecipientReports] = useState({})
    const launchIdempotencyKey = useRef(crypto.randomUUID())

    const [currentStep, setCurrentStep] = useState(1)
    const [campaign, setCampaign] = useState({
        name: '',
        wa_account_id: '',
        scheduled_at: '',
        audience_type: 'saved',
        audience_tag: '',
        template_name: '',
        template_language: 'en_US',
        variable_mapping: {}
    })
    const [customTexts, setCustomTexts] = useState({})
    const [csvData, setCsvData] = useState(null)
    const [csvFileName, setCsvFileName] = useState('')

    const { accounts: waAccounts, isLoading: isAccountsLoading } = useWhatsAppAccounts()
    const [messagingLimits, setMessagingLimits] = useState(null)
    const [messagingLimitsState, setMessagingLimitsState] = useState('idle')
    const [tags, setTags] = useState([])
    const [contacts, setContacts] = useState([])
    const [templates, setTemplates] = useState([])

    const [isLoading, setIsLoading] = useState({ tags: true, templates: true, contacts: false })
    const [isSending, setIsSending] = useState(false)
    const [sendResult, setSendResult] = useState(null)
    const [billingEstimate, setBillingEstimate] = useState(null)
    const [isEstimating, setIsEstimating] = useState(false)
    const [estimateError, setEstimateError] = useState('')
    const [broadcastAgainCamp, setBroadcastAgainCamp] = useState(null)
    const visibleCampaigns = campaignsList.filter(item => {
        const matchesSearch = !historySearch.trim() ||
            String(item.name || '').toLowerCase().includes(historySearch.trim().toLowerCase()) ||
            String(item.template_name || '').toLowerCase().includes(historySearch.trim().toLowerCase())
        return matchesSearch && (historyStatus === 'all' || item.status === historyStatus)
    })

    const templateUsageCounts = useMemo(() => {
        const counts = {};
        campaignsList.forEach(c => {
            if (c.template_name) {
                counts[c.template_name] = (counts[c.template_name] || 0) + 1;
            }
        });
        return counts;
    }, [campaignsList]);

    const selectedTemplate = templates.find(t => t.name === campaign.template_name && t.language === campaign.template_language)
        || templates.find(t => t.name === campaign.template_name)
    const selectedWaAccount = waAccounts.find(account => account.id === campaign.wa_account_id)
    const variables = selectedTemplate ? parseVars(selectedTemplate.components) : []
    const isVariableMapped = variable => {
        const source = campaign.variable_mapping[variable.key]
        return source && (source !== 'custom' || String(customTexts[variable.key] || '').trim())
    }
    const mappedVariableCount = variables.filter(isVariableMapped).length
    const dynamicUrlButtons = selectedTemplate ? parseDynamicUrlButtons(selectedTemplate.components) : []
    const selectedHeader = selectedTemplate?.components?.find(c => c.type === 'HEADER')
    const selectedHeaderFormat = String(selectedHeader?.format || '').toUpperCase()
    const needsHeaderMedia = ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(selectedHeaderFormat)
    const [headerMediaUrl, setHeaderMediaUrl] = useState('')
    const [isHeaderUploading, setIsHeaderUploading] = useState(false)
    const [wabaProfile, setWabaProfile] = useState(null)

    useEffect(() => {
        if (!campaign.wa_account_id || !token) {
            setWabaProfile(null)
            return
        }
        let active = true
        apiCall(`${API_URL}/api/whatsapp/accounts/${campaign.wa_account_id}/business-profile`)
            .then(res => res.json())
            .then(data => {
                if (active && data?.profile) {
                    setWabaProfile(data.profile)
                }
            })
            .catch(err => {
                console.error("Error fetching WABA business profile:", err)
            })
        return () => { active = false }
    }, [campaign.wa_account_id, token])

    // Auto-select first template when entering Step 3
    useEffect(() => {
        if (currentStep === 3 && !campaign.template_name && templates.length > 0) {
            const approved = templates.filter(t => t.status === 'APPROVED')
            if (approved.length > 0) {
                const first = approved[0]
                setHeaderMediaUrl('')
                setCustomTexts({})
                setCampaign(prev => ({
                    ...prev,
                    template_name: first.name,
                    template_language: first.language,
                    variable_mapping: {}
                }))
            }
        }
    }, [currentStep, templates, campaign.template_name])

    // Popup custom selection states
    const [isContactsPopupOpen, setIsContactsPopupOpen] = useState(false)
    const [selectedContactKeys, setSelectedContactKeys] = useState(null)
    const [tempSelectedKeys, setTempSelectedKeys] = useState(new Set())
    const [popupSearch, setPopupSearch] = useState('')
    const [popupFilter, setPopupFilter] = useState('all') // 'all' | 'sent' | 'unsent'
    const [templateCategoryFilter, setTemplateCategoryFilter] = useState('ALL')
    const [activeCustomCategory, setActiveCustomCategory] = useState('ALL')
    const [templateSearchQuery, setTemplateSearchQuery] = useState('')
    const [isTemplatePickerOpen, setIsTemplatePickerOpen] = useState(true)

    useEffect(() => {
        setSelectedContactKeys(null);
    }, [campaign.audience_type, campaign.audience_tag, csvData]);

    const getContactKey = (contact) => {
        const raw = String(contact.phone || contact.wa_id || '').trim();
        if (raw.includes('@') && !/@(?:s\.whatsapp\.net|c\.us)$/i.test(raw)) return null;
        const digits = raw.split('@')[0].replace(/:\d+$/, '').replace(/\D+/g, '');
        if (digits.length === 10) return `91${digits}`;
        return digits.length >= 8 && digits.length <= 15 ? digits : null;
    };

    const tierLabel = messagingLimits?.accountId === campaign.wa_account_id
        ? getMessagingTierLabel(messagingLimits?.messaging_limit_tier)
        : null;
    const audienceLimit = tierLabel && tierLabel !== 'Unlimited' ? Number(tierLabel.replaceAll(',', '')) : Infinity;

    const audienceContacts = campaign.audience_type === 'CSV_UPLOAD'
        ? (csvData || [])
        : campaign.audience_type === 'tag' && campaign.audience_tag
            ? contacts.filter(c => Array.isArray(c.tags) && c.tags.includes(campaign.audience_tag))
            : campaign.audience_type === 'saved'
                ? contacts.filter(c => c.saved_at != null)
                : contacts;

    const uniqueContacts = new Map();
    for (const contact of audienceContacts) {
        const key = getContactKey(contact);
        if (key && !uniqueContacts.has(key)) uniqueContacts.set(key, contact);
    }
    const baseAudienceContacts = Array.from(uniqueContacts.values());

    const filteredContacts = selectedContactKeys
        ? baseAudienceContacts.filter(c => selectedContactKeys.has(getContactKey(c)))
        : baseAudienceContacts;

    const audienceOverLimit = filteredContacts.length > audienceLimit;
    const audienceLimitMessage = `Choose up to ${audienceLimit.toLocaleString()} unique recipients for this broadcast.`;

    const visibleFilteredContacts = baseAudienceContacts.filter(c => {
        // Search filter
        const query = popupSearch.trim().toLowerCase();
        const matchesSearch = !query || 
            String(c.custom_name || c.name || '').toLowerCase().includes(query) ||
            String(c.phone || c.wa_id || '').includes(query);
        
        // Tab/sent filter
        let matchesTab = true;
        if (popupFilter === 'sent') {
            matchesTab = Number(c.broadcast_count || 0) > 0;
        } else if (popupFilter === 'unsent') {
            matchesTab = !c.broadcast_count || Number(c.broadcast_count) === 0;
        }
        
        return matchesSearch && matchesTab;
    });
    const visibleSelectionComplete = visibleFilteredContacts.length > 0 && (
        visibleFilteredContacts.every(contact => tempSelectedKeys.has(getContactKey(contact)))
        || (tempSelectedKeys.size >= audienceLimit && visibleFilteredContacts.some(contact => tempSelectedKeys.has(getContactKey(contact))))
    );


    const availableCustomFields = useMemo(() => {
        const pool = [...(contacts || []), ...(filteredContacts || []), ...(csvData || [])];
        const keys = new Set(['magiclink', 'Magic_Link']);
        pool.forEach(c => {
            if (c?.custom_fields && typeof c.custom_fields === 'object') {
                Object.keys(c.custom_fields).forEach(k => {
                    if (k && !['profile_photo_url', 'profile_photo_checked_at'].includes(k)) {
                        keys.add(k);
                    }
                });
            }
        });
        return [...keys].sort((a, b) => a.localeCompare(b));
    }, [contacts, filteredContacts, csvData]);

    const { data: templateCategoriesData = { categories: [], migration_pending: false } } = useQuery({
        queryKey: ['whatsapp-template-categories'],
        queryFn: async () => {
            const res = await apiCall(`${API_URL}/api/whatsapp/template-categories`);
            const json = await res.json().catch(() => ({}));
            if (!res.ok) return { categories: [], migration_pending: false };
            return {
                categories: Array.isArray(json.categories) ? json.categories : [],
                migration_pending: Boolean(json.migration_pending),
            };
        },
        enabled: Boolean(token),
    });
    const templateCategories = Array.isArray(templateCategoriesData)
        ? templateCategoriesData
        : (Array.isArray(templateCategoriesData?.categories) ? templateCategoriesData.categories : []);

    const approvedTemplates = useMemo(
        () => templates.filter(t => t.status === 'APPROVED'),
        [templates]
    );

    const customCategoryCounts = useMemo(() => {
        const counts = { ALL: approvedTemplates.length, UNCATEGORIZED: 0 };
        approvedTemplates.forEach((t) => {
            if (!t.custom_category_id) {
                counts.UNCATEGORIZED += 1;
            } else {
                const cid = String(t.custom_category_id);
                counts[cid] = (counts[cid] || 0) + 1;
            }
        });
        return counts;
    }, [approvedTemplates]);

    const selectedTemplateCategory = selectedTemplate?.category || campaign.variable_mapping?._template_category || 'MARKETING'

    const filteredApprovedTemplates = useMemo(() => {
        return approvedTemplates.filter(t => {
            // Meta category filter
            if (templateCategoryFilter !== 'ALL') {
                if (!t.category || t.category.toUpperCase() !== templateCategoryFilter) {
                    return false;
                }
            }

            // Custom category filter
            if (activeCustomCategory === 'UNCATEGORIZED') {
                if (t.custom_category_id) return false;
            } else if (activeCustomCategory !== 'ALL') {
                if (String(t.custom_category_id || '') !== activeCustomCategory) return false;
            }

            // Search filter
            if (templateSearchQuery.trim()) {
                const query = templateSearchQuery.toLowerCase();
                const bodyText = t.components?.find(c => c.type === 'BODY')?.text || '';
                const nameMatches = String(t.name || '').toLowerCase().includes(query);
                const bodyMatches = bodyText.toLowerCase().includes(query);
                const categoryMatches = String(t.custom_category_name || '').toLowerCase().includes(query);
                return nameMatches || bodyMatches || categoryMatches;
            }

            return true;
        });
    }, [approvedTemplates, templateCategoryFilter, activeCustomCategory, templateSearchQuery]);

    useEffect(() => {
        if (!token) return;

        const validAccounts = (waAccounts || []).filter(acc => acc.whatsapp_business_account_id || acc.phone_number_id);
        if (validAccounts.length > 0) {
            setCampaign(prev => {
                if (!prev.wa_account_id) {
                    return { ...prev, wa_account_id: validAccounts[0].id };
                }
                return prev;
            });
        }

        apiCall(`${API_URL}/api/broadcasts/tags`)
            .then(res => res.json())
            .then(data => { setTags(data?.tags || []); setIsLoading(p => ({ ...p, tags: false })) })
            .catch(() => setIsLoading(p => ({ ...p, tags: false })));

        apiCall(`${API_URL}/api/whatsapp/templates`)
            .then(res => res.json())
            .then(data => { setTemplates(Array.isArray(data) ? data : []); setIsLoading(p => ({ ...p, templates: false })) })
            .catch(() => setIsLoading(p => ({ ...p, templates: false })));

        setIsLoading(p => ({ ...p, contacts: true }));
        apiCall(`${API_URL}/api/contacts?include_unsaved=true`)
            .then(res => res.json())
            .then(data => {
                const individuals = (data?.contacts || data || []).filter(c => c.contact_type === 'individual');
                setContacts(individuals);
                setIsLoading(p => ({ ...p, contacts: false }));
            })
            .catch(() => setIsLoading(p => ({ ...p, contacts: false })));
    }, [token]);

    useEffect(() => {
        if (!campaign.wa_account_id || activeTab === 'history') {
            setMessagingLimits(null)
            setMessagingLimitsState('idle')
            return
        }

        let cancelled = false
        let refreshTimer
        setMessagingLimits(null)
        setMessagingLimitsState('loading')

        const refresh = async () => {
            try {
                const response = await apiCall(`${API_URL}/api/whatsapp/accounts/${campaign.wa_account_id}/messaging-limits`)
                if (!response.ok) throw new Error('Could not load messaging limits')
                const data = await response.json()
                if (!cancelled) {
                    setMessagingLimits({ ...data, accountId: campaign.wa_account_id })
                    setMessagingLimitsState('success')
                }
            } catch {
                if (!cancelled) {
                    setMessagingLimits(null)
                    setMessagingLimitsState('error')
                }
            } finally {
                if (!cancelled) refreshTimer = window.setTimeout(refresh, 60_000)
            }
        }

        refresh()
        return () => {
            cancelled = true
            window.clearTimeout(refreshTimer)
        }
    }, [activeTab, campaign.wa_account_id])

    const fetchCampaignHistory = (silent = false) => {
        const isSilent = typeof silent === 'boolean' ? silent : false;
        if (!isSilent) {
            setIsLoadingHistory(true);
            setHistoryLoadState('loading');
        }
        apiCall(`${API_URL}/api/broadcasts/campaigns`)
            .then(async res => {
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data?.error || `Could not load campaigns (${res.status})`);
                return data;
            })
            .then(data => {
                setCampaignsList(data.campaigns || []);
                setHistoryLoadState('success');
            })
            .catch(error => {
                console.error(error);
                if (!isSilent) setHistoryLoadState('error');
            })
            .finally(() => {
                if (!isSilent) setIsLoadingHistory(false);
            });
    }

    useEffect(() => {
        let interval;
        if (activeTab === 'history' && token) {
            fetchCampaignHistory(false);
            // Auto-refresh history every 5 seconds to show real-time status updates (Processing -> Completed)
            interval = setInterval(() => {
                fetchCampaignHistory(true);
            }, 5000);
        }
        return () => {
            if (interval) clearInterval(interval);
        }
    }, [activeTab, token]);

    useEffect(() => {
        const params = new URLSearchParams(location.search);
        const campaignId = params.get('campaignId') || location.state?.expandCampaignId;
        if (campaignId && campaignsList.length > 0) {
            const found = campaignsList.find(c => c.id === campaignId);
            if (found) {
                setActiveTab('history');
                setExpandedCampaignId(campaignId);
                if (found.schema_version >= 2) {
                    fetchRecipientReport(campaignId, 1);
                }
                // Clear state or URL search parameters so it doesn't expand on every reload
                window.history.replaceState(null, '', location.pathname);
            }
        }
    }, [location.search, location.state, campaignsList]);

    useEffect(() => {
        if (currentStep !== 4 || !token || !campaign.template_name) return;
        let cancelled = false;

        const fetchEstimate = async () => {
            setIsEstimating(true);
            setEstimateError('');
            try {
                const res = await apiCall(`${API_URL}/api/broadcasts/estimate`, {
                    method: 'POST',
                    body: JSON.stringify({
                        audience_tag: selectedContactKeys ? null : (campaign.audience_type === 'CSV_UPLOAD' || campaign.audience_type === 'all' || campaign.audience_type === 'saved' ? null : campaign.audience_tag),
                        audience_type: selectedContactKeys ? 'CSV_UPLOAD' : (campaign.audience_type === 'CSV_UPLOAD' ? null : (campaign.audience_type === 'all' || campaign.audience_type === 'saved' ? campaign.audience_type : 'tag')),
                        csv_data: selectedContactKeys ? filteredContacts : (campaign.audience_type === 'CSV_UPLOAD' ? csvData : null),
                        template_category: selectedTemplateCategory,
                    })
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to estimate broadcast cost');
                if (!cancelled) setBillingEstimate(data);
            } catch (err) {
                if (!cancelled) {
                    setBillingEstimate(null);
                    setEstimateError(err.message || 'Failed to estimate broadcast cost');
                }
            } finally {
                if (!cancelled) setIsEstimating(false);
            }
        };

        fetchEstimate();
        return () => { cancelled = true; };
    }, [currentStep, token, campaign.audience_type, campaign.audience_tag, campaign.template_name, selectedTemplateCategory, csvData, selectedContactKeys]);

    const cancelCampaign = async (id) => {
        const confirmed = await confirmDialog('Are you sure you want to stop this campaign? It will be permanently cancelled.', {
            title: 'Stop & Cancel Campaign',
            tone: 'danger',
            confirmLabel: 'Stop Campaign',
        });
        if (!confirmed) return;
        try {
            const res = await apiCall(`${API_URL}/api/broadcasts/campaigns/${id}/cancel`, {
                method: 'POST'
            });
            if (res.ok) {
                fetchCampaignHistory();
            } else {
                const data = await res.json();
                alertDialog(data.error || 'Failed to cancel campaign', { title: 'Cancellation failed', tone: 'danger' });
            }
        } catch (e) {
            alertDialog('Error: ' + e.message, { title: 'Cancellation failed', tone: 'danger' });
        }
    }

    const updateCampaignState = async (id, action) => {
        try {
            const res = await apiCall(`${API_URL}/api/broadcasts/campaigns/${id}/${action}`, { method: 'POST' })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(data.error || `Failed to ${action} campaign`)
            fetchCampaignHistory(true)
        } catch (error) {
            alertDialog(error.message, { title: 'Campaign update failed', tone: 'danger' })
        }
    }

    const fetchRecipientReport = async (campaignId, page = 1, filter = recipientReports[campaignId]?.filter || 'all') => {
        setRecipientReports(previous => ({
            ...previous,
            [campaignId]: { ...(previous[campaignId] || {}), loading: true }
        }))
        try {
            const res = await apiCall(`${API_URL}/api/broadcasts/campaigns/${campaignId}/recipients?page=${page}&page_size=8&delivery_filter=${encodeURIComponent(filter)}`)
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(data.error || 'Could not load delivery report')
            setRecipientReports(previous => ({
                ...previous,
                [campaignId]: { recipients: data.recipients || [], pagination: data.pagination, summary: data.summary, filter, loading: false }
            }))
        } catch (error) {
            setRecipientReports(previous => ({
                ...previous,
                [campaignId]: { ...(previous[campaignId] || {}), loading: false, error: error.message }
            }))
        }
    }

    const toggleCampaignDetails = (camp) => {
        if (expandedCampaignId === camp.id) {
            setExpandedCampaignId(null)
            return
        }
        setExpandedCampaignId(camp.id)
        fetchRecipientReport(camp.id, 1)
    }

    const handleFileUpload = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        setCsvFileName(file.name);

        const reader = new FileReader();
        reader.onload = (evt) => {
            const text = evt.target.result;
            const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
            if (lines.length === 0) {
                alertDialog('CSV is empty', { title: 'CSV import failed', tone: 'warning' });
                return;
            }

            const parseCsvRow = row => {
                const values = []
                let value = ''
                let quoted = false
                for (let index = 0; index < row.length; index++) {
                    const char = row[index]
                    if (char === '"' && quoted && row[index + 1] === '"') {
                        value += '"'
                        index++
                    } else if (char === '"') {
                        quoted = !quoted
                    } else if (char === ',' && !quoted) {
                        values.push(value.trim())
                        value = ''
                    } else {
                        value += char
                    }
                }
                values.push(value.trim())
                return values
            }
            const originalHeaders = parseCsvRow(lines[0]).map(h => h.trim())
            const headers = originalHeaders.map(h => h.toLowerCase());
            const phoneIdx = headers.findIndex(h => h.includes('phone') || h.includes('number'));
            const nameIdx = headers.findIndex(h => h.includes('name'));
            const emailIdx = headers.findIndex(h => h === 'email' || h.includes('email address'));

            if (phoneIdx === -1) {
                alertDialog('CSV must contain a column for phone numbers (e.g. "Phone" or "Number")', { title: 'CSV import failed', tone: 'warning' });
                return;
            }

            const parsed = [];
            for (let i = 1; i < lines.length; i++) {
                const cols = parseCsvRow(lines[i]);
                if (cols[phoneIdx]) {
                    const custom_fields = Object.fromEntries(
                        originalHeaders
                            .map((header, index) => [header, cols[index]?.trim()])
                            .filter(([header, value], index) => (
                                header && value && ![phoneIdx, nameIdx, emailIdx].includes(index)
                            ))
                    )
                    parsed.push({
                        phone: cols[phoneIdx].trim(),
                        name: nameIdx !== -1 && cols[nameIdx] ? cols[nameIdx].trim() : 'Unknown',
                        email: emailIdx !== -1 && cols[emailIdx] ? cols[emailIdx].trim() : '',
                        custom_fields
                    });
                }
            }
            setCsvData(parsed);
        };
        reader.readAsText(file);
    };

    const handleVariableMapChange = (varNum, value) => {
        setCampaign(prev => ({
            ...prev,
            variable_mapping: { ...prev.variable_mapping, [varNum]: value }
        }));
    };

    const validateMediaHeaderFile = (file, format) => {
        if (!file) return { ok: false, message: 'No file selected.' }
        const headerFormat = String(format || 'IMAGE').toUpperCase()
        const sizeMB = file.size / (1024 * 1024)
        const ext = file.name ? file.name.split('.').pop().toLowerCase() : ''
        const mime = (file.type || '').toLowerCase()

        if (headerFormat === 'IMAGE') {
            if (sizeMB > 5) {
                return {
                    ok: false,
                    message: `Image file is too large (${sizeMB.toFixed(1)} MB). Meta WhatsApp Cloud API limits template header images to max 5 MB.`
                }
            }
            const isWebpOrGif = ext === 'webp' || ext === 'gif' || mime.includes('webp') || mime.includes('gif')
            if (isWebpOrGif) {
                return {
                    ok: false,
                    message: `Meta WhatsApp Cloud API only supports JPG and PNG image formats for template headers. WebP and GIF formats are not supported.`
                }
            }
            const allowedExts = ['jpg', 'jpeg', 'png']
            const allowedMimes = ['image/jpeg', 'image/png', 'image/jpg']
            if (ext && !allowedExts.includes(ext) && !allowedMimes.some(m => mime.includes(m))) {
                return {
                    ok: false,
                    message: `Invalid image format (.${ext || 'unknown'}). Meta WhatsApp Cloud API requires JPG or PNG images.`
                }
            }
        } else if (headerFormat === 'VIDEO') {
            if (sizeMB > 16) {
                return {
                    ok: false,
                    message: `Video file is too large (${sizeMB.toFixed(1)} MB). Meta WhatsApp Cloud API limits template header videos to max 16 MB.`
                }
            }
            const allowedExts = ['mp4', '3gp']
            const allowedMimes = ['video/mp4', 'video/3gpp']
            if (ext && !allowedExts.includes(ext) && !allowedMimes.some(m => mime.includes(m))) {
                return {
                    ok: false,
                    message: `Invalid video format (.${ext || 'unknown'}). Meta WhatsApp Cloud API requires MP4 or 3GP videos.`
                }
            }
        } else if (headerFormat === 'DOCUMENT') {
            if (sizeMB > 100) {
                return {
                    ok: false,
                    message: `Document file is too large (${sizeMB.toFixed(1)} MB). Meta WhatsApp Cloud API limits template header documents to max 100 MB.`
                }
            }
        }
        return { ok: true }
    }

    const validateHeaderMediaUrl = async () => {
        if (!needsHeaderMedia) return true
        const url = headerMediaUrl.trim()
        if (!url) {
            await alertDialog(`This template has a ${selectedHeaderFormat.toLowerCase()} header. Upload media or paste a public URL before sending.`, { title: 'Header media required', tone: 'warning' })
            return false
        }
        if (!/^https?:\/\/.+\..+/.test(url)) {
            await alertDialog('Header media URL must be a public http/https URL.', { title: 'Invalid media URL', tone: 'warning' })
            return false
        }
        if (/^https?:\/\/example\.com\//i.test(url)) {
            await alertDialog('Please replace the example URL with your actual public media URL.', { title: 'Replace example URL', tone: 'warning' })
            return false
        }
        if (selectedHeaderFormat === 'IMAGE') {
            const lower = url.toLowerCase()
            if (lower.endsWith('.webp') || lower.endsWith('.gif')) {
                await alertDialog('Meta WhatsApp API only supports JPG and PNG images for template headers. WebP and GIF URLs will cause broadcast delivery errors.', { title: 'Unsupported Image Format', tone: 'warning' })
                return false
            }
        } else if (selectedHeaderFormat === 'VIDEO') {
            const lower = url.toLowerCase()
            if (lower.endsWith('.webm') || lower.endsWith('.avi') || lower.endsWith('.mov') || lower.endsWith('.mkv')) {
                await alertDialog('Meta WhatsApp API requires MP4 or 3GP videos for template headers. Other video formats will cause broadcast delivery errors.', { title: 'Unsupported Video Format', tone: 'warning' })
                return false
            }
        }
        return true
    }

    const syncHeaderMediaUrl = (url) => {
        const cleanUrl = String(url || '').trim()
        const mediaType = selectedHeaderFormat?.toLowerCase() || 'image'
        setHeaderMediaUrl(cleanUrl)
        setCampaign(prev => ({
            ...prev,
            variable_mapping: {
                ...prev.variable_mapping,
                _header_media_type: mediaType,
                _header_media_url: cleanUrl,
                header_media_type: mediaType,
                header_media_url: cleanUrl
            }
        }))
    }

    const handleButtonUrlParamChange = (buttonIndex, value) => {
        const str = String(value || '').trim()
        const button = dynamicUrlButtons.find(item => item.index === buttonIndex)
        const cleanValue = str.startsWith('field:') ? str : normalizeDynamicUrlButtonValue(button, str)
        setCampaign(prev => ({
            ...prev,
            variable_mapping: {
                ...prev.variable_mapping,
                [`_button_url_${buttonIndex}`]: cleanValue,
                [`button_url_${buttonIndex}`]: cleanValue
            }
        }))
    }

    const handleHeaderMediaUpload = async (file) => {
        if (!file) return
        const validation = validateMediaHeaderFile(file, selectedHeaderFormat)
        if (!validation.ok) {
            await alertDialog(validation.message, { title: 'Header Media Limits', tone: 'warning' })
            return
        }
        const formData = new FormData()
        formData.append('file', file)
        setIsHeaderUploading(true)
        try {
            const res = await apiCall(`${API_URL}/api/broadcasts/header-media?media_type=${selectedHeaderFormat.toLowerCase()}`, {
                method: 'POST',
                body: formData
            })
            const data = await res.json()
            if (!res.ok) throw new Error(data.error || 'Failed to upload header media')
            syncHeaderMediaUrl(data.publicUrl || '')
        } catch (err) {
            alertDialog(err.message, { title: 'Upload failed', tone: 'danger' })
        } finally {
            setIsHeaderUploading(false)
        }
    }

    const handleNext = async () => {
        if (currentStep === 1) {
            if (!campaign.name || !campaign.wa_account_id) return alertDialog('Campaign Name and WA Account are required.', { title: 'Missing campaign details', tone: 'warning' });
            const selectedAccountForCampaign = waAccounts.find(account => account.id === campaign.wa_account_id);
            if (selectedAccountForCampaign && !selectedAccountForCampaign.whatsapp_business_account_id) {
                return alertDialog('QR Session numbers cannot run broadcast campaigns. Select a Meta API account with approved template access.', { title: 'Meta API account required', tone: 'warning' });
            }
        }
        if (currentStep === 2) {
            if (audienceOverLimit) return alertDialog(audienceLimitMessage, { title: 'Audience exceeds Meta tier', tone: 'warning' });
            if (campaign.audience_tag === 'CSV_UPLOAD' && (!csvData || csvData.length === 0)) {
                return alertDialog('Please upload a valid CSV file with contacts.', { title: 'Audience required', tone: 'warning' });
            }
            if (filteredContacts.length === 0) return alertDialog('No contacts selected in audience.', { title: 'Audience required', tone: 'warning' });
        }
        if (currentStep === 3) {
            if (!campaign.template_name) return alertDialog('Please select a template.', { title: 'Template required', tone: 'warning' });
            if (!(await validateHeaderMediaUrl())) return;
            for (const button of dynamicUrlButtons) {
                const validation = validateDynamicUrlButtonValue(button, campaign.variable_mapping[`_button_url_${button.index}`] || campaign.variable_mapping[`button_url_${button.index}`])
                if (!validation.ok) {
                    return alertDialog(validation.message, { title: 'Button URL needs attention', tone: 'warning' });
                }
            }
            for (let variable of variables) {
                const key = variable.key
                const source = campaign.variable_mapping[key]
                if (!source || (source === 'custom' && !String(customTexts[key] || '').trim())) {
                    return alertDialog(`Please map ${variable.token}.`, { title: 'Variable mapping required', tone: 'warning' });
                }
            }
        }
        setCurrentStep(p => Math.min(4, p + 1))
    };

    const handleBack = () => setCurrentStep(p => Math.max(1, p - 1));

    const handleLaunch = async () => {
        if (audienceOverLimit) return alertDialog(audienceLimitMessage, { title: 'Audience exceeds Meta tier', tone: 'warning' });
        if (!(await validateHeaderMediaUrl())) return;
        if (billingEstimate && !billingEstimate.can_launch) {
            const reason = !billingEstimate.plan?.allowed
                ? 'Your current plan has reached its monthly broadcast limit.'
                : !billingEstimate.enough_wallet
                    ? 'Wallet balance is not enough for this campaign.'
                    : 'Broadcast cannot be launched with the current estimate.';
            return alertDialog(reason, { title: 'Billing check failed', tone: 'warning' });
        }
        setIsSending(true);
        setSendResult(null);

        const finalMapping = { ...campaign.variable_mapping };
        finalMapping._template_variables = variables.map(variable => variable.key);
        variables.forEach(variable => {
            const key = variable.key
            if (finalMapping[key] === 'custom') {
                finalMapping[key] = customTexts[key] || '';
            }
        });
        finalMapping._template_body = selectedTemplate?.components?.find(c => c.type === 'BODY')?.text || `[Template: ${campaign.template_name}]`;
        finalMapping._template_footer = selectedTemplate?.components?.find(c => c.type === 'FOOTER')?.text || '';
        const buttonsComp = selectedTemplate?.components?.find(c => c.type === 'BUTTONS');
        if (buttonsComp && Array.isArray(buttonsComp.buttons)) {
            finalMapping._template_buttons = buttonsComp.buttons.map((btn, index) => ({
                index: String(btn.index !== undefined ? btn.index : index),
                type: btn.type,
                text: btn.text,
                url: btn.url,
                phone_number: btn.phone_number
            }));
        }
        finalMapping._template_category = selectedTemplateCategory;
        if (needsHeaderMedia) {
            finalMapping._header_media_type = selectedHeaderFormat.toLowerCase();
            finalMapping._header_media_url = headerMediaUrl.trim();
            finalMapping.header_media_type = selectedHeaderFormat.toLowerCase();
            finalMapping.header_media_url = headerMediaUrl.trim();
        }
        dynamicUrlButtons.forEach(button => {
            const value = validateDynamicUrlButtonValue(button, finalMapping[`_button_url_${button.index}`] || finalMapping[`button_url_${button.index}`]).value;
            finalMapping[`_button_url_${button.index}`] = value;
            finalMapping[`button_url_${button.index}`] = value;
        });

        let formattedScheduledAt = null;
        if (campaign.scheduled_at) {
            formattedScheduledAt = new Date(campaign.scheduled_at).toISOString();
        }

        const payload = {
            ...campaign,
            scheduled_at: formattedScheduledAt,
            audience_tag: selectedContactKeys ? null : (campaign.audience_type === 'CSV_UPLOAD' || campaign.audience_type === 'all' || campaign.audience_type === 'saved' ? null : campaign.audience_tag),
            audience_type: selectedContactKeys ? 'CSV_UPLOAD' : (campaign.audience_type === 'CSV_UPLOAD' ? 'CSV_UPLOAD' : (campaign.audience_type === 'all' || campaign.audience_type === 'saved' ? campaign.audience_type : 'tag')),
            csv_data: selectedContactKeys ? filteredContacts : (campaign.audience_type === 'CSV_UPLOAD' ? csvData : null),
            idempotency_key: launchIdempotencyKey.current,
            variable_mapping: finalMapping,
            required_header_type: needsHeaderMedia ? selectedHeaderFormat.toLowerCase() : undefined,
            header_media_type: needsHeaderMedia ? selectedHeaderFormat.toLowerCase() : undefined,
            header_media_url: needsHeaderMedia ? headerMediaUrl.trim() : undefined
        };

        try {
            const res = await apiCall(`${API_URL}/api/broadcasts/send`, {
                method: 'POST',
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (res.ok) {
                setSendResult(data);
                launchIdempotencyKey.current = crypto.randomUUID();
            } else {
                alertDialog(data.error || 'Broadcast failed', { title: 'Broadcast failed', tone: 'danger' });
            }
        } catch (e) {
            alertDialog('Error launching broadcast: ' + e.message, { title: 'Broadcast failed', tone: 'danger' });
        } finally {
            setIsSending(false);
        }
    };

    const startNew = () => {
        setSendResult(null);
        setCurrentStep(1);
        setCsvData(null);
        setCsvFileName('');
        setSelectedContactKeys(null);
        setCampaign({
            ...campaign,
            name: '',
            scheduled_at: '',
            audience_type: 'saved',
            audience_tag: '',
            template_name: '',
            variable_mapping: {}
        });
    }

    const handleBroadcastAgain = (camp, audienceMode) => {
        const newMapping = { ...(camp.variable_mapping || {}) };
        const newCustomTexts = {};
        
        const predefinedSources = ['name', 'phone', 'email'];
        
        for (const key of Object.keys(newMapping)) {
            if (!key.startsWith('_') && !key.startsWith('button_url_') && !key.startsWith('header_media_')) {
                const val = newMapping[key];
                if (!predefinedSources.includes(val) && !String(val).startsWith('field:')) {
                    newCustomTexts[key] = val;
                    newMapping[key] = 'custom';
                }
            }
        }

        const newAudienceType = audienceMode === 'same' ? camp.audience_type : 'saved';
        const newAudienceTag = audienceMode === 'same' ? camp.audience_tag : '';

        setCampaign({
            name: `${camp.name} (Copy)`,
            wa_account_id: camp.wa_account_id,
            scheduled_at: '',
            audience_type: newAudienceType,
            audience_tag: newAudienceTag,
            template_name: camp.template_name,
            template_language: camp.template_language || 'en_US',
            variable_mapping: newMapping
        });
        
        setCustomTexts(newCustomTexts);
        setHeaderMediaUrl(camp.header_media_url || newMapping._header_media_url || newMapping.header_media_url || '');
        
        if (audienceMode === 'same' && (camp.audience_type === 'CSV_UPLOAD' || camp.csv_data)) {
            setCampaign(prev => ({ ...prev, audience_type: 'CSV_UPLOAD' }));
            if (camp.csv_data) {
                setCsvData(camp.csv_data);
                setCsvFileName('previous_upload.csv');
            } else {
                setCsvData(null);
                setCsvFileName('');
                alertDialog('Your previous CSV data is not available. Please re-upload your CSV.', { title: 'CSV Required', tone: 'warning' });
            }
        } else {
            if (audienceMode === 'other') {
                setCsvData(null);
                setCsvFileName('');
            }
        }
        
        setSelectedContactKeys(null);
        setSendResult(null);
        setCurrentStep(1);
        setActiveTab('new');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

        
    const renderLivePreview = () => {
        if (!selectedTemplate) {
            return <p className="rounded-2xl bg-slate-50 p-6 text-sm text-slate-600">Choose a template to preview your message.</p>;
        }

        const header = selectedTemplate.components?.find(component => component.type === 'HEADER');
        const footer = selectedTemplate.components?.find(component => component.type === 'FOOTER');
        const buttons = selectedTemplate.components?.find(component => component.type === 'BUTTONS')?.buttons || [];
        const accountName = selectedWaAccount?.name || 'WhatsApp Business';

        return (
            <div className="flex h-[540px] flex-col overflow-hidden rounded-2xl bg-[#f4f2ed] sm:h-[800px]">
                <div className="flex shrink-0 items-center gap-3 bg-[#e8f4ee] px-4 py-3">
                    {wabaProfile?.profile_picture_url ? (
                        <img src={wabaProfile.profile_picture_url} alt="" className="size-9 shrink-0 rounded-full object-cover" />
                    ) : (
                        <div aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-900">
                            {accountName.charAt(0).toUpperCase()}
                        </div>
                    )}
                    <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">{accountName}</p>
                        <p className="truncate text-xs text-emerald-900">{selectedWaAccount?.display_phone_number || 'Business account'}</p>
                    </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-5">
                    <div className="w-fit max-w-full space-y-2">
                        <div className="space-y-2 rounded-xl rounded-tl-sm bg-white p-3.5 text-sm text-slate-900 shadow-sm">
                            {header?.format === 'TEXT' && <p className="break-words font-semibold">{header.text}</p>}
                            {['IMAGE', 'VIDEO', 'DOCUMENT'].includes(header?.format) && (
                                <div className="overflow-hidden rounded-lg bg-slate-100 text-slate-700">
                                    {headerMediaUrl && header.format === 'IMAGE' ? (
                                        <img src={headerMediaUrl} alt="Template header" className="max-h-48 w-full object-cover" />
                                    ) : headerMediaUrl && header.format === 'VIDEO' ? (
                                        <video src={headerMediaUrl} controls preload="metadata" className="max-h-48 w-full" />
                                    ) : (
                                        <div className="flex items-center gap-2 px-3 py-4 text-xs">
                                            <FileText className="size-4 shrink-0" />
                                            <span className="break-all">{headerMediaUrl ? headerMediaUrl.split('/').pop() : `${header.format[0]}${header.format.slice(1).toLowerCase()} header · Add media`}</span>
                                        </div>
                                    )}
                                </div>
                            )}
                            <div className="whitespace-pre-wrap break-words leading-relaxed">{formatWhatsAppText(getPreviewText())}</div>
                            {footer && <p className="break-words text-xs leading-relaxed text-slate-600">{footer.text}</p>}
                        </div>
                        {buttons.map((button, index) => (
                            <div key={index} className="flex items-center justify-center gap-2 rounded-lg bg-white px-3 py-2.5 text-center text-xs font-semibold text-emerald-900">
                                {button.type === 'PHONE_NUMBER' ? <Phone className="size-3.5 shrink-0" /> : button.type === 'URL' ? <LinkIcon className="size-3.5 shrink-0" /> : <MessageSquare className="size-3.5 shrink-0" />}
                                <span className="min-w-0 break-words">{button.text}</span>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        );
    };

    return (
        <div className="mx-auto w-full max-w-[1600px] space-y-6 md:space-y-8 px-4 sm:px-6 lg:px-8 pb-16">
            <div className="flex flex-wrap gap-4 md:items-center justify-between">
                <div>
                    <div className="flex items-center gap-1.5"><h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight">Broadcasts</h1><InfoHelp tutorial="broadcasts" text="Design, schedule, and track bulk WhatsApp broadcast campaigns to reach your contacts via Meta Cloud API." /></div>
                    {/* <p className="text-xs md:text-sm text-gray-500 mt-1 md:mt-2 max-w-lg leading-relaxed">Design, schedule, and track bulk message campaigns for your audience.</p> */}
                </div>

                
                {activeTab === 'new' && !sendResult && (
                    <div className="hidden lg:flex items-center justify-center shrink-0 mx-2 xl:mx-4">
                        <div className="flex items-center gap-1.5 bg-white px-3 py-1.5 rounded-xl border border-gray-200/60 shadow-sm">
                            {STEPS.map((step, index) => {
                                const isActive = step.id === currentStep
                                const isCompleted = step.id < currentStep
                                return (
                                    <React.Fragment key={step.id}>
                                        <button
                                            type="button"
                                            className={`flex items-center shrink-0 gap-1.5 ${isCompleted ? 'cursor-pointer hover:opacity-80' : 'cursor-default'} transition-opacity`}
                                            onClick={() => { if (isCompleted) setCurrentStep(step.id) }}
                                            disabled={!isCompleted && !isActive}
                                        >
                                            <div className={`flex shrink-0 h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${isActive ? 'bg-[#0070d1] text-white shadow-sm' : isCompleted ? 'bg-emerald-500 text-white shadow-sm' : 'bg-gray-100 text-gray-400 border border-gray-200'}`}>
                                                {isCompleted ? <Check className="h-3 w-3 shrink-0" /> : step.id}
                                            </div>
                                            <span className={`text-[10px] font-bold uppercase tracking-wider whitespace-nowrap ${isActive ? 'text-[#0070d1]' : isCompleted ? 'text-emerald-600' : 'text-gray-400'}`}>
                                                {step.name}
                                            </span>
                                        </button>
                                        {index < STEPS.length - 1 && (
                                            <div className={`h-[2px] w-3 lg:w-5 shrink-0 rounded-full transition-colors ${step.id < currentStep ? 'bg-emerald-500' : 'bg-gray-100'}`} />
                                        )}
                                    </React.Fragment>
                                )
                            })}
                        </div>
                    </div>
                )}

                <div data-tour="broadcast-tabs" className="flex items-center shrink-0 gap-2 w-full md:w-auto justify-between md:justify-end">
                    <div className="flex bg-gray-100/80 p-1.5 rounded-xl border border-gray-200/60 shadow-sm backdrop-blur-sm w-full md:w-auto">
                        <button
                            onClick={() => navigate('/broadcast')}
                            className={`flex-1 md:flex-initial text-center px-3 py-2 md:px-5 md:py-2.5 text-xs md:text-sm font-semibold rounded-lg transition-colors ${activeTab === 'new' ? 'bg-white shadow-sm text-[#0064b7] ring-1 ring-gray-200/50' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-200/50'}`}
                        >
                            New Campaign
                        </button>
                        <button
                            onClick={() => navigate('/broadcast/history')}
                            className={`flex-1 md:flex-initial text-center px-3 py-2 md:px-5 md:py-2.5 text-xs md:text-sm font-semibold rounded-lg transition-colors ${activeTab === 'history' ? 'bg-white shadow-sm text-[#0064b7] ring-1 ring-gray-200/50' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-200/50'}`}
                        >
                            History
                        </button>
                    </div>
                </div>
            </div>

            {activeTab === 'history' ? (
                <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
                    <div className="border-b border-gray-200 bg-gray-50/60 p-4 sm:p-6">
                        <div className="flex items-center justify-between gap-3">
                        <div>
                            <h2 className="text-xl font-semibold text-gray-950">Campaign history</h2>
                        </div>
                        <button
                            type="button"
                            disabled={isLoadingHistory}
                            onClick={() => {
                                fetchCampaignHistory(false);
                                if (expandedCampaignId) {
                                    fetchRecipientReport(expandedCampaignId, 1);
                                }
                            }}
                            className="flex shrink-0 whitespace-nowrap items-center gap-2 rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-[#0064b7] transition-all hover:bg-[#eef7ff] hover:border-[#b9dcfb] active:scale-95 shadow-xs disabled:opacity-75 cursor-pointer"
                        >
                            <RotateCw className={`w-4 h-4 ${isLoadingHistory ? 'animate-spin' : ''}`} />
                            <span>Refresh</span>
                        </button>
                        </div>
                        <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
                            <div className="relative">
                                <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                    type="search"
                                    value={historySearch}
                                    onChange={event => setHistorySearch(event.target.value)}
                                    placeholder="Search campaigns or templates"
                                    className="w-full h-10 pl-10 pr-4 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#0064b7]/20 focus:border-[#0064b7] shadow-xs"
                                />
                            </div>
                            <Listbox value={historyStatus} onChange={setHistoryStatus}>
                                <ListboxButton aria-label="Filter campaigns by status" className="flex h-10 w-full items-center justify-between gap-3 rounded-xl border border-slate-300 bg-white px-3 text-left text-sm font-medium text-slate-800 hover:border-slate-400 focus-visible:outline-2 focus-visible:outline-blue-600 sm:w-40">
                                    <span className={historyStatus === 'all' ? '' : 'capitalize'}>{historyStatus === 'all' ? 'All statuses' : historyStatus}</span>
                                    <ChevronDown className="size-4 shrink-0 text-slate-500" />
                                </ListboxButton>
                                <ListboxOptions anchor="bottom end" aria-label="Campaign statuses" className="z-50 max-h-80 w-[var(--button-width)] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg outline-none [--anchor-gap:6px]">
                                    {['all', 'scheduled', 'preparing', 'queued', 'processing', 'paused', 'completed', 'failed', 'cancelled'].map(status => (
                                        <ListboxOption key={status} value={status} className="group flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-sm text-slate-700 data-[focus]:bg-slate-100 data-[selected]:font-semibold data-[selected]:text-blue-800">
                                            <span className={status === 'all' ? '' : 'capitalize'}>{status === 'all' ? 'All statuses' : status}</span>
                                            <Check className="invisible size-4 shrink-0 group-data-[selected]:visible" />
                                        </ListboxOption>
                                    ))}
                                </ListboxOptions>
                            </Listbox>
                        </div>
                    </div>
                    {(historyLoadState === 'idle' || isLoadingHistory) && campaignsList.length === 0 ? (
                        <div className="p-16 text-center flex justify-center"><Loader2 className="w-10 h-10 animate-spin text-indigo-500" /></div>
                    ) : historyLoadState === 'error' && campaignsList.length === 0 ? (
                        <div className="p-16 text-center">
                            <p className="text-sm text-gray-500">Couldn&apos;t load campaigns.</p>
                            <button type="button" onClick={() => fetchCampaignHistory(false)} className="mt-3 rounded-lg px-4 py-2 text-sm font-semibold text-indigo-600 hover:bg-indigo-50">
                                Retry
                            </button>
                        </div>
                    ) : campaignsList.length === 0 ? (
                        <div className="p-16 text-center flex flex-col items-center justify-center">
                            <div className="w-16 h-16 bg-indigo-50 text-indigo-300 rounded-2xl flex items-center justify-center mb-4"><Calendar className="w-8 h-8" /></div>
                            <h3 className="text-lg font-semibold text-gray-900 mb-1">No campaigns found</h3>
                            <p className="text-gray-500">Schedule your first broadcast to engage your audience.</p>
                        </div>
                    ) : visibleCampaigns.length === 0 ? (
                        <div className="p-12 text-center">
                            <p className="text-sm font-semibold text-gray-800">No matching campaigns</p>
                            <p className="mt-1 text-sm text-gray-500">Try a different search or status.</p>
                        </div>
                    ) : (
                        <>
                        <div className="divide-y divide-gray-150 md:hidden bg-white rounded-2xl overflow-hidden border border-gray-100 shadow-sm">
                            {visibleCampaigns.map(camp => (
                                <article key={camp.id} className="space-y-4 p-5">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <h3 className="truncate text-base font-bold text-gray-950">{camp.name}</h3>
                                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
                                                <FileText className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                                                <span className="truncate max-w-[150px]">{camp.template_name}</span>
                                                {templateUsageCounts[camp.template_name] > 0 && (
                                                    <span className="text-[10px] bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded font-semibold whitespace-nowrap">
                                                        {templateUsageCounts[camp.template_name]} {templateUsageCounts[camp.template_name] === 1 ? 'time' : 'times'}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                        <span className={`px-2.5 py-1 text-[10px] font-bold rounded-lg uppercase tracking-wide inline-flex items-center gap-1 ${
                                            camp.status === 'completed' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/60' :
                                            camp.status === 'failed' ? 'bg-rose-50 text-rose-700 border border-rose-200/60' :
                                            camp.status === 'cancelled' ? 'bg-gray-50 text-gray-700 border border-gray-300' :
                                            camp.status === 'processing' ? 'bg-blue-50 text-blue-700 border border-blue-200/60' :
                                            'bg-amber-50 text-amber-700 border border-amber-200/60'
                                        }`}>
                                            {camp.status === 'processing' && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                                            {camp.status}
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-4 rounded-xl bg-gray-50/80 p-4 border border-gray-100 text-xs">
                                        <div>
                                            <span className="block text-gray-500 font-medium">Audience</span>
                                            <span className="mt-1 font-bold text-gray-800 flex items-center gap-1">
                                                <Users className="w-3.5 h-3.5 text-gray-400" />
                                                {camp.total_contacts || camp.prepared_count || 0} contacts
                                            </span>
                                            <span className="block text-[10px] text-gray-500 mt-1 font-medium truncate max-w-[130px]" title={camp.audience_tag}>
                                                Tag: {camp.audience_tag || (String(camp.audience_type).toLowerCase().includes('csv') || camp.csv_data ? 'CSV Upload' : camp.audience_type === 'saved' ? 'Saved Contacts' : 'All Contacts')}
                                            </span>
                                        </div>
                                        <div>
                                            <span className="block text-gray-500 font-medium">Date / Scheduled</span>
                                            <span className="mt-1 block font-semibold text-gray-750 text-[11px] leading-tight">
                                                {camp.scheduled_at ? format(new Date(camp.scheduled_at), 'MMM dd, yyyy · hh:mm a') : format(new Date(camp.created_at), 'MMM dd, yyyy · hh:mm a')}
                                            </span>
                                        </div>
                                    </div>

                                    {(camp.schema_version >= 2 || camp.status === 'completed') && (
                                        <CampaignDeliveryCounts campaign={camp} summary={recipientReports[camp.id]?.summary} />
                                    )}

                                    <div className="flex flex-wrap gap-2 pt-1">
                                        {camp.schema_version >= 2 && ['queued', 'processing'].includes(camp.status) && (
                                            <button onClick={() => updateCampaignState(camp.id, 'pause')} className="flex-1 justify-center text-amber-705 text-xs font-bold flex items-center gap-1.5 bg-amber-50 active:scale-[0.98] py-2 rounded-lg border border-amber-200 transition-all">
                                                <Pause className="w-3.5 h-3.5" /> Pause
                                            </button>
                                        )}
                                        {camp.schema_version >= 2 && camp.status === 'paused' && (
                                            <button onClick={() => updateCampaignState(camp.id, 'resume')} className="flex-1 justify-center text-emerald-705 text-xs font-bold flex items-center gap-1.5 bg-emerald-50 active:scale-[0.98] py-2 rounded-lg border border-emerald-200 transition-all">
                                                <Play className="w-3.5 h-3.5" /> Resume
                                            </button>
                                        )}
                                        {(['preparing', 'queued', 'processing', 'paused', 'scheduled'].includes(camp.status)) && (
                                            <button
                                                onClick={() => cancelCampaign(camp.id)}
                                                className="flex-1 justify-center text-rose-600 hover:text-white text-xs font-bold flex items-center gap-1.5 bg-rose-50 active:scale-[0.98] hover:bg-rose-500 py-2 rounded-lg transition-all border border-rose-200 hover:border-rose-500"
                                            >
                                                <Trash2 className="w-3.5 h-3.5" /> Cancel
                                            </button>
                                        )}
                                        <button
                                            onClick={() => setBroadcastAgainCamp(camp)}
                                            className="flex-1 justify-center text-[#0064b7] hover:text-white text-xs font-bold flex items-center gap-1.5 bg-[#eef7ff] active:scale-[0.98] hover:bg-[#0064b7] py-2 rounded-lg transition-all border border-[#b9dcfb] hover:border-[#0064b7]"
                                        >
                                            <Megaphone className="w-3.5 h-3.5" /> Broadcast Again
                                        </button>
                                        {((camp.schema_version >= 2 && (camp.total_contacts || camp.prepared_count)) || ((camp.status === 'completed' || camp.status === 'cancelled') && camp.results?.length > 0)) && (
                                            <button
                                                onClick={() => toggleCampaignDetails(camp)}
                                                className="w-full justify-center text-[#0064b7] text-xs font-bold flex items-center gap-1.5 bg-sky-50/50 hover:bg-sky-50 active:scale-[0.98] py-2.5 rounded-lg transition-all border border-sky-100"
                                            >
                                                {expandedCampaignId === camp.id ? 'Hide Delivery Report' : 'View Delivery Report'}
                                                {expandedCampaignId === camp.id ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                            </button>
                                        )}
                                    </div>

                                    {expandedCampaignId === camp.id && (
                                        <div className="mt-3 border-t border-slate-200 pt-3">
                                            <CampaignRecipientReport report={recipientReports[camp.id]} onPage={page => fetchRecipientReport(camp.id, page)} onFilter={filter => fetchRecipientReport(camp.id, 1, filter)} />
                                        </div>
                                    )}
                                </article>
                            ))}
                        </div>
                        <div className="hidden overflow-x-auto md:block">
                            <table className="w-full min-w-[1050px] table-fixed text-left text-sm">
                                <colgroup>
                                    <col className="w-[20%]" />
                                    <col className="w-[10%]" />
                                    <col className="w-[12%]" />
                                    <col className="w-[14%]" />
                                    <col className="w-[18%]" />
                                    <col className="w-[26%]" />
                                </colgroup>
                                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                                    <tr>
                                        <th scope="col" className="py-3 pl-6 pr-3">Campaign</th>
                                        <th scope="col" className="px-3 py-3">Status</th>
                                        <th scope="col" className="px-3 py-3">Audience</th>
                                        <th scope="col" className="px-3 py-3">Date</th>
                                        <th scope="col" className="px-3 py-3">Performance</th>
                                        <th scope="col" className="py-3 pl-3 pr-6 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    {visibleCampaigns.map(camp => (
                                        <React.Fragment key={camp.id}>
                                            <tr className="align-middle transition-colors hover:bg-slate-50/80">
                                                <td className="py-3 pl-6 pr-3">
                                                    <div className="truncate font-semibold text-slate-900" title={camp.name}>{camp.name}</div>
                                                    <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-slate-600">
                                                        <FileText className="w-3.5 h-3.5 text-gray-400 shrink-0" /> 
                                                        <span className="min-w-0 truncate" title={camp.template_name}>{camp.template_name}</span>
                                                        {templateUsageCounts[camp.template_name] > 1 && (
                                                            <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-slate-600" title={`This template has been used in ${templateUsageCounts[camp.template_name]} campaigns`}>
                                                                ×{templateUsageCounts[camp.template_name]}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="px-3 py-3">
                                                    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium capitalize ${
                                                        camp.status === 'completed' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/60' :
                                                        camp.status === 'failed' ? 'bg-rose-50 text-rose-700 border border-rose-200/60' :
                                                        camp.status === 'cancelled' ? 'bg-gray-50 text-gray-700 border border-gray-300' :
                                                        camp.status === 'processing' ? 'bg-blue-50 text-blue-700 border border-blue-200/60' :
                                                        'bg-amber-50 text-amber-700 border border-amber-200/60'
                                                    }`}>
                                                        {camp.status === 'processing' && <Loader2 className="w-3 h-3 animate-spin" />}
                                                        {camp.status}
                                                    </span>
                                                </td>
                                                <td className="px-3 py-3 text-gray-600 font-medium">
                                                    <div className="flex items-center gap-1.5 text-xs truncate max-w-[150px]" title={camp.audience_tag || (String(camp.audience_type).toLowerCase().includes('csv') || camp.csv_data ? 'CSV Upload' : camp.audience_type === 'saved' ? 'Saved Contacts' : 'All Contacts')}>
                                                        <Users className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                                                        <span className="truncate">
                                                            {camp.audience_tag || (String(camp.audience_type).toLowerCase().includes('csv') || camp.csv_data ? 'CSV Upload' : camp.audience_type === 'saved' ? 'Saved Contacts' : 'All Contacts')}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td className="px-3 py-3 text-xs tabular-nums text-slate-700">
                                                    <span className="block">{format(new Date(camp.scheduled_at || camp.created_at), 'MMM d, yyyy')}</span>
                                                    <span className="mt-0.5 block text-slate-600">{format(new Date(camp.scheduled_at || camp.created_at), 'h:mm a')}{camp.scheduled_at && ' · Scheduled'}</span>
                                                </td>
                                                <td className="px-3 py-3">
                                                    {camp.schema_version >= 2 || ['processing', 'queued', 'paused', 'sending', 'completed', 'cancelled', 'failed'].includes(String(camp.status || '').toLowerCase()) ? (
                                                        <CampaignDeliveryCounts campaign={camp} summary={recipientReports[camp.id]?.summary} />
                                                    ) : <span className="text-gray-400 font-medium">-</span>}
                                                </td>
                                                <td className="py-3 pl-3 pr-6 text-right">
                                                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                                                        {camp.schema_version >= 2 && ['queued', 'processing'].includes(camp.status) && (
                                                            <button onClick={() => updateCampaignState(camp.id, 'pause')} className="text-amber-700 text-xs font-bold flex items-center gap-1 bg-amber-50 hover:bg-amber-100 px-2.5 py-1.5 rounded-lg border border-amber-200 transition-colors">
                                                                <Pause className="w-3.5 h-3.5" /> Pause
                                                            </button>
                                                        )}
                                                        {camp.schema_version >= 2 && camp.status === 'paused' && (
                                                            <button onClick={() => updateCampaignState(camp.id, 'resume')} className="text-emerald-700 text-xs font-bold flex items-center gap-1 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1.5 rounded-lg border border-emerald-200 transition-colors">
                                                                <Play className="w-3.5 h-3.5" /> Resume
                                                            </button>
                                                        )}
                                                        {(['preparing', 'queued', 'processing', 'paused', 'scheduled'].includes(camp.status)) && (
                                                            <button
                                                                onClick={() => cancelCampaign(camp.id)}
                                                                className="text-rose-600 hover:text-white text-xs font-bold flex items-center gap-1 bg-rose-50 hover:bg-rose-500 px-2.5 py-1.5 rounded-lg transition-colors border border-rose-200 hover:border-rose-500"
                                                                title="Stop and Cancel Campaign"
                                                            >
                                                                <Trash2 className="w-3.5 h-3.5" /> Stop & Cancel
                                                            </button>
                                                        )}
                                                        <button
                                                            onClick={() => setBroadcastAgainCamp(camp)}
                                                            className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-2 text-xs font-medium text-blue-800 transition-colors hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-700"
                                                            title="Broadcast Again"
                                                        >
                                                            <Megaphone className="w-3.5 h-3.5" /> Broadcast Again
                                                        </button>
                                                        {((camp.schema_version >= 2 && (camp.total_contacts || camp.prepared_count)) || ((camp.status === 'completed' || camp.status === 'cancelled') && camp.results?.length > 0)) && (
                                                            <button
                                                                onClick={() => toggleCampaignDetails(camp)}
                                                                className="inline-flex h-8 min-w-[92px] items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-blue-50 px-2 text-xs font-medium text-blue-800 transition-colors hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-blue-700"
                                                            >
                                                                {expandedCampaignId === camp.id ? 'Hide Results' : 'View Results'}
                                                                {expandedCampaignId === camp.id ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                            {expandedCampaignId === camp.id && (camp.schema_version >= 2 || camp.results) && (
                                                <tr>
                                                    <td colSpan="6" className="border-b border-slate-200 bg-slate-50/60 px-6 py-4">
                                                        <CampaignRecipientReport report={recipientReports[camp.id]} onPage={page => fetchRecipientReport(camp.id, page)} onFilter={filter => fetchRecipientReport(camp.id, 1, filter)} />
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        </>
                    )}
                </div>
            ) : sendResult ? (
                <div className="max-w-2xl mx-auto mt-12 bg-white rounded-2xl shadow-xl shadow-gray-200/40 p-10 text-center space-y-8 border border-gray-100">
                    <div className={`mx-auto h-24 w-24 rounded-full flex items-center justify-center ${sendResult.status === 'scheduled' ? 'bg-amber-50 text-amber-500 ring-8 ring-amber-50' : 'bg-emerald-50 text-emerald-500 ring-8 ring-emerald-50'}`}>
                        {sendResult.status === 'scheduled' ? <Clock className="h-12 w-12" /> : <Check className="h-12 w-12" />}
                    </div>
                    <div>
                        <h2 className="text-3xl font-extrabold text-gray-900 tracking-tight mb-3">
                            {sendResult.status === 'scheduled' ? 'Campaign Scheduled!' : 'Campaign Launched!'}
                        </h2>
                        <p className="text-gray-500 text-lg leading-relaxed">
                            {sendResult.status === 'scheduled'
                                ? `It will automatically run at ${format(new Date(campaign.scheduled_at), 'PPp')}.`
                                : 'Your messages are currently being processed in the background.'}
                        </p>
                    </div>
                    <div className="flex justify-center gap-4 pt-4 border-t border-gray-100">
                        <button
                            onClick={startNew}
                            className="rounded-full bg-[#0070d1] px-8 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#0064b7]"
                        >
                            Start New Campaign
                        </button>
                        <button
                            onClick={() => setActiveTab('history')}
                            className="px-8 py-3.5 bg-white border border-gray-200 text-gray-700 rounded-xl hover:bg-gray-50 font-bold shadow-sm transition-all"
                        >
                            View History
                        </button>
                    </div>
                </div>
            ) : (
                <div className="space-y-5">


                    {/* Step Content */}
                    <div className="rounded-2xl border border-gray-200 bg-white shadow-sm flex flex-col overflow-visible">
                        <div className="flex-1">
                        {currentStep === 1 && (
                            <div className="grid w-full lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                                <div className="rounded-t-2xl border-b border-gray-200 bg-slate-50 p-5 md:p-7 lg:rounded-l-2xl lg:rounded-tr-none lg:border-b-0 lg:border-r">
                                    <h3 className="text-lg font-semibold tracking-tight text-slate-900">Campaign setup</h3>
                                    <p className="mt-1 text-sm text-slate-600">Choose your sending number and when to send.</p>
                                </div>

                                <div className="min-w-0 space-y-5 p-5 md:p-7">
                                    <div className="grid max-w-[560px] gap-4 sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
                                        <div>
                                            <label htmlFor="broadcast-name" className="mb-1.5 block text-xs md:text-sm font-semibold text-gray-800">Campaign name <span className="text-red-500">*</span></label>
                                            <input
                                                id="broadcast-name"
                                                type="text"
                                                className="h-10 md:h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-xs md:text-sm text-gray-950 outline-none transition focus:border-[#0070d1] focus:ring-2 focus:ring-[#0070d1]/10"
                                                placeholder="e.g. Summer Sale Announcement"
                                                value={campaign.name}
                                                onChange={e => setCampaign({ ...campaign, name: e.target.value })}
                                            />
                                        </div>

                                        <div>
                                            <label htmlFor="broadcast-account" className="mb-1.5 block text-xs md:text-sm font-semibold text-gray-800">WhatsApp account <span className="text-red-500">*</span></label>
                                            {isAccountsLoading && !waAccounts.length ? (
                                                <div className="flex h-10 w-full max-w-64 items-center md:h-11 gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 text-xs md:text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> Loading accounts...</div>
                                            ) : (
                                                <div className="relative w-full max-w-64">
                                                    <select
                                                        id="broadcast-account"
                                                        className="h-10 md:h-11 w-full appearance-none rounded-lg border border-gray-300 bg-white px-3 pr-10 text-xs md:text-sm text-gray-950 outline-none transition focus:border-[#0070d1] focus:ring-2 focus:ring-[#0070d1]/10"
                                                        value={campaign.wa_account_id}
                                                        onChange={e => setCampaign({ ...campaign, wa_account_id: e.target.value })}
                                                    >
                                                        <option value="">Select an account</option>
                                                        {waAccounts.filter(acc => acc.whatsapp_business_account_id).map(acc => (
                                                            <option key={acc.id} value={acc.id}>
                                                                {acc.display_phone_number || acc.name}
                                                            </option>
                                                        ))}
                                                    </select>
                                                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    <section className="rounded-xl border border-gray-200" aria-label="WhatsApp messaging limits">
                                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-gray-200 px-4 py-2">
                                            <div className="flex items-center gap-1">
                                                <h4 className="text-sm font-semibold text-slate-900">Messaging limits</h4>
                                            </div>
                                            {selectedWaAccount && messagingLimits && (
                                                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${messagingLimits.quality_rating === 'GREEN' ? 'bg-emerald-50 text-emerald-800' : messagingLimits.quality_rating === 'YELLOW' ? 'bg-amber-50 text-amber-800' : messagingLimits.quality_rating === 'RED' ? 'bg-rose-50 text-rose-800' : 'bg-slate-100 text-slate-600'}`}>
                                                    <ShieldCheck className="h-3.5 w-3.5" />
                                                    {messagingLimits.quality_rating ? `${messagingLimits.quality_rating[0]}${messagingLimits.quality_rating.slice(1).toLowerCase()} number quality` : 'Quality unavailable'}
                                                </span>
                                            )}
                                        </div>
                                        {!selectedWaAccount || !messagingLimits ? (
                                            <p className="flex items-center gap-2 px-4 py-4 text-sm text-slate-600" role="status">
                                                {messagingLimitsState === 'loading' && <Loader2 className="h-4 w-4 animate-spin" />}
                                                {!selectedWaAccount ? 'Select a WhatsApp account.' : messagingLimitsState === 'loading' ? 'Fetching from Meta…' : 'Messaging limits are unavailable.'}
                                            </p>
                                        ) : (
                                            <div className="px-4 py-3">
                                                <p className="mb-3 text-xs font-medium text-slate-600">Last 24 hours</p>
                                                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                                                    {[
                                                        ['Meta limit', getMessagingTierLabel(messagingLimits.messaging_limit_tier)],
                                                        ['Estimated usage', messagingLimits.portfolio_usage?.has_observations ? messagingLimits.portfolio_usage.estimated_used.toLocaleString() : null],
                                                        ['Broadcasts accepted', messagingLimits.broadcast_usage?.submitted.toLocaleString()],
                                                        ['Broadcasts delivered', messagingLimits.broadcast_usage?.delivered.toLocaleString()],
                                                    ].map(([label, value]) => (
                                                        <div key={label} className="min-w-0">
                                                            <dt className="text-xs leading-4 text-slate-600">{label}</dt>
                                                            <dd className={`mt-1 font-semibold leading-6 ${value == null ? 'text-xs text-slate-600' : 'text-lg tabular-nums text-slate-900'}`}>{value ?? (label === 'Estimated usage' && messagingLimits.portfolio_usage ? 'Awaiting data' : 'Unavailable')}</dd>
                                                        </div>
                                                    ))}
                                                </dl>
                                            </div>
                                        )}
                                    </section>

                                    <div>
                                        <label className="mb-2 block text-xs md:text-sm font-semibold text-gray-800">Send timing</label>
                                        <div className="grid grid-cols-2 gap-2">
                                            <div>
                                                <button
                                                    type="button"
                                                    onClick={() => setCampaign({ ...campaign, scheduled_at: '' })}
                                                    className={`w-full rounded-lg border px-3 py-2.5 text-left text-sm font-semibold ${!campaign.scheduled_at ? 'border-[#0070d1] bg-[#eef7ff] text-[#0064b7] ring-1 ring-[#0070d1]' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}
                                                >
                                                    Send now
                                                    <span className="mt-0.5 block text-xs font-normal text-gray-500">Start after review</span>
                                                </button>
                                            </div>
                                            <div>
                                                <button
                                                    type="button"
                                                    onClick={() => setCampaign({ ...campaign, scheduled_at: campaign.scheduled_at || new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 16) })}
                                                    className={`w-full rounded-lg border px-3 py-2.5 text-left text-sm font-semibold ${campaign.scheduled_at ? 'border-[#0070d1] bg-[#eef7ff] text-[#0064b7] ring-1 ring-[#0070d1]' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}
                                                >
                                                    Schedule
                                                    <span className="mt-0.5 block text-xs font-normal text-gray-500">Choose date and time</span>
                                                </button>
                                                {campaign.scheduled_at && <div className="relative mt-2 animate-in fade-in slide-in-from-top-1 duration-200">
                                                    <DateTimePicker
                                                        value={campaign.scheduled_at}
                                                        onChange={val => setCampaign({ ...campaign, scheduled_at: val })}
                                                        placeholder="Choose date and time"
                                                    />
                                                </div>}
                                            </div>
                                        </div>
                                    </div>
                                </div>

                            </div>
                        )}

                        {currentStep === 2 && (
                            <div data-tour="broadcast-recipients" className="p-4 sm:p-6 lg:p-8">
                                <div className="mb-5">
                                    <div>
                                        <h2 className="text-xl font-semibold text-gray-950">Select audience</h2>
                                        <p className="mt-1 text-sm text-gray-500">Choose contacts or upload a CSV.</p>
                                    </div>
                                </div>

                                {Number.isFinite(audienceLimit) && (
                                    <p className="mb-3 text-sm text-slate-600">
                                        Maximum per broadcast <strong className="text-slate-900">{audienceLimit.toLocaleString()} unique recipients</strong>
                                    </p>
                                )}

                                <div className="grid gap-3 md:grid-cols-3">
                                    <label className={`
                                        flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border px-4 py-3 transition-colors focus-within:ring-2 focus-within:ring-blue-500 focus-within:ring-offset-2
                                        ${campaign.audience_type === 'saved' ? 'border-[#0070d1] bg-[#eef7ff] ring-1 ring-[#0070d1]/20' : 'border-gray-200 bg-white hover:bg-gray-50'}
                                    `}>
                                        <input
                                            type="radio"
                                            name="audience"
                                            className="sr-only"
                                            checked={campaign.audience_type === 'saved'}
                                            onChange={() => setCampaign({ ...campaign, audience_type: 'saved', audience_tag: '' })}
                                        />
                                        <span className="flex flex-1">
                                            <span className="flex flex-col">
                                                <span className="block text-sm font-semibold text-gray-950">Saved contacts</span>
                                                <span className="mt-1 flex items-center text-sm text-gray-500">
                                                    <Users className="h-4 w-4 mr-1" />
                                                    {isLoading.contacts ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
                                                    {contacts.filter(c => c.saved_at != null).length} saved contacts
                                                </span>
                                            </span>
                                        </span>
                                        <Check className={`h-4 w-4 shrink-0 ${campaign.audience_type === 'saved' ? 'text-[#0070d1]' : 'invisible'}`} />
                                    </label>

                                    <label className={`
                                        flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border px-4 py-3 transition-colors focus-within:ring-2 focus-within:ring-blue-500 focus-within:ring-offset-2
                                        ${campaign.audience_type === 'all' ? 'border-[#0070d1] bg-[#eef7ff] ring-1 ring-[#0070d1]/20' : 'border-gray-200 bg-white hover:bg-gray-50'}
                                    `}>
                                        <input
                                            type="radio"
                                            name="audience"
                                            className="sr-only"
                                            checked={campaign.audience_type === 'all'}
                                            onChange={() => setCampaign({ ...campaign, audience_type: 'all', audience_tag: '' })}
                                        />
                                        <span className="flex flex-1">
                                            <span className="flex flex-col">
                                                <span className="block text-sm font-semibold text-gray-950">All contacts</span>
                                                <span className="mt-1 flex items-center text-sm text-gray-500">
                                                    <Users className="h-4 w-4 mr-1" />
                                                    {isLoading.contacts ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
                                                    {contacts.length} contacts, including synced
                                                </span>
                                            </span>
                                        </span>
                                        <Check className={`h-4 w-4 shrink-0 ${campaign.audience_type === 'all' ? 'text-[#0070d1]' : 'invisible'}`} />
                                    </label>

                                    <label className={`
                                        flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border px-4 py-3 transition-colors focus-within:ring-2 focus-within:ring-blue-500 focus-within:ring-offset-2
                                        ${campaign.audience_type === 'CSV_UPLOAD' ? 'border-[#0070d1] bg-[#eef7ff] ring-1 ring-[#0070d1]/20' : 'border-gray-200 bg-white hover:bg-gray-50'}
                                    `}>
                                        <input
                                            type="radio"
                                            name="audience"
                                            className="sr-only"
                                            checked={campaign.audience_type === 'CSV_UPLOAD'}
                                            onChange={() => setCampaign({ ...campaign, audience_type: 'CSV_UPLOAD', audience_tag: 'CSV_UPLOAD' })}
                                        />
                                        <span className="flex flex-1">
                                            <span className="flex flex-col">
                                                <span className="block text-sm font-semibold text-gray-950">Upload CSV</span>
                                                <span className="mt-1 flex items-center text-sm text-gray-500">
                                                    <FileText className="h-4 w-4 mr-1" />
                                                    {csvData ? `${csvData.length} contacts loaded` : 'Import contacts from a file'}
                                                </span>
                                            </span>
                                        </span>
                                        <Check className={`h-4 w-4 shrink-0 ${campaign.audience_type === 'CSV_UPLOAD' ? 'text-[#0070d1]' : 'invisible'}`} />
                                    </label>

                                    {isLoading.tags ? (
                                        <div className="border border-gray-200 rounded-lg p-4 flex items-center justify-center text-gray-400">
                                            <Loader2 className="w-5 h-5 animate-spin" />
                                        </div>
                                    ) : tags.map((tag) => {
                                        const tagCount = contacts.filter(c => Array.isArray(c.tags) && c.tags.includes(tag)).length;
                                        return (
                                            <label key={tag} className={`
                                                flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border px-4 py-3 transition-colors focus-within:ring-2 focus-within:ring-blue-500 focus-within:ring-offset-2
                                                ${campaign.audience_type === 'tag' && campaign.audience_tag === tag ? 'border-[#0070d1] bg-[#eef7ff] ring-1 ring-[#0070d1]/20' : 'border-gray-200 bg-white hover:bg-gray-50'}
                                            `}>
                                                <input
                                                    type="radio"
                                                    name="audience"
                                                    className="sr-only"
                                                    checked={campaign.audience_type === 'tag' && campaign.audience_tag === tag}
                                                    onChange={() => setCampaign({ ...campaign, audience_type: 'tag', audience_tag: tag })}
                                                />
                                                <span className="flex flex-1">
                                                    <span className="flex flex-col">
                                                        <span className="block text-sm font-semibold text-gray-950">{tag}</span>
                                                        <span className="mt-1 flex items-center text-sm text-gray-500">
                                                            <Users className="h-4 w-4 mr-1" />
                                                            {tagCount} contacts
                                                        </span>
                                                    </span>
                                                </span>
                                                <Check className={`h-4 w-4 shrink-0 ${campaign.audience_type === 'tag' && campaign.audience_tag === tag ? 'text-[#0070d1]' : 'invisible'}`} />
                                            </label>
                                        )
                                    })}

                                    {campaign.audience_type === 'CSV_UPLOAD' && (
                                        <div className="mt-2 rounded-xl border-2 border-dashed border-gray-300 bg-gray-50 p-6 text-center transition-colors hover:border-[#0070d1] md:col-span-3">
                                            <input type="file" accept=".csv" className="hidden" id="csv-upload" onChange={handleFileUpload} />
                                            <label htmlFor="csv-upload" className="cursor-pointer">
                                                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#eef7ff] text-[#0064b7]">
                                                    <FileText className="h-6 w-6" />
                                                </div>
                                                <span className="text-lg font-bold text-[#0064b7] hover:text-[#005ca8]">Click here to upload CSV</span>
                                                <p className="text-sm text-gray-500 mt-2">Make sure it has a "Phone" and "Name" column.</p>
                                            </label>
                                            {csvFileName && (
                                                <div className="mt-4 p-3 bg-indigo-50 border border-indigo-100 rounded-lg inline-block text-indigo-800 font-medium text-sm shadow-sm">
                                                    File Loaded: {csvFileName} <span className="mx-2 text-indigo-300">|</span> {csvData?.length || 0} contacts found
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>

                                <div className="mt-5 overflow-hidden rounded-xl border border-gray-200 bg-white">
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 py-3">
                                        <div>
                                            <h3 className="text-sm font-semibold text-gray-900">Audience preview</h3>
                                            <p className="text-xs text-slate-600" aria-live="polite">
                                                {filteredContacts.length.toLocaleString()} {filteredContacts.length === 1 ? 'recipient' : 'recipients'} selected
                                                {selectedContactKeys && ' · Customized'}
                                            </p>
                                        </div>
                                        {baseAudienceContacts.length > 0 && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setTempSelectedKeys(new Set(audienceOverLimit ? [] : filteredContacts.map(getContactKey)));
                                                    setPopupSearch('');
                                                    setPopupFilter('all');
                                                    setIsContactsPopupOpen(true);
                                                }}
                                                className="rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-[#0064b7] hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-600"
                                            >
                                                Customize list
                                            </button>
                                        )}
                                    </div>
                                    {audienceOverLimit && (
                                        <p role="alert" className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
                                            {audienceLimitMessage} Use Customize list to choose a smaller audience.
                                        </p>
                                    )}
                                    {filteredContacts.length > 0 ? (
                                        <ul className="divide-y divide-gray-100">
                                            {filteredContacts.slice(0, 5).map((contact, index) => (
                                                <li key={contact.id || index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
                                                    <span className="min-w-0 truncate font-medium text-gray-900">{contact.custom_name || contact.name || 'Unknown'}</span>
                                                    <span className="text-xs tabular-nums text-slate-600">{contact.phone || contact.wa_id}</span>
                                                </li>
                                            ))}
                                            {filteredContacts.length > 5 && (
                                                <li className="px-4 py-2.5 text-xs text-slate-600">+{(filteredContacts.length - 5).toLocaleString()} more recipients</li>
                                            )}
                                        </ul>
                                    ) : (
                                        <p className="px-4 py-5 text-sm text-slate-600">{isLoading.contacts ? 'Loading contacts…' : campaign.audience_type === 'CSV_UPLOAD' && !csvData ? 'Upload a CSV to preview recipients.' : 'No recipients selected.'}</p>
                                    )}
                                </div>

                                {/* Custom contacts selection popup modal */}
                                {isContactsPopupOpen && (
                                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-950/40 backdrop-blur-sm animate-fade-in">
                                        <div className="relative w-full max-w-2xl bg-white rounded-2xl shadow-xl border border-gray-100 flex flex-col max-h-[80vh] overflow-hidden">
                                            
                                            {/* Header */}
                                            <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
                                                <div>
                                                    <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                                                        <Users className="h-5 w-5 text-indigo-600" />
                                                        Select contacts
                                                    </h3>
                                                </div>
                                                <button
                                                    type="button"
                                                    aria-label="Close contact picker"
                                                    onClick={() => setIsContactsPopupOpen(false)}
                                                    className="text-gray-400 hover:text-gray-600 hover:bg-gray-100 p-1.5 rounded-lg transition-colors"
                                                >
                                                    <X className="h-5 w-5" />
                                                </button>
                                            </div>

                                            {/* Search and Filters */}
                                            <div className="px-6 py-3 bg-gray-50 border-b border-gray-200 flex flex-col gap-3 sm:flex-row sm:items-center">
                                                <div className="relative flex-1">
                                                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                                                    <input
                                                        type="text"
                                                        aria-label="Search contacts"
                                                        placeholder="Search contacts…"
                                                        value={popupSearch}
                                                        onChange={(e) => setPopupSearch(e.target.value)}
                                                        className="h-10 w-full pl-9 pr-4 text-sm rounded-lg border border-gray-300 bg-white focus:outline-none focus:border-indigo-500 transition-all"
                                                    />
                                                </div>

                                                <div className="flex bg-gray-100 p-1 rounded-lg border border-gray-200/40">
                                                    {[
                                                        { id: 'all', label: 'All' },
                                                        { id: 'sent', label: 'Previously sent' },
                                                        { id: 'unsent', label: 'Not sent' }
                                                    ].map(tab => (
                                                        <button
                                                            key={tab.id}
                                                            type="button"
                                                            aria-pressed={popupFilter === tab.id}
                                                            onClick={() => setPopupFilter(tab.id)}
                                                            className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${popupFilter === tab.id ? 'bg-white shadow-sm text-indigo-700' : 'text-gray-500 hover:text-gray-700'}`}
                                                        >
                                                            {tab.label}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>

                                            {/* Contacts List */}
                                            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2">
                                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 text-xs font-medium text-slate-700">
                                                    <label className="flex items-center gap-2 cursor-pointer select-none">
                                                        <input
                                                            type="checkbox"
                                                            checked={visibleSelectionComplete}
                                                            disabled={!visibleSelectionComplete && (visibleFilteredContacts.length === 0 || tempSelectedKeys.size >= audienceLimit)}
                                                            onChange={(e) => {
                                                                const nextKeys = new Set(tempSelectedKeys);
                                                                if (e.target.checked) {
                                                                    for (const contact of visibleFilteredContacts) {
                                                                        if (nextKeys.size >= audienceLimit) break;
                                                                        nextKeys.add(getContactKey(contact));
                                                                    }
                                                                } else {
                                                                    visibleFilteredContacts.forEach(c => nextKeys.delete(getContactKey(c)));
                                                                }
                                                                setTempSelectedKeys(nextKeys);
                                                            }}
                                                            className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                                                        />
                                                        {visibleSelectionComplete
                                                            ? 'Clear visible selection'
                                                            : `Select visible (up to ${Math.min(visibleFilteredContacts.length, Math.max(0, audienceLimit - tempSelectedKeys.size)).toLocaleString()})`}
                                                    </label>
                                                    <span aria-live="polite" className="tabular-nums">
                                                        {tempSelectedKeys.size.toLocaleString()} selected{Number.isFinite(audienceLimit) && ` / ${audienceLimit.toLocaleString()} max`}
                                                    </span>
                                                </div>

                                                {visibleFilteredContacts.length === 0 ? (
                                                    <div className="py-12 text-center text-xs text-gray-400">No contacts match search or filters.</div>
                                                ) : (
                                                    visibleFilteredContacts.map(c => {
                                                        const key = getContactKey(c);
                                                        const isSelected = tempSelectedKeys.has(key);
                                                        return (
                                                            <label
                                                                key={key}
                                                                className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${isSelected ? 'border-blue-200 bg-blue-50/50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
                                                            >
                                                                <input
                                                                    type="checkbox"
                                                                    checked={isSelected}
                                                                    disabled={!isSelected && tempSelectedKeys.size >= audienceLimit}
                                                                    onChange={() => {
                                                                        const nextKeys = new Set(tempSelectedKeys);
                                                                        if (isSelected) {
                                                                            nextKeys.delete(key);
                                                                        } else {
                                                                            nextKeys.add(key);
                                                                        }
                                                                        setTempSelectedKeys(nextKeys);
                                                                    }}
                                                                    className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 shrink-0"
                                                                />
                                                                <div className="min-w-0 flex-1 flex items-center justify-between gap-4">
                                                                    <div className="min-w-0">
                                                                        <span className="block text-sm font-semibold text-gray-900 truncate">
                                                                            {c.custom_name || c.name || 'Unknown'}
                                                                        </span>
                                                                        <span className="block text-xs tabular-nums text-slate-600 mt-0.5">
                                                                            {c.phone || c.wa_id}
                                                                        </span>
                                                                    </div>
                                                                    <div className="min-w-[76px] shrink-0 text-right">
                                                                        <span className="block text-base font-semibold leading-5 tabular-nums text-slate-900">
                                                                            {Number(c.broadcast_count || 0).toLocaleString()}
                                                                        </span>
                                                                        <span className="block text-xs leading-4 text-slate-600">Broadcasts</span>
                                                                    </div>
                                                                </div>
                                                            </label>
                                                        );
                                                    })
                                                )}
                                            </div>

                                            {/* Footer */}
                                            <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-end gap-3">
                                                <button
                                                    type="button"
                                                    onClick={() => setIsContactsPopupOpen(false)}
                                                    className="h-9 rounded-lg border border-gray-300 bg-white px-4 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition-colors"
                                                >
                                                    Cancel
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (tempSelectedKeys.size > audienceLimit) return;
                                                        setSelectedContactKeys(tempSelectedKeys);
                                                        setIsContactsPopupOpen(false);
                                                    }}
                                                    disabled={tempSelectedKeys.size > audienceLimit}
                                                    className="h-9 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
                                                >
                                                    Save Selection
                                                </button>
                                            </div>

                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {currentStep === 3 && (
                            <div className="grid items-start gap-8 p-5 sm:p-7 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:p-8">
                                    <div className="min-w-0 space-y-7">
                                        {/* Template Selection Panel */}
                                        <div data-tour="broadcast-template" className="space-y-4">
                                            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                                <div>
                                                    <h2 className="text-xl font-semibold tracking-tight text-slate-900">Choose a message template</h2>
                                                </div>
                                                {selectedTemplate && (
                                                    <a href="#broadcast-live-preview" className="w-fit text-sm font-semibold text-blue-700 underline underline-offset-2 lg:hidden">View live preview</a>
                                                )}
                                            </div>

                                            {/* Selected template summary bar (when collapsed) */}
                                            {selectedTemplate && !isTemplatePickerOpen ? (
                                                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/60 px-4 py-3">
                                                    <div className="min-w-0">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <span className="truncate text-sm font-semibold text-slate-900">{selectedTemplate.name}</span>
                                                            <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium capitalize text-slate-600 border border-slate-200">
                                                                {selectedTemplate.category?.toLowerCase() || 'Template'}
                                                            </span>
                                                            <span className="text-xs text-slate-500">{selectedTemplate.language}</span>
                                                            {selectedTemplate.custom_category_name && (
                                                                <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getTemplateCategoryColor(selectedTemplate.custom_category_id || selectedTemplate.custom_category_name).badge}`}>
                                                                    <span className={`h-1.5 w-1.5 rounded-full ${getTemplateCategoryColor(selectedTemplate.custom_category_id || selectedTemplate.custom_category_name).dot}`} />
                                                                    {selectedTemplate.custom_category_name}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => setIsTemplatePickerOpen(true)}
                                                        className="shrink-0 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-50"
                                                    >
                                                        Change template
                                                    </button>
                                                </div>
                                            ) : (
                                                <>
                                                    {/* Single-row Filters and Search */}
                                                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                                                        <div className="relative min-w-0 flex-1">
                                                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                                                            <input
                                                                type="text"
                                                                aria-label="Search templates"
                                                                placeholder="Search templates…"
                                                                value={templateSearchQuery}
                                                                onChange={(e) => setTemplateSearchQuery(e.target.value)}
                                                                className="h-10 w-full rounded-lg bg-slate-100 pl-10 pr-4 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                                                            />
                                                        </div>

                                                        {(templateCategories.length > 0 || customCategoryCounts.UNCATEGORIZED < approvedTemplates.length) && (
                                                            <Listbox value={activeCustomCategory} onChange={setActiveCustomCategory}>
                                                                <div className="relative shrink-0 sm:w-48">
                                                                    <ListboxButton
                                                                        aria-label="Filter by custom category"
                                                                        className="flex h-10 w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 text-left text-xs font-semibold text-slate-700 outline-none transition hover:border-slate-300 focus-visible:ring-2 focus-visible:ring-blue-600"
                                                                    >
                                                                        <span className="flex min-w-0 items-center gap-1.5 truncate">
                                                                            {activeCustomCategory === 'ALL' ? (
                                                                                <>
                                                                                    <Folder className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                                                                    <span className="truncate">All categories ({customCategoryCounts.ALL})</span>
                                                                                </>
                                                                            ) : activeCustomCategory === 'UNCATEGORIZED' ? (
                                                                                <>
                                                                                    <span className="h-2 w-2 shrink-0 rounded-full bg-slate-400" />
                                                                                    <span className="truncate">Uncategorized ({customCategoryCounts.UNCATEGORIZED})</span>
                                                                                </>
                                                                            ) : (() => {
                                                                                const activeCat = templateCategories.find(c => String(c.id) === String(activeCustomCategory));
                                                                                const color = getTemplateCategoryColor(activeCustomCategory);
                                                                                return (
                                                                                    <>
                                                                                        <span className={`h-2 w-2 shrink-0 rounded-full ${color.dot}`} />
                                                                                        <span className="truncate">{activeCat?.name || 'Category'} ({customCategoryCounts[activeCustomCategory] || 0})</span>
                                                                                    </>
                                                                                );
                                                                            })()}
                                                                        </span>
                                                                        <ChevronDown className="size-3.5 shrink-0 text-slate-400" />
                                                                    </ListboxButton>
                                                                    <ListboxOptions
                                                                        anchor="bottom start"
                                                                        className="z-50 max-h-60 w-[var(--button-width)] min-w-52 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg outline-none [--anchor-gap:6px]"
                                                                    >
                                                                        <ListboxOption
                                                                            value="ALL"
                                                                            className="group flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-slate-700 data-[focus]:bg-slate-100 data-[selected]:font-semibold data-[selected]:text-blue-800"
                                                                        >
                                                                            <span className="flex items-center gap-2">
                                                                                <Folder className="h-3.5 w-3.5 text-slate-400" />
                                                                                <span>All categories</span>
                                                                            </span>
                                                                            <span className="text-[11px] text-slate-400">{customCategoryCounts.ALL}</span>
                                                                        </ListboxOption>
                                                                        {templateCategories.map((cat) => {
                                                                            const color = getTemplateCategoryColor(cat.id);
                                                                            return (
                                                                                <ListboxOption
                                                                                    key={cat.id}
                                                                                    value={cat.id}
                                                                                    className="group flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-slate-700 data-[focus]:bg-slate-100 data-[selected]:font-semibold data-[selected]:text-blue-800"
                                                                                >
                                                                                    <span className="flex min-w-0 items-center gap-2">
                                                                                        <span className={`h-2 w-2 shrink-0 rounded-full ${color.dot}`} />
                                                                                        <span className="truncate">{cat.name}</span>
                                                                                    </span>
                                                                                    <span className="text-[11px] text-slate-400">{customCategoryCounts[cat.id] || 0}</span>
                                                                                </ListboxOption>
                                                                            );
                                                                        })}
                                                                        <ListboxOption
                                                                            value="UNCATEGORIZED"
                                                                            className="group flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-slate-600 data-[focus]:bg-slate-100 data-[selected]:font-semibold data-[selected]:text-blue-800"
                                                                        >
                                                                            <span className="flex items-center gap-2">
                                                                                <span className="h-2 w-2 shrink-0 rounded-full bg-slate-400" />
                                                                                <span>Uncategorized</span>
                                                                            </span>
                                                                            <span className="text-[11px] text-slate-400">{customCategoryCounts.UNCATEGORIZED}</span>
                                                                        </ListboxOption>
                                                                    </ListboxOptions>
                                                                </div>
                                                            </Listbox>
                                                        )}

                                                        <div role="group" aria-label="Template category" className="grid h-10 w-full shrink-0 grid-cols-3 gap-0.5 rounded-lg bg-slate-100 p-1 sm:w-auto">
                                                            {[
                                                                { id: 'ALL', label: 'All' },
                                                                { id: 'MARKETING', label: 'Marketing' },
                                                                { id: 'UTILITY', label: 'Utility' }
                                                            ].map(tab => (
                                                                <button
                                                                    key={tab.id}
                                                                    type="button"
                                                                    aria-pressed={templateCategoryFilter === tab.id}
                                                                    onClick={() => setTemplateCategoryFilter(tab.id)}
                                                                    className={`rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                                                                        templateCategoryFilter === tab.id
                                                                            ? 'bg-white font-semibold text-blue-800 shadow-sm'
                                                                            : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'
                                                                    }`}
                                                                >
                                                                    {tab.label}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    </div>

                                                    {/* Grid template scroll list */}
                                                    <div>
                                                        {isLoading.templates ? (
                                                            <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-zinc-900" /></div>
                                                        ) : templates.filter(t => t.status === 'APPROVED').length === 0 ? (
                                                            <div className="space-y-4 rounded-xl bg-slate-50 p-6 text-center">
                                                                <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center border border-zinc-150 text-zinc-450 mx-auto shadow-sm">
                                                                    <FileText className="h-4.5 w-4.5" />
                                                                </div>
                                                                <div className="space-y-1">
                                                                    <h3 className="text-sm font-bold text-zinc-900">No Approved Templates</h3>
                                                                    <p className="text-xs text-zinc-500 max-w-sm mx-auto leading-relaxed font-sans">
                                                                        Without approved message templates, you cannot launch a broadcast campaign. Message templates must first be created and submitted to Meta for verification.
                                                                    </p>
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => navigate('/templates')}
                                                                    className="inline-flex items-center gap-1.5 h-9 rounded-lg bg-black text-white px-4 text-xs font-semibold shadow-sm hover:bg-zinc-800 transition-all active:scale-[0.98]"
                                                                >
                                                                    <span>Manage Templates</span>
                                                                    <ArrowRight className="h-3.5 w-3.5" />
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <div className="grid max-h-[280px] grid-cols-1 gap-2.5 overflow-y-auto p-0.5 sm:grid-cols-2">
                                                                {filteredApprovedTemplates.map((tpl) => {
                                                                    const tplBody = tpl.components?.find(component => component.type === 'BODY')?.text || '';
                                                                    const tplVars = parseVars(tpl.components);
                                                                    const tplHeaderFmt = String(tpl.components?.find(c => c.type === 'HEADER')?.format || '').toUpperCase();
                                                                    const tplNeedsSetup = tplVars.length > 0 || ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(tplHeaderFmt) || parseDynamicUrlButtons(tpl.components).length > 0;
                                                                    return (
                                                                        <button
                                                                            type="button"
                                                                            key={tpl.id || tpl.name}
                                                                            onClick={() => {
                                                                                setHeaderMediaUrl('');
                                                                                setCustomTexts({});
                                                                                setCampaign({
                                                                                    ...campaign,
                                                                                    template_name: tpl.name,
                                                                                    template_language: tpl.language,
                                                                                    variable_mapping: cleanTemplateMapping(campaign.variable_mapping)
                                                                                });
                                                                                if (tplNeedsSetup) {
                                                                                    setIsTemplatePickerOpen(false);
                                                                                }
                                                                            }}
                                                                            aria-pressed={campaign.template_name === tpl.name && campaign.template_language === tpl.language}
                                                                            className={`flex min-h-28 min-w-0 flex-col gap-1.5 rounded-xl border p-3.5 text-left transition-all focus-visible:outline-2 focus-visible:outline-blue-600 ${
                                                                                campaign.template_name === tpl.name && campaign.template_language === tpl.language
                                                                                    ? 'border-blue-300 bg-blue-50/80 text-blue-950 ring-1 ring-blue-500/20'
                                                                                    : 'border-slate-200/80 bg-white text-slate-900 hover:border-slate-300 hover:bg-slate-50/70'
                                                                            }`}
                                                                        >
                                                                            <span className="flex w-full items-start justify-between gap-2">
                                                                                <span className="min-w-0 line-clamp-1 break-words text-sm font-semibold leading-snug" title={tpl.name}>{tpl.name}</span>
                                                                                {campaign.template_name === tpl.name && campaign.template_language === tpl.language && <Check className="mt-0.5 size-4 shrink-0 text-blue-700" />}
                                                                            </span>
                                                                            <span className="line-clamp-2 break-words text-xs leading-relaxed text-slate-600">
                                                                                {tplBody || 'No preview'}
                                                                            </span>
                                                                            <span className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-[11px] text-slate-500">
                                                                                <span className="capitalize">{tpl.category?.toLowerCase() || 'Template'}</span>
                                                                                <span>{tpl.language}</span>
                                                                                {tpl.custom_category_name && (
                                                                                    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getTemplateCategoryColor(tpl.custom_category_id || tpl.custom_category_name).badge}`}>
                                                                                        <span className={`h-1.5 w-1.5 rounded-full ${getTemplateCategoryColor(tpl.custom_category_id || tpl.custom_category_name).dot}`} />
                                                                                        {tpl.custom_category_name}
                                                                                    </span>
                                                                                )}
                                                                            </span>
                                                                        </button>
                                                                    );
                                                                })}
                                                                {filteredApprovedTemplates.length === 0 && (
                                                                    <div className="text-xs text-zinc-500 text-center py-8 col-span-full">
                                                                        No approved templates found matching filters.
                                                                    </div>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                </>
                                            )}
                                        </div>

                                        {/* Content Setup Panel */}
                                        {selectedTemplate && (variables.length > 0 || needsHeaderMedia || dynamicUrlButtons.length > 0) && (() => {
                                            const isHeaderReady = !needsHeaderMedia || Boolean(headerMediaUrl.trim());
                                            const areUrlsReady = dynamicUrlButtons.every((b) =>
                                                Boolean((campaign.variable_mapping[`_button_url_${b.index}`] || campaign.variable_mapping[`button_url_${b.index}`] || '').trim())
                                            );
                                            const isContentReady = mappedVariableCount === variables.length && isHeaderReady && areUrlsReady;
                                            return (
                                            <div className="space-y-4">
                                                <div className="flex items-start justify-between gap-3">
                                                    <div>
                                                        <h2 className="text-base font-bold text-slate-900">Content setup</h2>
                                                        <p className="mt-0.5 text-sm text-slate-600">
                                                            {variables.length ? "Map template placeholders to contact fields or fixed values." : "Complete the required media and link details below."}
                                                        </p>
                                                    </div>
                                                    <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                                                        isContentReady
                                                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                            : 'border-amber-200 bg-amber-50 text-amber-700'
                                                    }`}>
                                                        {variables.length
                                                            ? `${mappedVariableCount}/${variables.length} mapped`
                                                            : isContentReady ? 'Ready' : 'Action needed'}
                                                    </span>
                                                </div>

                                                <div className="space-y-5">
                                                    {needsHeaderMedia && (
                                                        <div className="rounded-xl border border-zinc-150 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.01)] space-y-4">
                                                            <div className="flex items-start gap-3">
                                                                <div className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded bg-zinc-50 text-zinc-800 border border-zinc-200">
                                                                    <FileText className="h-4 w-4" />
                                                                </div>
                                                                <div className="min-w-0 flex-1">
                                                                    <div className="flex items-center gap-2">
                                                                        <h3 className="text-xs font-bold text-zinc-900 font-sans">Template header</h3>
                                                                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase text-amber-700 border border-amber-100">Required</span>
                                                                    </div>
                                                                    <p className="mt-1 text-[11px] text-zinc-400 font-sans leading-relaxed">
                                                                        This approved template has a {selectedHeaderFormat.toLowerCase()} header. Meta requires one public media URL for every send.
                                                                    </p>
                                                                </div>
                                                            </div>
                                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                                                                <div className="flex flex-col gap-2">
                                                                    <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-zinc-200 bg-zinc-50/50 px-4 py-4 text-center transition-all hover:border-zinc-400 hover:bg-zinc-50 active:scale-[0.98]">
                                                                        {isHeaderUploading ? (
                                                                            <Loader2 className="h-5 w-5 animate-spin text-zinc-850" />
                                                                        ) : (
                                                                            <Upload className="h-5 w-5 text-zinc-800" />
                                                                        )}
                                                                        <span className="mt-2 text-xs font-semibold text-zinc-800">
                                                                            {isHeaderUploading ? 'Uploading...' : `Upload ${selectedHeaderFormat.toLowerCase()}`}
                                                                        </span>
                                                                        <input
                                                                            type="file"
                                                                            className="hidden"
                                                                            accept={selectedHeaderFormat === 'IMAGE' ? 'image/jpeg,image/png' : selectedHeaderFormat === 'VIDEO' ? 'video/mp4,video/3gpp' : '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip'}
                                                                            disabled={isHeaderUploading}
                                                                            onChange={(e) => handleHeaderMediaUpload(e.target.files?.[0])}
                                                                        />
                                                                    </label>
                                                                    <p className="text-[10px] text-zinc-500 font-sans leading-tight text-center">
                                                                        {selectedHeaderFormat === 'IMAGE' && 'Max 5 MB · JPG or PNG only (WebP & GIF not supported)'}
                                                                        {selectedHeaderFormat === 'VIDEO' && 'Max 16 MB · MP4 or 3GP only'}
                                                                        {selectedHeaderFormat === 'DOCUMENT' && 'Max 100 MB · PDF, DOC, XLS, PPT, TXT, ZIP'}
                                                                    </p>
                                                                </div>
                                                                <div className="flex flex-col justify-start">
                                                                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">Media URL</label>
                                                                    <div className="relative">
                                                                        <LinkIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                                                                        <input
                                                                            type="url"
                                                                            required
                                                                            placeholder="https://..."
                                                                            className={`h-10 w-full rounded-lg border pl-9 pr-3 text-sm text-slate-900 outline-none transition ${
                                                                                headerMediaUrl.trim() 
                                                                                    ? 'border-slate-200 bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15' 
                                                                                    : 'border-amber-300 bg-amber-50/30 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/15'
                                                                            }`}
                                                                            value={headerMediaUrl}
                                                                            onChange={(e) => syncHeaderMediaUrl(e.target.value)}
                                                                        />
                                                                    </div>
                                                                    <p className="mt-2 flex items-start gap-1 text-xs text-slate-500 leading-normal">
                                                                        <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-slate-400" />
                                                                        {selectedHeaderFormat === 'IMAGE' && 'Direct HTTPS URL ending in .jpg or .png'}
                                                                        {selectedHeaderFormat === 'VIDEO' && 'Direct HTTPS URL ending in .mp4 or .3gp'}
                                                                        {selectedHeaderFormat === 'DOCUMENT' && 'Direct HTTPS URL to public document'}
                                                                    </p>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    )}

                                                    {dynamicUrlButtons.map((button) => {
                                                        const rawVal = campaign.variable_mapping[`_button_url_${button.index}`] || campaign.variable_mapping[`button_url_${button.index}`] || '';
                                                        const isField = rawVal.startsWith('field:');
                                                        const selectedField = isField ? rawVal : '';
                                                        const fixedText = !isField ? rawVal : '';

                                                        return (
                                                            <div key={`button-url-${button.index}`} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                                                                <div className="mb-3 flex items-center justify-between gap-2">
                                                                    <span className="text-xs font-semibold text-slate-900">
                                                                        Website button: {button.text}
                                                                    </span>
                                                                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                                                                        Dynamic link
                                                                    </span>
                                                                </div>

                                                                <div className="space-y-3">
                                                                    <div>
                                                                        <label className="mb-1.5 block text-xs font-medium text-slate-700">
                                                                            Use a contact field
                                                                        </label>
                                                                        <Listbox
                                                                            value={selectedField}
                                                                            onChange={(val) => handleButtonUrlParamChange(button.index, val)}
                                                                        >
                                                                            <ListboxButton className="flex h-10 w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 text-left text-sm text-slate-800 outline-none transition hover:border-slate-300 focus-visible:ring-2 focus-visible:ring-blue-600">
                                                                                <span className={`truncate ${selectedField ? 'text-slate-900' : 'text-slate-500'}`}>
                                                                                    {selectedField ? selectedField.slice(6) : 'Select a contact field (optional)'}
                                                                                </span>
                                                                                <ChevronDown className="size-4 shrink-0 text-slate-400" />
                                                                            </ListboxButton>
                                                                            <ListboxOptions
                                                                                anchor="bottom start"
                                                                                aria-label={`Contact field for ${button.text}`}
                                                                                className="z-50 max-h-56 w-[var(--button-width)] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg outline-none [--anchor-gap:6px]"
                                                                            >
                                                                                <ListboxOption
                                                                                    value=""
                                                                                    className="group flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-sm text-slate-600 data-[focus]:bg-slate-100 data-[selected]:font-semibold data-[selected]:text-blue-800"
                                                                                >
                                                                                    <span>None (use fixed value below)</span>
                                                                                    <Check className="invisible size-4 shrink-0 group-data-[selected]:visible" />
                                                                                </ListboxOption>
                                                                                {availableCustomFields.length > 0 ? (
                                                                                    availableCustomFields.map(field => (
                                                                                        <ListboxOption
                                                                                            key={field}
                                                                                            value={`field:${field}`}
                                                                                            className="group flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-sm text-slate-700 data-[focus]:bg-slate-100 data-[selected]:font-semibold data-[selected]:text-blue-800"
                                                                                        >
                                                                                            <span className="min-w-0 break-all">{field}</span>
                                                                                            <Check className="invisible size-4 shrink-0 group-data-[selected]:visible" />
                                                                                        </ListboxOption>
                                                                                    ))
                                                                                ) : (
                                                                                    <div className="px-2.5 py-2 text-xs text-slate-400">
                                                                                        No custom contact fields found. Enter a fixed value below.
                                                                                    </div>
                                                                                )}
                                                                            </ListboxOptions>
                                                                        </Listbox>
                                                                    </div>

                                                                    <div className="relative flex items-center py-0.5">
                                                                        <div className="flex-grow border-t border-slate-100"></div>
                                                                        <span className="mx-2.5 flex-shrink text-xs text-slate-400">or enter a fixed value</span>
                                                                        <div className="flex-grow border-t border-slate-100"></div>
                                                                    </div>

                                                                    <div>
                                                                        <input
                                                                            type="text"
                                                                            placeholder={`e.g. promo-2026 or tracking code`}
                                                                            className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                                                                            value={fixedText}
                                                                            onChange={(e) => handleButtonUrlParamChange(button.index, e.target.value)}
                                                                        />
                                                                    </div>
                                                                </div>

                                                                <p className="mt-2.5 text-xs text-slate-500 leading-relaxed">
                                                                    Link pattern: <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">{button.url}</code>
                                                                </p>
                                                            </div>
                                                        );
                                                    })}

                                                    {variables.length > 0 && (
                                                        <div className="border-t border-zinc-100 pt-4">
                                                            <h3 className="text-sm font-semibold text-zinc-900 font-sans">Body variables</h3>
                                                        </div>
                                                    )}

                                                    {variables.length > 0 ? variables.map((variable) => (
                                                        <div key={variable.key} className="w-full max-w-md rounded-xl bg-slate-50 p-4">
                                                            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                                                <p className="text-sm font-semibold text-slate-900">{variable.label}</p>
                                                                {isVariableMapped(variable) ? (
                                                                    <span className="text-[10px] font-mono tracking-wider font-semibold text-zinc-650 bg-zinc-100 px-2 py-0.5 rounded uppercase">Mapped</span>
                                                                ) : (
                                                                    <span className="text-[10px] font-mono tracking-wider font-semibold text-amber-600 bg-amber-50 px-2 py-0.5 rounded uppercase">Required</span>
                                                                )}
                                                            </div>

                                                            <div className="flex flex-wrap gap-2">
                                                                {[
                                                                    ['name', 'Contact name'],
                                                                    ['phone', 'Phone number'],
                                                                    ['email', 'Email address'],
                                                                    ['custom', 'Fixed text']
                                                                ].map(([value, label]) => (
                                                                    <button
                                                                        key={value}
                                                                        type="button"
                                                                        aria-pressed={campaign.variable_mapping[variable.key] === value}
                                                                        onClick={() => handleVariableMapChange(variable.key, value)}
                                                                        className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                                                                            campaign.variable_mapping[variable.key] === value 
                                                                                ? 'bg-blue-100 font-semibold text-blue-900'
                                                                                : 'bg-white text-slate-700 hover:bg-slate-200'
                                                                        }`}
                                                                    >
                                                                        {label}
                                                                    </button>
                                                                ))}
                                                            </div>

                                                            {availableCustomFields.length > 0 && (
                                                                <div className="mt-3">
                                                                    <label htmlFor={`broadcast-variable-field-${variable.key}`} className="mb-1 block text-xs font-medium text-slate-700">Other contact field</label>
                                                                    <Listbox
                                                                        value={campaign.variable_mapping[variable.key]?.startsWith('field:') ? campaign.variable_mapping[variable.key].slice(6) : ''}
                                                                        onChange={field => handleVariableMapChange(variable.key, `field:${field}`)}
                                                                    >
                                                                        <ListboxButton
                                                                            id={`broadcast-variable-field-${variable.key}`}
                                                                            className="flex h-10 w-full max-w-60 items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 text-left text-sm text-slate-800 outline-none hover:border-slate-300 focus-visible:ring-2 focus-visible:ring-blue-600"
                                                                        >
                                                                            <span className="truncate">
                                                                                {campaign.variable_mapping[variable.key]?.startsWith('field:')
                                                                                    ? campaign.variable_mapping[variable.key].slice(6)
                                                                                    : 'Choose contact field'}
                                                                            </span>
                                                                            <ChevronDown className="size-4 shrink-0 text-slate-500" />
                                                                        </ListboxButton>
                                                                        <ListboxOptions
                                                                            anchor="bottom start"
                                                                            aria-label={`Contact field for ${variable.token}`}
                                                                            className="z-50 max-h-56 w-[var(--button-width)] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg outline-none [--anchor-gap:6px]"
                                                                        >
                                                                            {availableCustomFields.map(field => (
                                                                                <ListboxOption key={field} value={field} className="group flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-sm text-slate-700 data-[focus]:bg-slate-100 data-[selected]:font-semibold data-[selected]:text-blue-800">
                                                                                    <span className="min-w-0 break-all">{field}</span>
                                                                                    <Check className="invisible size-4 shrink-0 group-data-[selected]:visible" />
                                                                                </ListboxOption>
                                                                            ))}
                                                                        </ListboxOptions>
                                                                    </Listbox>
                                                                </div>
                                                            )}

                                                            {campaign.variable_mapping[variable.key] === 'custom' && (
                                                                <div className="mt-3">
                                                                    <label htmlFor={`broadcast-variable-text-${variable.key}`} className="mb-1 block text-xs font-medium text-slate-700">Fixed value</label>
                                                                    <input
                                                                        type="text"
                                                                        placeholder={`Value for ${variable.token}`}
                                                                        id={`broadcast-variable-text-${variable.key}`}
                                                                        className="h-9 w-full max-w-72 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600"
                                                                        value={customTexts[variable.key] || ''}
                                                                        onChange={e => setCustomTexts({ ...customTexts, [variable.key]: e.target.value })}
                                                                    />
                                                                    <p className="mt-1 text-[10px] text-zinc-400 leading-normal">Every recipient will receive this same value.</p>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )) : null}
                                                </div>
                                            </div>
                                            );
                                        })()}
                                    </div>
                                <aside className="min-w-0 space-y-3 lg:sticky lg:top-6">
                                    <h2 id="broadcast-live-preview" className="scroll-mt-24 text-base font-semibold text-slate-900">Live preview</h2>
                                    {renderLivePreview()}
                                </aside>
                            </div>
                        )}

                        {currentStep === 4 && (
                            <div data-tour="broadcast-cost" className="mx-auto grid max-w-5xl gap-8 p-4 sm:p-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(360px,1.1fr)] lg:p-8">
                                <div className="min-w-0 space-y-3 lg:sticky lg:top-6 lg:self-start"><h2 className="text-base font-semibold text-slate-900">Message preview</h2>{renderLivePreview()}</div>
                                <div className="space-y-5">
                                <div>
                                    <h2 className="text-2xl font-semibold text-gray-950">Review and launch</h2>
                                    <p className="mt-2 text-sm text-gray-500">
                                        Confirm the campaign details before sending to <strong>{filteredContacts.length} contacts</strong>.
                                    </p>
                                </div>

                                {selectedTemplate?.components?.find(component => component.type === 'BUTTONS')?.buttons?.some(button => button.type === 'QUICK_REPLY') && <TemplateQuickReplyCoverage buttons={selectedTemplate.components.find(component => component.type === 'BUTTONS').buttons} accountId={campaign.wa_account_id} />}

                                <div className="grid gap-3 text-left text-sm sm:grid-cols-2">
                                    <button type="button" onClick={() => setCurrentStep(1)} className="rounded-xl border border-gray-200 bg-gray-50 p-4 text-left hover:border-[#b9dcfb] hover:bg-[#f5faff]">
                                        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Setup</span>
                                        <span className="mt-2 block font-semibold text-gray-950">{campaign.name}</span>
                                        <span className="mt-1 block text-xs text-gray-500">{selectedWaAccount?.display_phone_number || selectedWaAccount?.name}</span>
                                    </button>
                                    <button type="button" onClick={() => setCurrentStep(2)} className="rounded-xl border border-gray-200 bg-gray-50 p-4 text-left hover:border-[#b9dcfb] hover:bg-[#f5faff]">
                                        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Audience</span>
                                        <span className="mt-2 block font-semibold text-gray-950">{filteredContacts.length} recipients</span>
                                        <span className="mt-1 block text-xs text-gray-500">{campaign.audience_type === 'CSV_UPLOAD' ? 'CSV upload' : campaign.audience_tag || campaign.audience_type}</span>
                                    </button>
                                    <button type="button" onClick={() => setCurrentStep(3)} className="rounded-xl border border-gray-200 bg-gray-50 p-4 text-left hover:border-[#b9dcfb] hover:bg-[#f5faff]">
                                        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Message</span>
                                        <span className="mt-2 block truncate font-semibold text-gray-950">{campaign.template_name}</span>
                                        <span className="mt-1 block text-xs text-gray-500">{mappedVariableCount}/{variables.length} variables mapped</span>
                                    </button>
                                    <button type="button" onClick={() => setCurrentStep(1)} className="rounded-xl border border-gray-200 bg-gray-50 p-4 text-left hover:border-[#b9dcfb] hover:bg-[#f5faff]">
                                        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Timing</span>
                                        <span className="mt-2 block font-semibold text-gray-950">{campaign.scheduled_at ? 'Scheduled' : 'Send immediately'}</span>
                                        <span className="mt-1 block text-xs text-gray-500">{campaign.scheduled_at ? format(new Date(campaign.scheduled_at), 'PPp') : 'Starts after launch'}</span>
                                    </button>
                                </div>

                                <div className={`rounded-xl border p-4 text-left ${billingEstimate?.can_launch ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'
                                    }`}>
                                    <div className="mb-3 flex items-center justify-between gap-3">
                                        <div className="flex items-center gap-2">
                                            <Wallet className={`h-4 w-4 ${billingEstimate?.can_launch ? 'text-green-700' : 'text-amber-700'}`} />
                                            <h3 className={`text-sm font-bold ${billingEstimate?.can_launch ? 'text-green-950' : 'text-amber-950'}`}>
                                                Billing estimate
                                            </h3>
                                        </div>
                                        {isEstimating && <Loader2 className="h-4 w-4 animate-spin text-gray-500" />}
                                    </div>

                                    {estimateError ? (
                                        <p className="text-sm text-red-700">{estimateError}</p>
                                    ) : billingEstimate ? (
                                        <div className="space-y-2 text-sm">
                                            <div className="flex justify-between">
                                                <span className="text-gray-600">Template category</span>
                                                <span className="font-semibold capitalize text-gray-950">{billingEstimate.category}</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-gray-600">Recipients</span>
                                                <span className="font-semibold text-gray-950">{billingEstimate.audience_count}</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-gray-600">Rate</span>
                                                <span className="font-semibold text-gray-950">{formatINRFromPaise(billingEstimate.rate_paise)} / message</span>
                                            </div>
                                            <div className="flex justify-between border-t border-black/10 pt-2">
                                                <span className="font-semibold text-gray-700">Estimated cost</span>
                                                <span className="font-bold text-gray-950">{formatINRFromPaise(billingEstimate.estimated_cost_paise)}</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-gray-600">Wallet balance</span>
                                                <span className={`font-semibold ${billingEstimate.enough_wallet ? 'text-green-700' : 'text-red-700'}`}>
                                                    {formatINRFromPaise(billingEstimate.wallet_balance_paise)}
                                                </span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-gray-600">After launch</span>
                                                <span className={`font-semibold ${billingEstimate.wallet_after_paise >= 0 ? 'text-gray-950' : 'text-red-700'}`}>
                                                    {formatINRFromPaise(billingEstimate.wallet_after_paise)}
                                                </span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-gray-600">Plan broadcasts</span>
                                                <span className={`font-semibold ${billingEstimate.plan?.allowed ? 'text-gray-950' : 'text-red-700'}`}>
                                                    {billingEstimate.plan?.broadcasts_per_month < 0
                                                        ? 'Unlimited'
                                                        : `${billingEstimate.plan?.broadcasts_used_this_month || 0}/${billingEstimate.plan?.broadcasts_per_month || 0} used`}
                                                </span>
                                            </div>
                                            {!billingEstimate.enough_wallet && (
                                                <p className="rounded-lg bg-white/70 p-3 text-xs font-medium leading-5 text-red-700">
                                                    Recharge your wallet before launching. You need {formatINRFromPaise(billingEstimate.estimated_cost_paise - billingEstimate.wallet_balance_paise)} more for this campaign.
                                                </p>
                                            )}
                                            {!billingEstimate.plan?.allowed && (
                                                <p className="rounded-lg bg-white/70 p-3 text-xs font-medium leading-5 text-red-700">
                                                    Your monthly broadcast limit has been reached. Upgrade your plan to continue.
                                                </p>
                                            )}
                                        </div>
                                    ) : (
                                        <p className="text-sm text-gray-600">Estimate loading...</p>
                                    )}
                                    <button
                                        data-tour="broadcast-send"
                                        disabled={audienceOverLimit || isSending || isEstimating || (billingEstimate && !billingEstimate.can_launch)}
                                        onClick={handleLaunch}
                                        className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#0070d1] px-5 text-base font-semibold text-white shadow-sm transition-colors hover:bg-[#0064b7] disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        {isSending ? (
                                            <><Loader2 className="w-5 h-5 animate-spin" /> {campaign.scheduled_at ? 'Scheduling...' : `Sending to ${filteredContacts.length} contacts...`}</>
                                        ) : (
                                            campaign.scheduled_at ? 'Schedule Campaign' : 'Launch Campaign Now'
                                        )}
                                    </button>
                                </div>
                            </div>
                        </div>
                        )}
                        </div>

                        {/* Navigation */}
                        <div className="flex items-center justify-between gap-3 border-t border-gray-200 bg-gray-50 px-4 py-4 md:px-6 rounded-b-2xl mt-auto">
                            <button
                                onClick={handleBack}
                                disabled={currentStep === 1 || isSending}
                                className="h-10 rounded-full border border-gray-300 px-5 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                Back
                            </button>
                            <span className="hidden text-xs font-medium text-gray-500 sm:block">
                                Step {currentStep} of {STEPS.length}: {STEPS[currentStep - 1]?.name}
                            </span>

                            {currentStep < 4 && (
                                <button
                                    onClick={handleNext}
                                    disabled={currentStep === 2 && audienceOverLimit}
                                    className="flex h-10 items-center gap-2 rounded-full bg-[#0070d1] px-5 text-sm font-semibold text-white hover:bg-[#0064b7] disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    Continue <ArrowRight className="h-4 w-4" />
                                </button>
                            )}
                        </div>
                    </div>
                    {currentStep === 1 && (
                        <section aria-labelledby="broadcast-limit-details" className="rounded-2xl border border-slate-200 bg-white px-5 py-5 md:px-7">
                            <h3 id="broadcast-limit-details" className="text-sm font-semibold text-slate-900">WhatsApp messaging limit details</h3>
                            <div className="mt-4 grid gap-5 text-sm leading-6 text-slate-600 md:grid-cols-2">
                                <div className="space-y-2">
                                    <p><strong className="text-slate-900">Campaign requirements.</strong> Use a connected Meta account and an approved template.</p>
                                    <p><strong className="text-slate-900">Rolling 24-hour limit.</strong> Meta counts unique recipients reached outside their service window across the business portfolio.</p>
                                    <p><strong className="text-slate-900">Estimated usage.</strong> Includes eligible deliveries observed from CRM and WhatsAppPilot. Webhook coverage may be partial.</p>
                                    <p><strong className="text-slate-900">Accepted and delivered.</strong> These counts cover broadcasts for the selected number.</p>
                                </div>
                                <div className="space-y-2">
                                    <h4 className="font-semibold text-slate-900">How to increase your limit</h4>
                                    <p>To reach 2,000, verify your business with Meta or your onboarding partner, or deliver high-quality templates to 2,000 unique recipients outside service windows in 30 days.</p>
                                    <p>From 2,000 onwards, Meta checks quality and whether you used at least half your current limit in the past 7 days.</p>
                                    {messagingLimits?.portfolio_usage?.unclassified > 0 && (
                                        <p>{messagingLimits.portfolio_usage.unclassified.toLocaleString()} deliveries await matching send receipts.</p>
                                    )}
                                    {messagingLimits?.fetched_at && (
                                        <p className="text-xs">Meta last checked {format(new Date(messagingLimits.fetched_at), 'MMM d, h:mm a')}.</p>
                                    )}
                                    <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs font-semibold text-blue-700">
                                        <a className="underline underline-offset-2" href="https://business.facebook.com/wa/manage/home/" target="_blank" rel="noreferrer">Open WhatsApp Manager</a>
                                        <button type="button" onClick={() => setActiveTab('history')} className="underline underline-offset-2">View campaign history</button>
                                    </div>
                                </div>
                            </div>
                        </section>
                    )}
                </div>
            )}
            
            <Modal isOpen={!!broadcastAgainCamp} onClose={() => setBroadcastAgainCamp(null)} title="Duplicate Campaign">
                <div className="space-y-5 mt-2">
                    <p className="text-sm text-gray-600 leading-relaxed">
                        How would you like to set up the audience for this campaign? You can reuse the previous recipient list or select a new one.
                    </p>
                    <div className="flex gap-3 justify-end pt-2">
                        <button
                            onClick={() => {
                                handleBroadcastAgain(broadcastAgainCamp, 'other');
                                setBroadcastAgainCamp(null);
                            }}
                            className="px-4 py-2 text-sm font-semibold text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors shadow-sm"
                        >
                            Select New Audience
                        </button>
                        <button
                            onClick={() => {
                                handleBroadcastAgain(broadcastAgainCamp, 'same');
                                setBroadcastAgainCamp(null);
                            }}
                            className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors shadow-sm"
                        >
                            Reuse Previous Audience
                        </button>
                    </div>
                </div>
            </Modal>
        </div>
    )
}
