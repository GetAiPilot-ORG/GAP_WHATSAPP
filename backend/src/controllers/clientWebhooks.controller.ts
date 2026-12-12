import { Response } from 'express';
import { supabase } from '../config/supabase.js';
import { isUuid } from '../utils/format.js';
import {
  CLIENT_WEBHOOK_EVENTS,
  createClientWebhook,
  deleteClientWebhook,
  listClientWebhooks,
  replayClientWebhookDelivery,
  rotateClientWebhookSecret,
  sendTestClientWebhook,
  updateClientWebhook,
} from '../services/clientWebhooks.service.js';
import {
  PublicApiRequest,
  sendPublicApiError,
  sendPublicApiSuccess,
} from '../middlewares/publicApi.middleware.js';

const ADMIN_ROLES = new Set(['owner', 'admin']);

function resolveOrgAndAccess(req: any, res: Response): { orgId: string; actorId: string | null } | null {
  // Public /api/v1 request (already authenticated + scope-checked by middleware)
  if (req.publicAuth?.organizationId) {
    return { orgId: req.publicAuth.organizationId, actorId: null };
  }

  // Dashboard /api/developer request (requires Owner/Admin role)
  const role = String(req.role || '').toLowerCase();
  if (!ADMIN_ROLES.has(role)) {
    sendPublicApiError(res, {
      status: 403,
      code: 'FORBIDDEN',
      message: 'Only organization owners or admins can manage webhooks.',
    });
    return null;
  }

  const orgId = req.organization_id;
  if (!orgId) {
    sendPublicApiError(res, {
      status: 403,
      code: 'NO_ORGANIZATION',
      message: 'No organization linked to this account.',
    });
    return null;
  }
  return { orgId, actorId: req.user?.id || null };
}

export async function getAvailableWebhookEvents(_req: PublicApiRequest, res: Response) {
  return sendPublicApiSuccess(res, { events: CLIENT_WEBHOOK_EVENTS });
}

export async function listWebhooksHandler(req: PublicApiRequest, res: Response) {
  const ctx = resolveOrgAndAccess(req, res);
  if (!ctx) return;

  try {
    const hooks = await listClientWebhooks(ctx.orgId);
    return sendPublicApiSuccess(res, hooks, 200, { count: hooks.length });
  } catch (err: any) {
    console.error('[ClientWebhooks] list error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'WEBHOOKS_FETCH_FAILED',
      message: 'Failed to list webhooks.',
      retryable: true,
    });
  }
}

export async function createWebhookHandler(req: PublicApiRequest, res: Response) {
  const ctx = resolveOrgAndAccess(req, res);
  if (!ctx) return;

  const body = req.body || {};
  try {
    const { webhook, signingSecret } = await createClientWebhook({
      organizationId: ctx.orgId,
      createdBy: ctx.actorId,
      name: body.name,
      url: body.url,
      events: body.events,
      waAccountIds: body.wa_account_ids ?? null,
    });

    return sendPublicApiSuccess(
      res,
      {
        webhook,
        signing_secret: signingSecret,
        warning: 'Store signing_secret securely now. It will not be shown again.',
      },
      201,
    );
  } catch (err: any) {
    const status = err?.statusCode || 500;
    return sendPublicApiError(res, {
      status,
      code: err?.code || 'WEBHOOK_CREATE_FAILED',
      message: err?.message || 'Failed to create webhook.',
      retryable: status >= 500,
    });
  }
}

export async function updateWebhookHandler(req: PublicApiRequest, res: Response) {
  const ctx = resolveOrgAndAccess(req, res);
  if (!ctx) return;

  const webhookId = String(req.params.id || '').trim();
  if (!isUuid(webhookId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_WEBHOOK_ID',
      message: 'Webhook ID must be a valid UUID.',
    });
  }

  const body = req.body || {};
  try {
    const updated = await updateClientWebhook({
      organizationId: ctx.orgId,
      webhookId,
      name: body.name,
      url: body.url,
      events: body.events,
      waAccountIds: body.wa_account_ids,
      isActive: body.is_active,
    });

    if (!updated) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'WEBHOOK_NOT_FOUND',
        message: 'Webhook not found.',
      });
    }

    return sendPublicApiSuccess(res, updated);
  } catch (err: any) {
    const status = err?.statusCode || 500;
    return sendPublicApiError(res, {
      status,
      code: err?.code || 'WEBHOOK_UPDATE_FAILED',
      message: err?.message || 'Failed to update webhook.',
      retryable: status >= 500,
    });
  }
}

