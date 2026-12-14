import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { supabase } from '../config/supabase.js';
import { getBroadcastRedis } from '../config/broadcastQueue.js';
import { checkDeveloperApiAccess } from '../services/organizationContext.service.js';
import {
  AuthenticatedApiKeyContext,
  PublicApiScope,
  authenticateApiKey,
  normalizeIpAddress,
} from '../services/apiKeys.service.js';

export interface PublicApiRequest extends Request {
  requestId?: string;
  requestStartedAt?: number;
  organization_id?: string;
  publicAuth?: AuthenticatedApiKeyContext;
  publicApiErrorCode?: string;
}

export function sendPublicApiSuccess(
  res: Response,
  data: any,
  statusCode = 200,
  meta: Record<string, any> = {},
) {
  const req = res.req as PublicApiRequest;
  return res.status(statusCode).json({
    data,
    meta: {
      request_id: req?.requestId || null,
      ...meta,
    },
  });
}

export function sendPublicApiError(
  res: Response,
  opts: {
    status: number;
    code: string;
    message: string;
    retryable?: boolean;
    details?: any;
  },
) {
  const req = res.req as PublicApiRequest;
  if (req) req.publicApiErrorCode = opts.code;
  return res.status(opts.status).json({
    error: {
      code: opts.code,
      message: opts.message,
      retryable: Boolean(opts.retryable),
      ...(opts.details !== undefined ? { details: opts.details } : {}),
      request_id: req?.requestId || null,
    },
  });
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return normalizeIpAddress(forwarded);
  }
  return normalizeIpAddress(req.ip || req.socket?.remoteAddress || '');
}

/**
 * 1. Request context, strict headers, JSON content-type enforcement on writes,
 *    and non-blocking sanitized audit logging into w_api_request_logs.
 */
export function publicApiRequestContext(req: PublicApiRequest, res: Response, next: NextFunction) {
  const incomingReqId = String(req.headers['x-request-id'] || '').trim().slice(0, 80);
  const requestId =
    incomingReqId && /^[A-Za-z0-9_.-]+$/.test(incomingReqId)
      ? incomingReqId
      : `req_${crypto.randomUUID().replace(/-/g, '')}`;

  req.requestId = requestId;
  req.requestStartedAt = Date.now();

  res.setHeader('X-Request-Id', requestId);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Security rule: never allow API keys in query strings (they leak into access logs & browser history)
  if (req.query && ('api_key' in req.query || 'token' in req.query || 'access_token' in req.query)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'QUERY_PARAM_KEY_FORBIDDEN',
      message: 'Do not pass API keys in URL query parameters. Use the Authorization: Bearer <api_key> header.',
    });
  }

  // Enforce application/json on write requests carrying a body (except multipart /media uploads)
  if (['POST', 'PUT', 'PATCH'].includes(req.method.toUpperCase())) {
    const contentLength = Number(req.headers['content-length'] || 0);
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    const cleanPath = String(req.originalUrl || req.path || '').split('?')[0].replace(/\/+$/, '');
    const allowsMultipart = cleanPath === '/api/v1/media' || req.path === '/media';
    const isJson = contentType.includes('application/json');
    const isMultipart = allowsMultipart && contentType.includes('multipart/form-data');

    if (contentLength > 0 && !isJson && !isMultipart) {
      return sendPublicApiError(res, {
        status: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: allowsMultipart
          ? 'Content-Type must be multipart/form-data.'
          : 'Content-Type must be application/json.',
      });
    }
  }

  res.on('finish', () => {
    if (!supabase) return;
    const latencyMs = Math.max(0, Date.now() - (req.requestStartedAt || Date.now()));
    const cleanPath = String(req.originalUrl || req.path || '').split('?')[0].slice(0, 255);
    void supabase
      .from('w_api_request_logs')
      .insert({
        request_id: requestId,
        organization_id: req.publicAuth?.organizationId || null,
        api_key_id: req.publicAuth?.apiKeyId || null,
        method: req.method,
        path: cleanPath,
        status_code: res.statusCode,
        latency_ms: latencyMs,
        error_code: req.publicApiErrorCode || null,
        ip_address: getClientIp(req) || null,
        user_agent: String(req.headers['user-agent'] || '').slice(0, 200) || null,
      })
      .then(
        () => undefined,
        () => undefined,
      );
  });

  next();
}

