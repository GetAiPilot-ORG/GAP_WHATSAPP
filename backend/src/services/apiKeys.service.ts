import crypto from 'crypto';
import { supabase } from '../config/supabase.js';
import { isUuid } from '../utils/format.js';

export const PUBLIC_API_SCOPES = [
  'accounts:read',
  'accounts:manage',
  'messages:send',
  'messages:read',
  'conversations:read',
  'conversations:write',
  'contacts:read',
  'contacts:write',
  'templates:read',
  'templates:send',
  'flows:read',
  'flows:trigger',
  'broadcasts:read',
  'broadcasts:write',
  'appointments:read',
  'appointments:write',
  'webhooks:read',
  'webhooks:manage',
] as const;

export type PublicApiScope = (typeof PUBLIC_API_SCOPES)[number];

const ALLOWED_SCOPE_SET = new Set<string>(PUBLIC_API_SCOPES);

export const PUBLIC_API_SCOPE_DESCRIPTIONS: Record<PublicApiScope, string> = {
  'accounts:read': 'List connected WhatsApp accounts and inspect live connection health.',
  'accounts:manage': 'Trigger QR reconnects or manage WhatsApp account connection state.',
  'messages:send': 'Send outbound text, media, interactive, and template WhatsApp messages.',
  'messages:read': 'Read message history within organization conversations.',
  'conversations:read': 'List and inspect conversations.',
  'conversations:write': 'Update conversation status, labels, assignments, and bot toggle.',
  'contacts:read': 'List and search organization contacts.',
  'contacts:write': 'Create, update, and tag contacts.',
  'templates:read': 'List approved WhatsApp templates.',
  'templates:send': 'Send approved WhatsApp template messages.',
  'flows:read': 'List active automation flows.',
  'flows:trigger': 'Trigger an automation flow for a contact.',
  'broadcasts:read': 'Read broadcast campaign status and delivery metrics.',
  'broadcasts:write': 'Create and launch broadcast campaigns.',
  'appointments:read': 'List and inspect booked appointments.',
  'appointments:write': 'Create, reschedule, or cancel appointments.',
  'webhooks:read': 'List registered outbound webhooks and delivery logs.',
  'webhooks:manage': 'Create, rotate secrets for, replay, and delete outbound webhooks.',
};

