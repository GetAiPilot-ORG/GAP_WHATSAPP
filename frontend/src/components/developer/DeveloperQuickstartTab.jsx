import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Info,
  Search,
  Shield,
  Smartphone,
  Terminal,
  Webhook,
} from 'lucide-react';
import clsx from 'clsx';
import { toast } from 'sonner';

const METHOD_BADGE = {
  GET: 'border-emerald-200/80 bg-emerald-50 text-emerald-800',
  POST: 'border-[#0070d1] bg-[#0070d1] text-white',
  PATCH: 'border-amber-200/80 bg-amber-50 text-amber-800',
  DELETE: 'border-rose-200/80 bg-rose-50 text-rose-700',
};

function CopyCodeBlock({ title, subtitle, code, badge }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast.success('Snippet copied');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Copy failed');
    }
  };

  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-xs font-semibold text-slate-900">{title}</h4>
            {badge ? (
              <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700">
                {badge}
              </span>
            ) : null}
          </div>
          {subtitle ? <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p> : null}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3 text-slate-500" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto bg-[#0b1120] p-4 font-mono text-[12px] leading-relaxed text-slate-100">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function buildQuickstartSnippets(lang, apiV1Base, waAccountId) {
  const accLineJson = waAccountId ? `\n    "wa_account_id": "${waAccountId}",` : '';
  const accLineObj = waAccountId ? `\n    wa_account_id: '${waAccountId}',` : '';
  const accLinePy = waAccountId ? `\n        "wa_account_id": "${waAccountId}",` : '';

  if (lang === 'node') {
    return {
      verify: `const res = await fetch('${apiV1Base}/me', {
  headers: { Authorization: \`Bearer \${process.env.GAP_API_KEY}\` },
});
const { data } = await res.json();
console.log(data.organization_id, data.scopes);`,
      sendMessage: `import crypto from 'crypto';

const res = await fetch('${apiV1Base}/messages', {
  method: 'POST',
  headers: {
    Authorization: \`Bearer \${process.env.GAP_API_KEY}\`,
    'Content-Type': 'application/json',
    'Idempotency-Key': \`msg-\${crypto.randomUUID()}\`,
  },
  body: JSON.stringify({${accLineObj}
    to: '+919876543210',
    type: 'text',
    text: 'Hi! Your order #9841 is confirmed.',
  }),
});
const result = await res.json();`,
      sendTemplate: `const res = await fetch('${apiV1Base}/messages/template', {
  method: 'POST',
  headers: {
    Authorization: \`Bearer \${process.env.GAP_API_KEY}\`,
    'Content-Type': 'application/json',
    'Idempotency-Key': 'tmpl-order-9841',
  },
  body: JSON.stringify({${accLineObj}
    to: '+919876543210',
    template: {
      name: 'order_confirmed',
      language: 'en_US',
      body_parameters: ['Rahul', '#9841'],
    },
  }),
});
const result = await res.json();`,
    };
  }

  if (lang === 'python') {
    return {
      verify: `import os, requests

resp = requests.get(
    "${apiV1Base}/me",
    headers={"Authorization": f"Bearer {os.environ['GAP_API_KEY']}"},
    timeout=15,
)
print(resp.json())`,
      sendMessage: `import os, uuid, requests

resp = requests.post(
    "${apiV1Base}/messages",
    headers={
        "Authorization": f"Bearer {os.environ['GAP_API_KEY']}",
        "Content-Type": "application/json",
        "Idempotency-Key": f"msg-{uuid.uuid4()}",
    },
    json={${accLinePy}
        "to": "+919876543210",
        "type": "text",
        "text": "Hi! Your order #9841 is confirmed.",
    },
    timeout=15,
)
print(resp.status_code, resp.json())`,
      sendTemplate: `import os, requests

resp = requests.post(
    "${apiV1Base}/messages/template",
    headers={
        "Authorization": f"Bearer {os.environ['GAP_API_KEY']}",
        "Content-Type": "application/json",
        "Idempotency-Key": "tmpl-order-9841",
    },
    json={${accLinePy}
        "to": "+919876543210",
        "template": {
            "name": "order_confirmed",
            "language": "en_US",
            "body_parameters": ["Rahul", "#9841"],
        },
    },
    timeout=15,
)
print(resp.status_code, resp.json())`,
    };
  }

  return {
    verify: `curl -i -H "Authorization: Bearer YOUR_API_KEY" \\
  "${apiV1Base}/me"`,
    sendMessage: `curl -i -X POST "${apiV1Base}/messages" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: msg-order-9841" \\
  -d '{${accLineJson}
    "to": "+919876543210",
    "type": "text",
    "text": "Hi! Your order #9841 is confirmed."
  }'`,
    sendTemplate: `curl -i -X POST "${apiV1Base}/messages/template" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: tmpl-order-9841" \\
  -d '{${accLineJson}
    "to": "+919876543210",
    "template": {
      "name": "order_confirmed",
      "language": "en_US",
      "body_parameters": ["Rahul", "#9841"]
    }
  }'`,
  };
}

