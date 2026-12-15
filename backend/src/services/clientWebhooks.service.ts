import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import { supabase } from '../config/supabase.js';
import { decryptToken, encryptToken } from '../utils/crypto.js';
import { derivePhoneForStorage, isUuid } from '../utils/format.js';
import { checkDeveloperApiAccess } from './organizationContext.service.js';

export const CLIENT_WEBHOOK_EVENTS = [
  'message.received',
  'message.sent',
  'message.status_updated',
  'message.reaction',
  'conversation.updated',
  'contact.updated',
  'account.connected',
  'account.disconnected',
] as const;

export type ClientWebhookEventType = (typeof CLIENT_WEBHOOK_EVENTS)[number];

const ALLOWED_EVENT_SET = new Set<string>(CLIENT_WEBHOOK_EVENTS);
const MAX_CONSECUTIVE_FAILURES = 20;
const DEFAULT_MAX_ATTEMPTS = 5;
const WEBHOOK_TIMEOUT_MS = 10_000;
const RETRY_BACKOFF_SECONDS = [10, 30, 120, 600, 1800];
const ORG_WEBHOOKS_CACHE_TTL_MS = 60_000;

const orgWebhooksCache = new Map<string, { hooks: ClientWebhookRecord[]; cachedAt: number }>();
const orgWebhooksInflight = new Map<string, Promise<ClientWebhookRecord[]>>();

setInterval(() => {
  const now = Date.now();
  for (const [orgId, entry] of orgWebhooksCache.entries()) {
    if (now - entry.cachedAt > ORG_WEBHOOKS_CACHE_TTL_MS * 2) {
      orgWebhooksCache.delete(orgId);
    }
  }
}, 5 * 60 * 1000).unref();

export function evictOrgWebhooksCache(organizationId?: string): void {
  if (organizationId) {
    orgWebhooksCache.delete(organizationId);
    orgWebhooksInflight.delete(organizationId);
  } else {
    orgWebhooksCache.clear();
    orgWebhooksInflight.clear();
  }
}

/**
 * Loads active webhooks for an organization with 60s TTL caching (including negative
 * caching for orgs with zero webhooks) and in-flight deduplication to prevent cache
 * stampedes during high-volume broadcasts.
 */
export async function getActiveWebhooksForOrg(
  organizationId: string,
  loader?: (orgId: string) => Promise<ClientWebhookRecord[]>,
  nowMs = Date.now(),
): Promise<ClientWebhookRecord[]> {
  const cached = orgWebhooksCache.get(organizationId);
  if (cached && nowMs - cached.cachedAt < ORG_WEBHOOKS_CACHE_TTL_MS) {
    return cached.hooks;
  }

  const inflight = orgWebhooksInflight.get(organizationId);
  if (inflight) {
    return inflight;
  }

  const fetchPromise = (async () => {
    try {
      let hooks: ClientWebhookRecord[];
      if (loader) {
        hooks = await loader(organizationId);
      } else {
        if (!supabase) return [];
        const { data, error } = await supabase
          .from('w_client_webhooks')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('is_active', true);

        if (error) {
          // If migration hasn't been applied yet, cache empty briefly to avoid hammering DB
          if (String(error.message || '').includes('w_client_webhooks')) {
            orgWebhooksCache.set(organizationId, { hooks: [], cachedAt: nowMs });
          }
          return [];
        }
        hooks = (data || []) as ClientWebhookRecord[];
      }

      if (orgWebhooksCache.size > 10_000) {
        orgWebhooksCache.clear();
      }
      orgWebhooksCache.set(organizationId, { hooks, cachedAt: nowMs });
      return hooks;
    } finally {
      orgWebhooksInflight.delete(organizationId);
    }
  })();

  orgWebhooksInflight.set(organizationId, fetchPromise);
  return fetchPromise;
}

