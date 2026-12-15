import { Response } from 'express';
import { supabase } from '../config/supabase.js';
import { isUuid } from '../utils/format.js';
import {
  toSafeWhatsappAccount,
  isMetaCloudAccount,
  getMetaAccountDiagnostics,
  getQrAccountDiagnostics,
} from '../services/meta.service.js';
import {
  PublicApiRequest,
  isAccountAllowedForApiKey,
  sendPublicApiError,
  sendPublicApiSuccess,
} from '../middlewares/publicApi.middleware.js';

export async function getPublicApiMe(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  return sendPublicApiSuccess(res, {
    api_key_id: auth.apiKeyId,
    name: auth.name,
    environment: auth.environment,
    key_prefix: auth.keyPrefix,
    organization_id: auth.organizationId,
    scopes: auth.scopes,
    allowed_wa_account_ids: auth.allowedWaAccountIds,
    rate_limit_per_minute: auth.rateLimitPerMinute,
  });
}

export async function postPublicApiPing(req: PublicApiRequest, res: Response) {
  return sendPublicApiSuccess(
    res,
    {
      status: 'ok',
      organization_id: req.publicAuth!.organizationId,
      received_at: new Date().toISOString(),
      echo: req.body && typeof req.body === 'object' ? req.body : {},
    },
    200,
  );
}

export async function listPublicAccounts(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  try {
    let query = supabase
      .from('w_wa_accounts')
      .select('*')
      .eq('organization_id', auth.organizationId)
      .order('created_at', { ascending: false });

    if (auth.allowedWaAccountIds && auth.allowedWaAccountIds.length > 0) {
      query = query.in('id', auth.allowedWaAccountIds);
    }

    const { data, error } = await query;
    if (error) throw error;

    const accounts = (data || []).map((row: any) => {
      const safe = toSafeWhatsappAccount(row);
      return {
        id: safe.id,
        name: safe.name,
        display_phone_number: safe.display_phone_number,
        phone_number_id: safe.phone_number_id,
        connection_type: safe.connection_type,
        status: safe.status,
        send_ready: safe.send_ready,
        health: safe.health,
        created_at: safe.created_at,
      };
    });

    return sendPublicApiSuccess(res, accounts, 200, { count: accounts.length });
  } catch (err: any) {
    console.error('[PublicAPI v1] listPublicAccounts error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'ACCOUNTS_FETCH_FAILED',
      message: 'Failed to retrieve WhatsApp accounts.',
      retryable: true,
    });
  }
}

export async function getPublicAccountHealth(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const accountId = String(req.params.id || '').trim();
  if (!isUuid(accountId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_ACCOUNT_ID',
      message: 'Account ID must be a valid UUID.',
    });
  }

  if (!isAccountAllowedForApiKey(auth, accountId)) {
    return sendPublicApiError(res, {
      status: 403,
      code: 'ACCOUNT_SCOPE_FORBIDDEN',
      message: 'This API key is not authorized to access the requested WhatsApp account.',
    });
  }

  try {
    const { data: account, error } = await supabase
      .from('w_wa_accounts')
      .select('*')
      .eq('id', accountId)
      .eq('organization_id', auth.organizationId)
      .maybeSingle();

    if (error) throw error;
    if (!account) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'ACCOUNT_NOT_FOUND',
        message: 'WhatsApp account not found.',
      });
    }

    const diagnostics = isMetaCloudAccount(account)
      ? await getMetaAccountDiagnostics(account)
      : getQrAccountDiagnostics(account);

    return sendPublicApiSuccess(res, {
      account_id: account.id,
      display_phone_number: account.display_phone_number,
      connection_type: diagnostics.connection_type,
      send_ready: Boolean(diagnostics.send_ready),
      reconnect_required: Boolean(diagnostics.reconnect_required),
      issue_codes: diagnostics.issue_codes || [],
      checked_at: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('[PublicAPI v1] getPublicAccountHealth error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 502,
      code: 'ACCOUNT_HEALTH_CHECK_FAILED',
      message: 'Failed to inspect live WhatsApp account health.',
      retryable: true,
    });
  }
}

/**
 * POST /api/v1/accounts/qr/start (requires accounts:manage)
 * Starts a headless WhatsApp QR login session so white-label apps can render the QR
 * code inside their own UI and poll status until connected.
 */