export interface ApiKeyRecord {
  id: string;
  organization_id: string;
  name: string;
  environment: 'live' | 'test';
  key_prefix: string;
  key_hash: string;
  scopes: PublicApiScope[];
  allowed_wa_account_ids: string[] | null;
  ip_allowlist: string[] | null;
  rate_limit_per_minute: number;
  created_by: string | null;
  rotated_from_key_id: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export type SafeApiKeyRecord = Omit<ApiKeyRecord, 'key_hash'>;

export interface AuthenticatedApiKeyContext {
  apiKeyId: string;
  organizationId: string;
  name: string;
  environment: 'live' | 'test';
  keyPrefix: string;
  scopes: PublicApiScope[];
  allowedWaAccountIds: string[] | null;
  rateLimitPerMinute: number;
}

export interface ApiKeyAuthResult {
  ok: boolean;
  status?: number;
  code?: string;
  message?: string;
  context?: AuthenticatedApiKeyContext;
}

const KEY_CACHE_TTL_MS = 60_000;
const LAST_USED_THROTTLE_MS = 60_000;
const apiKeyCache = new Map<string, { record: ApiKeyRecord; cachedAt: number }>();
const lastUsedWriteAt = new Map<string, number>();

setInterval(() => {
  const now = Date.now();
  for (const [hash, entry] of apiKeyCache.entries()) {
    if (now - entry.cachedAt > KEY_CACHE_TTL_MS * 2) {
      apiKeyCache.delete(hash);
    }
  }
  for (const [id, ts] of lastUsedWriteAt.entries()) {
    if (now - ts > LAST_USED_THROTTLE_MS * 5) {
      lastUsedWriteAt.delete(id);
    }
  }
}, 5 * 60 * 1000).unref();

let warnedMissingPepper = false;
function getApiKeyPepper(): string {
  const configured = (process.env.API_KEY_PEPPER || '').trim();
  if (configured) return configured;

  const fallback = (process.env.TOKEN_ENCRYPTION_KEY || '').trim();
  if (!warnedMissingPepper) {
    warnedMissingPepper = true;
    console.warn(
      '⚠️ [PublicAPI] API_KEY_PEPPER is not set; falling back to TOKEN_ENCRYPTION_KEY. Set a dedicated 32+ char API_KEY_PEPPER in production.',
    );
  }
  return fallback || 'dev_only_fallback_api_key_pepper_change_me';
}

/**
 * Returns the ordered list of peppers accepted when verifying incoming API keys.
 * Primary pepper is always used for creating new keys; optional previous / legacy
 * peppers allow zero-downtime rollout when API_KEY_PEPPER is first added or rotated.
 */
export function getVerificationPeppers(env: Record<string, string | undefined> = process.env): string[] {
  const peppers: string[] = [];
  const pushUnique = (val: string | undefined) => {
    const trimmed = String(val || '').trim();
    if (trimmed && !peppers.includes(trimmed)) peppers.push(trimmed);
  };

  const configured = String(env.API_KEY_PEPPER || '').trim();
  if (configured) {
    pushUnique(configured);
    pushUnique(env.API_KEY_PEPPER_PREVIOUS);
    // Backward compatibility for keys created on servers before API_KEY_PEPPER was set
    pushUnique(env.TOKEN_ENCRYPTION_KEY);
  } else {
    pushUnique(getApiKeyPepper());
    pushUnique(env.API_KEY_PEPPER_PREVIOUS);
  }

  return peppers;
}

export function hashApiKey(rawKey: string, pepper = getApiKeyPepper()): string {
  return crypto.createHmac('sha256', pepper).update(String(rawKey || '')).digest('hex');
}

export function safeHashEqual(hashA: string, hashB: string): boolean {
  if (!hashA || !hashB || hashA.length !== hashB.length) return false;
  try {
    const bufA = Buffer.from(hashA, 'hex');
    const bufB = Buffer.from(hashB, 'hex');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

export function generateApiKeySecret(
  environment: 'live' | 'test' = 'live',
  pepper = getApiKeyPepper(),
): { rawKey: string; keyPrefix: string; keyHash: string } {
  const envPrefix = environment === 'test' ? 'gap_test_' : 'gap_live_';
  const randomPart = crypto.randomBytes(32).toString('base64url');
  const rawKey = `${envPrefix}${randomPart}`;
  const keyPrefix = rawKey.slice(0, envPrefix.length + 8);
  const keyHash = hashApiKey(rawKey, pepper);
  return { rawKey, keyPrefix, keyHash };
}

export function isValidApiKeyFormat(rawKey: string): boolean {
  if (typeof rawKey !== 'string') return false;
  const trimmed = rawKey.trim();
  return /^gap_(?:live|test)_[A-Za-z0-9_-]{32,128}$/.test(trimmed);
}

export function diagnoseInvalidApiKeyFormat(rawKey: string): string {
  const trimmed = String(rawKey || '').trim();
  if (!trimmed) {
    return 'API key is empty. Pass your full key in Authorization: Bearer <api_key>.';
  }
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return 'API key contains surrounding quotes. Remove the quotes around the key in the Authorization header.';
  }
  if (trimmed.includes('...') || trimmed.includes('•')) {
    return 'API key looks like a placeholder or masked prefix. Use the full one-time API key shown when the key was created (or rotate the key).';
  }
  if (/^gap_(?:live|test)_[A-Za-z0-9_-]{1,31}$/.test(trimmed)) {
    return 'This looks like a short API key prefix, not the full API key. Use the full ~52-character key shown once when created (or rotate the key to generate a new one).';
  }
  return 'Expected a valid Bearer API key (gap_live_... or gap_test_...).';
}

export function validateRequestedScopes(scopes: unknown): {
  valid: boolean;
  normalized: PublicApiScope[];
  invalidScopes: string[];
} {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    return { valid: false, normalized: [], invalidScopes: [] };
  }
  const normalized: PublicApiScope[] = [];
  const seen = new Set<string>();
  const invalidScopes: string[] = [];

  for (const raw of scopes) {
    const s = String(raw || '').trim();
    if (!s || s === '*' || !ALLOWED_SCOPE_SET.has(s)) {
      invalidScopes.push(s || '(empty)');
      continue;
    }
    if (!seen.has(s)) {
      seen.add(s);
      normalized.push(s as PublicApiScope);
    }
  }

  return {
    valid: invalidScopes.length === 0 && normalized.length > 0,
    normalized,
    invalidScopes,
  };
}

export function normalizeIpAddress(rawIp: string | null | undefined): string {
  const value = String(rawIp || '').split(',')[0].trim();
  if (!value) return '';
  return value.startsWith('::ffff:') ? value.slice(7) : value;
}

export function isClientIpAllowed(
  clientIp: string | null | undefined,
  allowlist: string[] | null | undefined,
): boolean {
  if (!Array.isArray(allowlist) || allowlist.length === 0) return true;
  const normalizedClient = normalizeIpAddress(clientIp);
  if (!normalizedClient) return false;
  return allowlist.some((allowed) => normalizeIpAddress(allowed) === normalizedClient);
}

export function toSafeApiKey(record: ApiKeyRecord): SafeApiKeyRecord {
  const { key_hash: _ignored, ...safe } = record;
  return safe;
}

export function evictApiKeyCache(keyHash?: string): void {
  if (keyHash) {
    apiKeyCache.delete(keyHash);
  } else {
    apiKeyCache.clear();
  }
}

export function evaluateApiKeyRecord(
  record: ApiKeyRecord | null,
  presentedHash: string,
  clientIp?: string | null,
  nowMs = Date.now(),
): ApiKeyAuthResult {
  if (!record || !safeHashEqual(record.key_hash, presentedHash)) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_API_KEY',
      message: 'API key is invalid.',
    };
  }

  if (record.revoked_at) {
    return {
      ok: false,
      status: 401,
      code: 'API_KEY_REVOKED',
      message: 'This API key has been revoked.',
    };
  }

  if (record.expires_at && new Date(record.expires_at).getTime() <= nowMs) {
    return {
      ok: false,
      status: 401,
      code: 'API_KEY_EXPIRED',
      message: 'This API key has expired. Rotate or generate a new key.',
    };
  }

  if (!isClientIpAllowed(clientIp, record.ip_allowlist)) {
    return {
      ok: false,
      status: 403,
      code: 'IP_NOT_ALLOWED',
      message: 'Request IP address is not in this API key allowlist.',
    };
  }

  return {
    ok: true,
    context: {
      apiKeyId: record.id,
      organizationId: record.organization_id,
      name: record.name,
      environment: record.environment,
      keyPrefix: record.key_prefix,
      scopes: Array.isArray(record.scopes) ? record.scopes : [],
      allowedWaAccountIds:
        Array.isArray(record.allowed_wa_account_ids) && record.allowed_wa_account_ids.length > 0
          ? record.allowed_wa_account_ids
          : null,
      rateLimitPerMinute: Math.max(1, Number(record.rate_limit_per_minute) || 120),
    },
  };
}