/**
 * Extract Bearer token per RFC 6750 (case-insensitive scheme, tolerates extra spaces).
 */
export function extractBearerApiKey(authHeader: string | string[] | undefined): string | null {
  const headerValue = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  const trimmed = String(headerValue || '').trim();
  const match = /^Bearer\s+(.+)$/i.exec(trimmed);
  if (!match) return null;
  return match[1].trim();
}

/**
 * 2. Bearer API Key Authentication + Subscription Gate + Tenant Binding.
 */
export async function publicApiAuthMiddleware(
  req: PublicApiRequest,
  res: Response,
  next: NextFunction,
) {
  const rawKey = extractBearerApiKey(req.headers.authorization);
  if (rawKey === null) {
    return sendPublicApiError(res, {
      status: 401,
      code: 'MISSING_API_KEY',
      message: 'Missing Authorization: Bearer <api_key> header.',
    });
  }

  const result = await authenticateApiKey(rawKey, getClientIp(req));
  if (!result.ok || !result.context) {
    return sendPublicApiError(res, {
      status: result.status || 401,
      code: result.code || 'UNAUTHORIZED',
      message: result.message || 'Authentication failed.',
      retryable: (result.status || 401) >= 500,
    });
  }

  try {
    const entitlement = await checkDeveloperApiAccess(result.context.organizationId);
    if (!entitlement.allowed) {
      return sendPublicApiError(res, {
        status: 403,
        code: 'PLAN_UPGRADE_REQUIRED',
        message: 'Public Developer API is available exclusively on WP Pro and GAP Enterprise plans. Upgrade to enable API access.',
        details: {
          current_plan: entitlement.currentPlan,
          required_plans: entitlement.requiredPlans,
          reason: entitlement.reason,
        },
      });
    }
  } catch (err: any) {
    console.error('[PublicAPI] Plan entitlement verification failed:', err?.message || err);
    return sendPublicApiError(res, {
      status: 503,
      code: 'SUBSCRIPTION_CHECK_FAILED',
      message: 'Unable to verify organization plan entitlement right now. Please retry.',
      retryable: true,
    });
  }

  req.publicAuth = result.context;
  req.organization_id = result.context.organizationId;
  next();
}

/**
 * Dashboard /api/developer/* plan gate: prevents ineligible plans from managing
 * API keys or webhooks directly via HTTP even if they bypass the frontend UI.
 */
export async function requireDeveloperApiPlan(
  req: any,
  res: Response,
  next: NextFunction,
) {
  const orgId = req.organization_id;
  if (!orgId) {
    return res.status(403).json({
      error: 'No organization linked to this account.',
      code: 'NO_ORGANIZATION',
    });
  }

  try {
    const entitlement = await checkDeveloperApiAccess(orgId);
    if (!entitlement.allowed) {
      return res.status(403).json({
        error: 'Developer API is available exclusively on WP Pro and GAP Enterprise plans.',
        code: 'PLAN_UPGRADE_REQUIRED',
        current_plan: entitlement.currentPlan,
        required_plans: entitlement.requiredPlans,
        reason: entitlement.reason,
      });
    }
    return next();
  } catch (err: any) {
    console.error('[DeveloperAPI] Plan check failed:', err?.message || err);
    return res.status(503).json({
      error: 'Unable to verify plan entitlement right now. Please retry.',
      code: 'PLAN_CHECK_FAILED',
    });
  }
}

/**
 * 3. Principle of Least Privilege: per-endpoint scope check.
 */
