import { Response } from 'express';
import { supabase } from '../config/supabase.js';
import {
  derivePhoneForStorage,
  isUuid,
  normalizeIndianPhoneKey,
  normalizeWaIdToPhone,
} from '../utils/format.js';
import { upsertContact } from '../services/contacts.service.js';
import { upsertConversation } from '../services/messages.service.js';
import { sendOutboundMessage } from '../services/outboundDispatch.service.js';
import { WhatsAppOffboardedError } from '../services/whatsappOffboarding.service.js';
import { assertSafeExternalUrl, dispatchClientWebhookEvent } from '../services/clientWebhooks.service.js';
import {
  PublicApiRequest,
  isAccountAllowedForApiKey,
  sendPublicApiError,
  sendPublicApiSuccess,
} from '../middlewares/publicApi.middleware.js';

const MAX_PAGE_SIZE = 100;
const ALLOWED_MESSAGE_TYPES = new Set(['text', 'image', 'video', 'audio', 'document', 'interactive']);
const ALLOWED_CONV_STATUSES = new Set(['open', 'closed', 'pending']);

function parseLimit(raw: unknown, fallback = 50): number {
  const n = Number.parseInt(String(raw ?? fallback), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, 1), MAX_PAGE_SIZE);
}

function decodeCursor(value: unknown): { lastMessageAt: string; id: string } | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(value), 'base64url').toString('utf8'));
    if (!parsed?.lastMessageAt || !isUuid(parsed?.id) || Number.isNaN(Date.parse(parsed.lastMessageAt))) {
      return null;
    }
    return { lastMessageAt: new Date(parsed.lastMessageAt).toISOString(), id: parsed.id };
  } catch {
    return null;
  }
}

function encodeCursor(row: { last_message_at?: string | null; id?: string | null }): string | null {
  if (!row?.last_message_at || !row?.id) return null;
  return Buffer.from(
    JSON.stringify({ lastMessageAt: row.last_message_at, id: row.id }),
    'utf8',
  ).toString('base64url');
}

function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  return Array.from(
    new Set(
      tags
        .map((t) => String(t || '').trim().slice(0, 50))
        .filter(Boolean),
    ),
  ).slice(0, 30);
}

function normalizeCustomFields(fields: unknown): Record<string, string> {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return {};
  const entries = Object.entries(fields as Record<string, unknown>)
    .slice(0, 50)
    .map(([k, v]) => [String(k).trim().slice(0, 64), v == null ? '' : String(v).trim().slice(0, 500)])
    .filter(([k]) => Boolean(k));
  return Object.fromEntries(entries);
}

async function resolvePublicTargetAccount(
  req: PublicApiRequest,
  requestedAccountId?: string | null,
): Promise<
  | { ok: true; account: { id: string; phone_number_id: string | null; display_phone_number: string | null; status: string | null } }
  | { ok: false; status: number; code: string; message: string; details?: any }
> {
  const auth = req.publicAuth!;

  if (requestedAccountId) {
    const cleanId = String(requestedAccountId).trim();
    if (!isUuid(cleanId)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_ACCOUNT_ID',
        message: 'wa_account_id must be a valid UUID.',
      };
    }
    if (!isAccountAllowedForApiKey(auth, cleanId)) {
      return {
        ok: false,
        status: 403,
        code: 'ACCOUNT_SCOPE_FORBIDDEN',
        message: 'This API key is not authorized to use the requested wa_account_id.',
      };
    }

    const { data, error } = await supabase
      .from('w_wa_accounts')
      .select('id, phone_number_id, display_phone_number, status')
      .eq('id', cleanId)
      .eq('organization_id', auth.organizationId)
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return {
        ok: false,
        status: 404,
        code: 'ACCOUNT_NOT_FOUND',
        message: 'WhatsApp account not found in this organization.',
      };
    }
    return { ok: true, account: data };
  }

  // No explicit wa_account_id provided: auto-resolve if unambiguous
  let query = supabase
    .from('w_wa_accounts')
    .select('id, phone_number_id, display_phone_number, status')
    .eq('organization_id', auth.organizationId)
    .order('created_at', { ascending: false });

  if (auth.allowedWaAccountIds && auth.allowedWaAccountIds.length > 0) {
    query = query.in('id', auth.allowedWaAccountIds);
  }

  const { data, error } = await query;
  if (error) throw error;
  const rows = data || [];
  if (rows.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'NO_WA_ACCOUNT',
      message: 'No connected WhatsApp account is available for this API key.',
    };
  }
  if (rows.length === 1) {
    return { ok: true, account: rows[0] };
  }

  const activeRows = rows.filter((r: any) => ['active', 'connected'].includes(String(r.status || '').toLowerCase()));
  if (activeRows.length === 1) {
    return { ok: true, account: activeRows[0] };
  }

  return {
    ok: false,
    status: 400,
    code: 'AMBIGUOUS_WA_ACCOUNT',
    message: 'Multiple WhatsApp accounts exist. Specify wa_account_id in the request body.',
    details: { available_account_ids: rows.map((r: any) => r.id) },
  };
}