export async function authenticateApiKey(
  rawKey: string,
  clientIp?: string | null,
): Promise<ApiKeyAuthResult> {
  if (!isValidApiKeyFormat(rawKey)) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_API_KEY_FORMAT',
      message: diagnoseInvalidApiKeyFormat(rawKey),
    };
  }

  if (!supabase) {
    return {
      ok: false,
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'Authentication backend is unavailable.',
    };
  }

  const trimmedKey = rawKey.trim();
  const candidateHashes = getVerificationPeppers().map((pepper) => hashApiKey(trimmedKey, pepper));

  let record: ApiKeyRecord | null = null;
  let matchedHash = candidateHashes[0];

  for (const candidateHash of candidateHashes) {
    const cached = apiKeyCache.get(candidateHash);
    if (cached && Date.now() - cached.cachedAt < KEY_CACHE_TTL_MS) {
      record = cached.record;
      matchedHash = candidateHash;
      break;
    }
  }

  if (!record) {
    const query =
      candidateHashes.length === 1
        ? supabase.from('w_api_keys').select('*').eq('key_hash', candidateHashes[0]).maybeSingle()
        : supabase.from('w_api_keys').select('*').in('key_hash', candidateHashes).limit(1).maybeSingle();

    const { data, error } = await query;

    if (error) {
      console.error('[PublicAPI] Failed to look up API key:', error.message);
      return {
        ok: false,
        status: 503,
        code: 'AUTH_LOOKUP_FAILED',
        message: 'Unable to verify API key right now. Please retry.',
      };
    }

    record = (data as ApiKeyRecord) || null;
    if (record) {
      matchedHash = candidateHashes.find((h) => safeHashEqual(record!.key_hash, h)) || candidateHashes[0];
      apiKeyCache.set(matchedHash, { record, cachedAt: Date.now() });
    }
  }

  const evaluated = evaluateApiKeyRecord(record, matchedHash, clientIp);
  if (evaluated.ok && record) {
    const lastWrite = lastUsedWriteAt.get(record.id) || 0;
    if (Date.now() - lastWrite >= LAST_USED_THROTTLE_MS) {
      lastUsedWriteAt.set(record.id, Date.now());
      void supabase
        .from('w_api_keys')
        .update({ last_used_at: new Date().toISOString() })
        .eq('id', record.id)
        .then(
          () => undefined,
          () => undefined,
        );
    }
  }

  return evaluated;
}