export function requireApiScope(requiredScope: PublicApiScope) {
  return (req: PublicApiRequest, res: Response, next: NextFunction) => {
    const scopes = req.publicAuth?.scopes || [];
    if (!scopes.includes(requiredScope)) {
      return sendPublicApiError(res, {
        status: 403,
        code: 'INSUFFICIENT_SCOPE',
        message: `This API key lacks the required '${requiredScope}' scope.`,
        details: { required_scope: requiredScope },
      });
    }
    next();
  };
}

/**
 * Checks whether the authenticated API key is allowed to access a specific WhatsApp account.
 */
export function isAccountAllowedForApiKey(
  auth: AuthenticatedApiKeyContext | undefined,
  waAccountId: string | null | undefined,
): boolean {
  if (!auth) return false;
  if (!auth.allowedWaAccountIds || auth.allowedWaAccountIds.length === 0) return true;
  if (!waAccountId) return false;
  return auth.allowedWaAccountIds.includes(String(waAccountId));
}

/**
 * 4. Per-key sliding-window rate limiter (Redis when configured, bounded in-memory fallback).
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(private readonly windowMs = 60_000) {}

  consumeInMemory(key: string, limit: number, nowMs = Date.now()) {
    const cutoff = nowMs - this.windowMs;
    const timestamps = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    const allowed = timestamps.length < limit;

    if (allowed) {
      timestamps.push(nowMs);
    }

    if (timestamps.length > 0) {
      this.buckets.set(key, timestamps);
    } else {
      this.buckets.delete(key);
    }

    // Prevent unbounded growth on single-node deployments
    if (this.buckets.size > 50_000) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          this.buckets.delete(k);
        }
      }
    }

    const oldest = timestamps[0] || nowMs;
    const resetAtMs = oldest + this.windowMs;
    return {
      allowed,
      limit,
      remaining: Math.max(0, limit - timestamps.length),
      resetAtUnix: Math.ceil(resetAtMs / 1000),
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000)),
    };
  }

  async consume(key: string, limit: number): Promise<{
    allowed: boolean;
    limit: number;
    remaining: number;
    resetAtUnix: number;
    retryAfterSeconds: number;
  }> {
    if (process.env.REDIS_URL) {
      try {
        const redis = getBroadcastRedis();
        const nowMs = Date.now();
        const windowBucket = Math.floor(nowMs / this.windowMs);
        const redisKey = `gap:v1:rl:${key}:${windowBucket}`;
        const count = await redis.incr(redisKey);
        if (count === 1) {
          await redis.pexpire(redisKey, this.windowMs + 1000);
        }
        const resetAtMs = (windowBucket + 1) * this.windowMs;
        const allowed = count <= limit;
        return {
          allowed,
          limit,
          remaining: Math.max(0, limit - count),
          resetAtUnix: Math.ceil(resetAtMs / 1000),
          retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000)),
        };
      } catch {
        // Fall through safely to in-memory limiter if Redis is temporarily unreachable
      }
    }
    return this.consumeInMemory(key, limit);
  }
}

const defaultRateLimiter = new SlidingWindowRateLimiter(60_000);

export async function publicApiRateLimit(
  req: PublicApiRequest,
  res: Response,
  next: NextFunction,
) {
  const keyId = req.publicAuth?.apiKeyId || getClientIp(req) || 'anonymous';
  const limit = req.publicAuth?.rateLimitPerMinute || 120;
  const result = await defaultRateLimiter.consume(keyId, limit);

  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Reset', String(result.resetAtUnix));

  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    return sendPublicApiError(res, {
      status: 429,
      code: 'RATE_LIMITED',
      message: `Rate limit of ${result.limit} requests/minute exceeded. Retry after ${result.retryAfterSeconds}s.`,
      retryable: true,
      details: { retry_after_seconds: result.retryAfterSeconds },
    });
  }

  next();
}

/**
 * Deterministic canonical JSON stringification so key ordering differences
 * do not trigger false idempotency conflicts.
 */