export interface ClientWebhookRecord {
  id: string;
  organization_id: string;
  name: string;
  url: string;
  signing_secret_encrypted: string;
  secret_prefix: string;
  events: ClientWebhookEventType[];
  wa_account_ids: string[] | null;
  is_active: boolean;
  consecutive_failures: number;
  paused_reason: string | null;
  last_success_at: string | null;
  last_failure_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type SafeClientWebhookRecord = Omit<ClientWebhookRecord, 'signing_secret_encrypted'>;

export function toSafeClientWebhook(row: ClientWebhookRecord): SafeClientWebhookRecord {
  const { signing_secret_encrypted: _ignored, ...safe } = row;
  return safe;
}

export function generateWebhookSigningSecret(): {
  rawSecret: string;
  secretPrefix: string;
  encryptedSecret: string;
} {
  const rawSecret = `whsec_${crypto.randomBytes(32).toString('base64url')}`;
  const secretPrefix = rawSecret.slice(0, 14);
  const encryptedSecret = encryptToken(rawSecret);
  return { rawSecret, secretPrefix, encryptedSecret };
}

export function validateWebhookEvents(events: unknown): {
  valid: boolean;
  normalized: ClientWebhookEventType[];
  invalidEvents: string[];
} {
  if (!Array.isArray(events) || events.length === 0) {
    return { valid: false, normalized: [], invalidEvents: [] };
  }
  const normalized: ClientWebhookEventType[] = [];
  const seen = new Set<string>();
  const invalidEvents: string[] = [];

  for (const raw of events) {
    const ev = String(raw || '').trim();
    if (!ev || !ALLOWED_EVENT_SET.has(ev)) {
      invalidEvents.push(ev || '(empty)');
      continue;
    }
    if (!seen.has(ev)) {
      seen.add(ev);
      normalized.push(ev as ClientWebhookEventType);
    }
  }

  return {
    valid: invalidEvents.length === 0 && normalized.length > 0,
    normalized,
    invalidEvents,
  };
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback, link-local,
 * carrier-grade NAT, or metadata range (SSRF defense).
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = String(ip || '').trim().toLowerCase();
  if (!clean) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (clean.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(clean.slice(7));
  }

  const version = net.isIP(clean);
  if (version === 4) {
    const parts = clean.split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
    if (a === 127) return true; // 127.0.0.0/8 (Loopback)
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (Link-local / cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
    if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (version === 6) {
    if (clean === '::' || clean === '::1') return true; // Unspecified / loopback
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // Unique local fc00::/7
    if (
      clean.startsWith('fe8') ||
      clean.startsWith('fe9') ||
      clean.startsWith('fea') ||
      clean.startsWith('feb')
    ) {
      return true; // Link-local fe80::/10
    }
    if (clean.startsWith('ff')) return true; // Multicast
    return false;
  }

  return true;
}

/**
 * Validates that an external URL (for webhooks or remote media) is safe against SSRF.
 * Checks scheme, hostname, literal IP ranges, and optionally resolves DNS records.
 */
export async function assertSafeExternalUrl(
  rawUrl: string,
  options: { allowInsecureLocal?: boolean; resolveDns?: boolean } = {},
): Promise<URL> {
  const allowInsecureLocal =
    options.allowInsecureLocal ?? process.env.ALLOW_INSECURE_WEBHOOK_URLS === 'true';
  const resolveDns = options.resolveDns ?? true;

  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw Object.assign(new Error('URL is malformed.'), {
      statusCode: 400,
      code: 'INVALID_URL',
    });
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'https:' && !(allowInsecureLocal && protocol === 'http:')) {
    throw Object.assign(new Error('URL must use https://.'), {
      statusCode: 400,
      code: 'INSECURE_URL',
    });
  }

  if (parsed.username || parsed.password) {
    throw Object.assign(new Error('URL must not contain embedded credentials.'), {
      statusCode: 400,
      code: 'INVALID_URL',
    });
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    throw Object.assign(new Error('URL hostname is required.'), {
      statusCode: 400,
      code: 'INVALID_URL',
    });
  }

  if (!allowInsecureLocal) {
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      throw Object.assign(new Error('URL hostname is not allowed (SSRF protection).'), {
        statusCode: 400,
        code: 'SSRF_BLOCKED',
      });
    }

    if (net.isIP(host)) {
      if (isPrivateOrReservedIp(host)) {
        throw Object.assign(new Error('Private or reserved IP addresses are not allowed (SSRF protection).'), {
          statusCode: 400,
          code: 'SSRF_BLOCKED',
        });
      }
    } else if (resolveDns) {
      let addresses: Array<{ address: string }>;
      try {
        addresses = await dns.lookup(host, { all: true, verbatim: true });
      } catch {
        throw Object.assign(new Error('Could not resolve URL hostname via DNS.'), {
          statusCode: 400,
          code: 'DNS_RESOLUTION_FAILED',
        });
      }
      if (!addresses.length || addresses.some((entry) => isPrivateOrReservedIp(entry.address))) {
        throw Object.assign(
          new Error('URL resolves to a private or reserved IP address (SSRF protection).'),
          {
            statusCode: 400,
            code: 'SSRF_BLOCKED',
          },
        );
      }
    }
  }

  return parsed;
}

/**
 * Signs an outbound webhook body using Stripe-style HMAC-SHA256 format:
 * Header: X-GAP-Signature: t=<unix_seconds>,v1=<hex_hmac>
 * Signed string: `${timestamp}.${rawBody}`
 */
export function signWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSeconds = Math.floor(Date.now() / 1000),
): { timestamp: number; signature: string; header: string } {
  const signedPayload = `${timestampSeconds}.${rawBody}`;
  const signature = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  return {
    timestamp: timestampSeconds,
    signature,
    header: `t=${timestampSeconds},v1=${signature}`,
  };
}