export async function createOrganizationApiKey(params: {
  organizationId: string;
  createdBy?: string | null;
  name: string;
  environment?: 'live' | 'test';
  scopes: unknown;
  allowedWaAccountIds?: string[] | null;
  ipAllowlist?: string[] | null;
  rateLimitPerMinute?: number;
  expiresAt?: string | null;
  rotatedFromKeyId?: string | null;
}): Promise<{ record: SafeApiKeyRecord; rawKey: string }> {
  const cleanName = String(params.name || '').trim().slice(0, 80);
  if (!cleanName) {
    throw Object.assign(new Error('API key name is required.'), { statusCode: 400, code: 'VALIDATION_ERROR' });
  }

  const env: 'live' | 'test' = params.environment === 'test' ? 'test' : 'live';
  const scopeCheck = validateRequestedScopes(params.scopes);
  if (!scopeCheck.valid) {
    const detail = scopeCheck.invalidScopes.length
      ? `Invalid scopes: ${scopeCheck.invalidScopes.join(', ')}`
      : 'At least one explicit scope is required (Principle of Least Privilege).';
    throw Object.assign(new Error(detail), { statusCode: 400, code: 'INVALID_SCOPES' });
  }

  let normalizedAccountIds: string[] | null = null;
  if (Array.isArray(params.allowedWaAccountIds) && params.allowedWaAccountIds.length > 0) {
    const uniqueIds = Array.from(new Set(params.allowedWaAccountIds.map((id) => String(id).trim())));
    if (uniqueIds.some((id) => !isUuid(id))) {
      throw Object.assign(new Error('allowed_wa_account_ids must contain valid UUIDs.'), {
        statusCode: 400,
        code: 'INVALID_ACCOUNT_IDS',
      });
    }
    const { data: ownedAccounts, error: accErr } = await supabase
      .from('w_wa_accounts')
      .select('id')
      .eq('organization_id', params.organizationId)
      .in('id', uniqueIds);
    if (accErr) throw accErr;
    const ownedSet = new Set((ownedAccounts || []).map((a: any) => a.id));
    const missing = uniqueIds.filter((id) => !ownedSet.has(id));
    if (missing.length > 0) {
      throw Object.assign(new Error('One or more allowed_wa_account_ids do not belong to this organization.'), {
        statusCode: 403,
        code: 'ACCOUNT_NOT_OWNED',
      });
    }
    normalizedAccountIds = uniqueIds;
  }

  const normalizedIps =
    Array.isArray(params.ipAllowlist) && params.ipAllowlist.length > 0
      ? Array.from(new Set(params.ipAllowlist.map((ip) => normalizeIpAddress(ip)).filter(Boolean)))
      : null;

  const rateLimit = Number.isFinite(Number(params.rateLimitPerMinute))
    ? Math.min(Math.max(Math.round(Number(params.rateLimitPerMinute)), 1), 10000)
    : 120;

  let expiresAtIso: string | null = null;
  if (params.expiresAt) {
    const parsedDate = new Date(params.expiresAt);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.getTime() <= Date.now()) {
      throw Object.assign(new Error('expires_at must be a valid future ISO timestamp.'), {
        statusCode: 400,
        code: 'INVALID_EXPIRY',
      });
    }
    expiresAtIso = parsedDate.toISOString();
  }

  const { rawKey, keyPrefix, keyHash } = generateApiKeySecret(env);

  const { data, error } = await supabase
    .from('w_api_keys')
    .insert({
      organization_id: params.organizationId,
      created_by: params.createdBy || null,
      name: cleanName,
      environment: env,
      key_prefix: keyPrefix,
      key_hash: keyHash,
      scopes: scopeCheck.normalized,
      allowed_wa_account_ids: normalizedAccountIds,
      ip_allowlist: normalizedIps,
      rate_limit_per_minute: rateLimit,
      expires_at: expiresAtIso,
      rotated_from_key_id: params.rotatedFromKeyId || null,
    })
    .select('*')
    .single();

  if (error) throw error;
  return { record: toSafeApiKey(data as ApiKeyRecord), rawKey };
}

