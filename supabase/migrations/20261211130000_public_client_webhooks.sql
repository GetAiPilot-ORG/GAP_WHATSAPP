-- Step 3: Production-grade Outbound Client Webhooks
-- Supports encrypted per-endpoint HMAC-SHA256 secrets, event filtering, account filtering,
-- durable retry queue with exponential backoff, circuit breaker state, and delivery audit logs.

CREATE TABLE IF NOT EXISTS public.w_client_webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  url text NOT NULL,
  signing_secret_encrypted text NOT NULL,
  secret_prefix text NOT NULL,
  events text[] NOT NULL DEFAULT ARRAY['message.received']::text[],
  wa_account_ids uuid[],
  is_active boolean NOT NULL DEFAULT true,
  consecutive_failures integer NOT NULL DEFAULT 0,
  paused_reason text,
  last_success_at timestamptz,
  last_failure_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_w_client_webhooks_org_active
  ON public.w_client_webhooks (organization_id, is_active);

CREATE TABLE IF NOT EXISTS public.w_client_webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  webhook_id uuid NOT NULL REFERENCES public.w_client_webhooks(id) ON DELETE CASCADE,
  event_id text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'dead_letter')),
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_retry_at timestamptz,
  last_http_status integer,
  last_error text,
  last_latency_ms integer,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_w_client_webhook_deliveries_webhook_created
  ON public.w_client_webhook_deliveries (webhook_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_w_client_webhook_deliveries_retry_due
  ON public.w_client_webhook_deliveries (status, next_retry_at)
  WHERE status = 'failed' AND next_retry_at IS NOT NULL;

ALTER TABLE public.w_client_webhooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.w_client_webhook_deliveries ENABLE ROW LEVEL SECURITY;