/**
 * Verifies an X-GAP-Signature header with constant-time comparison and replay-window check.
 */
export function verifyWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string;
  secret: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): boolean {
  const tolerance = params.toleranceSeconds ?? 300;
  const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const parts = String(params.signatureHeader || '')
    .split(',')
    .map((p) => p.trim());

  let ts: number | null = null;
  let v1: string | null = null;
  for (const part of parts) {
    if (part.startsWith('t=')) ts = Number(part.slice(2));
    if (part.startsWith('v1=')) v1 = part.slice(3);
  }

  if (!ts || !Number.isFinite(ts) || !v1) return false;
  if (Math.abs(nowSec - ts) > tolerance) return false;

  const expected = signWebhookPayload(params.rawBody, params.secret, ts).signature;
  if (expected.length !== v1.length) return false;

  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(v1, 'hex'));
  } catch {
    return false;
  }
}

export function computeNextRetryDate(attemptCount: number, nowMs = Date.now()): string {
  const idx = Math.min(Math.max(0, attemptCount - 1), RETRY_BACKOFF_SECONDS.length - 1);
  const baseSeconds = RETRY_BACKOFF_SECONDS[idx];
  // Add up to 15% jitter to prevent thundering-herd retries
  const jitterMs = Math.floor(Math.random() * baseSeconds * 150);
  return new Date(nowMs + baseSeconds * 1000 + jitterMs).toISOString();
}

export function isRetryableWebhookStatus(httpStatus: number | null): boolean {
  if (httpStatus === null) return true; // Network/DNS/timeout failure
  if (httpStatus === 408 || httpStatus === 429) return true;
  return httpStatus >= 500;
}

