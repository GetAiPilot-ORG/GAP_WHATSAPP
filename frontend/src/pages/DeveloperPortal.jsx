import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Crown,
  Eye,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Webhook,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import clsx from 'clsx';
import { useAuth } from '../context/AuthContext';
import { useWhatsAppAccounts } from '../context/WhatsAppAccountContext';
import { useDialog } from '../context/DialogContext';
import { BACKEND_URL } from '../config/api';
import { createDeveloperApiClient } from '../services/developerApiService';
import {
  isDeveloperApiSidebarEnabled,
  setDeveloperApiSidebarEnabled,
  subscribeDeveloperApiSidebarChange,
} from '../utils/developerSidebarPreference';
import SecretRevealModal from '../components/developer/SecretRevealModal';
import DeveloperQuickstartTab from '../components/developer/DeveloperQuickstartTab';

const ACCESS_PRESETS = [
  {
    id: 'messaging',
    label: 'Send Messages',
    badge: 'Recommended',
    description: 'Send WhatsApp messages & check delivery',
    icon: MessageSquare,
    scopes: ['accounts:read', 'messages:send', 'messages:read'],
  },
  {
    id: 'readonly',
    label: 'Read Only',
    description: 'View chats, contacts & connection health',
    icon: Eye,
    scopes: ['accounts:read', 'conversations:read', 'messages:read', 'contacts:read'],
  },
  {
    id: 'full',
    label: 'Full Access',
    description: 'Messages, chats, contacts & webhooks',
    icon: Layers,
    scopes: [
      'accounts:read',
      'messages:send',
      'messages:read',
      'conversations:read',
      'conversations:write',
      'contacts:read',
      'contacts:write',
      'webhooks:read',
      'webhooks:manage',
    ],
  },
];

const EVENT_LABELS = {
  'message.received': 'Inbound customer WhatsApp message (includes contact phone & name)',
  'message.sent': 'Outbound message sent (API, dashboard, flow, or bot)',
  'message.status_updated': 'Delivery receipt update (sent / delivered / read / failed)',
  'message.reaction': 'Emoji reaction added or removed on a message',
  'conversation.updated': 'Conversation status, labels, assignment, or AI bot changed',
  'contact.updated': 'Contact created or updated (name, tags, custom fields)',
  'account.connected': 'WhatsApp QR account connected',
  'account.disconnected': 'WhatsApp QR account disconnected (reconnect required)',
};

const HTTP_METHOD_STYLE = {
  GET: 'bg-emerald-50 text-emerald-800 border-emerald-200/70',
  POST: 'bg-[#eef7ff] text-[#0064b7] border-[#cfe5fb]',
  PATCH: 'bg-amber-50 text-amber-800 border-amber-200/70',
  PUT: 'bg-amber-50 text-amber-800 border-amber-200/70',
  DELETE: 'bg-rose-50 text-rose-700 border-rose-200/70',
};

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getKeyStatus(key) {
  if (key.revoked_at) {
    return { id: 'revoked', label: 'Revoked', dot: 'bg-rose-500', text: 'text-rose-700' };
  }
  if (key.expires_at && new Date(key.expires_at).getTime() <= Date.now()) {
    return { id: 'expired', label: 'Expired', dot: 'bg-slate-400', text: 'text-slate-600' };
  }
  if (key.expires_at) {
    return { id: 'expiring', label: 'Expiring', dot: 'bg-amber-500', text: 'text-amber-700' };
  }
  return { id: 'active', label: 'Active', dot: 'bg-emerald-500', text: 'text-emerald-700' };
}

function getHttpStatusTone(status) {
  if (!status) return 'bg-slate-100 text-slate-600';
  if (status >= 200 && status < 300) return 'bg-emerald-50 text-emerald-700';
  if (status === 429) return 'bg-amber-50 text-amber-800';
  if (status >= 400 && status < 500) return 'bg-orange-50 text-orange-700';
  return 'bg-rose-50 text-rose-700';
}

