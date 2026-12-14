import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ApiKeyRecord,
  diagnoseInvalidApiKeyFormat,
  evaluateApiKeyRecord,
  generateApiKeySecret,
  getVerificationPeppers,
  hashApiKey,
  isValidApiKeyFormat,
  safeHashEqual,
  validateRequestedScopes,
} from '../apiKeys.service.js';
import {
  PublicApiRequest,
  SlidingWindowRateLimiter,
  canonicalJsonStringify,
  computeIdempotencyRequestHash,
  extractBearerApiKey,
  isAccountAllowedForApiKey,
  publicApiRequestContext,
  requireApiScope,
} from '../../middlewares/publicApi.middleware.js';
import { isPlanEligibleForDeveloperApi } from '../organizationContext.service.js';

function createMockRes(req: any) {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: any = null;
  const listeners: Record<string, Array<() => void>> = {};

  const res: any = {
    req,
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      return res;
    },
    on(event: string, fn: () => void) {
      listeners[event] = listeners[event] || [];
      listeners[event].push(fn);
      return res;
    },
    _headers: headers,
    _getBody: () => body,
  };
  return res;
}

describe('Public API Foundation - Key Generation, Hashing & Format', () => {
  it('generates prefixed live and test keys with HMAC-SHA256 hash verification', () => {
    const pepper = 'test-pepper-32-bytes-minimum-secret-value';
    const live = generateApiKeySecret('live', pepper);
    const test = generateApiKeySecret('test', pepper);

    assert.ok(live.rawKey.startsWith('gap_live_'));
    assert.ok(test.rawKey.startsWith('gap_test_'));
    assert.equal(isValidApiKeyFormat(live.rawKey), true);
    assert.equal(isValidApiKeyFormat(test.rawKey), true);
    assert.equal(isValidApiKeyFormat('sk_invalid_123'), false);
    assert.equal(isValidApiKeyFormat('gap_live_short'), false);

    assert.equal(live.keyHash.length, 64);
    assert.equal(safeHashEqual(live.keyHash, hashApiKey(live.rawKey, pepper)), true);
    assert.equal(safeHashEqual(live.keyHash, hashApiKey(live.rawKey + 'x', pepper)), false);
    assert.equal(safeHashEqual(live.keyHash, hashApiKey(live.rawKey, 'wrong-pepper')), false);
  });
});

describe('Public API Foundation - Principle of Least Privilege Scopes', () => {
  it('rejects empty scopes, wildcard "*", and unknown scopes', () => {
    assert.equal(validateRequestedScopes([]).valid, false);
    assert.equal(validateRequestedScopes(['*']).valid, false);
    assert.deepEqual(validateRequestedScopes(['*']).invalidScopes, ['*']);
    assert.equal(validateRequestedScopes(['messages:send', 'admin:all']).valid, false);
    assert.deepEqual(validateRequestedScopes(['messages:send', 'admin:all']).invalidScopes, ['admin:all']);
  });

  it('deduplicates and accepts valid explicit scopes', () => {
    const res = validateRequestedScopes(['accounts:read', 'messages:send', 'accounts:read']);
    assert.equal(res.valid, true);
    assert.deepEqual(res.normalized, ['accounts:read', 'messages:send']);
    assert.deepEqual(res.invalidScopes, []);
  });
});

