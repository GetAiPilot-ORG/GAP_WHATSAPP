import { Response } from 'express';
import { supabase } from '../config/supabase.js';
import { isUuid } from '../utils/format.js';
import {
  PUBLIC_API_SCOPES,
  PUBLIC_API_SCOPE_DESCRIPTIONS,
  createOrganizationApiKey,
  listOrganizationApiKeys,
  rotateOrganizationApiKey,
  revokeOrganizationApiKey,
} from '../services/apiKeys.service.js';
import { checkDeveloperApiAccess } from '../services/organizationContext.service.js';

function assertDeveloperAdminRole(req: any, res: Response): boolean {
  const role = String(req.role || '').toLowerCase();
  if (role !== 'owner' && role !== 'admin') {
    res.status(403).json({
      error: 'Only organization owners and admins can manage API keys.',
    });
    return false;
  }
  return true;
}

export async function getDeveloperEntitlement(req: any, res: Response) {
  if (!assertDeveloperAdminRole(req, res)) return;
  try {
    const result = await checkDeveloperApiAccess(req.organization_id);
    return res.json({
      allowed: result.allowed,
      reason: result.reason,
      current_plan: result.currentPlan,
      required_plans: result.requiredPlans,
    });
  } catch (err: any) {
    console.error('[DeveloperAPI] entitlement error:', err?.message || err);
    return res.status(503).json({ error: 'Unable to check Developer API plan entitlement.' });
  }
}

export async function getAvailableApiScopes(_req: any, res: Response) {
  return res.json({
    scopes: PUBLIC_API_SCOPES.map((scope) => ({
      scope,
      description: PUBLIC_API_SCOPE_DESCRIPTIONS[scope],
    })),
  });
}

export async function listApiKeys(req: any, res: Response) {
  if (!assertDeveloperAdminRole(req, res)) return;
  try {
    const keys = await listOrganizationApiKeys(req.organization_id);
    return res.json({ items: keys });
  } catch (err: any) {
    console.error('[ApiKeys] list error:', err?.message || err);
    return res.status(500).json({ error: err?.message || 'Failed to list API keys' });
  }
}

export async function createApiKey(req: any, res: Response) {
  if (!assertDeveloperAdminRole(req, res)) return;
  try {
    const {
      name,
      environment,
      scopes,
      allowed_wa_account_ids,
      ip_allowlist,
      rate_limit_per_minute,
      expires_at,
    } = req.body || {};

    const created = await createOrganizationApiKey({
      organizationId: req.organization_id,
      createdBy: req.user?.id || null,
      name,
      environment,
      scopes,
      allowedWaAccountIds: allowed_wa_account_ids,
      ipAllowlist: ip_allowlist,
      rateLimitPerMinute: rate_limit_per_minute,
      expiresAt: expires_at,
    });

    return res.status(201).json({
      api_key: created.rawKey, // Shown ONCE — never stored in plaintext
      key: created.record,
      notice: 'Store this API key securely now. It will not be shown again.',
    });
  } catch (err: any) {
    const status = err?.statusCode || 500;
    return res.status(status).json({
      error: err?.message || 'Failed to create API key',
      ...(err?.code ? { code: err.code } : {}),
    });
  }
}

export async function rotateApiKey(req: any, res: Response) {
  if (!assertDeveloperAdminRole(req, res)) return;
  const keyId = String(req.params.id || '').trim();
  if (!isUuid(keyId)) {
    return res.status(400).json({ error: 'Invalid API key ID' });
  }

  try {
    const graceHours = req.body?.grace_hours;
    const rotated = await rotateOrganizationApiKey({
      organizationId: req.organization_id,
      keyId,
      rotatedBy: req.user?.id || null,
      graceHours,
    });

    return res.status(201).json({
      api_key: rotated.rawKey, // Shown ONCE
      key: rotated.newKey,
      old_key_expires_at: rotated.oldKeyExpiresAt,
      notice: 'Store the new API key now. The previous key remains valid until old_key_expires_at.',
    });
  } catch (err: any) {
    const status = err?.statusCode || 500;
    return res.status(status).json({
      error: err?.message || 'Failed to rotate API key',
      ...(err?.code ? { code: err.code } : {}),
    });
  }
}

export async function revokeApiKey(req: any, res: Response) {
  if (!assertDeveloperAdminRole(req, res)) return;
  const keyId = String(req.params.id || '').trim();
  if (!isUuid(keyId)) {
    return res.status(400).json({ error: 'Invalid API key ID' });
  }

  try {
    const revoked = await revokeOrganizationApiKey(req.organization_id, keyId);
    if (!revoked) {
      return res.status(404).json({ error: 'API key not found' });
    }
    return res.json({ success: true, key: revoked });
  } catch (err: any) {
    console.error('[ApiKeys] revoke error:', err?.message || err);
    return res.status(500).json({ error: err?.message || 'Failed to revoke API key' });
  }
}

export async function listApiRequestLogs(req: any, res: Response) {
  if (!assertDeveloperAdminRole(req, res)) return;
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const { data, error } = await supabase
      .from('w_api_request_logs')
      .select('id, request_id, api_key_id, method, path, status_code, latency_ms, error_code, ip_address, created_at')
      .eq('organization_id', req.organization_id)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return res.json({ items: data || [] });
  } catch (err: any) {
    console.error('[ApiKeys] logs error:', err?.message || err);
    return res.status(500).json({ error: err?.message || 'Failed to fetch API request logs' });
  }
}