export async function postPublicStartQrSession(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const body = req.body || {};

  if (auth.allowedWaAccountIds && auth.allowedWaAccountIds.length > 0 && !body.wa_account_id) {
    return sendPublicApiError(res, {
      status: 403,
      code: 'ACCOUNT_SCOPE_FORBIDDEN',
      message: 'This API key is pinned to specific WhatsApp accounts. Use an unpinned accounts:manage key to connect a new QR number.',
    });
  }

  if (body.wa_account_id) {
    const cleanId = String(body.wa_account_id).trim();
    if (!isUuid(cleanId)) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'INVALID_ACCOUNT_ID',
        message: 'wa_account_id must be a valid UUID.',
      });
    }
    if (!isAccountAllowedForApiKey(auth, cleanId)) {
      return sendPublicApiError(res, {
        status: 403,
        code: 'ACCOUNT_SCOPE_FORBIDDEN',
        message: 'This API key is not authorized to reconnect the requested WhatsApp account.',
      });
    }
  }

  try {
    const { startProgrammaticQrSession } = await import('../services/baileys.service.js');
    const waitMs = Number(body.wait_ms);
    const result = await startProgrammaticQrSession(auth.organizationId, {
      waitForQrMs: Number.isFinite(waitMs) ? waitMs : 5000,
    });

    return sendPublicApiSuccess(
      res,
      {
        ...result,
        poll_path: `/api/v1/accounts/qr/${result.session_id}/status`,
      },
      201,
    );
  } catch (err: any) {
    console.error('[PublicAPI v1] postPublicStartQrSession error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'QR_START_FAILED',
      message: 'Failed to start WhatsApp QR connection session.',
      retryable: true,
    });
  }
}

/**
 * GET /api/v1/accounts/qr/:sessionId/status (requires accounts:manage)
 */
export async function getPublicQrSessionStatus(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const sessionId = String(req.params.sessionId || '').trim();

  if (!/^session_[A-Za-z0-9_-]{6,64}$/.test(sessionId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_SESSION_ID',
      message: 'QR session ID format is invalid.',
    });
  }

  try {
    const { getProgrammaticQrSessionStatus } = await import('../services/baileys.service.js');
    const status = await getProgrammaticQrSessionStatus(auth.organizationId, sessionId);
    if (!status.found) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'QR_SESSION_NOT_FOUND',
        message: 'QR session not found or not owned by this organization.',
      });
    }

    return sendPublicApiSuccess(res, {
      session_id: status.session_id,
      status: status.status,
      qr: status.qr ?? null,
      qr_updated_at: status.qr_updated_at ?? null,
      phone: status.phone ?? null,
      account_id: status.account_id ?? null,
    });
  } catch (err: any) {
    console.error('[PublicAPI v1] getPublicQrSessionStatus error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'QR_STATUS_FAILED',
      message: 'Failed to check QR session status.',
      retryable: true,
    });
  }
}

/**
 * POST /api/v1/accounts/:id/disconnect (requires accounts:manage)
 */
export async function postPublicDisconnectAccount(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const accountId = String(req.params.id || '').trim();

  if (!isUuid(accountId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_ACCOUNT_ID',
      message: 'Account ID must be a valid UUID.',
    });
  }

  if (!isAccountAllowedForApiKey(auth, accountId)) {
    return sendPublicApiError(res, {
      status: 403,
      code: 'ACCOUNT_SCOPE_FORBIDDEN',
      message: 'This API key is not authorized to disconnect this WhatsApp account.',
    });
  }

  try {
    const { data: account, error } = await supabase
      .from('w_wa_accounts')
      .select('*')
      .eq('id', accountId)
      .eq('organization_id', auth.organizationId)
      .maybeSingle();

    if (error) throw error;
    if (!account) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'ACCOUNT_NOT_FOUND',
        message: 'WhatsApp account not found.',
      });
    }

    if (isMetaCloudAccount(account)) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'META_OFFBOARDING_REQUIRED',
        message: 'Meta Cloud API accounts must be offboarded via the Meta disconnect flow rather than QR logout.',
      });
    }

    const { disconnectProgrammaticQrAccount } = await import('../services/baileys.service.js');
    const result = await disconnectProgrammaticQrAccount(auth.organizationId, {
      id: account.id,
      phone_number_id: account.phone_number_id,
      display_phone_number: account.display_phone_number,
    });

    return sendPublicApiSuccess(res, {
      disconnected: result.disconnected,
      account_id: account.id,
      session_id: result.session_id,
      status: 'disconnected',
    });
  } catch (err: any) {
    console.error('[PublicAPI v1] postPublicDisconnectAccount error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'ACCOUNT_DISCONNECT_FAILED',
      message: 'Failed to disconnect WhatsApp account.',
      retryable: true,
    });
  }
}