export async function rotateWebhookSecretHandler(req: PublicApiRequest, res: Response) {
  const ctx = resolveOrgAndAccess(req, res);
  if (!ctx) return;

  const webhookId = String(req.params.id || '').trim();
  if (!isUuid(webhookId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_WEBHOOK_ID',
      message: 'Webhook ID must be a valid UUID.',
    });
  }

  try {
    const rotated = await rotateClientWebhookSecret(ctx.orgId, webhookId);
    if (!rotated) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'WEBHOOK_NOT_FOUND',
        message: 'Webhook not found.',
      });
    }

    return sendPublicApiSuccess(res, {
      webhook: rotated.webhook,
      signing_secret: rotated.signingSecret,
      warning: 'Update your webhook verifier immediately. This secret will not be shown again.',
    });
  } catch (err: any) {
    console.error('[ClientWebhooks] rotate secret error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'WEBHOOK_ROTATE_FAILED',
      message: 'Failed to rotate webhook secret.',
      retryable: true,
    });
  }
}

export async function testWebhookHandler(req: PublicApiRequest, res: Response) {
  const ctx = resolveOrgAndAccess(req, res);
  if (!ctx) return;

  const webhookId = String(req.params.id || '').trim();
  if (!isUuid(webhookId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_WEBHOOK_ID',
      message: 'Webhook ID must be a valid UUID.',
    });
  }

  try {
    const result = await sendTestClientWebhook(ctx.orgId, webhookId);
    if (!result) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'WEBHOOK_NOT_FOUND',
        message: 'Webhook not found.',
      });
    }

    return sendPublicApiSuccess(res, result);
  } catch (err: any) {
    console.error('[ClientWebhooks] test error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'WEBHOOK_TEST_FAILED',
      message: 'Failed to send test webhook.',
      retryable: true,
    });
  }
}

export async function deleteWebhookHandler(req: PublicApiRequest, res: Response) {
  const ctx = resolveOrgAndAccess(req, res);
  if (!ctx) return;

  const webhookId = String(req.params.id || '').trim();
  if (!isUuid(webhookId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_WEBHOOK_ID',
      message: 'Webhook ID must be a valid UUID.',
    });
  }

  try {
    const deleted = await deleteClientWebhook(ctx.orgId, webhookId);
    if (!deleted) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'WEBHOOK_NOT_FOUND',
        message: 'Webhook not found.',
      });
    }
    return sendPublicApiSuccess(res, { deleted: true, id: webhookId });
  } catch (err: any) {
    console.error('[ClientWebhooks] delete error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'WEBHOOK_DELETE_FAILED',
      message: 'Failed to delete webhook.',
      retryable: true,
    });
  }
}

export async function listWebhookDeliveriesHandler(req: PublicApiRequest, res: Response) {
  const ctx = resolveOrgAndAccess(req, res);
  if (!ctx) return;

  const webhookId = String(req.params.id || '').trim();
  if (!isUuid(webhookId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_WEBHOOK_ID',
      message: 'Webhook ID must be a valid UUID.',
    });
  }

  const rawLimit = Number.parseInt(String(req.query.limit || 50), 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;

  try {
    const { data, error } = await supabase
      .from('w_client_webhook_deliveries')
      .select(
        'id, webhook_id, event_id, event_type, status, attempt_count, max_attempts, next_retry_at, last_http_status, last_error, last_latency_ms, delivered_at, created_at',
      )
      .eq('organization_id', ctx.orgId)
      .eq('webhook_id', webhookId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    const rows = data || [];
    return sendPublicApiSuccess(res, rows, 200, { count: rows.length });
  } catch (err: any) {
    console.error('[ClientWebhooks] deliveries list error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'WEBHOOK_DELIVERIES_FETCH_FAILED',
      message: 'Failed to list webhook deliveries.',
      retryable: true,
    });
  }
}

export async function replayWebhookDeliveryHandler(req: PublicApiRequest, res: Response) {
  const ctx = resolveOrgAndAccess(req, res);
  if (!ctx) return;

  const deliveryId = String(req.params.deliveryId || '').trim();
  if (!isUuid(deliveryId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_DELIVERY_ID',
      message: 'Delivery ID must be a valid UUID.',
    });
  }

  try {
    const result = await replayClientWebhookDelivery(ctx.orgId, deliveryId);
    if (!result) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'DELIVERY_NOT_FOUND',
        message: 'Webhook delivery not found.',
      });
    }
    return sendPublicApiSuccess(res, result);
  } catch (err: any) {
    console.error('[ClientWebhooks] replay error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'WEBHOOK_REPLAY_FAILED',
      message: 'Failed to replay webhook delivery.',
      retryable: true,
    });
  }
}