function TableSkeleton({ rows = 5, cols = 6 }) {
  return (
    <div className="divide-y divide-slate-100">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="grid items-center gap-4 px-5 py-4" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }).map((__, c) => (
            <div
              key={c}
              className={clsx(
                'h-3.5 animate-pulse rounded bg-slate-100',
                c === 0 ? 'w-3/4' : c === cols - 1 ? 'ml-auto w-1/2' : 'w-2/3',
              )}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

const MODAL_SHADOW = { boxShadow: '0 24px 48px -12px rgba(15, 23, 42, 0.18)' };

export default function DeveloperPortal() {
  const navigate = useNavigate();
  const { session, userRole, apiCall } = useAuth();
  const { accounts: waAccounts } = useWhatsAppAccounts();
  const { confirmDialog } = useDialog();

  const isAdmin = userRole === 'owner' || userRole === 'admin';
  const devApi = useMemo(() => createDeveloperApiClient(apiCall), [apiCall]);
  const apiV1Base = `${BACKEND_URL}/api/v1`;

  const [entitlement, setEntitlement] = useState(null);
  const [checkingEntitlement, setCheckingEntitlement] = useState(true);
  const [activeTab, setActiveTab] = useState('keys');
  const [copiedBase, setCopiedBase] = useState(false);
  const [copiedInlineId, setCopiedInlineId] = useState(null);
  const [pinnedInSidebar, setPinnedInSidebar] = useState(() => isDeveloperApiSidebarEnabled());

  useEffect(() => {
    return subscribeDeveloperApiSidebarChange((enabled) => {
      setPinnedInSidebar(enabled);
    });
  }, []);

  const handleToggleSidebarPin = () => {
    const next = setDeveloperApiSidebarEnabled(!pinnedInSidebar);
    setPinnedInSidebar(next);
    toast.success(next ? 'Developer API pinned to sidebar' : 'Developer API hidden from sidebar');
  };

  // Client-side UI filters (no backend changes)
  const [keySearch, setKeySearch] = useState('');
  const [keyStatusFilter, setKeyStatusFilter] = useState('all'); // all | active | revoked
  const [keyEnvFilter, setKeyEnvFilter] = useState('all'); // all | live | test
  const [expandedKeyId, setExpandedKeyId] = useState(null);

  const [logSearch, setLogSearch] = useState('');
  const [logStatusFilter, setLogStatusFilter] = useState('all'); // all | 2xx | 4xx | 5xx

  // Data state
  const [availableScopes, setAvailableScopes] = useState([]);
  const [availableEvents, setAvailableEvents] = useState([]);
  const [apiKeys, setApiKeys] = useState([]);
  const [webhooks, setWebhooks] = useState([]);
  const [apiLogs, setApiLogs] = useState([]);

  const [loadingKeys, setLoadingKeys] = useState(true);
  const [loadingWebhooks, setLoadingWebhooks] = useState(true);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Secret reveal modal state (cleared immediately on close)
  const [secretModal, setSecretModal] = useState({
    open: false,
    title: '',
    subtitle: '',
    secretLabel: 'Secret',
    secretValue: '',
    notice: '',
    extraInfo: '',
  });

  // Create API Key modal
  const [showCreateKey, setShowCreateKey] = useState(false);
  const [creatingKey, setCreatingKey] = useState(false);
  const [showCustomScopes, setShowCustomScopes] = useState(false);
  const [showAdvancedKeyOpts, setShowAdvancedKeyOpts] = useState(false);
  const [keyForm, setKeyForm] = useState({
    name: '',
    environment: 'live',
    scopes: ['accounts:read', 'messages:send', 'messages:read'],
    allowedWaAccountIds: [],
    ipAllowlistText: '',
    rateLimitPerMinute: 120,
    expiresInDays: '',
  });

  const openCreateKeyModal = () => {
    setShowCustomScopes(false);
    setShowAdvancedKeyOpts(false);
    setShowCreateKey(true);
  };

  // Rotate API Key modal
  const [rotateTargetKey, setRotateTargetKey] = useState(null);
  const [rotateGraceHours, setRotateGraceHours] = useState(24);
  const [rotatingKey, setRotatingKey] = useState(false);

  // Create / Edit Webhook modal
  const [showWebhookModal, setShowWebhookModal] = useState(false);
  const [editingWebhook, setEditingWebhook] = useState(null);
  const [savingWebhook, setSavingWebhook] = useState(false);
  const [webhookForm, setWebhookForm] = useState({
    name: '',
    url: '',
    events: ['message.received', 'message.status_updated'],
    waAccountIds: [],
  });
  const [testingWebhookId, setTestingWebhookId] = useState(null);

  // Webhook deliveries modal
  const [deliveriesWebhook, setDeliveriesWebhook] = useState(null);
  const [deliveries, setDeliveries] = useState([]);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);
  const [replayingId, setReplayingId] = useState(null);

  const loadKeysAndScopes = useCallback(async () => {
    if (!session?.access_token || !isAdmin) return;
    setLoadingKeys(true);
    try {
      const [scopes, keys] = await Promise.all([devApi.getScopes(), devApi.listApiKeys()]);
      setAvailableScopes(scopes);
      setApiKeys(keys);
      setLoadError('');
    } catch (err) {
      setLoadError(err.message || 'Failed to load API keys');
    } finally {
      setLoadingKeys(false);
    }
  }, [session?.access_token, isAdmin, devApi]);

  const loadWebhooksAndEvents = useCallback(async () => {
    if (!session?.access_token || !isAdmin) return;
    setLoadingWebhooks(true);
    try {
      const [events, hooks] = await Promise.all([devApi.getWebhookEvents(), devApi.listWebhooks()]);
      setAvailableEvents(events);
      setWebhooks(hooks);
    } catch (err) {
      setLoadError((prev) => prev || (err.message || 'Failed to load webhooks'));
    } finally {
      setLoadingWebhooks(false);
    }
  }, [session?.access_token, isAdmin, devApi]);

  const loadLogs = useCallback(async () => {
    if (!session?.access_token || !isAdmin) return;
    setLoadingLogs(true);
    try {
      const logs = await devApi.listApiLogs(100);
      setApiLogs(logs);
    } catch (err) {
      toast.error(err.message || 'Failed to load API logs');
    } finally {
      setLoadingLogs(false);
    }
  }, [session?.access_token, isAdmin, devApi]);

  useEffect(() => {
    if (!session?.access_token || !isAdmin) return;
    let cancelled = false;
    setCheckingEntitlement(true);
    devApi
      .getEntitlement()
      .then((res) => {
        if (cancelled) return;
        setEntitlement(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err.message || 'Could not verify Developer API plan entitlement');
        setEntitlement({ allowed: true, current_plan: '' });
      })
      .finally(() => {
        if (!cancelled) setCheckingEntitlement(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session?.access_token, isAdmin, devApi]);

  useEffect(() => {
    if (session?.access_token && isAdmin && entitlement?.allowed) {
      loadKeysAndScopes();
      loadWebhooksAndEvents();
      loadLogs();
    }
  }, [session?.access_token, isAdmin, entitlement?.allowed, loadKeysAndScopes, loadWebhooksAndEvents, loadLogs]);

  const metrics = useMemo(() => {
    const activeKeys = apiKeys.filter(
      (k) => !k.revoked_at && (!k.expires_at || new Date(k.expires_at).getTime() > Date.now()),
    ).length;
    const revokedOrExpiredKeys = Math.max(0, apiKeys.length - activeKeys);
    const activeWebhooks = webhooks.filter((w) => w.is_active).length;
    const totalLogs = apiLogs.length;
    const okLogs = apiLogs.filter((l) => l.status_code >= 200 && l.status_code < 400).length;
    const errorLogs = totalLogs - okLogs;
    const successRate = totalLogs > 0 ? Math.round((okLogs / totalLogs) * 100) : 100;
    return { activeKeys, revokedOrExpiredKeys, activeWebhooks, totalLogs, errorLogs, successRate };
  }, [apiKeys, webhooks, apiLogs]);

  const accountNameById = useMemo(() => {
    const map = new Map();
    for (const acc of waAccounts || []) {
      map.set(acc.id, acc.name || acc.display_phone_number || acc.phone_number_id || acc.id.slice(0, 8));
    }
    return map;
  }, [waAccounts]);

  const filteredApiKeys = useMemo(() => {
    const q = keySearch.trim().toLowerCase();
    return apiKeys.filter((key) => {
      const status = getKeyStatus(key);
      if (keyStatusFilter === 'active' && (status.id === 'revoked' || status.id === 'expired')) return false;
      if (keyStatusFilter === 'revoked' && status.id !== 'revoked' && status.id !== 'expired') return false;
      if (keyEnvFilter !== 'all' && key.environment !== keyEnvFilter) return false;
      if (!q) return true;
      return (
        (key.name || '').toLowerCase().includes(q) ||
        (key.key_prefix || '').toLowerCase().includes(q) ||
        (key.scopes || []).some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [apiKeys, keySearch, keyStatusFilter, keyEnvFilter]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return apiLogs.filter((log) => {
      const code = Number(log.status_code || 0);
      if (logStatusFilter === '2xx' && (code < 200 || code >= 300)) return false;
      if (logStatusFilter === '4xx' && (code < 400 || code >= 500)) return false;
      if (logStatusFilter === '5xx' && code < 500) return false;
      if (!q) return true;
      return (
        (log.path || '').toLowerCase().includes(q) ||
        (log.method || '').toLowerCase().includes(q) ||
        (log.request_id || '').toLowerCase().includes(q) ||
        (log.error_code || '').toLowerCase().includes(q)
      );
    });
  }, [apiLogs, logSearch, logStatusFilter]);

  const copyInline = async (value, id, label = 'Copied') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedInlineId(id);
      toast.success(label);
      setTimeout(() => setCopiedInlineId((curr) => (curr === id ? null : curr)), 1600);
    } catch {
      toast.error('Failed to copy');
    }
  };

  const handleCopyBaseUrl = async () => {
    try {
      await navigator.clipboard.writeText(apiV1Base);
      setCopiedBase(true);
      toast.success('API v1 Base URL copied');
      setTimeout(() => setCopiedBase(false), 1800);
    } catch {
      toast.error('Failed to copy');
    }
  };

  // --- API KEY ACTIONS ---
  const toggleScope = (scope) => {
    setKeyForm((prev) => {
      const exists = prev.scopes.includes(scope);
      return {
        ...prev,
        scopes: exists ? prev.scopes.filter((s) => s !== scope) : [...prev.scopes, scope],
      };
    });
  };

  const toggleKeyAccount = (accountId) => {
    setKeyForm((prev) => {
      const exists = prev.allowedWaAccountIds.includes(accountId);
      return {
        ...prev,
        allowedWaAccountIds: exists
          ? prev.allowedWaAccountIds.filter((id) => id !== accountId)
          : [...prev.allowedWaAccountIds, accountId],
      };
    });
  };

  const handleCreateKey = async (e) => {
    e.preventDefault();
    if (!keyForm.name.trim()) {
      toast.error('Please enter a name for this API key');
      return;
    }
    if (keyForm.scopes.length === 0) {
      toast.error('Select at least one permission scope (Principle of Least Privilege)');
      return;
    }

    setCreatingKey(true);
    try {
      const ipAllowlist = keyForm.ipAllowlistText
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      let expiresAt = null;
      if (keyForm.expiresInDays && Number(keyForm.expiresInDays) > 0) {
        expiresAt = new Date(Date.now() + Number(keyForm.expiresInDays) * 24 * 60 * 60 * 1000).toISOString();
      }

      const created = await devApi.createApiKey({
        name: keyForm.name.trim(),
        environment: keyForm.environment,
        scopes: keyForm.scopes,
        allowed_wa_account_ids: keyForm.allowedWaAccountIds.length > 0 ? keyForm.allowedWaAccountIds : null,
        ip_allowlist: ipAllowlist.length > 0 ? ipAllowlist : null,
        rate_limit_per_minute: Number(keyForm.rateLimitPerMinute) || 120,
        expires_at: expiresAt,
      });

      setShowCreateKey(false);
      setKeyForm({
        name: '',
        environment: 'live',
        scopes: ['accounts:read', 'messages:send', 'messages:read'],
        allowedWaAccountIds: [],
        ipAllowlistText: '',
        rateLimitPerMinute: 120,
        expiresInDays: '',
      });

      setSecretModal({
        open: true,
        title: 'API Key Created',
        subtitle: created?.key?.name || '',
        secretLabel: 'Bearer API Key',
        secretValue: created?.api_key || '',
        notice: created?.notice,
        extraInfo: `Prefix: ${created?.key?.key_prefix || ''} • Rate limit: ${created?.key?.rate_limit_per_minute || 120} req/min`,
      });
      await loadKeysAndScopes();
    } catch (err) {
      toast.error(err.message || 'Could not create API key');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleConfirmRotate = async () => {
    if (!rotateTargetKey) return;
    setRotatingKey(true);
    try {
      const rotated = await devApi.rotateApiKey(rotateTargetKey.id, Number(rotateGraceHours));
      setRotateTargetKey(null);
      setSecretModal({
        open: true,
        title: 'API Key Rotated',
        subtitle: rotated?.key?.name || rotateTargetKey.name,
        secretLabel: 'New Bearer API Key',
        secretValue: rotated?.api_key || '',
        notice: rotated?.notice,
        extraInfo:
          Number(rotateGraceHours) === 0
            ? 'Previous key was revoked immediately.'
            : `Previous key stays active until ${formatDateTime(rotated?.old_key_expires_at)} (${rotateGraceHours}h grace window).`,
      });
      await loadKeysAndScopes();
    } catch (err) {
      toast.error(err.message || 'Could not rotate API key');
    } finally {
      setRotatingKey(false);
    }
  };

  const handleRevokeKey = async (key) => {
    const confirmed = await confirmDialog(
      'Any server or integration using this API key will immediately receive 401 API_KEY_REVOKED. This cannot be undone.',
      {
        title: `Revoke "${key.name}"?`,
        confirmLabel: 'Revoke Immediately',
        tone: 'danger',
      },
    );
    if (!confirmed) return;

    try {
      await devApi.revokeApiKey(key.id);
      toast.success(`Revoked API key "${key.name}"`);
      await loadKeysAndScopes();
    } catch (err) {
      toast.error(err.message || 'Failed to revoke API key');
    }
  };

  // --- WEBHOOK ACTIONS ---
  const openCreateWebhook = () => {
    setEditingWebhook(null);
    setWebhookForm({
      name: '',
      url: '',
      events: ['message.received', 'message.status_updated'],
      waAccountIds: [],
    });
    setShowWebhookModal(true);
  };

  const openEditWebhook = (hook) => {
    setEditingWebhook(hook);
    setWebhookForm({
      name: hook.name || '',
      url: hook.url || '',
      events: Array.isArray(hook.events) ? hook.events : [],
      waAccountIds: Array.isArray(hook.wa_account_ids) ? hook.wa_account_ids : [],
    });
    setShowWebhookModal(true);
  };

  const toggleWebhookEvent = (ev) => {
    setWebhookForm((prev) => {
      const exists = prev.events.includes(ev);
      return {
        ...prev,
        events: exists ? prev.events.filter((e) => e !== ev) : [...prev.events, ev],
      };
    });
  };

  const toggleWebhookAccount = (accountId) => {
    setWebhookForm((prev) => {
      const exists = prev.waAccountIds.includes(accountId);
      return {
        ...prev,
        waAccountIds: exists
          ? prev.waAccountIds.filter((id) => id !== accountId)
          : [...prev.waAccountIds, accountId],
      };
    });
  };

  const handleSaveWebhook = async (e) => {
    e.preventDefault();
    if (!webhookForm.name.trim() || !webhookForm.url.trim()) {
      toast.error('Webhook name and HTTPS URL are required');
      return;
    }
    if (webhookForm.events.length === 0) {
      toast.error('Select at least one event');
      return;
    }

    setSavingWebhook(true);
    try {
      if (editingWebhook) {
        await devApi.updateWebhook(editingWebhook.id, {
          name: webhookForm.name.trim(),
          url: webhookForm.url.trim(),
          events: webhookForm.events,
          wa_account_ids: webhookForm.waAccountIds.length > 0 ? webhookForm.waAccountIds : null,
        });
        toast.success('Webhook updated');
        setShowWebhookModal(false);
      } else {
        const created = await devApi.createWebhook({
          name: webhookForm.name.trim(),
          url: webhookForm.url.trim(),
          events: webhookForm.events,
          wa_account_ids: webhookForm.waAccountIds.length > 0 ? webhookForm.waAccountIds : null,
        });
        setShowWebhookModal(false);
        setSecretModal({
          open: true,
          title: 'Webhook Endpoint Created',
          subtitle: created?.webhook?.url || '',
          secretLabel: 'HMAC-SHA256 Signing Secret',
          secretValue: created?.signing_secret || '',
          notice: created?.warning,
          extraInfo: 'Verify incoming X-GAP-Signature headers against raw request bodies with this secret.',
        });
      }
      await loadWebhooksAndEvents();
    } catch (err) {
      toast.error(err.message || 'Could not save webhook');
    } finally {
      setSavingWebhook(false);
    }
  };

  const handleToggleWebhookActive = async (hook) => {
    try {
      await devApi.updateWebhook(hook.id, { is_active: !hook.is_active });
      toast.success(hook.is_active ? 'Webhook paused' : 'Webhook resumed (failure counter reset)');
      await loadWebhooksAndEvents();
    } catch (err) {
      toast.error(err.message || 'Failed to update webhook status');
    }
  };

  const handleTestWebhook = async (hook) => {
    setTestingWebhookId(hook.id);
    try {
      const res = await devApi.testWebhook(hook.id);
      if (res?.ok) {
        toast.success(`Test ping delivered: HTTP ${res.http_status} in ${res.latency_ms}ms`);
      } else {
        toast.error(`Test ping failed: ${res?.error || `HTTP ${res?.http_status || 'error'}`}`);
      }
      await loadWebhooksAndEvents();
    } catch (err) {
      toast.error(err.message || 'Test webhook failed');
    } finally {
      setTestingWebhookId(null);
    }
  };

  const handleRotateWebhookSecret = async (hook) => {
    const confirmed = await confirmDialog(
      'A new whsec_ secret will be generated immediately. Update your webhook server right away so signature verification continues passing.',
      {
        title: `Rotate signing secret for "${hook.name}"?`,
        confirmLabel: 'Rotate Secret',
        tone: 'warning',
      },
    );
    if (!confirmed) return;

    try {
      const rotated = await devApi.rotateWebhookSecret(hook.id);
      setSecretModal({
        open: true,
        title: 'Webhook Signing Secret Rotated',
        subtitle: hook.url,
        secretLabel: 'New Signing Secret',
        secretValue: rotated?.signing_secret || '',
        notice: rotated?.warning,
      });
      await loadWebhooksAndEvents();
    } catch (err) {
      toast.error(err.message || 'Failed to rotate webhook secret');
    }
  };

  const handleDeleteWebhook = async (hook) => {
    const confirmed = await confirmDialog(
      'Deliveries to this URL will stop immediately and its delivery history will be removed.',
      {
        title: `Delete webhook "${hook.name}"?`,
        confirmLabel: 'Delete Webhook',
        tone: 'danger',
      },
    );
    if (!confirmed) return;

    try {
      await devApi.deleteWebhook(hook.id);
      toast.success('Webhook deleted');
      await loadWebhooksAndEvents();
    } catch (err) {
      toast.error(err.message || 'Failed to delete webhook');
    }
  };

  const openDeliveries = async (hook) => {
    setDeliveriesWebhook(hook);
    setLoadingDeliveries(true);
    try {
      const rows = await devApi.listWebhookDeliveries(hook.id, 50);
      setDeliveries(rows);
    } catch (err) {
      toast.error(err.message || 'Failed to fetch deliveries');
    } finally {
      setLoadingDeliveries(false);
    }
  };

  const handleReplayDelivery = async (deliveryId) => {
    setReplayingId(deliveryId);
    try {
      const res = await devApi.replayWebhookDelivery(deliveryId);
      if (res?.ok) {
        toast.success(`Replayed successfully (HTTP ${res.http_status}, ${res.latency_ms}ms)`);
      } else {
        toast.error(`Replay failed: ${res?.error || 'Endpoint returned error'}`);
      }
      if (deliveriesWebhook) {
        const rows = await devApi.listWebhookDeliveries(deliveriesWebhook.id, 50);
        setDeliveries(rows);
      }
      await loadWebhooksAndEvents();
    } catch (err) {
      toast.error(err.message || 'Replay failed');
    } finally {
      setReplayingId(null);
    }
  };

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-lg px-6 py-20 text-center">
        <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <h1 className="text-base font-semibold text-slate-900">Owner or Admin access required</h1>
        <p className="mt-1.5 text-sm text-slate-500">
          Only organization owners and admins can manage Public API keys, webhooks, and request logs.
        </p>
      </div>
    );
  }

  if (checkingEntitlement) {
    return (
      <div className="mx-auto max-w-[1680px] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-7 w-48 animate-pulse rounded bg-gray-200/80" />
            <div className="h-3.5 w-80 animate-pulse rounded bg-gray-100" />
          </div>
          <div className="h-9 w-64 animate-pulse rounded-full bg-gray-100" />
        </div>
        <div className="h-16 animate-pulse rounded-lg border border-[#e8edf3] bg-white" />
        <div className="rounded-lg border border-[#e8edf3] bg-white">
          <TableSkeleton rows={5} cols={6} />
        </div>
      </div>
    );
  }

  if (entitlement && !entitlement.allowed) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 bg-slate-50/60 px-6 py-8 sm:px-10">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-800">
                <Lock className="h-5 w-5" />
              </div>
              <span className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700">
                <Crown className="h-3 w-3 text-amber-600" />
                WP Pro & GAP Enterprise Feature
              </span>
            </div>
            <h1 className="mt-4 text-xl font-semibold tracking-[-0.02em] text-slate-900">
              Unlock Public Developer API & White-Label Sync
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-600">
              Your workspace is currently on{' '}
              <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs font-medium text-slate-800">
                {entitlement.current_plan || 'Free Plan'}
              </span>
              . Upgrade to <strong className="font-semibold text-slate-900">WP Pro</strong> (standalone WhatsApp) or{' '}
              <strong className="font-semibold text-slate-900">GAP Enterprise</strong> (All-in-One GetAiPilot) to generate API keys, connect external CRMs, and build white-label integrations.
            </p>
          </div>

          <div className="space-y-6 px-6 py-6 sm:px-10">
            <div className="grid gap-px overflow-hidden rounded-md border border-slate-200 bg-slate-200 sm:grid-cols-2">
              <div className="bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">WP Pro</span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                    Individual Plan
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  Best if you only need WhatsApp Pilot with full Public API, signed webhooks, templates, media upload, and white-label QR connect.
                </p>
              </div>

              <div className="bg-slate-50/70 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">GAP Enterprise</span>
                  <span className="rounded bg-slate-200/80 px-2 py-0.5 text-[10px] font-medium text-slate-800">
                    All-in-One Combo
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  Full GetAiPilot ecosystem bundle (WhatsApp + AI Calling + CRM + Telegram + Instagram) with unrestricted Developer API access.
                </p>
              </div>
            </div>

            <div className="grid gap-2.5 text-xs text-slate-700 sm:grid-cols-2">
              {[
                'Scoped Bearer API keys with zero-downtime rotation',
                'Real-time HMAC-SHA256 webhooks with automatic retries',
                'Live 2-way chat, contact, template & media sync',
                'White-label WhatsApp QR connect & disconnect via API',
              ].map((perk) => (
                <div key={perk} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span>{perk}</span>
                </div>
              ))}
            </div>

            <div className="flex items-center pt-1">
              <button
                type="button"
                onClick={() => navigate('/billing')}
                className="fp-button-primary"
              >
                <span>Upgrade plan</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1680px] space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-[28px] font-light leading-tight tracking-normal text-black">
              Developer API
            </h1>
            <span className="rounded border border-[#cfe5fb] bg-[#eef7ff] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0064b7]">
              v1
            </span>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-gray-600">
            Manage scoped Bearer keys, HMAC-signed webhook endpoints, and live request logs.
          </p>
        </div>

        <div data-tour="dev-base-url" className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleToggleSidebarPin}
            className={clsx(
              'inline-flex h-[36px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors',
              pinnedInSidebar
                ? 'border-[#cfe5fb] bg-[#eef7ff] text-[#0064b7]'
                : 'border-[#e8edf3] bg-white text-gray-600 hover:border-[#cfe5fb] hover:text-[#0064b7]',
            )}
            title={pinnedInSidebar ? 'Click to hide from sidebar' : 'Click to show in left sidebar'}
          >
            <span
              className={clsx(
                'h-1.5 w-1.5 rounded-full',
                pinnedInSidebar ? 'bg-[#0070d1]' : 'bg-gray-300',
              )}
            />
            {pinnedInSidebar ? 'Shown in sidebar' : 'Pin to sidebar'}
          </button>

          <button
            type="button"
            onClick={handleCopyBaseUrl}
            className="group inline-flex max-w-full items-center overflow-hidden rounded-lg border border-[#e8edf3] bg-white text-xs transition-colors hover:border-[#cfe5fb]"
            title={`Copy ${apiV1Base}`}
          >
            <span className="border-r border-[#e8edf3] bg-[#f5f7fa] px-2.5 py-2 font-medium text-gray-500">
              Base URL
            </span>
            <code className="max-w-[260px] truncate px-2.5 py-2 font-mono text-[11.5px] text-gray-900 sm:max-w-none">
              {apiV1Base}
            </code>
            <span className="pr-2.5 text-gray-400 transition-colors group-hover:text-[#0070d1]">
              {copiedBase ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            </span>
          </button>

          {activeTab === 'webhooks' ? (
            <button
              data-tour="dev-primary-action"
              type="button"
              onClick={openCreateWebhook}
              className="fp-button-primary"
            >
              <Plus className="h-4 w-4" />
              Add webhook
            </button>
          ) : (
            <button
              data-tour="dev-primary-action"
              type="button"
              onClick={openCreateKeyModal}
              className="fp-button-primary"
            >
              <Plus className="h-4 w-4" />
              Create API key
            </button>
          )}
        </div>
      </div>

      {/* Migration / Load Warning */}
      {loadError ? (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200/90 bg-amber-50/80 px-4 py-3 text-xs text-amber-950">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">Developer API backend notice</p>
            <p className="mt-0.5 text-amber-900">{loadError}</p>
            <p className="mt-1 text-[11px] text-amber-800">
              If this is your first setup, make sure both Public API SQL migrations have been executed in Supabase.
            </p>
          </div>
        </div>
      ) : null}

      {/* Unified Telemetry Rail */}
      <div data-tour="dev-telemetry" className="grid grid-cols-2 divide-y divide-[#e8edf3] overflow-hidden rounded-lg border border-[#e8edf3] bg-white md:grid-cols-4 md:divide-x md:divide-y-0">
        <button
          type="button"
          onClick={() => setActiveTab('keys')}
          className="flex flex-col items-start px-5 py-3.5 text-left transition-colors hover:bg-slate-50/70"
        >
          <span className="text-[11px] font-medium text-slate-500">Active API keys</span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-[22px] font-semibold leading-none tabular-nums text-slate-900">
              {metrics.activeKeys}
            </span>
            <span className="text-[11px] tabular-nums text-slate-400">
              of {apiKeys.length} total
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('webhooks')}
          className="flex flex-col items-start px-5 py-3.5 text-left transition-colors hover:bg-slate-50/70"
        >
          <span className="text-[11px] font-medium text-slate-500">Active webhooks</span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-[22px] font-semibold leading-none tabular-nums text-slate-900">
              {metrics.activeWebhooks}
            </span>
            <span className="text-[11px] tabular-nums text-slate-400">
              {webhooks.length} configured
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('logs')}
          className="flex flex-col items-start px-5 py-3.5 text-left transition-colors hover:bg-slate-50/70"
        >
          <span className="text-[11px] font-medium text-slate-500">Recent requests</span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-[22px] font-semibold leading-none tabular-nums text-slate-900">
              {metrics.totalLogs}
            </span>
            <span className="text-[11px] text-slate-400">latest 100 calls</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('logs');
            if (metrics.errorLogs > 0) setLogStatusFilter('4xx');
          }}
          className="flex flex-col items-start px-5 py-3.5 text-left transition-colors hover:bg-slate-50/70"
        >
          <span className="text-[11px] font-medium text-slate-500">Success rate</span>
          <div className="mt-1 flex items-center gap-2">
            <span
              className={clsx(
                'h-2 w-2 rounded-full',
                metrics.successRate >= 98
                  ? 'bg-emerald-500'
                  : metrics.successRate >= 90
                  ? 'bg-amber-500'
                  : 'bg-rose-500',
              )}
            />
            <span className="text-[22px] font-semibold leading-none tabular-nums text-slate-900">
              {metrics.successRate}%
            </span>
            <span className="text-[11px] tabular-nums text-slate-400">
              {metrics.errorLogs > 0 ? `${metrics.errorLogs} errors` : 'HTTP 2xx/3xx'}
            </span>
          </div>
        </button>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e8edf3]">
        <div data-tour="dev-tabs" className="flex gap-1 overflow-x-auto" role="tablist" aria-label="Developer API sections">
          {[
            { id: 'keys', label: 'API Keys', icon: KeyRound, count: metrics.activeKeys },
            { id: 'webhooks', label: 'Webhooks', icon: Webhook, count: metrics.activeWebhooks },
            { id: 'logs', label: 'Request Logs', icon: Activity, count: metrics.totalLogs },
            { id: 'docs', label: 'Quickstart & Docs', icon: BookOpen },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={clsx(
                  'relative -mb-px inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-[13px] font-medium transition-colors',
                  active
                    ? 'border-[#0070d1] text-[#0064b7]'
                    : 'border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-800',
                )}
              >
                <Icon className={clsx('h-3.5 w-3.5', active ? 'text-[#0070d1]' : 'text-gray-400')} />
                <span>{tab.label}</span>
                {typeof tab.count === 'number' ? (
                  <span
                    className={clsx(
                      'rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums',
                      active ? 'bg-[#eef7ff] text-[#0064b7]' : 'bg-gray-100 text-gray-500',
                    )}
                  >
                    {tab.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {activeTab === 'logs' ? (
          <div className="pb-2">
            <button
              type="button"
              onClick={loadLogs}
              disabled={loadingLogs}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={clsx('h-3.5 w-3.5 text-slate-500', loadingLogs && 'animate-spin')} />
              Refresh
            </button>
          </div>
        ) : null}
      </div>

      {/* TAB 1: API KEYS */}
      {activeTab === 'keys' ? (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          {/* Toolbar: search & filters */}
          {apiKeys.length > 0 ? (
            <div className="flex flex-col gap-2.5 border-b border-slate-200 bg-slate-50/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs">
                  {[
                    { id: 'all', label: `All (${apiKeys.length})` },
                    { id: 'active', label: `Active (${metrics.activeKeys})` },
                    { id: 'revoked', label: `Revoked (${metrics.revokedOrExpiredKeys})` },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setKeyStatusFilter(opt.id)}
                      className={clsx(
                        'rounded px-2.5 py-1 font-medium transition-colors',
                        keyStatusFilter === opt.id
                          ? 'bg-[#0070d1] text-white'
                          : 'text-gray-600 hover:text-gray-900',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs">
                  {[
                    { id: 'all', label: 'All env' },
                    { id: 'live', label: 'Live' },
                    { id: 'test', label: 'Test' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setKeyEnvFilter(opt.id)}
                      className={clsx(
                        'rounded px-2 py-1 font-medium transition-colors',
                        keyEnvFilter === opt.id
                          ? 'bg-slate-100 text-slate-900'
                          : 'text-slate-500 hover:text-slate-800',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={keySearch}
                  onChange={(e) => setKeySearch(e.target.value)}
                  placeholder="Search name, prefix, or scope..."
                  className="w-full rounded-md border border-[#e8edf3] bg-white py-1.5 pl-8 pr-3 text-xs text-gray-900 placeholder:text-gray-400 outline-none transition focus:border-[#0070d1] focus:ring-2 focus:ring-[#0070d1]/10"
                />
              </div>
            </div>
          ) : null}

          {loadingKeys ? (
            <TableSkeleton rows={5} cols={6} />
          ) : apiKeys.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600">
                <KeyRound className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-slate-900">No API keys created yet</h3>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-slate-500">
                Create a scoped Bearer API key to let your CRM, ERP, or backend send WhatsApp messages and read conversations securely.
              </p>
              <button
                type="button"
                onClick={openCreateKeyModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#0070d1] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0064b7]"
              >
                <Plus className="h-3.5 w-3.5" />
                Create your first API key
              </button>
            </div>
          ) : filteredApiKeys.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-slate-500">
              <p>No API keys match your current filter.</p>
              <button
                type="button"
                onClick={() => {
                  setKeySearch('');
                  setKeyStatusFilter('all');
                  setKeyEnvFilter('all');
                }}
                className="mt-2 font-medium text-slate-900 underline underline-offset-2 hover:text-slate-700"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/40 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Key</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Permissions</th>
                    <th className="px-4 py-2.5 font-medium">Limits & access</th>
                    <th className="px-4 py-2.5 font-medium">Last used</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredApiKeys.map((key) => {
                    const status = getKeyStatus(key);
                    const isRevoked = Boolean(key.revoked_at);
                    const isExpanded = expandedKeyId === key.id;
                    const scopeCount = (key.scopes || []).length;
                    return (
                      <tr
                        key={key.id}
                        className={clsx(
                          'group transition-colors',
                          isRevoked ? 'bg-slate-50/35 text-slate-500' : 'hover:bg-slate-50/70',
                        )}
                      >
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex items-center gap-2">
                            <span
                              className={clsx(
                                'font-medium',
                                isRevoked ? 'text-slate-600' : 'text-slate-900',
                              )}
                            >
                              {key.name}
                            </span>
                            <span
                              className={clsx(
                                'rounded px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase',
                                key.environment === 'test'
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'bg-slate-100 text-slate-600',
                              )}
                            >
                              {key.environment}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-1.5">
                            <code
                              className="font-mono text-[11px] text-slate-500"
                              title="Prefix only — the full API key is shown once when created. Rotate the key if you need a new secret."
                            >
                              {key.key_prefix}••••••••
                            </code>
                            <button
                              type="button"
                              onClick={() => copyInline(key.key_prefix, `prefix-${key.id}`, 'Key prefix copied')}
                              className="rounded p-0.5 text-slate-400 opacity-0 transition hover:bg-slate-200/70 hover:text-slate-700 focus:opacity-100 group-hover:opacity-100"
                              title="Copy key prefix"
                              aria-label={`Copy prefix for ${key.name}`}
                            >
                              {copiedInlineId === `prefix-${key.id}` ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 align-top">
                          <div className="inline-flex items-center gap-1.5">
                            <span className={clsx('h-1.5 w-1.5 rounded-full', status.dot)} />
                            <span className={clsx('font-medium', status.text)}>{status.label}</span>
                          </div>
                          {key.expires_at && !isRevoked ? (
                            <div className="mt-1 text-[11px] tabular-nums text-slate-400">
                              Exp {formatDateTime(key.expires_at)}
                            </div>
                          ) : null}
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <button
                            type="button"
                            onClick={() => setExpandedKeyId(isExpanded ? null : key.id)}
                            className="inline-flex items-center gap-1 text-left text-xs font-medium text-slate-700 transition-colors hover:text-slate-900"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                            )}
                            <span className="tabular-nums">{scopeCount} scopes</span>
                          </button>

                          {!isExpanded ? (
                            <div className="mt-1 flex max-w-[260px] flex-wrap gap-1">
                              {(key.scopes || []).slice(0, 2).map((sc) => (
                                <span
                                  key={sc}
                                  className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
                                >
                                  {sc}
                                </span>
                              ))}
                              {scopeCount > 2 ? (
                                <span className="px-1 py-0.5 text-[10px] text-slate-400">
                                  +{scopeCount - 2} more
                                </span>
                              ) : null}
                            </div>
                          ) : (
                            <div className="mt-2 flex max-w-xs flex-wrap gap-1 rounded-md border border-slate-200 bg-slate-50 p-2">
                              {(key.scopes || []).map((sc) => (
                                <span
                                  key={sc}
                                  className="rounded border border-slate-200/80 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700"
                                >
                                  {sc}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5 align-top text-[11px] text-slate-600">
                          <div className="font-medium tabular-nums text-slate-700">
                            {key.rate_limit_per_minute || 120} req/min
                          </div>
                          <div className="mt-0.5 text-slate-500">
                            {key.allowed_wa_account_ids?.length
                              ? `Pinned: ${key.allowed_wa_account_ids
                                  .map((id) => accountNameById.get(id) || id.slice(0, 6))
                                  .join(', ')}`
                              : 'All org numbers'}
                          </div>
                          {key.ip_allowlist?.length ? (
                            <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                              IP: {key.ip_allowlist.join(', ')}
                            </div>
                          ) : null}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 align-top text-[11px]">
                          <div className="tabular-nums text-slate-700">
                            {formatDateTime(key.last_used_at)}
                          </div>
                          <div className="mt-0.5 tabular-nums text-slate-400">
                            Created {formatDateTime(key.created_at)}
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 text-right align-top">
                          {!isRevoked ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setRotateTargetKey(key);
                                  setRotateGraceHours(24);
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
                                title="Zero-downtime rotate"
                              >
                                <RotateCcw className="h-3 w-3 text-slate-500" />
                                Rotate
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRevokeKey(key)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-500 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                                title="Revoke key immediately"
                              >
                                <Trash2 className="h-3 w-3" />
                                Revoke
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Revoked</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 2: WEBHOOKS */}
      {activeTab === 'webhooks' ? (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          {loadingWebhooks ? (
            <TableSkeleton rows={3} cols={4} />
          ) : webhooks.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600">
                <Webhook className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-slate-900">No webhook endpoints configured</h3>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-slate-500">
                Receive real-time HMAC-signed HTTP notifications when messages arrive, delivery receipts update, or a QR WhatsApp number disconnects.
              </p>
              <button
                type="button"
                onClick={openCreateWebhook}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#0070d1] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0064b7]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add webhook endpoint
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {webhooks.map((hook) => (
                <div key={hook.id} className="p-5 transition-colors hover:bg-slate-50/50">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 space-y-2">
                      <div data-tour="dev-base-url" className="flex flex-wrap items-center gap-2.5">
                        <h3 className="text-sm font-semibold text-slate-900">{hook.name}</h3>
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                          <span
                            className={clsx(
                              'h-1.5 w-1.5 rounded-full',
                              hook.is_active ? 'bg-emerald-500' : 'bg-amber-500',
                            )}
                          />
                          <span className={hook.is_active ? 'text-emerald-700' : 'text-amber-700'}>
                            {hook.is_active ? 'Active' : 'Paused'}
                          </span>
                        </span>
                        <code className="font-mono text-[11px] text-slate-400">
                          {hook.secret_prefix}••••
                        </code>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <code className="break-all font-mono text-xs text-slate-700">{hook.url}</code>
                        <button
                          type="button"
                          onClick={() => copyInline(hook.url, `hook-${hook.id}`, 'Webhook URL copied')}
                          className="shrink-0 rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                          title="Copy endpoint URL"
                        >
                          {copiedInlineId === `hook-${hook.id}` ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {(hook.events || []).map((ev) => (
                          <span
                            key={ev}
                            className="rounded border border-slate-200/80 bg-slate-50 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-700"
                          >
                            {ev}
                          </span>
                        ))}
                      </div>

                      {hook.paused_reason ? (
                        <p className="rounded-md border border-rose-200/80 bg-rose-50/70 px-3 py-1.5 text-[11px] text-rose-800">
                          {hook.paused_reason}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                        <span className="tabular-nums">
                          Last success: {formatDateTime(hook.last_success_at)}
                        </span>
                        <span
                          className={clsx(
                            'tabular-nums',
                            (hook.consecutive_failures || 0) > 0
                              ? 'font-medium text-rose-700'
                              : 'text-slate-500',
                          )}
                        >
                          Failures: {hook.consecutive_failures || 0}
                        </span>
                        <span>
                          {hook.wa_account_ids?.length
                            ? `Accounts: ${hook.wa_account_ids
                                .map((id) => accountNameById.get(id) || id.slice(0, 6))
                                .join(', ')}`
                            : 'All accounts'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleTestWebhook(hook)}
                        disabled={testingWebhookId === hook.id}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0070d1] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#0064b7] disabled:opacity-60"
                      >
                        {testingWebhookId === hook.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Send className="h-3 w-3" />
                        )}
                        Test ping
                      </button>
                      <button
                        type="button"
                        onClick={() => openDeliveries(hook)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50"
                      >
                        <Activity className="h-3 w-3 text-slate-500" />
                        Deliveries
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditWebhook(hook)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleWebhookActive(hook)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50"
                      >
                        {hook.is_active ? (
                          <Pause className="h-3 w-3 text-slate-500" />
                        ) : (
                          <Play className="h-3 w-3 text-slate-500" />
                        )}
                        {hook.is_active ? 'Pause' : 'Resume'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRotateWebhookSecret(hook)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50"
                        title="Rotate signing secret"
                      >
                        <RotateCcw className="h-3 w-3 text-slate-500" />
                        Secret
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteWebhook(hook)}
                        className="inline-flex items-center rounded-md border border-slate-200 bg-white p-1.5 text-slate-400 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                        title="Delete webhook"
                        aria-label={`Delete webhook ${hook.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 3: REQUEST LOGS */}
      {activeTab === 'logs' ? (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          {apiLogs.length > 0 ? (
            <div className="flex flex-col gap-2.5 border-b border-slate-200 bg-slate-50/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs">
                {[
                  { id: 'all', label: `All (${apiLogs.length})` },
                  { id: '2xx', label: '2xx' },
                  { id: '4xx', label: '4xx' },
                  { id: '5xx', label: '5xx' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLogStatusFilter(opt.id)}
                    className={clsx(
                      'rounded px-2.5 py-1 font-medium tabular-nums transition-colors',
                      logStatusFilter === opt.id
                        ? 'bg-[#0070d1] text-white'
                        : 'text-gray-600 hover:text-gray-900',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Filter path, request ID, or error..."
                  className="w-full rounded-md border border-[#e8edf3] bg-white py-1.5 pl-8 pr-3 text-xs text-gray-900 placeholder:text-gray-400 outline-none transition focus:border-[#0070d1] focus:ring-2 focus:ring-[#0070d1]/10"
                />
              </div>
            </div>
          ) : null}

          {loadingLogs ? (
            <TableSkeleton rows={6} cols={6} />
          ) : apiLogs.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <Activity className="mx-auto mb-2.5 h-6 w-6 text-slate-300" />
              <p className="text-sm font-semibold text-slate-900">No API requests recorded yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Calls to <code className="font-mono text-slate-700">/api/v1/*</code> will appear here with status, latency, and request IDs.
              </p>
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-slate-500">
              <p>No requests match your current filter.</p>
              <button
                type="button"
                onClick={() => {
                  setLogSearch('');
                  setLogStatusFilter('all');
                }}
                className="mt-2 font-medium text-slate-900 underline underline-offset-2"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/40 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Time</th>
                    <th className="px-4 py-2.5 font-medium">Endpoint</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Latency</th>
                    <th className="px-4 py-2.5 font-medium">Error code</th>
                    <th className="px-4 py-2.5 font-medium">Request ID</th>
                    <th className="px-4 py-2.5 font-medium">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="transition-colors hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-4 py-2.5 text-[11px] tabular-nums text-slate-500">
                        {formatDateTime(log.created_at)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11.5px] text-slate-800">
                        <span
                          className={clsx(
                            'mr-2 inline-flex w-12 justify-center rounded border px-1 py-0.5 text-[10px] font-semibold',
                            HTTP_METHOD_STYLE[log.method] || 'border-slate-200 bg-slate-100 text-slate-700',
                          )}
                        >
                          {log.method}
                        </span>
                        {log.path}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={clsx(
                            'inline-flex rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
                            getHttpStatusTone(log.status_code),
                          )}
                        >
                          {log.status_code}
                        </span>
                      </td>
                      <td
                        className={clsx(
                          'whitespace-nowrap px-4 py-2.5 font-mono text-[11px] tabular-nums',
                          log.latency_ms > 1000 ? 'font-medium text-amber-700' : 'text-slate-600',
                        )}
                      >
                        {log.latency_ms != null ? `${log.latency_ms}ms` : '—'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-rose-600">
                        {log.error_code || <span className="text-slate-300">—</span>}
                      </td>
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => copyInline(log.request_id, `req-${log.id}`, 'Request ID copied')}
                          className="inline-flex items-center gap-1 rounded font-mono text-[11px] text-slate-500 transition-colors hover:text-slate-900"
                          title="Click to copy request ID"
                        >
                          <span className="max-w-[160px] truncate">{log.request_id}</span>
                          {copiedInlineId === `req-${log.id}` ? (
                            <Check className="h-3 w-3 shrink-0 text-emerald-600" />
                          ) : null}
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-slate-400">
                        {log.ip_address || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 4: QUICKSTART & DOCS */}
      {activeTab === 'docs' ? <DeveloperQuickstartTab apiV1Base={apiV1Base} waAccounts={waAccounts} /> : null}

      {/* CREATE API KEY MODAL */}
      {showCreateKey ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-key-title"
        >
          <form
            onSubmit={handleCreateKey}
            className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-slate-200 bg-white"
            style={MODAL_SHADOW}
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 id="create-key-title" className="text-[15px] font-semibold text-slate-900">
                  Create API key
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Issue a least-privilege Bearer token for your integration.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateKey(false)}
                className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-5 overflow-y-auto px-5 py-5">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-800">
                  Key name
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  maxLength={80}
                  placeholder="e.g. Order Updates or Website CRM"
                  value={keyForm.name}
                  onChange={(e) => setKeyForm((p) => ({ ...p, name: e.target.value }))}
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-[#0070d1] focus:ring-2 focus:ring-[#0070d1]/10"
                />
              </div>

              <div>
                <label className="mb-2 block text-xs font-medium text-slate-800">
                  Access level
                </label>
                <div className="grid gap-2 sm:grid-cols-3">
                  {ACCESS_PRESETS.map((preset) => {
                    const PresetIcon = preset.icon;
                    const isSelected =
                      preset.scopes.length === keyForm.scopes.length &&
                      preset.scopes.every((s) => keyForm.scopes.includes(s));
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setKeyForm((p) => ({ ...p, scopes: [...preset.scopes] }))}
                        className={clsx(
                          'flex flex-col items-start rounded-md border p-3 text-left transition-colors',
                          isSelected
                            ? 'border-[#0070d1] bg-[#eef7ff] ring-1 ring-[#0070d1]/20'
                            : 'border-[#e8edf3] bg-white hover:border-gray-300 hover:bg-gray-50/50',
                        )}
                      >
                        <div className="mb-2 flex w-full items-center justify-between">
                          <div
                            className={clsx(
                              'flex h-6 w-6 items-center justify-center rounded',
                              isSelected ? 'bg-[#0070d1] text-white' : 'bg-gray-100 text-gray-600',
                            )}
                          >
                            <PresetIcon className="h-3.5 w-3.5" />
                          </div>
                          {isSelected ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#0070d1]" />
                          ) : preset.badge ? (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-medium text-slate-600">
                              {preset.badge}
                            </span>
                          ) : null}
                        </div>
                        <span className="text-xs font-semibold text-slate-900">
                          {preset.label}
                        </span>
                        <span className="mt-0.5 text-[11px] leading-snug text-slate-500">
                          {preset.description}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2.5">
                  <button
                    type="button"
                    onClick={() => setShowCustomScopes((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 transition-colors hover:text-slate-900"
                  >
                    {showCustomScopes ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <span className="tabular-nums">
                      Customize individual permissions ({keyForm.scopes.length} selected)
                    </span>
                  </button>

                  {showCustomScopes ? (
                    <div className="mt-2 grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto rounded-md border border-slate-200 bg-slate-50/70 p-2.5">
                      {availableScopes.map((item) => {
                        const checked = keyForm.scopes.includes(item.scope);
                        return (
                          <label
                            key={item.scope}
                            title={item.description}
                            className={clsx(
                              'flex cursor-pointer items-center gap-2 rounded border px-2 py-1.5 text-[11px] transition-colors',
                              checked
                                ? 'border-[#cfe5fb] bg-[#eef7ff]/60 font-medium text-gray-900'
                                : 'border-transparent bg-transparent text-slate-600 hover:bg-white',
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleScope(item.scope)}
                              className="h-3.5 w-3.5 rounded accent-slate-900"
                            />
                            <span className="truncate font-mono text-[11px]">{item.scope}</span>
                          </label>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </div>

              {waAccounts.length > 0 ? (
                <div>
                  <label className="mb-2 block text-xs font-medium text-slate-800">
                    WhatsApp number scope
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setKeyForm((p) => ({ ...p, allowedWaAccountIds: [] }))}
                      className={clsx(
                        'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
                        keyForm.allowedWaAccountIds.length === 0
                          ? 'border-[#0070d1] bg-[#eef7ff] text-[#0064b7]'
                          : 'border-[#e8edf3] bg-white text-gray-600 hover:bg-gray-50',
                      )}
                    >
                      All numbers
                    </button>
                    {waAccounts.map((acc) => {
                      const selected = keyForm.allowedWaAccountIds.includes(acc.id);
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => toggleKeyAccount(acc.id)}
                          className={clsx(
                            'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
                            selected
                              ? 'border-[#0070d1] bg-[#eef7ff] text-[#0064b7]'
                              : 'border-[#e8edf3] bg-white text-gray-600 hover:bg-gray-50',
                          )}
                        >
                          <Smartphone className="h-3 w-3" />
                          <span>{acc.name || acc.display_phone_number || acc.phone_number_id}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="rounded-md border border-slate-200 bg-slate-50/50">
                <button
                  type="button"
                  onClick={() => setShowAdvancedKeyOpts((prev) => !prev)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 hover:text-slate-900"
                >
                  <span className="inline-flex items-center gap-2">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" />
                    Advanced security options
                    <span className="font-mono text-[11px] font-normal text-slate-400">
                      ({keyForm.environment === 'live' ? 'live' : 'test'} · {keyForm.rateLimitPerMinute}/min)
                    </span>
                  </span>
                  {showAdvancedKeyOpts ? (
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-slate-400" />
                  )}
                </button>

                {showAdvancedKeyOpts ? (
                  <div className="space-y-3.5 border-t border-slate-200 px-3.5 py-3.5">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-600">
                          Mode
                        </label>
                        <select
                          value={keyForm.environment}
                          onChange={(e) => setKeyForm((p) => ({ ...p, environment: e.target.value }))}
                          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-[#0070d1]"
                        >
                          <option value="live">Live (gap_live_)</option>
                          <option value="test">Test (gap_test_)</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-600">
                          Rate limit / min
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={10000}
                          value={keyForm.rateLimitPerMinute}
                          onChange={(e) => setKeyForm((p) => ({ ...p, rateLimitPerMinute: e.target.value }))}
                          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs tabular-nums text-slate-900 outline-none focus:border-[#0070d1]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-600">
                          Expiry
                        </label>
                        <select
                          value={keyForm.expiresInDays}
                          onChange={(e) => setKeyForm((p) => ({ ...p, expiresInDays: e.target.value }))}
                          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-[#0070d1]"
                        >
                          <option value="">Never expires</option>
                          <option value="30">30 days</option>
                          <option value="90">90 days</option>
                          <option value="365">1 year</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        IP allowlist (optional, comma separated)
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. 203.0.113.10, 198.51.100.22"
                        value={keyForm.ipAllowlistText}
                        onChange={(e) => setKeyForm((p) => ({ ...p, ipAllowlistText: e.target.value }))}
                        className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-[#0070d1]"
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowCreateKey(false)}
                className="rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingKey}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0070d1] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0064b7] disabled:opacity-60"
              >
                {creatingKey ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5" />
                )}
                Create key
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* ROTATE API KEY MODAL */}
      {rotateTargetKey ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rotate-key-title"
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-lg border border-slate-200 bg-white"
            style={MODAL_SHADOW}
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 id="rotate-key-title" className="text-[15px] font-semibold text-slate-900">
                Rotate API key
              </h3>
              <button
                type="button"
                onClick={() => setRotateTargetKey(null)}
                className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 px-5 py-5 text-xs">
              <p className="leading-relaxed text-slate-600">
                Rotating <strong className="font-semibold text-slate-900">{rotateTargetKey.name}</strong> issues a fresh key with the exact same scopes, IP allowlist, and pinned accounts.
              </p>
              <div>
                <label className="mb-1.5 block font-medium text-slate-800">
                  Old key grace period
                </label>
                <select
                  value={rotateGraceHours}
                  onChange={(e) => setRotateGraceHours(Number(e.target.value))}
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#0070d1] focus:ring-2 focus:ring-[#0070d1]/10"
                >
                  <option value={0}>0 hours — Revoke old key immediately (compromised key)</option>
                  <option value={1}>1 hour grace period</option>
                  <option value={24}>24 hours grace period (Recommended — zero downtime)</option>
                  <option value={72}>72 hours grace period</option>
                  <option value={168}>7 days grace period</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3">
              <button
                type="button"
                onClick={() => setRotateTargetKey(null)}
                className="rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRotate}
                disabled={rotatingKey}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0070d1] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0064b7] disabled:opacity-60"
              >
                {rotatingKey ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                Rotate key
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* CREATE / EDIT WEBHOOK MODAL */}
      {showWebhookModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="webhook-modal-title"
        >
          <form
            onSubmit={handleSaveWebhook}
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white"
            style={MODAL_SHADOW}
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 id="webhook-modal-title" className="text-[15px] font-semibold text-slate-900">
                  {editingWebhook ? 'Edit webhook endpoint' : 'Add outbound webhook'}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  All requests are signed with HMAC-SHA256 and require a public HTTPS URL.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowWebhookModal(false)}
                className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto px-5 py-5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-800">Name *</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  placeholder="e.g. CRM Inbound Sync"
                  value={webhookForm.name}
                  onChange={(e) => setWebhookForm((p) => ({ ...p, name: e.target.value }))}
                  className="w-full rounded-md border border-slate-200 px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#0070d1] focus:ring-2 focus:ring-[#0070d1]/10"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-800">
                  Endpoint HTTPS URL *
                </label>
                <input
                  type="url"
                  required
                  placeholder="https://api.yourapp.com/webhooks/whatsapp"
                  value={webhookForm.url}
                  onChange={(e) => setWebhookForm((p) => ({ ...p, url: e.target.value }))}
                  className="w-full rounded-md border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-[#0070d1] focus:ring-2 focus:ring-[#0070d1]/10"
                />
              </div>

              <div>
                <label className="mb-2 block text-xs font-medium text-slate-800">
                  Subscribed events *
                </label>
                <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/50 p-2.5">
                  {(availableEvents.length ? availableEvents : Object.keys(EVENT_LABELS)).map((ev) => {
                    const checked = webhookForm.events.includes(ev);
                    return (
                      <label
                        key={ev}
                        className={clsx(
                          'flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 transition-colors',
                          checked
                            ? 'border-[#cfe5fb] bg-[#eef7ff]/60'
                            : 'border-transparent hover:bg-white',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleWebhookEvent(ev)}
                          className="mt-0.5 rounded border-slate-300 accent-slate-900"
                        />
                        <span>
                          <span className="block font-mono text-xs font-medium text-slate-900">{ev}</span>
                          <span className="block text-[11px] text-slate-500">
                            {EVENT_LABELS[ev] || ev}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {waAccounts.length > 0 ? (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-800">
                    Filter by WhatsApp accounts (optional)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {waAccounts.map((acc) => {
                      const selected = webhookForm.waAccountIds.includes(acc.id);
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => toggleWebhookAccount(acc.id)}
                          className={clsx(
                            'rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
                            selected
                              ? 'border-[#0070d1] bg-[#eef7ff] text-[#0064b7]'
                              : 'border-[#e8edf3] bg-white text-gray-700 hover:bg-gray-50',
                          )}
                        >
                          {acc.name || acc.display_phone_number || acc.phone_number_id}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowWebhookModal(false)}
                className="rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingWebhook}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0070d1] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0064b7] disabled:opacity-60"
              >
                {savingWebhook ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Webhook className="h-3.5 w-3.5" />
                )}
                {editingWebhook ? 'Save changes' : 'Create webhook'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* WEBHOOK DELIVERIES MODAL */}
      {deliveriesWebhook ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="deliveries-modal-title"
        >
          <div
            className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white"
            style={MODAL_SHADOW}
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div className="min-w-0">
                <h3 id="deliveries-modal-title" className="text-[15px] font-semibold text-slate-900">
                  Deliveries — {deliveriesWebhook.name}
                </h3>
                <p className="truncate font-mono text-[11px] text-slate-500">
                  {deliveriesWebhook.url}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeliveriesWebhook(null)}
                className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto">
              {loadingDeliveries ? (
                <TableSkeleton rows={4} cols={5} />
              ) : deliveries.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  No deliveries recorded for this webhook yet. Try sending a Test ping!
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Event</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium">HTTP</th>
                      <th className="px-4 py-2.5 font-medium">Attempts</th>
                      <th className="px-4 py-2.5 font-medium">Error / retry</th>
                      <th className="px-4 py-2.5 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {deliveries.map((d) => (
                      <tr key={d.id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-2.5">
                          <div className="font-mono font-medium text-slate-900">{d.event_type}</div>
                          <div className="text-[10px] tabular-nums text-slate-400">
                            {formatDateTime(d.created_at)}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={clsx(
                              'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium',
                              d.status === 'succeeded'
                                ? 'bg-emerald-50 text-emerald-700'
                                : d.status === 'dead_letter'
                                ? 'bg-rose-50 text-rose-700'
                                : 'bg-amber-50 text-amber-800',
                            )}
                          >
                            {d.status === 'succeeded' ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : d.status === 'dead_letter' ? (
                              <XCircle className="h-3 w-3" />
                            ) : (
                              <Clock className="h-3 w-3" />
                            )}
                            {d.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums">
                          {d.last_http_status || '—'}
                          {d.last_latency_ms != null ? (
                            <span className="ml-1 text-slate-400">({d.last_latency_ms}ms)</span>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-600">
                          {d.attempt_count}/{d.max_attempts}
                        </td>
                        <td
                          className="max-w-xs truncate px-4 py-2.5 text-[11px] text-slate-500"
                          title={d.last_error || ''}
                        >
                          {d.last_error ||
                            (d.next_retry_at ? `Retry at ${formatDateTime(d.next_retry_at)}` : '—')}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleReplayDelivery(d.id)}
                            disabled={replayingId === d.id}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
                          >
                            {replayingId === d.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3 w-3" />
                            )}
                            Replay
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* ONE-TIME SECRET REVEAL MODAL */}
      <SecretRevealModal
        open={secretModal.open}
        title={secretModal.title}
        subtitle={secretModal.subtitle}
        secretLabel={secretModal.secretLabel}
        secretValue={secretModal.secretValue}
        notice={secretModal.notice}
        extraInfo={secretModal.extraInfo}
        onClose={() =>
          setSecretModal({
            open: false,
            title: '',
            subtitle: '',
            secretLabel: 'Secret',
            secretValue: '',
            notice: '',
            extraInfo: '',
          })
        }
      />
    </div>
  );
}