export async function listOrganizationApiKeys(organizationId: string): Promise<SafeApiKeyRecord[]> {
  const { data, error } = await supabase
    .from('w_api_keys')
    .select(
      'id, organization_id, name, environment, key_prefix, scopes, allowed_wa_account_ids, ip_allowlist, rate_limit_per_minute, created_by, rotated_from_key_id, expires_at, revoked_at, last_used_at, created_at',
    )
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return (data || []) as SafeApiKeyRecord[];
}

export async function rotateOrganizationApiKey(params: {
  organizationId: string;
  keyId: string;
  rotatedBy?: string | null;
  graceHours?: number;
}): Promise<{ newKey: SafeApiKeyRecord; rawKey: string; oldKeyExpiresAt: string }> {
  const { data: existing, error: fetchErr } = await supabase
    .from('w_api_keys')
    .select('*')
    .eq('id', params.keyId)
    .eq('organization_id', params.organizationId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!existing) {
    throw Object.assign(new Error('API key not found.'), { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (existing.revoked_at) {
    throw Object.assign(new Error('Cannot rotate a revoked API key.'), { statusCode: 400, code: 'KEY_REVOKED' });
  }

  const graceHours = Number.isFinite(Number(params.graceHours))
    ? Math.min(Math.max(Number(params.graceHours), 0), 168)
    : 24;

  const created = await createOrganizationApiKey({
    organizationId: params.organizationId,
    createdBy: params.rotatedBy || null,
    name: existing.name,
    environment: existing.environment,
    scopes: existing.scopes,
    allowedWaAccountIds: existing.allowed_wa_account_ids,
    ipAllowlist: existing.ip_allowlist,
    rateLimitPerMinute: existing.rate_limit_per_minute,
    rotatedFromKeyId: existing.id,
  });

  const oldKeyExpiresAt = new Date(Date.now() + graceHours * 60 * 60 * 1000).toISOString();
  const updatePayload: Record<string, any> =
    graceHours === 0 ? { revoked_at: oldKeyExpiresAt, expires_at: oldKeyExpiresAt } : { expires_at: oldKeyExpiresAt };

  const { error: updErr } = await supabase
    .from('w_api_keys')
    .update(updatePayload)
    .eq('id', existing.id)
    .eq('organization_id', params.organizationId);

  if (updErr) throw updErr;
  evictApiKeyCache(existing.key_hash);

  return {
    newKey: created.record,
    rawKey: created.rawKey,
    oldKeyExpiresAt,
  };
}

export async function revokeOrganizationApiKey(
  organizationId: string,
  keyId: string,
): Promise<SafeApiKeyRecord | null> {
  const { data: existing, error: fetchErr } = await supabase
    .from('w_api_keys')
    .select('*')
    .eq('id', keyId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!existing) return null;

  const now = new Date().toISOString();
  const { data: updated, error: updErr } = await supabase
    .from('w_api_keys')
    .update({ revoked_at: existing.revoked_at || now })
    .eq('id', keyId)
    .eq('organization_id', organizationId)
    .select('*')
    .single();

  if (updErr) throw updErr;
  evictApiKeyCache(existing.key_hash);
  return toSafeApiKey(updated as ApiKeyRecord);
}