describe('Public API Foundation - Key Evaluation (Revocation, Expiry, IP Allowlist)', () => {
  const pepper = 'test-pepper-32-bytes-minimum-secret-value';
  const generated = generateApiKeySecret('live', pepper);
  const baseRecord: ApiKeyRecord = {
    id: 'key-1',
    organization_id: 'org-1',
    name: 'CRM Worker',
    environment: 'live',
    key_prefix: generated.keyPrefix,
    key_hash: generated.keyHash,
    scopes: ['accounts:read', 'messages:send'],
    allowed_wa_account_ids: ['acc-1'],
    ip_allowlist: ['203.0.113.10'],
    rate_limit_per_minute: 60,
    created_by: null,
    rotated_from_key_id: null,
    expires_at: null,
    revoked_at: null,
    last_used_at: null,
    created_at: new Date().toISOString(),
  };

  it('accepts valid key with matching IPv4-mapped IPv6 address', () => {
    const result = evaluateApiKeyRecord(baseRecord, generated.keyHash, '::ffff:203.0.113.10');
    assert.equal(result.ok, true);
    assert.equal(result.context?.organizationId, 'org-1');
    assert.deepEqual(result.context?.allowedWaAccountIds, ['acc-1']);
  });

  it('rejects disallowed IP with 403 IP_NOT_ALLOWED', () => {
    const result = evaluateApiKeyRecord(baseRecord, generated.keyHash, '198.51.100.77');
    assert.equal(result.ok, false);
    assert.equal(result.status, 403);
    assert.equal(result.code, 'IP_NOT_ALLOWED');
  });

  it('rejects revoked key with 401 API_KEY_REVOKED', () => {
    const revoked = { ...baseRecord, revoked_at: new Date().toISOString() };
    const result = evaluateApiKeyRecord(revoked, generated.keyHash, '203.0.113.10');
    assert.equal(result.ok, false);
    assert.equal(result.status, 401);
    assert.equal(result.code, 'API_KEY_REVOKED');
  });

  it('rejects expired key with 401 API_KEY_EXPIRED', () => {
    const expired = { ...baseRecord, expires_at: '2020-01-01T00:00:00.000Z' };
    const result = evaluateApiKeyRecord(expired, generated.keyHash, '203.0.113.10', Date.now());
    assert.equal(result.ok, false);
    assert.equal(result.status, 401);
    assert.equal(result.code, 'API_KEY_EXPIRED');
  });

  it('enforces account pinning via isAccountAllowedForApiKey', () => {
    const result = evaluateApiKeyRecord(baseRecord, generated.keyHash, '203.0.113.10');
    assert.equal(isAccountAllowedForApiKey(result.context, 'acc-1'), true);
    assert.equal(isAccountAllowedForApiKey(result.context, 'acc-2'), false);
    assert.equal(isAccountAllowedForApiKey(result.context, null), false);

    const unpinned = evaluateApiKeyRecord(
      { ...baseRecord, allowed_wa_account_ids: null },
      generated.keyHash,
      '203.0.113.10',
    );
    assert.equal(isAccountAllowedForApiKey(unpinned.context, 'acc-2'), true);
  });
});