/**
 * POST /api/v1/messages (requires messages:send)
 */
export async function postPublicSendMessage(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const body = req.body || {};
  const rawTo = String(body.to || '').trim();
  const type = String(body.type || 'text').toLowerCase().trim();

  if (!ALLOWED_MESSAGE_TYPES.has(type)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_MESSAGE_TYPE',
      message: `type must be one of: ${Array.from(ALLOWED_MESSAGE_TYPES).join(', ')}.`,
    });
  }

  const phoneDigits = normalizeWaIdToPhone(rawTo);
  if (!phoneDigits || phoneDigits.length < 8 || phoneDigits.length > 15) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_RECIPIENT',
      message: 'Recipient "to" must be a valid WhatsApp phone number (8-15 digits, e.g. "+919876543210").',
    });
  }

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const media = body.media && typeof body.media === 'object' ? body.media : null;
  const interactive = body.interactive && typeof body.interactive === 'object' ? body.interactive : null;

  if (type === 'text') {
    if (!text) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'MISSING_TEXT',
        message: 'Field "text" is required for text messages.',
      });
    }
    if (text.length > 4096) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'TEXT_TOO_LONG',
        message: 'Text messages cannot exceed 4096 characters.',
      });
    }
  } else if (type === 'interactive') {
    if (!interactive?.body || typeof interactive.body !== 'string') {
      return sendPublicApiError(res, {
        status: 400,
        code: 'INVALID_INTERACTIVE',
        message: 'Field "interactive.body" is required for interactive messages.',
      });
    }
  } else {
    if (!media?.url || typeof media.url !== 'string') {
      return sendPublicApiError(res, {
        status: 400,
        code: 'MISSING_MEDIA_URL',
        message: `Field "media.url" is required for ${type} messages.`,
      });
    }
    try {
      await assertSafeExternalUrl(media.url);
    } catch (urlErr: any) {
      return sendPublicApiError(res, {
        status: urlErr?.statusCode || 400,
        code: urlErr?.code || 'INVALID_MEDIA_URL',
        message: urlErr?.message || 'media.url must be a valid public HTTPS URL.',
      });
    }
  }

  try {
    const resolved = await resolvePublicTargetAccount(req, body.wa_account_id);
    if (!resolved.ok) {
      return sendPublicApiError(res, {
        status: resolved.status,
        code: resolved.code,
        message: resolved.message,
        details: resolved.details,
      });
    }

    const account = resolved.account;
    const contact = await upsertContact(auth.organizationId, account.id, phoneDigits, body.contact_name || null, {
      skipProfilePhoto: true,
    });

    const preview =
      text ||
      media?.caption ||
      interactive?.body ||
      `[${type.charAt(0).toUpperCase()}${type.slice(1)}]`;

    const conversation = await upsertConversation(auth.organizationId, account.id, contact.id, {
      direction: 'outbound',
      preview,
    });

    const result = await sendOutboundMessage({
      organizationId: auth.organizationId,
      to: phoneDigits,
      conversationId: conversation.id,
      contactId: contact.id,
      waAccountId: account.id,
      phoneNumberId: account.phone_number_id,
      type: type as any,
      text: text || null,
      media: media
        ? {
            url: String(media.url),
            caption: typeof media.caption === 'string' ? media.caption : text || undefined,
            mimeType: typeof media.mime_type === 'string' ? media.mime_type : undefined,
            fileName: typeof media.file_name === 'string' ? media.file_name : undefined,
            type: type as any,
          }
        : null,
      interactive: interactive
        ? {
            type: interactive.type === 'list' ? 'list' : 'buttons',
            body: String(interactive.body),
            footer: typeof interactive.footer === 'string' ? interactive.footer : undefined,
            buttons: Array.isArray(interactive.buttons) ? interactive.buttons : undefined,
            buttonText: typeof interactive.button_text === 'string' ? interactive.button_text : undefined,
            sections: Array.isArray(interactive.sections) ? interactive.sections : undefined,
          }
        : null,
      replyToWaMessageId: typeof body.reply_to_wa_message_id === 'string' ? body.reply_to_wa_message_id.trim() : null,
      clientMessageId: typeof body.client_message_id === 'string' ? body.client_message_id.trim().slice(0, 128) : null,
      senderType: 'system',
      automationSource: 'manual',
      metadata: {
        source: 'public_api_v1',
        api_key_id: auth.apiKeyId,
        request_id: req.requestId || null,
        ...(body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
          ? { client_metadata: body.metadata }
          : {}),
      },
    });

    return sendPublicApiSuccess(
      res,
      {
        message_id: result.storedMessageId || null,
        wa_message_id: result.waMessageId || null,
        conversation_id: conversation.id,
        contact_id: contact.id,
        wa_account_id: account.id,
        to: phoneDigits,
        type,
        status: 'sent',
        transport: result.transport,
      },
      201,
    );
  } catch (err: any) {
    if (err instanceof WhatsAppOffboardedError) {
      return sendPublicApiError(res, {
        status: 403,
        code: 'ACCOUNT_OFFBOARDED',
        message: err.message,
      });
    }
    const msg = String(err?.message || 'Failed to send WhatsApp message.');
    const isDisconnected = /no active (whatsapp|baileys)/i.test(msg);
    console.error('[PublicAPI v1] postPublicSendMessage error:', msg);
    return sendPublicApiError(res, {
      status: isDisconnected ? 503 : 502,
      code: isDisconnected ? 'ACCOUNT_DISCONNECTED' : 'MESSAGE_SEND_FAILED',
      message: msg,
      retryable: true,
    });
  }
}

