-- Public API v1 Foundation: Scoped API Keys, Request Idempotency, and Sanitized Audit Logs
-- Supports Principle of Least Privilege (per-key scopes + optional WhatsApp account pinning),
-- zero-downtime key rotation, instant revocation, and 24-hour idempotent retries.

CREATE TABLE IF NOT EXISTS public.w_api_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    environment TEXT NOT NULL DEFAULT 'live' CHECK (environment IN ('live', 'test')),
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    scopes TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
    allowed_wa_account_ids UUID[] DEFAULT NULL,
    ip_allowlist TEXT[] DEFAULT NULL,
    rate_limit_per_minute INTEGER NOT NULL DEFAULT 120 CHECK (rate_limit_per_minute >= 1 AND rate_limit_per_minute <= 10000),
    created_by UUID DEFAULT NULL,
    rotated_from_key_id UUID DEFAULT NULL REFERENCES public.w_api_keys(id) ON DELETE SET NULL,
    expires_at TIMESTAMPTZ DEFAULT NULL,
    revoked_at TIMESTAMPTZ DEFAULT NULL,
    last_used_at TIMESTAMPTZ DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_w_api_keys_org_active
    ON public.w_api_keys (organization_id, created_at DESC)
    WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.w_idempotency_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'in_progress' CHECK (state IN ('in_progress', 'completed')),
    status_code INTEGER DEFAULT NULL,
    response_body JSONB DEFAULT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_w_idempotency_keys_expires_at
    ON public.w_idempotency_keys (expires_at);

CREATE TABLE IF NOT EXISTS public.w_api_request_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id TEXT NOT NULL,
    organization_id UUID DEFAULT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    api_key_id UUID DEFAULT NULL REFERENCES public.w_api_keys(id) ON DELETE SET NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    status_code INTEGER NOT NULL,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    error_code TEXT DEFAULT NULL,
    ip_address TEXT DEFAULT NULL,
    user_agent TEXT DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_w_api_request_logs_org_created
    ON public.w_api_request_logs (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_w_api_request_logs_request_id
    ON public.w_api_request_logs (request_id);

-- Lock down direct browser access via RLS; backend uses service_role key.
ALTER TABLE public.w_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.w_idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.w_api_request_logs ENABLE ROW LEVEL SECURITY;