export function canonicalJsonStringify(value: any): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJsonStringify(item))).join(',')}]`;
  }
  const sortedKeys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${sortedKeys
    .map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(value[k])}`)
    .join(',')}}`;
}

export function computeIdempotencyRequestHash(method: string, path: string, body: any): string {
  const payload = `${method.toUpperCase()}:${path}:${canonicalJsonStringify(body ?? {})}`;
  return crypto.createHash('sha256').update(payload).digest('hex');
}

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * 5. Idempotency-Key middleware for write operations (POST / PUT / PATCH).
 *    Prevents duplicate WhatsApp sends & double billing when clients retry after timeouts.
 */
export async function publicApiIdempotency(
  req: PublicApiRequest,
  res: Response,
  next: NextFunction,
) {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method.toUpperCase())) {
    return next();
  }

  const rawIdemKey = String(req.headers['idempotency-key'] || '').trim();
  if (!rawIdemKey) {
    return next();
  }

  if (rawIdemKey.length < 8 || rawIdemKey.length > 128 || !/^[A-Za-z0-9_.:-]+$/.test(rawIdemKey)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_IDEMPOTENCY_KEY',
      message: 'Idempotency-Key must be 8–128 characters using letters, digits, _, ., :, or -.',
    });
  }

  const orgId = req.publicAuth?.organizationId;
  if (!orgId || !supabase) {
    return next();
  }

  const cleanPath = String(req.originalUrl || req.path || '').split('?')[0];
  const requestHash = computeIdempotencyRequestHash(req.method, cleanPath, req.body);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_MS).toISOString();

  try {
    // Clean expired entry if the same key existed >24h ago
    await supabase
      .from('w_idempotency_keys')
      .delete()
      .eq('organization_id', orgId)
      .eq('idempotency_key', rawIdemKey)
      .lte('expires_at', nowIso);

    const { error: insertErr } = await supabase.from('w_idempotency_keys').insert({
      organization_id: orgId,
      idempotency_key: rawIdemKey,
      method: req.method.toUpperCase(),
      path: cleanPath,
      request_hash: requestHash,
      state: 'in_progress',
      expires_at: expiresAt,
    });

    if (insertErr) {
      // Existing entry found (unique constraint violation) — check hash & replay or reject
      const { data: existing } = await supabase
        .from('w_idempotency_keys')
        .select('*')
        .eq('organization_id', orgId)
        .eq('idempotency_key', rawIdemKey)
        .maybeSingle();

      if (existing) {
        if (existing.request_hash !== requestHash) {
          return sendPublicApiError(res, {
            status: 409,
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Idempotency-Key was already used with a different request payload or path.',
          });
        }

        if (existing.state === 'in_progress') {
          return sendPublicApiError(res, {
            status: 409,
            code: 'IDEMPOTENCY_IN_PROGRESS',
            message: 'A request with this Idempotency-Key is currently being processed. Retry shortly.',
            retryable: true,
          });
        }

        res.setHeader('Idempotency-Replayed', 'true');
        return res.status(existing.status_code || 200).json(existing.response_body);
      }

      // If table doesn't exist yet or transient DB error, fail open with warning rather than hanging
      console.warn('[PublicAPI] Idempotency insert error:', insertErr.message);
      return next();
    }

    // Intercept res.json to save completed response (or release lock on 5xx)
    const originalJson = res.json.bind(res);
    let persisted = false;

    res.json = ((body: any) => {
      if (!persisted) {
        persisted = true;
        const status = res.statusCode || 200;
        if (status >= 500) {
          // Release lock so client can safely retry transient server errors
          void supabase
            .from('w_idempotency_keys')
            .delete()
            .eq('organization_id', orgId)
            .eq('idempotency_key', rawIdemKey)
            .then(
              () => undefined,
              () => undefined,
            );
        } else {
          void supabase
            .from('w_idempotency_keys')
            .update({
              state: 'completed',
              status_code: status,
              response_body: body,
            })
            .eq('organization_id', orgId)
            .eq('idempotency_key', rawIdemKey)
            .then(
              () => undefined,
              () => undefined,
            );
        }
      }
      return originalJson(body);
    }) as any;

    next();
  } catch (err: any) {
    console.warn('[PublicAPI] Idempotency middleware warning:', err?.message || err);
    next();
  }
}