/**
 * GET /api/v1/messages/:id (requires messages:read)
 */
export async function getPublicMessageById(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const idParam = String(req.params.id || '').trim();
  if (!idParam) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_MESSAGE_ID',
      message: 'Message ID is required.',
    });
  }

  try {
    let query = supabase
      .from('w_messages')
      .select(
        'id, conversation_id, contact_id, wa_message_id, direction, type, text_body, media_url, media_mime, status, sender_type, is_bot_reply, reactions, metadata, created_at',
      )
      .eq('organization_id', auth.organizationId);

    query = isUuid(idParam) ? query.eq('id', idParam) : query.eq('wa_message_id', idParam);

    const { data: msg, error } = await query.maybeSingle();
    if (error) throw error;
    if (!msg) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'MESSAGE_NOT_FOUND',
        message: 'Message not found.',
      });
    }

    if (auth.allowedWaAccountIds && auth.allowedWaAccountIds.length > 0 && msg.conversation_id) {
      const { data: conv } = await supabase
        .from('w_conversations')
        .select('wa_account_id')
        .eq('id', msg.conversation_id)
        .eq('organization_id', auth.organizationId)
        .maybeSingle();

      if (!isAccountAllowedForApiKey(auth, conv?.wa_account_id)) {
        return sendPublicApiError(res, {
          status: 403,
          code: 'ACCOUNT_SCOPE_FORBIDDEN',
          message: 'This API key is not authorized to access messages on this WhatsApp account.',
        });
      }
    }

    return sendPublicApiSuccess(res, msg);
  } catch (err: any) {
    console.error('[PublicAPI v1] getPublicMessageById error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'MESSAGE_FETCH_FAILED',
      message: 'Failed to retrieve message.',
      retryable: true,
    });
  }
}

/**
 * GET /api/v1/conversations (requires conversations:read)
 */