function buildEndpointsCatalog(apiV1Base, waAccountId) {
  const accId = waAccountId || '<WA_ACCOUNT_UUID>';
  return [
    {
      category: 'Auth',
      method: 'GET',
      path: '/me',
      scope: 'Any valid key',
      desc: 'Inspect key identity, scopes, pinned accounts, and rate limit.',
      curl: `curl -H "Authorization: Bearer YOUR_API_KEY" "${apiV1Base}/me"`,
      response: `{ "data": { "api_key_id": "...", "organization_id": "...", "scopes": ["accounts:read", "messages:send"], "rate_limit_per_minute": 120 }, "meta": { "request_id": "req_..." } }`,
    },
    {
      category: 'Auth',
      method: 'POST',
      path: '/ping',
      scope: 'Any valid key',
      desc: 'Safe write test for JSON formatting and Idempotency-Key replay.',
      requestBody: `{ "hello": "world" }`,
      curl: `curl -X POST "${apiV1Base}/ping" \\\n  -H "Authorization: Bearer YOUR_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: ping-001" \\\n  -d '{"hello":"world"}'`,
      response: `{ "data": { "status": "ok", "received_at": "2026-12-11T10:00:00.000Z", "echo": { "hello": "world" } }, "meta": { "request_id": "req_..." } }`,
    },
    {
      category: 'Accounts & QR',
      method: 'GET',
      path: '/accounts',
      scope: 'accounts:read',
      desc: 'List all connected WhatsApp accounts (Meta Cloud & QR) with live health.',
      curl: `curl -H "Authorization: Bearer YOUR_API_KEY" "${apiV1Base}/accounts"`,
      response: `{ "data": [{ "id": "${accId}", "display_phone_number": "+91...", "connection_type": "meta_cloud_api", "send_ready": true }], "meta": { "count": 1 } }`,
    },
    {
      category: 'Accounts & QR',
      method: 'GET',
      path: '/accounts/:id/health',
      scope: 'accounts:read',
      desc: 'Live connection & token diagnostics for a single WhatsApp account.',
      curl: `curl -H "Authorization: Bearer YOUR_API_KEY" "${apiV1Base}/accounts/${accId}/health"`,
      response: `{ "data": { "account_id": "${accId}", "connection_type": "meta_cloud_api", "send_ready": true, "reconnect_required": false, "issue_codes": [] } }`,
    },
    {
      category: 'Accounts & QR',
      method: 'POST',
      path: '/accounts/qr/start',
      scope: 'accounts:manage',
      desc: 'White-label QR connect: starts a headless QR session and returns the QR string.',
      requestBody: `{ "wait_ms": 5000 }`,
      curl: `curl -X POST "${apiV1Base}/accounts/qr/start" \\\n  -H "Authorization: Bearer YOUR_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"wait_ms":5000}'`,
      response: `{ "data": { "session_id": "session_api_9a8f...", "status": "waiting_for_scan", "qr": "2@...", "expires_in_seconds": 60, "poll_path": "/api/v1/accounts/qr/session_api_9a8f.../status" } }`,
    },
    {
      category: 'Accounts & QR',
      method: 'GET',
      path: '/accounts/qr/:sessionId/status',
      scope: 'accounts:manage',
      desc: 'Poll live QR scan progress (initializing / waiting_for_scan / connected / expired).',
      curl: `curl -H "Authorization: Bearer YOUR_API_KEY" "${apiV1Base}/accounts/qr/<SESSION_ID>/status"`,
      response: `{ "data": { "session_id": "session_api_...", "status": "connected", "phone": "919876543210", "account_id": "..." } }`,
    },
    {
      category: 'Accounts & QR',
      method: 'POST',
      path: '/accounts/:id/disconnect',
      scope: 'accounts:manage',
      desc: 'Log out and disconnect a QR WhatsApp account from your white-label UI.',
      curl: `curl -X POST "${apiV1Base}/accounts/${accId}/disconnect" -H "Authorization: Bearer YOUR_API_KEY"`,
      response: `{ "data": { "disconnected": true, "account_id": "${accId}", "status": "disconnected" } }`,
    },
    {
      category: 'Messages & Media',
      method: 'POST',
      path: '/messages',
      scope: 'messages:send',
      desc: 'Send text, image, video, audio, document, or interactive buttons/lists.',
      requestBody: `{\n  "wa_account_id": "${accId}",\n  "to": "+919876543210",\n  "type": "text",\n  "text": "Hello from API!"\n}`,
      curl: `curl -X POST "${apiV1Base}/messages" \\\n  -H "Authorization: Bearer YOUR_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: msg-001" \\\n  -d '{"wa_account_id":"${accId}","to":"+919876543210","type":"text","text":"Hello!"}'`,
      response: `{ "data": { "message_id": "...", "wa_message_id": "wamid...", "conversation_id": "...", "status": "sent", "transport": "meta" } }`,
    },
    {
      category: 'Messages & Media',
      method: 'POST',
      path: '/media',
      scope: 'messages:send',
      desc: 'Upload image, PDF, audio, or video (multipart/form-data, max 16MB) and get a hosted media_url.',
      curl: `curl -X POST "${apiV1Base}/media" \\\n  -H "Authorization: Bearer YOUR_API_KEY" \\\n  -F "file=@./invoice.pdf"`,
      response: `{ "data": { "media_url": "https://.../invoice.pdf", "media_type": "document", "mime_type": "application/pdf", "size_bytes": 48210 } }`,
    },
    {
      category: 'Messages & Media',
      method: 'GET',
      path: '/messages/:id',
      scope: 'messages:read',
      desc: 'Fetch a single message by UUID or WhatsApp wamid.',
      curl: `curl -H "Authorization: Bearer YOUR_API_KEY" "${apiV1Base}/messages/<MESSAGE_ID>"`,
      response: `{ "data": { "id": "...", "wa_message_id": "wamid...", "direction": "outbound", "status": "delivered", "text_body": "Hello!" } }`,
    },
    {
      category: 'Templates',
      method: 'GET',
      path: '/templates',
      scope: 'templates:read',
      desc: 'List organization WhatsApp templates (filters: ?status=APPROVED&category=UTILITY&search=).',
      curl: `curl -H "Authorization: Bearer YOUR_API_KEY" "${apiV1Base}/templates?status=APPROVED&limit=20"`,
      response: `{ "data": [{ "id": "...", "name": "order_confirmed", "language": "en_US", "category": "UTILITY", "status": "APPROVED" }], "meta": { "count": 1 } }`,
    },
    {
      category: 'Templates',
      method: 'POST',
      path: '/messages/template',
      scope: 'templates:send',
      desc: 'Send an approved Meta template message (works outside the 24-hour reply window).',
      requestBody: `{\n  "wa_account_id": "${accId}",\n  "to": "+919876543210",\n  "template": {\n    "name": "order_confirmed",\n    "language": "en_US",\n    "body_parameters": ["Rahul", "#9841"]\n  }\n}`,
      curl: `curl -X POST "${apiV1Base}/messages/template" \\\n  -H "Authorization: Bearer YOUR_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: tmpl-9841" \\\n  -d '{"wa_account_id":"${accId}","to":"+919876543210","template":{"name":"order_confirmed","body_parameters":["Rahul","#9841"]}}'`,
      response: `{ "data": { "message_id": "...", "wa_message_id": "wamid...", "template_name": "order_confirmed", "category": "utility", "status": "sent" } }`,
    },
    {
      category: 'Conversations',
      method: 'GET',
      path: '/conversations',
      scope: 'conversations:read',
      desc: 'Cursor-paginated inbox conversations (filters: ?limit=50&cursor=&status=&wa_account_id=&updated_after=).',
      curl: `curl -H "Authorization: Bearer YOUR_API_KEY" "${apiV1Base}/conversations?limit=20"`,
      response: `{ "data": [{ "id": "...", "status": "open", "last_message_preview": "Hi", "contact": { "name": "Rahul", "phone": "919876543210" } }], "meta": { "has_more": true, "next_cursor": "..." } }`,
    },
    {
      category: 'Conversations',
      method: 'GET',
      path: '/conversations/:id/messages',
      scope: 'messages:read',
      desc: 'Paginated chronological message history for a conversation (?limit=50&before=<ISO>).',
      curl: `curl -H "Authorization: Bearer YOUR_API_KEY" "${apiV1Base}/conversations/<CONV_ID>/messages?limit=50"`,
      response: `{ "data": [{ "id": "...", "direction": "inbound", "text_body": "Hi", "created_at": "..." }], "meta": { "has_more": false, "next_before": null } }`,
    },
    {
      category: 'Conversations',
      method: 'PATCH',
      path: '/conversations/:id',
      scope: 'conversations:write',
      desc: 'Update conversation status (open/closed/pending), labels, or AI bot_enabled.',
      requestBody: `{ "status": "open", "labels": ["vip", "paid"], "bot_enabled": false }`,
      curl: `curl -X PATCH "${apiV1Base}/conversations/<CONV_ID>" \\\n  -H "Authorization: Bearer YOUR_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"status":"closed","bot_enabled":false}'`,
      response: `{ "data": { "id": "...", "status": "closed", "labels": ["vip"], "bot_enabled": false } }`,
    },
    {
      category: 'Contacts',
      method: 'GET',
      path: '/contacts',
      scope: 'contacts:read',
      desc: 'List & search contacts (?limit=50&offset=0&search=&tag=&updated_after=).',
      curl: `curl -H "Authorization: Bearer YOUR_API_KEY" "${apiV1Base}/contacts?search=Rahul&limit=20"`,
      response: `{ "data": [{ "id": "...", "name": "Rahul", "phone": "919876543210", "tags": ["vip"] }], "meta": { "count": 1, "has_more": false } }`,
    },
    {
      category: 'Contacts',
      method: 'POST',
      path: '/contacts',
      scope: 'contacts:write',
      desc: 'Create or upsert a contact by normalized phone number.',
      requestBody: `{ "phone": "+919876543210", "name": "Rahul Sharma", "tags": ["lead"], "custom_fields": { "plan": "pro" } }`,
      curl: `curl -X POST "${apiV1Base}/contacts" \\\n  -H "Authorization: Bearer YOUR_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"phone":"+919876543210","name":"Rahul Sharma","tags":["lead"]}'`,
      response: `{ "data": { "id": "...", "name": "Rahul Sharma", "phone": "919876543210", "tags": ["lead"] }, "meta": { "created": true } }`,
    },
    {
      category: 'Contacts',
      method: 'PATCH',
      path: '/contacts/:id',
      scope: 'contacts:write',
      desc: 'Update contact name, custom_name, tags, or custom_fields.',
      requestBody: `{ "tags": ["vip", "customer"], "custom_fields": { "city": "Mumbai" } }`,
      curl: `curl -X PATCH "${apiV1Base}/contacts/<CONTACT_ID>" \\\n  -H "Authorization: Bearer YOUR_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"tags":["vip"]}'`,
      response: `{ "data": { "id": "...", "name": "Rahul Sharma", "tags": ["vip"] } }`,
    },
    {
      category: 'Webhooks',
      method: 'POST',
      path: '/webhooks',
      scope: 'webhooks:manage',
      desc: 'Register an HTTPS webhook endpoint programmatically (also GET /webhooks, POST /:id/test, POST /deliveries/:id/replay).',
      requestBody: `{ "name": "CRM Sync", "url": "https://api.yourapp.com/webhooks/wa", "events": ["message.received", "message.status_updated"] }`,
      curl: `curl -X POST "${apiV1Base}/webhooks" \\\n  -H "Authorization: Bearer YOUR_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"name":"CRM Sync","url":"https://api.yourapp.com/webhooks/wa","events":["message.received"]}'`,
      response: `{ "data": { "webhook": { "id": "...", "url": "https://..." }, "signing_secret": "whsec_..." } }`,
    },
  ];
}