export async function createClientWebhook(params: {
  organizationId: string;
  createdBy?: string | null;
  name: string;
  url: string;
  events: unknown;
  waAccountIds?: string[] | null;
}): Promise<{ webhook: SafeClientWebhookRecord; signingSecret: string }> {
  const cleanName = String(params.name || '').trim().slice(0, 80);
  if (!cleanName) {
    throw Object.assign(new Error('Webhook name is required.'), {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  }

  const parsedUrl = await assertSafeExternalUrl(params.url);

  const eventCheck = validateWebhookEvents(params.events);
  if (!eventCheck.valid) {
    const msg = eventCheck.invalidEvents.length
      ? `Invalid webhook events: ${eventCheck.invalidEvents.join(', ')}`
      : 'At least one valid webhook event is required.';
    throw Object.assign(new Error(msg), { statusCode: 400, code: 'INVALID_EVENTS' });
  }

  let normalizedAccountIds: string[] | null = null;
  if (Array.isArray(params.waAccountIds) && params.waAccountIds.length > 0) {
    const unique = Array.from(new Set(params.waAccountIds.map((id) => String(id).trim())));
    if (unique.some((id) => !isUuid(id))) {
      throw Object.assign(new Error('wa_account_ids must contain valid UUIDs.'), {
        statusCode: 400,
        code: 'INVALID_ACCOUNT_IDS',
      });
    }
    const { data: owned, error: accErr } = await supabase
      .from('w_wa_accounts')
      .select('id')
      .eq('organization_id', params.organizationId)
      .in('id', unique);
    if (accErr) throw accErr;
    const ownedSet = new Set((owned || []).map((a: any) => a.id));
    if (unique.some((id) => !ownedSet.has(id))) {
      throw Object.assign(new Error('One or more wa_account_ids do not belong to this organization.'), {
        statusCode: 403,
        code: 'ACCOUNT_NOT_OWNED',
      });
    }
    normalizedAccountIds = unique;
  }

  const { rawSecret, secretPrefix, encryptedSecret } = generateWebhookSigningSecret();

  const { data, error } = await supabase
    .from('w_client_webhooks')
    .insert({
      organization_id: params.organizationId,
      created_by: params.createdBy || null,
      name: cleanName,
      url: parsedUrl.toString(),
      signing_secret_encrypted: encryptedSecret,
      secret_prefix: secretPrefix,
      events: eventCheck.normalized,
      wa_account_ids: normalizedAccountIds,
      is_active: true,
    })
    .select('*')
    .single();

  if (error) throw error;
  evictOrgWebhooksCache(params.organizationId);
  return {
    webhook: toSafeClientWebhook(data as ClientWebhookRecord),
    signingSecret: rawSecret,
  };
}

export async function listClientWebhooks(organizationId: string): Promise<SafeClientWebhookRecord[]> {
  const { data, error } = await supabase
    .from('w_client_webhooks')
    .select(
      'id, organization_id, name, url, secret_prefix, events, wa_account_ids, is_active, consecutive_failures, paused_reason, last_success_at, last_failure_at, created_by, created_at, updated_at',
    )
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data || []) as SafeClientWebhookRecord[];
}

export async function updateClientWebhook(params: {
  organizationId: string;
  webhookId: string;
  name?: string;
  url?: string;
  events?: unknown;
  waAccountIds?: string[] | null;
  isActive?: boolean;
}): Promise<SafeClientWebhookRecord | null> {
  const updatePayload: Record<string, any> = { updated_at: new Date().toISOString() };

  if (params.name !== undefined) {
    const clean = String(params.name || '').trim().slice(0, 80);
    if (!clean) {
      throw Object.assign(new Error('Webhook name cannot be empty.'), {
        statusCode: 400,
        code: 'VALIDATION_ERROR',
      });
    }
    updatePayload.name = clean;
  }

  if (params.url !== undefined) {
    const parsedUrl = await assertSafeExternalUrl(params.url);
    updatePayload.url = parsedUrl.toString();
  }

  if (params.events !== undefined) {
    const eventCheck = validateWebhookEvents(params.events);
    if (!eventCheck.valid) {
      throw Object.assign(new Error('Invalid webhook events.'), {
        statusCode: 400,
        code: 'INVALID_EVENTS',
      });
    }
    updatePayload.events = eventCheck.normalized;
  }

  if (params.waAccountIds !== undefined) {
    if (params.waAccountIds === null || (Array.isArray(params.waAccountIds) && params.waAccountIds.length === 0)) {
      updatePayload.wa_account_ids = null;
    } else if (Array.isArray(params.waAccountIds)) {
      const unique = Array.from(new Set(params.waAccountIds.map((id) => String(id).trim())));
      if (unique.some((id) => !isUuid(id))) {
        throw Object.assign(new Error('wa_account_ids must contain valid UUIDs.'), {
          statusCode: 400,
          code: 'INVALID_ACCOUNT_IDS',
        });
      }
      updatePayload.wa_account_ids = unique;
    }
  }

  if (typeof params.isActive === 'boolean') {
    updatePayload.is_active = params.isActive;
    if (params.isActive) {
      updatePayload.consecutive_failures = 0;
      updatePayload.paused_reason = null;
    }
  }

  const { data, error } = await supabase
    .from('w_client_webhooks')
    .update(updatePayload)
    .eq('id', params.webhookId)
    .eq('organization_id', params.organizationId)
    .select('*')
    .maybeSingle();

  if (error) throw error;
  if (data) evictOrgWebhooksCache(params.organizationId);
  return data ? toSafeClientWebhook(data as ClientWebhookRecord) : null;
}

export async function rotateClientWebhookSecret(
  organizationId: string,
  webhookId: string,
): Promise<{ webhook: SafeClientWebhookRecord; signingSecret: string } | null> {
  const { rawSecret, secretPrefix, encryptedSecret } = generateWebhookSigningSecret();
  const { data, error } = await supabase
    .from('w_client_webhooks')
    .update({
      signing_secret_encrypted: encryptedSecret,
      secret_prefix: secretPrefix,
      updated_at: new Date().toISOString(),
    })
    .eq('id', webhookId)
    .eq('organization_id', organizationId)
    .select('*')
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;
  evictOrgWebhooksCache(organizationId);
  return {
    webhook: toSafeClientWebhook(data as ClientWebhookRecord),
    signingSecret: rawSecret,
  };
}

export async function deleteClientWebhook(organizationId: string, webhookId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('w_client_webhooks')
    .delete()
    .eq('id', webhookId)
    .eq('organization_id', organizationId)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (data?.id) evictOrgWebhooksCache(organizationId);
  return Boolean(data?.id);
}

/**
 * Builds outbound webhook headers supporting both neutral white-label headers
 * (`X-Webhook-*`) and backward-compatible branded headers (`X-GAP-*`).
 * Set `WEBHOOK_BRAND_HEADERS=false` in env for strict white-label deployments.
 */
export function buildWebhookDeliveryHeaders(params: {
  eventType: string;
  eventId: string;
  deliveryId: string;
  timestamp: number;
  signatureHeader: string;
  includeBrandHeaders?: boolean;
  userAgent?: string;
}): Record<string, string> {
  const includeBrand =
    params.includeBrandHeaders ?? process.env.WEBHOOK_BRAND_HEADERS !== 'false';
  const userAgent =
    params.userAgent || (process.env.WEBHOOK_USER_AGENT || '').trim() || 'WhatsApp-Webhook/1.0';

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': userAgent,
    'X-Webhook-Event': params.eventType,
    'X-Webhook-Id': params.eventId,
    'X-Webhook-Delivery-Id': params.deliveryId,
    'X-Webhook-Timestamp': String(params.timestamp),
    'X-Webhook-Signature': params.signatureHeader,
  };

  if (includeBrand) {
    headers['X-GAP-Event'] = params.eventType;
    headers['X-GAP-Event-Id'] = params.eventId;
    headers['X-GAP-Delivery-Id'] = params.deliveryId;
    headers['X-GAP-Timestamp'] = String(params.timestamp);
    headers['X-GAP-Signature'] = params.signatureHeader;
  }

  return headers;
}