export async function listPublicConversations(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const limit = parseLimit(req.query.limit, 50);
  const cursorRaw = req.query.cursor;
  const cursor = decodeCursor(cursorRaw);
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : null;
  const waAccountFilter = typeof req.query.wa_account_id === 'string' ? req.query.wa_account_id.trim() : null;
  const updatedAfterRaw = typeof req.query.updated_after === 'string' ? req.query.updated_after.trim() : null;
  let updatedAfterIso: string | null = null;

  if (updatedAfterRaw) {
    const parsedTs = Date.parse(updatedAfterRaw);
    if (Number.isNaN(parsedTs)) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'INVALID_UPDATED_AFTER',
        message: 'Query param "updated_after" must be a valid ISO-8601 timestamp.',
      });
    }
    updatedAfterIso = new Date(parsedTs).toISOString();
  }

  if (cursorRaw && !cursor) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_CURSOR',
      message: 'Invalid pagination cursor.',
    });
  }

  if (statusFilter && !ALLOWED_CONV_STATUSES.has(statusFilter)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_STATUS',
      message: 'status must be one of: open, closed, pending.',
    });
  }

  if (waAccountFilter) {
    if (!isUuid(waAccountFilter)) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'INVALID_ACCOUNT_ID',
        message: 'wa_account_id must be a valid UUID.',
      });
    }
    if (!isAccountAllowedForApiKey(auth, waAccountFilter)) {
      return sendPublicApiError(res, {
        status: 403,
        code: 'ACCOUNT_SCOPE_FORBIDDEN',
        message: 'This API key is not authorized to query the requested wa_account_id.',
      });
    }
  }

  try {
    let query = supabase
      .from('w_conversations')
      .select(
        `
        id,
        wa_account_id,
        contact_id,
        status,
        labels,
        bot_enabled,
        unread_count,
        last_message_preview,
        last_message_at,
        created_at,
        contact:w_contacts(id, name, custom_name, phone, wa_id, tags)
      `,
      )
      .eq('organization_id', auth.organizationId)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .limit(limit + 1);

    if (waAccountFilter) {
      query = query.eq('wa_account_id', waAccountFilter);
    } else if (auth.allowedWaAccountIds && auth.allowedWaAccountIds.length > 0) {
      query = query.in('wa_account_id', auth.allowedWaAccountIds);
    }

    if (statusFilter) {
      query = query.eq('status', statusFilter);
    }

    if (updatedAfterIso) {
      query = query.gte('last_message_at', updatedAfterIso);
    }

    if (cursor) {
      query = query.or(
        `last_message_at.lt.${cursor.lastMessageAt},and(last_message_at.eq.${cursor.lastMessageAt},id.lt.${cursor.id})`,
      );
    }

    const { data, error } = await query;
    if (error) throw error;

    const rows = data || [];
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? encodeCursor(items[items.length - 1]) : null;

    return sendPublicApiSuccess(res, items, 200, {
      count: items.length,
      has_more: hasMore,
      next_cursor: nextCursor,
    });
  } catch (err: any) {
    console.error('[PublicAPI v1] listPublicConversations error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'CONVERSATIONS_FETCH_FAILED',
      message: 'Failed to list conversations.',
      retryable: true,
    });
  }
}

/**
 * GET /api/v1/conversations/:id/messages (requires messages:read)
 */