describe('Public API Foundation - Security Middlewares', () => {
  it('blocks API keys passed in query parameters', () => {
    const req: any = {
      method: 'GET',
      headers: {},
      query: { api_key: 'gap_live_leaked' },
      originalUrl: '/api/v1/me',
    };
    const res = createMockRes(req);
    let nextCalled = false;

    publicApiRequestContext(req as PublicApiRequest, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
    assert.equal(res._getBody().error.code, 'QUERY_PARAM_KEY_FORBIDDEN');
    assert.ok(res.getHeader('x-request-id'));
    assert.equal(res.getHeader('cache-control'), 'no-store');
  });

  it('rejects non-JSON POST bodies with 415 UNSUPPORTED_MEDIA_TYPE', () => {
    const req: any = {
      method: 'POST',
      headers: { 'content-length': '25', 'content-type': 'text/plain' },
      query: {},
      originalUrl: '/api/v1/ping',
    };
    const res = createMockRes(req);
    let nextCalled = false;

    publicApiRequestContext(req as PublicApiRequest, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 415);
    assert.equal(res._getBody().error.code, 'UNSUPPORTED_MEDIA_TYPE');
  });

  it('enforces requireApiScope with 403 INSUFFICIENT_SCOPE when missing', () => {
    const middleware = requireApiScope('messages:send');
    const req: any = {
      requestId: 'req_test_1',
      publicAuth: {
        apiKeyId: 'key-1',
        organizationId: 'org-1',
        name: 'Read Only',
        environment: 'live',
        keyPrefix: 'gap_live_12345678',
        scopes: ['accounts:read'],
        allowedWaAccountIds: null,
        rateLimitPerMinute: 60,
      },
    };
    const res = createMockRes(req);
    let nextCalled = false;

    middleware(req as PublicApiRequest, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res._getBody().error.code, 'INSUFFICIENT_SCOPE');

    req.publicAuth.scopes.push('messages:send');
    const resOk = createMockRes(req);
    middleware(req as PublicApiRequest, resOk, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
  });
});

describe('Public API Foundation - Rate Limiter & Idempotency Hash', () => {
  it('enforces sliding window rate limit and resets after window expires', () => {
    const limiter = new SlidingWindowRateLimiter(60_000);
    const t0 = 1_700_000_000_000;

    const r1 = limiter.consumeInMemory('key-rl', 2, t0);
    const r2 = limiter.consumeInMemory('key-rl', 2, t0 + 1000);
    const r3 = limiter.consumeInMemory('key-rl', 2, t0 + 2000);

    assert.equal(r1.allowed, true);
    assert.equal(r1.remaining, 1);
    assert.equal(r2.allowed, true);
    assert.equal(r2.remaining, 0);
    assert.equal(r3.allowed, false);
    assert.ok(r3.retryAfterSeconds >= 1);

    const r4 = limiter.consumeInMemory('key-rl', 2, t0 + 61_000);
    assert.equal(r4.allowed, true);
  });

  it('computes identical idempotency hash regardless of JSON key ordering', () => {
    const a = computeIdempotencyRequestHash('POST', '/api/v1/messages', {
      to: '+919876543210',
      text: 'Hello',
      meta: { b: 2, a: 1 },
      ignored: undefined,
    });
    const b = computeIdempotencyRequestHash('post', '/api/v1/messages', {
      meta: { a: 1, b: 2 },
      text: 'Hello',
      to: '+919876543210',
    });
    const c = computeIdempotencyRequestHash('POST', '/api/v1/messages', {
      to: '+919876543210',
      text: 'Different message',
    });

    assert.equal(a, b);
    assert.notEqual(a, c);
    assert.equal(canonicalJsonStringify({ z: 1, a: [1, undefined, 2] }), '{"a":[1,null,2],"z":1}');
  });
});

describe('Public API Foundation - Plan Gating (WP Pro & GAP Enterprise Only)', () => {
  it('allows individual WP Pro / WA Pro and combo GAP Enterprise (including legacy gap_enterprice)', () => {
    assert.equal(isPlanEligibleForDeveloperApi('whatsapp_pro_monthly', 'WA Pro'), true);
    assert.equal(isPlanEligibleForDeveloperApi('whatsapp_pro_yearly', 'WP Pro'), true);
    assert.equal(isPlanEligibleForDeveloperApi('pro', null), true);
    assert.equal(isPlanEligibleForDeveloperApi('wp_pro', 'WP Pro'), true);
    assert.equal(isPlanEligibleForDeveloperApi('gap_enterprice', 'GAP Enterprise'), true);
    assert.equal(isPlanEligibleForDeveloperApi('gap_enterprise', 'GAP Enterprise'), true);
    assert.equal(isPlanEligibleForDeveloperApi('enterprise', null), true);
  });

  it('blocks lower WhatsApp plans, GAP Core, Free Trial, CRM Lite, and Telegram TG Pro', () => {
    assert.equal(isPlanEligibleForDeveloperApi('free_trial', 'Free Trial'), false);
    assert.equal(isPlanEligibleForDeveloperApi('starter', 'WA Starter'), false);
    assert.equal(isPlanEligibleForDeveloperApi('whatsapp_starter_monthly', 'WA Starter'), false);
    assert.equal(isPlanEligibleForDeveloperApi('growth', 'WA Growth'), false);
    assert.equal(isPlanEligibleForDeveloperApi('whatsapp_growth_monthly', 'WA Growth'), false);
    assert.equal(isPlanEligibleForDeveloperApi('gap_core', 'GAP Core'), false);
    assert.equal(isPlanEligibleForDeveloperApi('gap_core_tester', 'GAP Core'), false);
    assert.equal(isPlanEligibleForDeveloperApi('gap_max', 'GAP Max'), false);
    assert.equal(isPlanEligibleForDeveloperApi('crm_standard', 'CRM Lite'), false);
    assert.equal(isPlanEligibleForDeveloperApi('telegram_monthly', 'TG Pro'), false);
    assert.equal(isPlanEligibleForDeveloperApi(null, null), false);
  });
});

describe('Public API Foundation - Auth Parsing, Diagnostics & Pepper Rotation', () => {
  it('parses Bearer header case-insensitively and tolerates extra spaces', () => {
    assert.equal(extractBearerApiKey('Bearer gap_live_abc123'), 'gap_live_abc123');
    assert.equal(extractBearerApiKey('bearer   gap_live_abc123  '), 'gap_live_abc123');
    assert.equal(extractBearerApiKey('BEARER gap_test_xyz'), 'gap_test_xyz');
    assert.equal(extractBearerApiKey('Basic dXNlcjpwYXNz'), null);
    assert.equal(extractBearerApiKey(undefined), null);
  });

  it('produces actionable diagnostics for short prefixes, masked prefixes, placeholders, and quotes', () => {
    assert.match(diagnoseInvalidApiKeyFormat('gap_live_hcDIBLpz'), /short API key prefix/i);
    assert.match(diagnoseInvalidApiKeyFormat('gap_live_hcDIBLpz••••••••'), /masked prefix/i);
    assert.match(diagnoseInvalidApiKeyFormat('gap_live_...'), /placeholder/i);
    assert.match(diagnoseInvalidApiKeyFormat('"gap_live_abc"'), /surrounding quotes/i);
  });

  it('includes legacy TOKEN_ENCRYPTION_KEY and API_KEY_PEPPER_PREVIOUS for zero-downtime pepper rollout', () => {
    const peppers = getVerificationPeppers({
      API_KEY_PEPPER: 'new-pepper-secret',
      API_KEY_PEPPER_PREVIOUS: 'prev-pepper-secret',
      TOKEN_ENCRYPTION_KEY: 'legacy-token-key',
    });
    assert.deepEqual(peppers, ['new-pepper-secret', 'prev-pepper-secret', 'legacy-token-key']);

    const deduped = getVerificationPeppers({
      API_KEY_PEPPER: 'same-secret',
      TOKEN_ENCRYPTION_KEY: 'same-secret',
    });
    assert.deepEqual(deduped, ['same-secret']);
  });
});