/**
 * Executes a single signed HTTP POST delivery attempt for a webhook delivery row.
 */
export async function executeWebhookDeliveryAttempt(
  webhook: ClientWebhookRecord,
  delivery: {
    id: string;
    event_id: string;
    event_type: string;
    payload: any;
    attempt_count: number;
    max_attempts: number;
  },
): Promise<{ ok: boolean; httpStatus: number | null; latencyMs: number; error?: string }> {
  const startedAt = Date.now();
  const nextAttempt = (delivery.attempt_count || 0) + 1;
  const maxAttempts = delivery.max_attempts || DEFAULT_MAX_ATTEMPTS;

  let httpStatus: number | null = null;
  let errorText: string | null = null;

  try {
    // Re-validate DNS & URL right before sending to defend against DNS rebinding
    await assertSafeExternalUrl(webhook.url);

    const rawSecret = decryptToken(webhook.signing_secret_encrypted);
    const rawBody = JSON.stringify(delivery.payload);
    const signed = signWebhookPayload(rawBody, rawSecret);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);

    try {
      const response = await fetch(webhook.url, {
        method: 'POST',
        headers: buildWebhookDeliveryHeaders({
          eventType: delivery.event_type,
          eventId: delivery.event_id,
          deliveryId: delivery.id,
          timestamp: signed.timestamp,
          signatureHeader: signed.header,
        }),
        body: rawBody,
        redirect: 'error',
        signal: controller.signal,
      });

      httpStatus = response.status;
      if (response.ok) {
        const latencyMs = Date.now() - startedAt;
        const nowIso = new Date().toISOString();

        await supabase
          .from('w_client_webhook_deliveries')
          .update({
            status: 'succeeded',
            attempt_count: nextAttempt,
            next_retry_at: null,
            last_http_status: httpStatus,
            last_error: null,
            last_latency_ms: latencyMs,
            delivered_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', delivery.id);

        await supabase
          .from('w_client_webhooks')
          .update({
            consecutive_failures: 0,
            paused_reason: null,
            last_success_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', webhook.id);

        return { ok: true, httpStatus, latencyMs };
      }

      const respSnippet = (await response.text().catch(() => '')).slice(0, 240);
      errorText = `HTTP ${httpStatus}${respSnippet ? `: ${respSnippet}` : ''}`;
    } finally {
      clearTimeout(timer);
    }
  } catch (err: any) {
    errorText =
      err?.name === 'AbortError'
        ? `Timed out after ${WEBHOOK_TIMEOUT_MS}ms`
        : String(err?.message || err || 'Delivery failed').slice(0, 280);
  }

  const latencyMs = Date.now() - startedAt;
  const nowIso = new Date().toISOString();
  const retryable = isRetryableWebhookStatus(httpStatus) && nextAttempt < maxAttempts;
  const nextStatus = retryable ? 'failed' : 'dead_letter';
  const nextRetryAt = retryable ? computeNextRetryDate(nextAttempt) : null;

  await supabase
    .from('w_client_webhook_deliveries')
    .update({
      status: nextStatus,
      attempt_count: nextAttempt,
      next_retry_at: nextRetryAt,
      last_http_status: httpStatus,
      last_error: errorText,
      last_latency_ms: latencyMs,
      updated_at: nowIso,
    })
    .eq('id', delivery.id);

  const nextFailures = (webhook.consecutive_failures || 0) + 1;
  const shouldPause = nextFailures >= MAX_CONSECUTIVE_FAILURES;

  await supabase
    .from('w_client_webhooks')
    .update({
      consecutive_failures: nextFailures,
      last_failure_at: nowIso,
      ...(shouldPause
        ? {
            is_active: false,
            paused_reason: `Auto-paused after ${nextFailures} consecutive delivery failures (${errorText || 'unknown error'})`,
          }
        : {}),
      updated_at: nowIso,
    })
    .eq('id', webhook.id);

  // Keep cached failure counter / auto-pause circuit breaker accurate
  evictOrgWebhooksCache(webhook.organization_id);

  return { ok: false, httpStatus, latencyMs, error: errorText || undefined };
}

/**
 * Enriches message webhook payloads with inline contact_phone, contact_name, and wa_account_id
 * so external CRMs and white-label apps never need a second API call per incoming message.
 */
export function enrichMessageWebhookData(
  data: Record<string, any>,
  contact: { name?: string | null; custom_name?: string | null; phone?: string | null; wa_id?: string | null } | null,
  waAccountId: string | null,
): Record<string, any> {
  const enriched: Record<string, any> = { ...data };
  if (waAccountId && !enriched.wa_account_id) {
    enriched.wa_account_id = waAccountId;
  }
  if (contact) {
    const derivedPhone =
      String(contact.phone || '').trim() ||
      derivePhoneForStorage(contact.wa_id) ||
      null;
    if (!enriched.contact_phone && derivedPhone) {
      enriched.contact_phone = derivedPhone;
    }
    if (!enriched.contact_wa_id && contact.wa_id) {
      enriched.contact_wa_id = contact.wa_id;
    }
    const displayName =
      String(contact.custom_name || '').trim() ||
      String(contact.name || '').trim() ||
      null;
    if (!enriched.contact_name && displayName) {
      enriched.contact_name = displayName;
    }
  }
  return enriched;
}

/**
 * Fires an event to all matching active webhooks for an organization (completely non-blocking).
 */
export function dispatchClientWebhookEvent(
  organizationId: string,
  eventType: ClientWebhookEventType,
  data: Record<string, any>,
  opts: { waAccountId?: string | null } = {},
): void {
  if (!organizationId || !supabase) return;

  void (async () => {
    try {
      const orgActiveHooks = await getActiveWebhooksForOrg(organizationId);
      const hooks = orgActiveHooks.filter(
        (h) => Array.isArray(h.events) && h.events.includes(eventType),
      );

      if (hooks.length === 0) return;

      // Enforce WP Pro / GAP Enterprise entitlement so downgraded orgs stop receiving webhooks
      const entitlement = await checkDeveloperApiAccess(organizationId);
      if (!entitlement.allowed) return;

      let resolvedWaAccountId = opts.waAccountId || data?.wa_account_id || null;
      const isMessageEvent = eventType === 'message.received' || eventType === 'message.sent';
      const needsAccountLookup =
        !resolvedWaAccountId &&
        Boolean(data?.conversation_id) &&
        (isMessageEvent ||
          hooks.some((h) => Array.isArray(h.wa_account_ids) && h.wa_account_ids.length > 0));

      if (needsAccountLookup) {
        const { data: conv } = await supabase
          .from('w_conversations')
          .select('wa_account_id')
          .eq('id', data.conversation_id)
          .eq('organization_id', organizationId)
          .maybeSingle();
        resolvedWaAccountId = conv?.wa_account_id || null;
      }

      const matchingHooks = hooks.filter((hook) => {
        if (!hook.wa_account_ids || hook.wa_account_ids.length === 0) return true;
        if (!resolvedWaAccountId) return false;
        return hook.wa_account_ids.includes(String(resolvedWaAccountId));
      });

      if (matchingHooks.length === 0) return;

      let finalData = data;
      if (isMessageEvent) {
        let contactRow: any = null;
        if (data?.contact_id && (!data.contact_phone || !data.contact_name)) {
          const { data: cRow } = await supabase
            .from('w_contacts')
            .select('name, custom_name, phone, wa_id')
            .eq('id', data.contact_id)
            .eq('organization_id', organizationId)
            .maybeSingle();
          contactRow = cRow || null;
        }
        finalData = enrichMessageWebhookData(data, contactRow, resolvedWaAccountId);
      } else if (resolvedWaAccountId && !data?.wa_account_id) {
        finalData = { ...data, wa_account_id: resolvedWaAccountId };
      }

      const eventId = `evt_${crypto.randomUUID().replace(/-/g, '')}`;
      const envelope = {
        id: eventId,
        type: eventType,
        created_at: new Date().toISOString(),
        organization_id: organizationId,
        data: finalData,
      };

      await Promise.allSettled(
        matchingHooks.map(async (hook) => {
          const { data: deliveryRow, error: insertErr } = await supabase
            .from('w_client_webhook_deliveries')
            .insert({
              organization_id: organizationId,
              webhook_id: hook.id,
              event_id: eventId,
              event_type: eventType,
              payload: envelope,
              status: 'pending',
              attempt_count: 0,
              max_attempts: DEFAULT_MAX_ATTEMPTS,
            })
            .select('id, event_id, event_type, payload, attempt_count, max_attempts')
            .single();

          if (insertErr || !deliveryRow) return;
          await executeWebhookDeliveryAttempt(hook, deliveryRow);
        }),
      );
    } catch (err: any) {
      console.warn('[ClientWebhooks] Non-blocking dispatch error:', err?.message || err);
    }
  })();
}

/**
 * Sends an immediate signed test event (`webhook.test`) to verify a client's webhook endpoint.
 */
export async function sendTestClientWebhook(
  organizationId: string,
  webhookId: string,
): Promise<{ delivery_id: string; ok: boolean; http_status: number | null; latency_ms: number; error?: string } | null> {
  const { data: hook, error } = await supabase
    .from('w_client_webhooks')
    .select('*')
    .eq('id', webhookId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (error) throw error;
  if (!hook) return null;

  const eventId = `evt_test_${crypto.randomUUID().replace(/-/g, '')}`;
  const envelope = {
    id: eventId,
    type: 'webhook.test',
    created_at: new Date().toISOString(),
    organization_id: organizationId,
    data: {
      message: 'Test webhook delivery succeeded',
      webhook_id: hook.id,
    },
  };

  const { data: deliveryRow, error: insertErr } = await supabase
    .from('w_client_webhook_deliveries')
    .insert({
      organization_id: organizationId,
      webhook_id: hook.id,
      event_id: eventId,
      event_type: 'webhook.test',
      payload: envelope,
      status: 'pending',
      attempt_count: 0,
      max_attempts: 1,
    })
    .select('id, event_id, event_type, payload, attempt_count, max_attempts')
    .single();

  if (insertErr || !deliveryRow) throw insertErr || new Error('Failed to create test delivery');

  const result = await executeWebhookDeliveryAttempt(hook as ClientWebhookRecord, deliveryRow);
  return {
    delivery_id: deliveryRow.id,
    ok: result.ok,
    http_status: result.httpStatus,
    latency_ms: result.latencyMs,
    ...(result.error ? { error: result.error } : {}),
  };
}

/**
 * Replays a failed or dead-letter delivery immediately.
 */
export async function replayClientWebhookDelivery(
  organizationId: string,
  deliveryId: string,
): Promise<{ delivery_id: string; ok: boolean; http_status: number | null; latency_ms: number; error?: string } | null> {
  const { data: delivery, error } = await supabase
    .from('w_client_webhook_deliveries')
    .select('id, webhook_id, event_id, event_type, payload, attempt_count, max_attempts')
    .eq('id', deliveryId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (error) throw error;
  if (!delivery) return null;

  const { data: hook, error: hookErr } = await supabase
    .from('w_client_webhooks')
    .select('*')
    .eq('id', delivery.webhook_id)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (hookErr) throw hookErr;
  if (!hook) return null;

  const result = await executeWebhookDeliveryAttempt(hook as ClientWebhookRecord, {
    ...delivery,
    max_attempts: Math.max(delivery.max_attempts || DEFAULT_MAX_ATTEMPTS, (delivery.attempt_count || 0) + 1),
  });

  return {
    delivery_id: delivery.id,
    ok: result.ok,
    http_status: result.httpStatus,
    latency_ms: result.latencyMs,
    ...(result.error ? { error: result.error } : {}),
  };
}

export function computeRetentionCutoffs(nowMs = Date.now()): {
  nowIso: string;
  apiLogsCutoffIso: string;
  webhookDeliveriesCutoffIso: string;
} {
  const apiLogDays = Math.max(1, Number.parseInt(process.env.PUBLIC_API_LOG_RETENTION_DAYS || '30', 10) || 30);
  const webhookDays = Math.max(1, Number.parseInt(process.env.WEBHOOK_DELIVERY_RETENTION_DAYS || '30', 10) || 30);
  return {
    nowIso: new Date(nowMs).toISOString(),
    apiLogsCutoffIso: new Date(nowMs - apiLogDays * 24 * 60 * 60 * 1000).toISOString(),
    webhookDeliveriesCutoffIso: new Date(nowMs - webhookDays * 24 * 60 * 60 * 1000).toISOString(),
  };
}

/**
 * Daily retention cleanup for Public API & Client Webhook tables so Postgres storage stays bounded.
 */
export async function cleanupPublicApiAndWebhookRetention(): Promise<{
  idempotencyDeleted: number;
  apiLogsDeleted: number;
  webhookDeliveriesDeleted: number;
}> {
  if (!supabase) {
    return { idempotencyDeleted: 0, apiLogsDeleted: 0, webhookDeliveriesDeleted: 0 };
  }

  const { nowIso, apiLogsCutoffIso, webhookDeliveriesCutoffIso } = computeRetentionCutoffs();
  const safeDelete = async (table: string, col: string, cutoffIso: string): Promise<number> => {
    try {
      const { data, error } = await supabase
        .from(table)
        .delete()
        .lte(col, cutoffIso)
        .select('id');
      if (error) {
        if (!String(error.message || '').includes(table)) {
          console.warn(`[PublicAPI Retention] Failed pruning ${table}:`, error.message);
        }
        return 0;
      }
      return Array.isArray(data) ? data.length : 0;
    } catch {
      return 0;
    }
  };

  const [idempotencyDeleted, apiLogsDeleted, webhookDeliveriesDeleted] = await Promise.all([
    safeDelete('w_idempotency_keys', 'expires_at', nowIso),
    safeDelete('w_api_request_logs', 'created_at', apiLogsCutoffIso),
    safeDelete('w_client_webhook_deliveries', 'created_at', webhookDeliveriesCutoffIso),
  ]);

  return { idempotencyDeleted, apiLogsDeleted, webhookDeliveriesDeleted };
}

let retryWorkerStarted = false;
let retrySweepRunning = false;

/**
 * Durable background retry worker: polls Postgres every 30s for failed deliveries whose
 * exponential-backoff `next_retry_at` has elapsed, using atomic row claims for multi-instance
 * safety and crash recovery for stale `pending` rows (>5m).
 */
export function startClientWebhookRetryWorker(intervalMs = 30_000): void {
  if (retryWorkerStarted) return;
  retryWorkerStarted = true;

  const timer = setInterval(async () => {
    if (retrySweepRunning || !supabase) return;
    retrySweepRunning = true;
    try {
      const nowIso = new Date().toISOString();

      // Crash recovery: re-queue deliveries stuck in 'pending' for >5 minutes
      const stalePendingIso = new Date(Date.now() - 5 * 60 * 1000).toISOString();
      await supabase
        .from('w_client_webhook_deliveries')
        .update({
          status: 'failed',
          next_retry_at: nowIso,
          last_error: 'Recovered after worker interruption while pending',
          updated_at: nowIso,
        })
        .eq('status', 'pending')
        .lte('updated_at', stalePendingIso);

      const { data: dueDeliveries, error } = await supabase
        .from('w_client_webhook_deliveries')
        .select('id, organization_id, webhook_id, event_id, event_type, payload, attempt_count, max_attempts')
        .eq('status', 'failed')
        .lte('next_retry_at', nowIso)
        .order('next_retry_at', { ascending: true })
        .limit(25);

      if (error || !dueDeliveries || dueDeliveries.length === 0) return;

      const webhookIds = Array.from(new Set(dueDeliveries.map((d: any) => d.webhook_id)));
      const { data: hooks } = await supabase
        .from('w_client_webhooks')
        .select('*')
        .in('id', webhookIds);

      const hookMap = new Map<string, ClientWebhookRecord>(
        ((hooks || []) as ClientWebhookRecord[]).map((h) => [h.id, h]),
      );

      for (const delivery of dueDeliveries) {
        // Atomic multi-instance claim: only the instance that transitions failed -> pending delivers it
        const { data: claimed, error: claimErr } = await supabase
          .from('w_client_webhook_deliveries')
          .update({
            status: 'pending',
            next_retry_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', delivery.id)
          .eq('status', 'failed')
          .lte('next_retry_at', nowIso)
          .select('id, organization_id, webhook_id, event_id, event_type, payload, attempt_count, max_attempts')
          .maybeSingle();

        if (claimErr || !claimed) continue;

        const hook = hookMap.get(claimed.webhook_id);
        if (!hook || !hook.is_active) {
          await supabase
            .from('w_client_webhook_deliveries')
            .update({
              status: 'dead_letter',
              next_retry_at: null,
              last_error: 'Webhook disabled or deleted before retry',
              updated_at: new Date().toISOString(),
            })
            .eq('id', claimed.id);
          continue;
        }
        await executeWebhookDeliveryAttempt(hook, claimed);
      }
    } catch (err: any) {
      // Silently ignore if migration table not yet applied on older DB
      if (!String(err?.message || '').includes('w_client_webhook_deliveries')) {
        console.warn('[ClientWebhooks] Retry sweep warning:', err?.message || err);
      }
    } finally {
      retrySweepRunning = false;
    }
  }, intervalMs);

  timer.unref();
}