export async function getPublicConversationMessages(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const conversationId = String(req.params.id || '').trim();
  const limit = parseLimit(req.query.limit, 50);
  const before = typeof req.query.before === 'string' ? req.query.before.trim() : null;

  if (!isUuid(conversationId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_CONVERSATION_ID',
      message: 'Conversation ID must be a valid UUID.',
    });
  }

  if (before && Number.isNaN(Date.parse(before))) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_BEFORE_TIMESTAMP',
      message: 'Query param "before" must be a valid ISO timestamp.',
    });
  }

  try {
    const { data: conv, error: convErr } = await supabase
      .from('w_conversations')
      .select('id, wa_account_id')
      .eq('id', conversationId)
      .eq('organization_id', auth.organizationId)
      .maybeSingle();

    if (convErr) throw convErr;
    if (!conv) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'CONVERSATION_NOT_FOUND',
        message: 'Conversation not found.',
      });
    }

    if (!isAccountAllowedForApiKey(auth, conv.wa_account_id)) {
      return sendPublicApiError(res, {
        status: 403,
        code: 'ACCOUNT_SCOPE_FORBIDDEN',
        message: 'This API key is not authorized to read messages for this WhatsApp account.',
      });
    }

    let query = supabase
      .from('w_messages')
      .select(
        'id, conversation_id, contact_id, wa_message_id, direction, type, text_body, media_url, media_mime, status, sender_type, is_bot_reply, reactions, created_at',
      )
      .eq('organization_id', auth.organizationId)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(limit + 1);

    if (before) {
      query = query.lt('created_at', new Date(before).toISOString());
    }

    const { data, error } = await query;
    if (error) throw error;

    const rows = data || [];
    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const chronological = [...sliced].reverse();
    const oldestTimestamp = chronological[0]?.created_at || null;

    return sendPublicApiSuccess(res, chronological, 200, {
      count: chronological.length,
      has_more: hasMore,
      next_before: hasMore ? oldestTimestamp : null,
    });
  } catch (err: any) {
    console.error('[PublicAPI v1] getPublicConversationMessages error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'MESSAGES_FETCH_FAILED',
      message: 'Failed to retrieve conversation messages.',
      retryable: true,
    });
  }
}

/**
 * PATCH /api/v1/conversations/:id (requires conversations:write)
 */
export async function patchPublicConversation(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const conversationId = String(req.params.id || '').trim();
  if (!isUuid(conversationId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_CONVERSATION_ID',
      message: 'Conversation ID must be a valid UUID.',
    });
  }

  const body = req.body || {};
  const updates: Record<string, any> = {};

  if (body.status !== undefined) {
    const st = String(body.status).trim().toLowerCase();
    if (!ALLOWED_CONV_STATUSES.has(st)) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'INVALID_STATUS',
        message: 'status must be one of: open, closed, pending.',
      });
    }
    updates.status = st;
  }

  if (body.labels !== undefined) {
    if (!Array.isArray(body.labels)) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'INVALID_LABELS',
        message: 'labels must be an array of strings.',
      });
    }
    updates.labels = normalizeTags(body.labels);
  }

  if (body.bot_enabled !== undefined) {
    if (typeof body.bot_enabled !== 'boolean') {
      return sendPublicApiError(res, {
        status: 400,
        code: 'INVALID_BOT_ENABLED',
        message: 'bot_enabled must be a boolean.',
      });
    }
    updates.bot_enabled = body.bot_enabled;
  }

  if (Object.keys(updates).length === 0) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'EMPTY_UPDATE',
      message: 'Provide at least one updatable field: status, labels, or bot_enabled.',
    });
  }

  try {
    const { data: existing, error: fetchErr } = await supabase
      .from('w_conversations')
      .select('id, wa_account_id')
      .eq('id', conversationId)
      .eq('organization_id', auth.organizationId)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!existing) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'CONVERSATION_NOT_FOUND',
        message: 'Conversation not found.',
      });
    }

    if (!isAccountAllowedForApiKey(auth, existing.wa_account_id)) {
      return sendPublicApiError(res, {
        status: 403,
        code: 'ACCOUNT_SCOPE_FORBIDDEN',
        message: 'This API key is not authorized to update conversations on this WhatsApp account.',
      });
    }

    const { data: updated, error: updErr } = await supabase
      .from('w_conversations')
      .update(updates)
      .eq('id', conversationId)
      .eq('organization_id', auth.organizationId)
      .select('id, wa_account_id, contact_id, status, labels, bot_enabled, last_message_at')
      .single();

    if (updErr) throw updErr;
    dispatchClientWebhookEvent(
      auth.organizationId,
      'conversation.updated',
      {
        conversation_id: updated.id,
        wa_account_id: updated.wa_account_id,
        contact_id: updated.contact_id,
        status: updated.status,
        labels: updated.labels || [],
        bot_enabled: updated.bot_enabled,
        updated_fields: Object.keys(updates),
      },
      { waAccountId: updated.wa_account_id || null },
    );
    return sendPublicApiSuccess(res, updated);
  } catch (err: any) {
    console.error('[PublicAPI v1] patchPublicConversation error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'CONVERSATION_UPDATE_FAILED',
      message: 'Failed to update conversation.',
      retryable: true,
    });
  }
}

