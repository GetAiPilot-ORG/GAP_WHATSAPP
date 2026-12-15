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
  Code2,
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
  Send,
  Shield,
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
  if (key.revoked_at) return { label: 'Revoked', tone: 'bg-red-50 text-red-700 border-red-200' };
  if (key.expires_at && new Date(key.expires_at).getTime() <= Date.now()) {
    return { label: 'Expired', tone: 'bg-gray-100 text-gray-600 border-gray-200' };
  }
  if (key.expires_at) {
    return { label: 'Expiring', tone: 'bg-amber-50 text-amber-700 border-amber-200' };
  }
  return { label: 'Active', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
}

function getHttpStatusTone(status) {
  if (!status) return 'bg-gray-100 text-gray-600';
  if (status >= 200 && status < 300) return 'bg-emerald-50 text-emerald-700';
  if (status === 429) return 'bg-amber-50 text-amber-700';
  if (status >= 400 && status < 500) return 'bg-orange-50 text-orange-700';
  return 'bg-red-50 text-red-700';
}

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
    const activeKeys = apiKeys.filter((k) => !k.revoked_at && (!k.expires_at || new Date(k.expires_at).getTime() > Date.now())).length;
    const activeWebhooks = webhooks.filter((w) => w.is_active).length;
    const totalLogs = apiLogs.length;
    const okLogs = apiLogs.filter((l) => l.status_code >= 200 && l.status_code < 400).length;
    const successRate = totalLogs > 0 ? Math.round((okLogs / totalLogs) * 100) : 100;
    return { activeKeys, activeWebhooks, totalLogs, successRate };
  }, [apiKeys, webhooks, apiLogs]);

  const accountNameById = useMemo(() => {
    const map = new Map();
    for (const acc of waAccounts || []) {
      map.set(acc.id, acc.name || acc.display_phone_number || acc.phone_number_id || acc.id.slice(0, 8));
    }
    return map;
  }, [waAccounts]);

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
      <div className="mx-auto max-w-2xl px-6 py-16 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-600">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-semibold text-gray-900">Owner or Admin Access Required</h1>
        <p className="mt-1.5 text-sm text-gray-500">
          Only organization owners and admins can manage Public API keys, webhooks, and request logs.
        </p>
      </div>
    );
  }

  if (checkingEntitlement) {
    return (
      <div className="flex h-[55vh] items-center justify-center text-xs font-medium text-gray-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#128C7E]" />
        Checking plan access...
      </div>
    );
  }

  if (entitlement && !entitlement.allowed) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="border-b border-gray-100 bg-[#F7FDF9] px-6 py-7 text-center sm:px-10">
            <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E7F8EE] text-[#128C7E]">
              <Lock className="h-6 w-6" />
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#25D366]/40 bg-white px-3 py-1 text-[11px] font-semibold text-[#075E54]">
              <Crown className="h-3.5 w-3.5 text-[#128C7E]" />
              WP Pro & GAP Enterprise Feature
            </div>
            <h1 className="mt-3 text-xl font-bold text-gray-900">
              Unlock Public Developer API & White-Label Sync
            </h1>
            <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-gray-600">
              Your workspace is currently on{' '}
              <span className="rounded bg-gray-100 px-1.5 py-0.5 font-semibold text-gray-800">
                {entitlement.current_plan || 'Free Plan'}
              </span>
              . Upgrade to <strong>WP Pro</strong> (standalone WhatsApp) or{' '}
              <strong>GAP Enterprise</strong> (All-in-One GetAiPilot) to generate API keys, connect external CRMs, and build white-label integrations.
            </p>
          </div>

          <div className="space-y-6 px-6 py-6 sm:px-10">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-[#25D366]/40 bg-[#F4FBF6] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#075E54]">WP Pro</span>
                  <span className="rounded-full bg-[#E7F8EE] px-2 py-0.5 text-[10px] font-semibold text-[#075E54]">
                    Individual Plan
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-gray-600">
                  Best if you only need WhatsApp Pilot with full Public API, signed webhooks, templates, media upload, and white-label QR connect.
                </p>
              </div>

              <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-gray-900">GAP Enterprise</span>
                  <span className="rounded-full bg-gray-200/80 px-2 py-0.5 text-[10px] font-semibold text-gray-700">
                    All-in-One Combo
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-gray-600">
                  Full GetAiPilot ecosystem bundle (WhatsApp + AI Calling + CRM + Telegram + Instagram) with unrestricted Developer API access.
                </p>
              </div>
            </div>

            <div className="grid gap-2.5 text-xs text-gray-700 sm:grid-cols-2">
              {[
                'Scoped Bearer API keys with zero-downtime rotation',
                'Real-time HMAC-SHA256 webhooks with automatic retries',
                'Live 2-way chat, contact, template & media sync',
                'White-label WhatsApp QR connect & disconnect via API',
              ].map((perk) => (
                <div key={perk} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#128C7E]" />
                  <span>{perk}</span>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => navigate('/billing')}
                className="inline-flex items-center gap-2 rounded-xl bg-[#128C7E] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0f766a]"
              >
                <span>Upgrade Plan</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-gray-900">Developer API Portal</h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#25D366]/40 bg-[#E7F8EE] px-2.5 py-0.5 text-[11px] font-semibold text-[#075E54]">
              <Code2 className="h-3 w-3 text-[#128C7E]" />
              Public API v1
            </span>
          </div>
          <p className="mt-1 text-xs text-gray-500">
            Generate least-privilege Bearer API keys, configure HMAC-signed webhooks, and inspect live request telemetry.
          </p>
        </div>

        <div className="flex min-w-0 max-w-full items-center gap-2">
          <button
            type="button"
            onClick={handleCopyBaseUrl}
            className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 shadow-sm hover:bg-gray-50"
            title={`Copy ${apiV1Base}`}
          >
            <span className="shrink-0 text-[11px] text-gray-400">Base URL:</span>
            <code className="truncate font-mono text-xs text-gray-900">{apiV1Base}</code>
            {copiedBase ? <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 shrink-0 text-gray-400" />}
          </button>
        </div>
      </div>

      {/* Migration / Load Warning */}
      {loadError ? (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">Developer API backend notice</p>
            <p className="mt-0.5 text-amber-800">{loadError}</p>
            <p className="mt-1 text-[11px] text-amber-700">
              If this is your first setup, make sure both Public API SQL migrations have been executed in Supabase.
            </p>
          </div>
        </div>
      ) : null}

      {/* Summary Stats */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Active API Keys</span>
            <KeyRound className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-gray-900">{metrics.activeKeys}</p>
          <p className="mt-0.5 text-[11px] text-gray-400">{apiKeys.length} total keys</p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Active Webhooks</span>
            <Webhook className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-gray-900">{metrics.activeWebhooks}</p>
          <p className="mt-0.5 text-[11px] text-gray-400">{webhooks.length} configured endpoints</p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Recent API Calls</span>
            <Activity className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-gray-900">{metrics.totalLogs}</p>
          <p className="mt-0.5 text-[11px] text-gray-400">Latest 100 requests</p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Success Rate</span>
            <Shield className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-gray-900">{metrics.successRate}%</p>
          <p className="mt-0.5 text-[11px] text-gray-400">HTTP 2xx / 3xx responses</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200">
        <div className="flex gap-1 overflow-x-auto">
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
                onClick={() => setActiveTab(tab.id)}
                className={clsx(
                  'inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-semibold transition',
                  active
                    ? 'border-[#128C7E] text-[#075E54]'
                    : 'border-transparent text-gray-500 hover:text-gray-800',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {typeof tab.count === 'number' ? (
                  <span
                    className={clsx(
                      'rounded-full px-1.5 py-0.5 text-[10px]',
                      active ? 'bg-[#E7F8EE] text-[#075E54]' : 'bg-gray-100 text-gray-500',
                    )}
                  >
                    {tab.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="pb-2">
          {activeTab === 'keys' ? (
            <button
              type="button"
              onClick={openCreateKeyModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#128C7E] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0f766a]"
            >
              <Plus className="h-3.5 w-3.5" />
              Create API Key
            </button>
          ) : null}
          {activeTab === 'webhooks' ? (
            <button
              type="button"
              onClick={openCreateWebhook}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#128C7E] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0f766a]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Webhook
            </button>
          ) : null}
          {activeTab === 'logs' ? (
            <button
              type="button"
              onClick={loadLogs}
              disabled={loadingLogs}
              className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60"
            >
              <RefreshCw className={clsx('h-3.5 w-3.5', loadingLogs && 'animate-spin')} />
              Refresh
            </button>
          ) : null}
        </div>
      </div>

      {/* TAB 1: API KEYS */}
      {activeTab === 'keys' ? (
        <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
          {loadingKeys ? (
            <div className="flex items-center justify-center py-16 text-xs text-gray-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-600" />
              Loading API keys...
            </div>
          ) : apiKeys.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E7F8EE] text-[#128C7E]">
                <KeyRound className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-semibold text-gray-900">No API keys created yet</h3>
              <p className="mx-auto mt-1 max-w-md text-xs text-gray-500">
                Create a scoped Bearer API key to let your CRM, ERP, or backend send WhatsApp messages and read conversations securely.
              </p>
              <button
                type="button"
                onClick={openCreateKeyModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#128C7E] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0f766a]"
              >
                <Plus className="h-3.5 w-3.5" />
                Create your first API key
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-gray-100 bg-gray-50/80 text-[11px] uppercase text-gray-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Key</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Scopes (Least Privilege)</th>
                    <th className="px-4 py-3 font-semibold">Constraints</th>
                    <th className="px-4 py-3 font-semibold">Last Used</th>
                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {apiKeys.map((key) => {
                    const status = getKeyStatus(key);
                    const isRevoked = Boolean(key.revoked_at);
                    return (
                      <tr key={key.id} className="hover:bg-gray-50/60">
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-gray-900">{key.name}</span>
                            <span
                              className={clsx(
                                'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase',
                                key.environment === 'test'
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'bg-gray-100 text-gray-700',
                              )}
                            >
                              {key.environment}
                            </span>
                          </div>
                          <div
                            className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-gray-500"
                            title="Prefix only — the full API key is shown once when created. Rotate the key if you need a new secret."
                          >
                            <span>{key.key_prefix}••••••••</span>
                            <span className="rounded bg-gray-100 px-1 py-0.5 font-sans text-[9px] font-medium text-gray-400">
                              prefix only
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <span className={clsx('inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold', status.tone)}>
                            {status.label}
                          </span>
                          {key.expires_at && !isRevoked ? (
                            <div className="mt-1 text-[10px] text-gray-400">
                              Exp: {formatDateTime(key.expires_at)}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex max-w-xs flex-wrap gap-1">
                            {(key.scopes || []).slice(0, 4).map((sc) => (
                              <span key={sc} className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[10px] text-gray-700">
                                {sc}
                              </span>
                            ))}
                            {(key.scopes || []).length > 4 ? (
                              <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-500">
                                +{key.scopes.length - 4} more
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-[11px] text-gray-600">
                          <div>{key.rate_limit_per_minute || 120} req/min</div>
                          <div className="text-gray-400">
                            {key.allowed_wa_account_ids?.length
                              ? `Pinned: ${key.allowed_wa_account_ids.map((id) => accountNameById.get(id) || id.slice(0, 6)).join(', ')}`
                              : 'All org numbers'}
                          </div>
                          {key.ip_allowlist?.length ? (
                            <div className="text-gray-400">IPs: {key.ip_allowlist.join(', ')}</div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3.5 text-[11px] text-gray-500">
                          <div>{formatDateTime(key.last_used_at)}</div>
                          <div className="text-[10px] text-gray-400">Created {formatDateTime(key.created_at)}</div>
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          {!isRevoked ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setRotateTargetKey(key);
                                  setRotateGraceHours(24);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
                                title="Zero-downtime rotate"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Rotate
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRevokeKey(key)}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700 hover:bg-red-100"
                                title="Revoke key immediately"
                              >
                                <Trash2 className="h-3 w-3" />
                                Revoke
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-gray-400">Revoked</span>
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
        <div className="space-y-3">
          {loadingWebhooks ? (
            <div className="flex items-center justify-center rounded-2xl border border-gray-200 bg-white py-16 text-xs text-gray-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-600" />
              Loading webhooks...
            </div>
          ) : webhooks.length === 0 ? (
            <div className="rounded-2xl border border-gray-200 bg-white px-6 py-16 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E7F8EE] text-[#128C7E]">
                <Webhook className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-semibold text-gray-900">No webhook endpoints configured</h3>
              <p className="mx-auto mt-1 max-w-md text-xs text-gray-500">
                Receive real-time HMAC-signed HTTP notifications when messages arrive, delivery receipts update, or a QR WhatsApp number disconnects.
              </p>
              <button
                type="button"
                onClick={openCreateWebhook}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#128C7E] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0f766a]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Webhook Endpoint
              </button>
            </div>
          ) : (
            webhooks.map((hook) => (
              <div key={hook.id} className="rounded-2xl border border-gray-200 bg-white p-5">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-gray-900">{hook.name}</h3>
                      <span
                        className={clsx(
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                          hook.is_active
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-amber-200 bg-amber-50 text-amber-700',
                        )}
                      >
                        {hook.is_active ? 'Active' : 'Paused'}
                      </span>
                      <span className="font-mono text-[11px] text-gray-400">{hook.secret_prefix}••••</span>
                    </div>

                    <div className="break-all font-mono text-xs text-gray-700">{hook.url}</div>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(hook.events || []).map((ev) => (
                        <span key={ev} className="rounded-md bg-gray-100 px-2 py-0.5 font-mono text-[11px] text-gray-700">
                          {ev}
                        </span>
                      ))}
                    </div>

                    {hook.paused_reason ? (
                      <p className="mt-1 rounded-lg bg-red-50 px-3 py-1.5 text-[11px] text-red-700">
                        {hook.paused_reason}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] text-gray-400">
                      <span>Last success: {formatDateTime(hook.last_success_at)}</span>
                      <span>Consecutive failures: {hook.consecutive_failures || 0}</span>
                      {hook.wa_account_ids?.length ? (
                        <span>
                          Accounts: {hook.wa_account_ids.map((id) => accountNameById.get(id) || id.slice(0, 6)).join(', ')}
                        </span>
                      ) : (
                        <span>All accounts</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleTestWebhook(hook)}
                      disabled={testingWebhookId === hook.id}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60"
                    >
                      {testingWebhookId === hook.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Send className="h-3 w-3" />
                      )}
                      Test Ping
                    </button>
                    <button
                      type="button"
                      onClick={() => openDeliveries(hook)}
                      className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
                    >
                      <Activity className="h-3 w-3" />
                      Deliveries
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditWebhook(hook)}
                      className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleWebhookActive(hook)}
                      className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
                    >
                      {hook.is_active ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      {hook.is_active ? 'Pause' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRotateWebhookSecret(hook)}
                      className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
                      title="Rotate signing secret"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Rotate Secret
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteWebhook(hook)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700 hover:bg-red-100"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      ) : null}

      {/* TAB 3: REQUEST LOGS */}
      {activeTab === 'logs' ? (
        <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
          {loadingLogs ? (
            <div className="flex items-center justify-center py-16 text-xs text-gray-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-600" />
              Loading API request logs...
            </div>
          ) : apiLogs.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <Activity className="mx-auto mb-2 h-8 w-8 text-gray-300" />
              <p className="text-sm font-semibold text-gray-900">No API requests recorded yet</p>
              <p className="mt-1 text-xs text-gray-500">
                Calls to <code className="font-mono">/api/v1/*</code> will appear here with status, latency, and request IDs.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-gray-100 bg-gray-50/80 text-[11px] uppercase text-gray-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Time</th>
                    <th className="px-4 py-3 font-semibold">Method & Path</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Latency</th>
                    <th className="px-4 py-3 font-semibold">Error Code</th>
                    <th className="px-4 py-3 font-semibold">Request ID</th>
                    <th className="px-4 py-3 font-semibold">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {apiLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-gray-50/60">
                      <td className="whitespace-nowrap px-4 py-2.5 text-[11px] text-gray-500">
                        {formatDateTime(log.created_at)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-gray-800">
                        <span className="mr-2 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-700">
                          {log.method}
                        </span>
                        {log.path}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={clsx('inline-flex rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold', getHttpStatusTone(log.status_code))}>
                          {log.status_code}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-gray-600">
                        {log.latency_ms != null ? `${log.latency_ms}ms` : '—'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-red-600">
                        {log.error_code || '—'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-gray-500">
                        {log.request_id}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-gray-400">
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

      {/* CREATE API KEY MODAL — Simple, clean, WhatsApp-themed progressive disclosure */}
      {showCreateKey ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleCreateKey}
            className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-gray-100 bg-[#F7FDF9] px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E7F8EE] text-[#128C7E]">
                  <KeyRound className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900">New API Key</h3>
                  <p className="text-xs text-gray-500">Connect your app or CRM to WhatsApp in seconds.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateKey(false)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="space-y-5 overflow-y-auto px-6 py-5">
              {/* Step 1: Name */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-800">
                  Key Name
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  maxLength={80}
                  placeholder="e.g. Order Updates or Website CRM"
                  value={keyForm.name}
                  onChange={(e) => setKeyForm((p) => ({ ...p, name: e.target.value }))}
                  className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition focus:border-[#128C7E] focus:ring-2 focus:ring-[#25D366]/20"
                />
              </div>

              {/* Step 2: Simple 3-card Access Level */}
              <div>
                <label className="mb-2 block text-xs font-semibold text-gray-800">
                  What can this key do?
                </label>
                <div className="grid gap-2.5 sm:grid-cols-3">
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
                          'flex flex-col items-start rounded-xl border p-3 text-left transition',
                          isSelected
                            ? 'border-[#128C7E] bg-[#F0FBF4] ring-1 ring-[#128C7E]/30'
                            : 'border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50/70',
                        )}
                      >
                        <div className="mb-2 flex w-full items-center justify-between">
                          <div
                            className={clsx(
                              'flex h-7 w-7 items-center justify-center rounded-lg',
                              isSelected ? 'bg-[#128C7E] text-white' : 'bg-gray-100 text-gray-600',
                            )}
                          >
                            <PresetIcon className="h-3.5 w-3.5" />
                          </div>
                          {isSelected ? (
                            <CheckCircle2 className="h-4 w-4 text-[#128C7E]" />
                          ) : preset.badge ? (
                            <span className="rounded-full bg-[#E7F8EE] px-1.5 py-0.5 text-[9px] font-semibold text-[#075E54]">
                              {preset.badge}
                            </span>
                          ) : null}
                        </div>
                        <span className={clsx('text-xs font-semibold', isSelected ? 'text-[#075E54]' : 'text-gray-900')}>
                          {preset.label}
                        </span>
                        <span className="mt-0.5 text-[11px] leading-snug text-gray-500">
                          {preset.description}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Collapsible fine-grained scopes */}
                <div className="mt-2.5">
                  <button
                    type="button"
                    onClick={() => setShowCustomScopes((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#128C7E] hover:text-[#075E54]"
                  >
                    {showCustomScopes ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    <span>Customize individual permissions ({keyForm.scopes.length} selected)</span>
                  </button>

                  {showCustomScopes ? (
                    <div className="mt-2 grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto rounded-xl border border-gray-200 bg-gray-50/60 p-2.5">
                      {availableScopes.map((item) => {
                        const checked = keyForm.scopes.includes(item.scope);
                        return (
                          <label
                            key={item.scope}
                            title={item.description}
                            className={clsx(
                              'flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] transition',
                              checked
                                ? 'border-[#25D366]/60 bg-[#F0FBF4] font-medium text-[#075E54]'
                                : 'border-transparent bg-white text-gray-700 hover:border-gray-200',
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleScope(item.scope)}
                              className="h-3.5 w-3.5 rounded accent-[#128C7E]"
                            />
                            <span className="truncate font-mono text-[11px]">{item.scope}</span>
                          </label>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Step 3: WhatsApp Account selector (clean pills) */}
              {waAccounts.length > 0 ? (
                <div>
                  <label className="mb-2 block text-xs font-semibold text-gray-800">
                    WhatsApp Number
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setKeyForm((p) => ({ ...p, allowedWaAccountIds: [] }))}
                      className={clsx(
                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition',
                        keyForm.allowedWaAccountIds.length === 0
                          ? 'border-[#128C7E] bg-[#E7F8EE] text-[#075E54]'
                          : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50',
                      )}
                    >
                      All Numbers
                    </button>
                    {waAccounts.map((acc) => {
                      const selected = keyForm.allowedWaAccountIds.includes(acc.id);
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => toggleKeyAccount(acc.id)}
                          className={clsx(
                            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition',
                            selected
                              ? 'border-[#128C7E] bg-[#E7F8EE] text-[#075E54]'
                              : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50',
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

              {/* Step 4: Collapsible Advanced Security Options */}
              <div className="rounded-xl border border-gray-200/80 bg-gray-50/50">
                <button
                  type="button"
                  onClick={() => setShowAdvancedKeyOpts((prev) => !prev)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-gray-700 hover:text-gray-900"
                >
                  <span className="inline-flex items-center gap-2">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-gray-400" />
                    Advanced security options
                    <span className="text-[11px] font-normal text-gray-400">
                      ({keyForm.environment === 'live' ? 'Live' : 'Test'} • {keyForm.rateLimitPerMinute}/min)
                    </span>
                  </span>
                  {showAdvancedKeyOpts ? (
                    <ChevronDown className="h-4 w-4 text-gray-400" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-gray-400" />
                  )}
                </button>

                {showAdvancedKeyOpts ? (
                  <div className="space-y-3.5 border-t border-gray-200/80 px-3.5 py-3.5">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-gray-600">Mode</label>
                        <select
                          value={keyForm.environment}
                          onChange={(e) => setKeyForm((p) => ({ ...p, environment: e.target.value }))}
                          className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-900 outline-none focus:border-[#128C7E]"
                        >
                          <option value="live">Live (gap_live_)</option>
                          <option value="test">Test (gap_test_)</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-gray-600">Rate limit / min</label>
                        <input
                          type="number"
                          min={1}
                          max={10000}
                          value={keyForm.rateLimitPerMinute}
                          onChange={(e) => setKeyForm((p) => ({ ...p, rateLimitPerMinute: e.target.value }))}
                          className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-900 outline-none focus:border-[#128C7E]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-gray-600">Expiry</label>
                        <select
                          value={keyForm.expiresInDays}
                          onChange={(e) => setKeyForm((p) => ({ ...p, expiresInDays: e.target.value }))}
                          className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-900 outline-none focus:border-[#128C7E]"
                        >
                          <option value="">Never expires</option>
                          <option value="30">30 days</option>
                          <option value="90">90 days</option>
                          <option value="365">1 year</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-600">
                        IP Allowlist (optional, comma separated)
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. 203.0.113.10, 198.51.100.22"
                        value={keyForm.ipAllowlistText}
                        onChange={(e) => setKeyForm((p) => ({ ...p, ipAllowlistText: e.target.value }))}
                        className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 font-mono text-xs text-gray-900 outline-none focus:border-[#128C7E]"
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-gray-100 bg-gray-50/50 px-6 py-3.5">
              <button
                type="button"
                onClick={() => setShowCreateKey(false)}
                className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingKey}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#128C7E] px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0f766a] disabled:opacity-60"
              >
                {creatingKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                Create Key
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* ROTATE API KEY MODAL */}
      {rotateTargetKey ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4">
              <h3 className="text-base font-semibold text-gray-900">Rotate API Key</h3>
              <button
                type="button"
                onClick={() => setRotateTargetKey(null)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 px-6 py-5 text-xs">
              <p className="text-gray-600">
                Rotating <strong className="text-gray-900">{rotateTargetKey.name}</strong> issues a fresh key with the exact same scopes, IP allowlist, and pinned accounts.
              </p>
              <div>
                <label className="mb-1.5 block font-semibold text-gray-700">Old Key Grace Period</label>
                <select
                  value={rotateGraceHours}
                  onChange={(e) => setRotateGraceHours(Number(e.target.value))}
                  className="w-full rounded-xl border border-gray-200 px-3 py-2 text-xs text-gray-900 outline-none focus:border-emerald-500"
                >
                  <option value={0}>0 hours — Revoke old key immediately (compromised key)</option>
                  <option value={1}>1 hour grace period</option>
                  <option value={24}>24 hours grace period (Recommended — zero downtime)</option>
                  <option value={72}>72 hours grace period</option>
                  <option value={168}>7 days grace period</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-gray-100 px-6 py-4">
              <button
                type="button"
                onClick={() => setRotateTargetKey(null)}
                className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRotate}
                disabled={rotatingKey}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#128C7E] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0f766a] disabled:opacity-60"
              >
                {rotatingKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                Rotate Key
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* CREATE / EDIT WEBHOOK MODAL */}
      {showWebhookModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleSaveWebhook}
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4">
              <div>
                <h3 className="text-base font-semibold text-gray-900">
                  {editingWebhook ? 'Edit Webhook Endpoint' : 'Add Outbound Webhook'}
                </h3>
                <p className="text-xs text-gray-500">All requests are signed with HMAC-SHA256 and require a public HTTPS URL.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowWebhookModal(false)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto px-6 py-5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700">Name *</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  placeholder="e.g. CRM Inbound Sync"
                  value={webhookForm.name}
                  onChange={(e) => setWebhookForm((p) => ({ ...p, name: e.target.value }))}
                  className="w-full rounded-xl border border-gray-200 px-3 py-2 text-xs text-gray-900 outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700">Endpoint HTTPS URL *</label>
                <input
                  type="url"
                  required
                  placeholder="https://api.yourapp.com/webhooks/whatsapp"
                  value={webhookForm.url}
                  onChange={(e) => setWebhookForm((p) => ({ ...p, url: e.target.value }))}
                  className="w-full rounded-xl border border-gray-200 px-3 py-2 font-mono text-xs text-gray-900 outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="mb-2 block text-xs font-semibold text-gray-700">Subscribed Events *</label>
                <div className="space-y-2 rounded-xl border border-gray-200 bg-gray-50/50 p-3">
                  {(availableEvents.length ? availableEvents : Object.keys(EVENT_LABELS)).map((ev) => {
                    const checked = webhookForm.events.includes(ev);
                    return (
                      <label
                        key={ev}
                        className={clsx(
                          'flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition',
                          checked ? 'border-emerald-300 bg-white' : 'border-transparent hover:bg-white',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleWebhookEvent(ev)}
                          className="mt-0.5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                        />
                        <span>
                          <span className="block font-mono text-xs font-semibold text-gray-900">{ev}</span>
                          <span className="block text-[11px] text-gray-500">{EVENT_LABELS[ev] || ev}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {waAccounts.length > 0 ? (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-gray-700">
                    Filter by WhatsApp Accounts (Optional)
                  </label>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {waAccounts.map((acc) => {
                      const selected = webhookForm.waAccountIds.includes(acc.id);
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => toggleWebhookAccount(acc.id)}
                          className={clsx(
                            'rounded-lg border px-2.5 py-1.5 text-xs font-medium transition',
                            selected
                              ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                              : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50',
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

            <div className="flex justify-end gap-2 border-t border-gray-100 px-6 py-4">
              <button
                type="button"
                onClick={() => setShowWebhookModal(false)}
                className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingWebhook}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#128C7E] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0f766a] disabled:opacity-60"
              >
                {savingWebhook ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Webhook className="h-3.5 w-3.5" />}
                {editingWebhook ? 'Save Changes' : 'Create Webhook'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* WEBHOOK DELIVERIES MODAL */}
      {deliveriesWebhook ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4 backdrop-blur-[2px]">
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4">
              <div>
                <h3 className="text-base font-semibold text-gray-900">Deliveries — {deliveriesWebhook.name}</h3>
                <p className="font-mono text-[11px] text-gray-500">{deliveriesWebhook.url}</p>
              </div>
              <button
                type="button"
                onClick={() => setDeliveriesWebhook(null)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto">
              {loadingDeliveries ? (
                <div className="flex items-center justify-center py-12 text-xs text-gray-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-600" />
                  Loading deliveries...
                </div>
              ) : deliveries.length === 0 ? (
                <div className="py-12 text-center text-xs text-gray-500">
                  No deliveries recorded for this webhook yet. Try sending a Test Ping!
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-gray-100 bg-gray-50 text-[11px] uppercase text-gray-500">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Event</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold">HTTP</th>
                      <th className="px-4 py-2.5 font-semibold">Attempts</th>
                      <th className="px-4 py-2.5 font-semibold">Error / Retry</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {deliveries.map((d) => (
                      <tr key={d.id} className="hover:bg-gray-50/60">
                        <td className="px-4 py-2.5">
                          <div className="font-mono font-semibold text-gray-800">{d.event_type}</div>
                          <div className="text-[10px] text-gray-400">{formatDateTime(d.created_at)}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={clsx(
                              'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold',
                              d.status === 'succeeded'
                                ? 'bg-emerald-50 text-emerald-700'
                                : d.status === 'dead_letter'
                                ? 'bg-red-50 text-red-700'
                                : 'bg-amber-50 text-amber-700',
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
                        <td className="px-4 py-2.5 font-mono text-[11px]">
                          {d.last_http_status || '—'}
                          {d.last_latency_ms != null ? (
                            <span className="ml-1 text-gray-400">({d.last_latency_ms}ms)</span>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-gray-600">
                          {d.attempt_count}/{d.max_attempts}
                        </td>
                        <td className="max-w-xs truncate px-4 py-2.5 text-[11px] text-gray-500" title={d.last_error || ''}>
                          {d.last_error || (d.next_retry_at ? `Retry at ${formatDateTime(d.next_retry_at)}` : '—')}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleReplayDelivery(d.id)}
                            disabled={replayingId === d.id}
                            className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60"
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