export default function DeveloperQuickstartTab({ apiV1Base, waAccounts = [] }) {
  const [section, setSection] = useState('quickstart');
  const [lang, setLang] = useState('curl');
  const [selectedAccountId, setSelectedAccountId] = useState(() => {
    const ready = waAccounts.find((a) => a.send_ready || a.status === 'connected');
    return ready?.id || waAccounts[0]?.id || '';
  });

  const [categoryFilter, setCategoryFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedKey, setExpandedKey] = useState('POST /messages');

  const activeAccountId = selectedAccountId || waAccounts[0]?.id || '';
  const snippets = useMemo(
    () => buildQuickstartSnippets(lang, apiV1Base, activeAccountId),
    [lang, apiV1Base, activeAccountId],
  );

  const endpoints = useMemo(
    () => buildEndpointsCatalog(apiV1Base, activeAccountId),
    [apiV1Base, activeAccountId],
  );

  const categories = [
    'All',
    'Auth',
    'Accounts & QR',
    'Messages & Media',
    'Templates',
    'Conversations',
    'Contacts',
    'Webhooks',
  ];

  const filteredEndpoints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return endpoints.filter((ep) => {
      if (categoryFilter !== 'All' && ep.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        ep.path.toLowerCase().includes(q) ||
        ep.desc.toLowerCase().includes(q) ||
        ep.scope.toLowerCase().includes(q) ||
        ep.method.toLowerCase().includes(q)
      );
    });
  }, [endpoints, categoryFilter, searchQuery]);

  const webhookVerifyCode =
    lang === 'python'
      ? `import hmac, hashlib, time

def verify_webhook(raw_body: bytes, signature_header: str, signing_secret: str) -> bool:
    # Works with both X-Webhook-Signature (white-label) and X-GAP-Signature
    parts = dict(p.strip().split("=", 1) for p in signature_header.split(",") if "=" in p)
    ts = int(parts.get("t", "0"))
    sig = parts.get("v1", "")
    if not ts or not sig or abs(int(time.time()) - ts) > 300:
        return False

    expected = hmac.new(
        signing_secret.encode("utf-8"),
        f"{ts}.".encode("utf-8") + raw_body,
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(expected, sig)`
      : `import crypto from 'crypto';

export function verifyWebhookSignature(rawBody, reqHeaders, signingSecret) {
  // Works with both X-Webhook-Signature (white-label) and X-GAP-Signature
  const header = reqHeaders['x-webhook-signature'] || reqHeaders['x-gap-signature'] || '';
  const parts = Object.fromEntries(
    String(header).split(',').map((p) => p.trim().split('='))
  );
  const ts = Number(parts.t);
  const sig = parts.v1;
  if (!ts || !sig || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) {
    return false; // Reject stale / replayed requests (>5 min)
  }

  const expected = crypto
    .createHmac('sha256', signingSecret)
    .update(\`\${ts}.\${rawBody}\`)
    .digest('hex');

  return expected.length === sig.length &&
    crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(sig, 'hex'));
}`;

  const sampleWebhookPayload = `{
  "id": "evt_91c2a7f34e1b4d8a8a3e19c5d12f0b11",
  "type": "message.received",
  "created_at": "2026-12-11T10:15:22.410Z",
  "organization_id": "ee54ef4c-8541-4271-ac2e-791a35ed8886",
  "data": {
    "message_id": "3afbf034-f5ce-4bdf-b078-3fc6a03af7bf",
    "wa_message_id": "wamid.HBgMOTE5...",
    "wa_account_id": "${activeAccountId || 'a1eb1722-8ed3-42d6-800b-e022f950448e'}",
    "conversation_id": "63e74423-27b1-4338-ba34-19b98b6daca4",
    "contact_id": "c5b38342-68cf-4cb9-967b-48f0e01e6676",
    "contact_phone": "919876543210",
    "contact_name": "Rahul Sharma",
    "direction": "inbound",
    "type": "text",
    "text": "Hi, what is my order status?",
    "media_url": null
  }
}`;

  const errorEnvelopeSample = `{
  "error": {
    "code": "INSUFFICIENT_SCOPE",
    "message": "This API key lacks the required 'contacts:read' scope.",
    "retryable": false,
    "request_id": "req_b2c7be3009c6421395159047249b03ce"
  }
}`;

  return (
    <div className="space-y-5">
      {/* Sub-navigation & Snippet Controls */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1">
          {[
            { id: 'quickstart', label: 'Quickstart', icon: Terminal },
            { id: 'reference', label: `API Reference (${endpoints.length})`, icon: Code2 },
            { id: 'webhooks', label: 'Webhooks & Sync', icon: Webhook },
            { id: 'errors', label: 'Errors & Limits', icon: Shield },
          ].map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={clsx(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  active
                    ? 'bg-[#eef7ff] text-[#0064b7] ring-1 ring-[#cfe5fb]'
                    : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {waAccounts.length > 0 ? (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
              <Smartphone className="h-3.5 w-3.5 text-slate-500" />
              <select
                value={activeAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="bg-transparent text-xs font-medium text-slate-800 outline-none"
                title="Auto-fill wa_account_id in snippets"
              >
                {waAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name || acc.display_phone_number || acc.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium">
            {[
              { id: 'curl', label: 'cURL' },
              { id: 'node', label: 'Node.js' },
              { id: 'python', label: 'Python' },
            ].map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setLang(l.id)}
                className={clsx(
                  'rounded px-2.5 py-1 transition-colors',
                  lang === l.id
                    ? 'bg-[#0070d1] text-white'
                    : 'text-gray-600 hover:text-gray-900',
                )}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* SECTION 1: QUICKSTART */}
      {section === 'quickstart' ? (
        <div className="space-y-4">
          <div className="grid divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white md:grid-cols-2 md:divide-x md:divide-y-0">
            <div className="flex items-start gap-3 p-4 text-xs">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
              <div>
                <p className="font-semibold text-slate-900">WhatsApp 24-Hour Reply Window</p>
                <p className="mt-1 leading-relaxed text-slate-600">
                  Free-form <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-800">POST /messages</code> delivers when the customer replied in the last 24h (or on QR accounts). Outside 24h on Meta Cloud, use <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-800">POST /messages/template</code>.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 p-4 text-xs">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div>
                <p className="font-semibold text-slate-900">Idempotency-Key Best Practice</p>
                <p className="mt-1 leading-relaxed text-slate-600">
                  Generate a <strong className="font-semibold text-slate-800">fresh unique key</strong> for each new message (e.g. order ID or UUID). Reuse the same key <strong className="font-semibold text-slate-800">only</strong> when retrying a timed-out request so we replay instead of double-sending.
                </p>
              </div>
            </div>
          </div>

          <CopyCodeBlock
            title="Verify your API key"
            subtitle="Confirms Bearer authentication, granted scopes, and per-minute rate limit"
            badge="GET /me"
            code={snippets.verify}
          />

          <CopyCodeBlock
            title="Send a WhatsApp message"
            subtitle="Requires messages:send scope — auto-filled with your selected WhatsApp account"
            badge="POST /messages"
            code={snippets.sendMessage}
          />

          <CopyCodeBlock
            title="Send an approved template (outside 24h window)"
            subtitle="Requires templates:send scope — works on Meta Cloud API accounts"
            badge="POST /messages/template"
            code={snippets.sendTemplate}
          />
        </div>
      ) : null}

      {/* SECTION 2: INTERACTIVE API REFERENCE */}
      {section === 'reference' ? (
        <div className="space-y-3">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={clsx(
                    'rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors',
                    categoryFilter === cat
                      ? 'border-[#0070d1] bg-[#eef7ff] text-[#0064b7]'
                      : 'border-[#e8edf3] bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-900',
                  )}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Filter endpoints or scopes..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-md border border-[#e8edf3] bg-white py-2 pl-8 pr-3 text-xs text-gray-900 placeholder:text-gray-400 outline-none transition focus:border-[#0070d1] focus:ring-2 focus:ring-[#0070d1]/10"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-white">
            {filteredEndpoints.map((ep) => {
              const rowKey = `${ep.method} ${ep.path}`;
              const isOpen = expandedKey === rowKey;
              return (
                <div key={rowKey}>
                  <button
                    type="button"
                    onClick={() => setExpandedKey(isOpen ? '' : rowKey)}
                    className={clsx(
                      'flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left transition-colors',
                      isOpen ? 'bg-slate-50/80' : 'hover:bg-slate-50/60',
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#0070d1]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                      )}
                      <span
                        className={clsx(
                          'inline-flex w-14 shrink-0 justify-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                          METHOD_BADGE[ep.method] || METHOD_BADGE.GET,
                        )}
                      >
                        {ep.method}
                      </span>
                      <code className="truncate font-mono text-xs font-medium text-slate-900">
                        /api/v1{ep.path}
                      </code>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="hidden max-w-md truncate text-xs text-slate-500 md:inline">
                        {ep.desc}
                      </span>
                      <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-700">
                        {ep.scope}
                      </span>
                    </div>
                  </button>

                  {isOpen ? (
                    <div className="space-y-3 border-t border-slate-100 bg-slate-50/50 px-5 py-4">
                      <p className="text-xs leading-relaxed text-slate-700">{ep.desc}</p>
                      <div className="grid gap-3 lg:grid-cols-2">
                        {ep.requestBody ? (
                          <CopyCodeBlock title="Request body (JSON)" code={ep.requestBody} />
                        ) : null}
                        <CopyCodeBlock title="Example response" code={ep.response} />
                      </div>
                      <CopyCodeBlock title="cURL example" code={ep.curl} />
                    </div>
                  ) : null}
                </div>
              );
            })}
            {filteredEndpoints.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No endpoints match &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* SECTION 3: WEBHOOKS & LIVE SYNC */}
      {section === 'webhooks' ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <BookOpen className="h-4 w-4 text-slate-600" />
              Supported real-time events
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                8
              </span>
            </div>
            <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-slate-600">
              Every delivery is signed with HMAC-SHA256 in both{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-800">
                X-Webhook-Signature
              </code>{' '}
              (neutral white-label) and{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-800">
                X-GAP-Signature
              </code>
              , with automatic exponential-backoff retries.
            </p>
            <div className="mt-4 grid gap-px overflow-hidden rounded-md border border-slate-200 bg-slate-200 sm:grid-cols-2">
              {[
                ['message.received', 'Customer WhatsApp message (includes contact_phone & contact_name inline)'],
                ['message.sent', 'Outbound message from API, dashboard, AI bot, flow, or broadcast'],
                ['message.status_updated', 'Delivery receipt updates (sent → delivered → read → failed)'],
                ['message.reaction', 'Emoji reaction added or removed on a message'],
                ['conversation.updated', 'Status, labels, assignment, or AI bot toggle updated'],
                ['contact.updated', 'Contact created or updated (name, tags, custom fields)'],
                ['account.connected', 'WhatsApp QR session connected and ready'],
                ['account.disconnected', 'WhatsApp QR session disconnected (reconnect required)'],
              ].map(([ev, desc]) => (
                <div key={ev} className="bg-white px-3.5 py-3">
                  <div className="font-mono text-xs font-medium text-slate-900">{ev}</div>
                  <div className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{desc}</div>
                </div>
              ))}
            </div>
          </div>

          <CopyCodeBlock
            title="Sample webhook payload (message.received)"
            subtitle="Includes inline contact_phone, contact_name, and wa_account_id for zero-extra-lookup sync"
            code={sampleWebhookPayload}
          />

          <CopyCodeBlock
            title={`Verify webhook signature (${lang === 'python' ? 'Python' : 'Node.js'})`}
            subtitle="Always verify against the raw unparsed request body and reject timestamps older than 5 minutes"
            code={webhookVerifyCode}
          />
        </div>
      ) : null}

      {/* SECTION 4: ERRORS & RATE LIMITS */}
      {section === 'errors' ? (
        <div className="space-y-4">
          <CopyCodeBlock
            title="Standardized error response envelope"
            subtitle="Every 4xx / 5xx response includes a machine-readable code, retryable boolean, and request_id"
            code={errorEnvelopeSample}
          />

          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-5 py-3.5">
              <h4 className="text-sm font-semibold text-slate-900">HTTP status codes & retry guidance</h4>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Example codes</th>
                    <th className="px-4 py-2.5 font-medium">Retry?</th>
                    <th className="px-4 py-2.5 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[
                    ['400', 'INVALID_JSON, INVALID_RECIPIENT, QUERY_PARAM_KEY_FORBIDDEN', 'No', 'Fix request JSON, phone number, or move key into Authorization header.'],
                    ['401', 'MISSING_API_KEY, INVALID_API_KEY, API_KEY_REVOKED, API_KEY_EXPIRED', 'No', 'Check or rotate your Bearer API key in the API Keys tab.'],
                    ['403', 'INSUFFICIENT_SCOPE, ACCOUNT_SCOPE_FORBIDDEN, IP_NOT_ALLOWED', 'No', 'Grant the required scope or check key account pinning / IP allowlist.'],
                    ['409', 'IDEMPOTENCY_CONFLICT, IDEMPOTENCY_IN_PROGRESS', 'Only if IN_PROGRESS', 'Use a new Idempotency-Key for a new payload, or wait briefly if in progress.'],
                    ['415', 'UNSUPPORTED_MEDIA_TYPE, UNSUPPORTED_MEDIA_MIME', 'No', 'Use application/json (or multipart/form-data with safe MIME on /media).'],
                    ['429', 'RATE_LIMITED', 'Yes (backoff)', 'Wait for Retry-After seconds (inspect X-RateLimit-Remaining / Reset).'],
                    ['502 / 503', 'ACCOUNT_DISCONNECTED, MESSAGE_SEND_FAILED', 'Yes (same key)', 'Transient upstream error or disconnected QR session; safe to retry with same Idempotency-Key.'],
                  ].map(([code, examples, retry, action]) => (
                    <tr key={code} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono font-semibold tabular-nums text-slate-900">{code}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700">{examples}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">{retry}</td>
                      <td className="px-4 py-2.5 text-slate-600">{action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