/**
 * GET /api/v1/contacts (requires contacts:read)
 */
export async function listPublicContacts(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const limit = parseLimit(req.query.limit, 50);
  const offset = Math.max(0, Number.parseInt(String(req.query.offset || 0), 10) || 0);
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';
  const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().slice(0, 50) : '';
  const updatedAfterRaw = typeof req.query.updated_after === 'string' ? req.query.updated_after.trim() : null;
  let updatedAfterIso: string | null = null;

  if (updatedAfterRaw) {
    const parsedTs = Date.parse(updatedAfterRaw);
    if (Number.isNaN(parsedTs)) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'INVALID_UPDATED_AFTER',
        message: 'Query param "updated_after" must be a valid ISO-8601 timestamp.',
      });
    }
    updatedAfterIso = new Date(parsedTs).toISOString();
  }

  try {
    let query = supabase
      .from('w_contacts')
      .select('id, name, custom_name, phone, wa_id, wa_account_id, tags, custom_fields, created_at, last_active')
      .eq('organization_id', auth.organizationId)
      .or('contact_type.eq.individual,contact_type.is.null')
      .order('created_at', { ascending: false })
      .range(offset, offset + limit);

    if (auth.allowedWaAccountIds && auth.allowedWaAccountIds.length > 0) {
      query = query.in('wa_account_id', auth.allowedWaAccountIds);
    }

    if (tag) {
      query = query.contains('tags', [tag]);
    }

    if (updatedAfterIso) {
      query = query.or(`last_active.gte.${updatedAfterIso},created_at.gte.${updatedAfterIso}`);
    }

    if (search) {
      const safeSearch = search.replace(/[%_,()]/g, '');
      if (safeSearch) {
        query = query.or(`name.ilike.%${safeSearch}%,custom_name.ilike.%${safeSearch}%,phone.ilike.%${safeSearch}%`);
      }
    }

    const { data, error } = await query;
    if (error) throw error;

    const rows = data || [];
    const hasMore = rows.length > limit;
    const items = (hasMore ? rows.slice(0, limit) : rows).map((c: any) => ({
      ...c,
      phone: String(c.phone || '').trim() || derivePhoneForStorage(c.wa_id) || null,
    }));

    return sendPublicApiSuccess(res, items, 200, {
      count: items.length,
      offset,
      has_more: hasMore,
    });
  } catch (err: any) {
    console.error('[PublicAPI v1] listPublicContacts error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'CONTACTS_FETCH_FAILED',
      message: 'Failed to list contacts.',
      retryable: true,
    });
  }
}

/**
 * POST /api/v1/contacts (requires contacts:write)
 * Creates or upserts a contact by normalized phone number.
 */
export async function postPublicContact(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const body = req.body || {};
  const phoneDigits = normalizeWaIdToPhone(body.phone);

  if (!phoneDigits || phoneDigits.length < 8 || phoneDigits.length > 15) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_PHONE',
      message: 'Valid phone number is required (8-15 digits).',
    });
  }

  let waAccountId: string | null = null;
  if (body.wa_account_id) {
    const resolved = await resolvePublicTargetAccount(req, body.wa_account_id);
    if (!resolved.ok) {
      return sendPublicApiError(res, {
        status: resolved.status,
        code: resolved.code,
        message: resolved.message,
      });
    }
    waAccountId = resolved.account.id;
  }

  const waKey = normalizeIndianPhoneKey(phoneDigits) || phoneDigits;
  const tags = normalizeTags(body.tags);
  const customFields = normalizeCustomFields(body.custom_fields);
  const cleanName = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : waKey;
  const cleanCustomName =
    typeof body.custom_name === 'string' && body.custom_name.trim()
      ? body.custom_name.trim().slice(0, 120)
      : null;

  try {
    const { data: existing, error: findErr } = await supabase
      .from('w_contacts')
      .select('id, tags, custom_fields')
      .eq('organization_id', auth.organizationId)
      .eq('wa_key', waKey)
      .maybeSingle();

    if (findErr) throw findErr;

    if (existing) {
      const mergedTags = Array.from(new Set([...(existing.tags || []), ...tags]));
      const mergedCustom = { ...(existing.custom_fields || {}), ...customFields };
      const { data: updated, error: updErr } = await supabase
        .from('w_contacts')
        .update({
          ...(body.name !== undefined ? { name: cleanName } : {}),
          ...(body.custom_name !== undefined ? { custom_name: cleanCustomName } : {}),
          tags: mergedTags,
          custom_fields: mergedCustom,
        })
        .eq('id', existing.id)
        .eq('organization_id', auth.organizationId)
        .select('id, name, custom_name, phone, wa_id, wa_account_id, tags, custom_fields, created_at')
        .single();

      if (updErr) throw updErr;
      dispatchClientWebhookEvent(
        auth.organizationId,
        'contact.updated',
        { action: 'updated', contact: updated },
        { waAccountId: updated.wa_account_id || null },
      );
      return sendPublicApiSuccess(res, updated, 200, { created: false });
    }

    const { data: created, error: insErr } = await supabase
      .from('w_contacts')
      .insert({
        organization_id: auth.organizationId,
        wa_account_id: waAccountId,
        name: cleanName,
        custom_name: cleanCustomName,
        phone: waKey,
        wa_id: waKey,
        wa_key: waKey,
        tags,
        custom_fields: customFields,
        contact_type: 'individual',
        saved_at: new Date().toISOString(),
        save_source: 'public_api_v1',
      })
      .select('id, name, custom_name, phone, wa_id, wa_account_id, tags, custom_fields, created_at')
      .single();

    if (insErr) throw insErr;
    dispatchClientWebhookEvent(
      auth.organizationId,
      'contact.updated',
      { action: 'created', contact: created },
      { waAccountId: created.wa_account_id || null },
    );
    return sendPublicApiSuccess(res, created, 201, { created: true });
  } catch (err: any) {
    console.error('[PublicAPI v1] postPublicContact error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'CONTACT_UPSERT_FAILED',
      message: 'Failed to create or update contact.',
      retryable: true,
    });
  }
}

/**
 * PATCH /api/v1/contacts/:id (requires contacts:write)
 */
export async function patchPublicContact(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const contactId = String(req.params.id || '').trim();
  if (!isUuid(contactId)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_CONTACT_ID',
      message: 'Contact ID must be a valid UUID.',
    });
  }

  const body = req.body || {};
  const updates: Record<string, any> = {};
  if (typeof body.name === 'string' && body.name.trim()) updates.name = body.name.trim().slice(0, 120);
  if (body.custom_name !== undefined) {
    updates.custom_name = typeof body.custom_name === 'string' && body.custom_name.trim()
      ? body.custom_name.trim().slice(0, 120)
      : null;
  }
  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags)) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'INVALID_TAGS',
        message: 'tags must be an array of strings.',
      });
    }
    updates.tags = normalizeTags(body.tags);
  }
  if (body.custom_fields !== undefined) {
    if (!body.custom_fields || typeof body.custom_fields !== 'object' || Array.isArray(body.custom_fields)) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'INVALID_CUSTOM_FIELDS',
        message: 'custom_fields must be a JSON object.',
      });
    }
    updates.custom_fields = normalizeCustomFields(body.custom_fields);
  }

  if (Object.keys(updates).length === 0) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'EMPTY_UPDATE',
      message: 'Provide at least one field to update: name, custom_name, tags, or custom_fields.',
    });
  }

  try {
    const { data, error } = await supabase
      .from('w_contacts')
      .update(updates)
      .eq('id', contactId)
      .eq('organization_id', auth.organizationId)
      .select('id, name, custom_name, phone, wa_id, wa_account_id, tags, custom_fields, created_at')
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'CONTACT_NOT_FOUND',
        message: 'Contact not found.',
      });
    }
    dispatchClientWebhookEvent(
      auth.organizationId,
      'contact.updated',
      { action: 'updated', contact: data },
      { waAccountId: data.wa_account_id || null },
    );
    return sendPublicApiSuccess(res, data);
  } catch (err: any) {
    console.error('[PublicAPI v1] patchPublicContact error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'CONTACT_UPDATE_FAILED',
      message: 'Failed to update contact.',
      retryable: true,
    });
  }
}
