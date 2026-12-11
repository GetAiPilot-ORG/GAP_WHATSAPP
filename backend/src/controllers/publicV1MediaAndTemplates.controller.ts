import { Response } from 'express';
import multer from 'multer';
import { supabase } from '../config/supabase.js';
import { decryptToken } from '../utils/crypto.js';
import { isUuid, normalizeWaIdToPhone } from '../utils/format.js';
import { io } from '../socket.js';
import { upsertContact } from '../services/contacts.service.js';
import {
  normalizeWhatsappBillingCategory,
  recordWhatsappMessageUsage,
  storeMessage,
  upsertConversation,
} from '../services/messages.service.js';
import { uploadMediaToStorage } from '../services/broadcast.service.js';
import { assertWhatsAppSendingAllowed, WhatsAppOffboardedError } from '../services/whatsappOffboarding.service.js';
import { assertSafeExternalUrl } from '../services/clientWebhooks.service.js';
import {
  PublicApiRequest,
  isAccountAllowedForApiKey,
  sendPublicApiError,
  sendPublicApiSuccess,
} from '../middlewares/publicApi.middleware.js';

const GRAPH_API_VERSION = process.env.META_GRAPH_VERSION || 'v21.0';
const MAX_MEDIA_BYTES = 16 * 1024 * 1024; // 16 MB WhatsApp ceiling

export const ALLOWED_PUBLIC_MEDIA_MIMES: Record<string, 'image' | 'video' | 'audio' | 'document'> = {
  'image/jpeg': 'image',
  'image/jpg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'video/mp4': 'video',
  'video/3gpp': 'video',
  'audio/mpeg': 'audio',
  'audio/mp3': 'audio',
  'audio/ogg': 'audio',
  'audio/mp4': 'audio',
  'audio/aac': 'audio',
  'audio/amr': 'audio',
  'audio/webm': 'audio',
  'application/pdf': 'document',
  'application/msword': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'application/vnd.ms-excel': 'document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'document',
  'application/vnd.ms-powerpoint': 'document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'document',
  'text/plain': 'document',
  'text/csv': 'document',
};

export function classifyPublicMediaMime(mimeType: string | null | undefined): 'image' | 'video' | 'audio' | 'document' | null {
  const clean = String(mimeType || '').split(';')[0].trim().toLowerCase();
  return ALLOWED_PUBLIC_MEDIA_MIMES[clean] || null;
}

export const publicApiMediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_MEDIA_BYTES,
    files: 1,
  },
});

export interface PublicTemplateInput {
  name: string;
  language?: string;
  body_parameters?: Array<string | number>;
  header_media_url?: string;
  header_media_type?: 'image' | 'video' | 'document';
  header_document_filename?: string;
  components?: any[];
}

/**
 * Pure builder for Meta Cloud API template message payload.
 * Supports either raw Meta `components` or convenient `body_parameters` + `header_media_url` shorthand.
 */
export function buildMetaTemplatePayload(params: {
  to: string;
  template: PublicTemplateInput;
  fallbackLanguage?: string;
}) {
  const name = String(params.template?.name || '').trim();
  const languageCode = String(params.template?.language || params.fallbackLanguage || 'en_US').trim();

  let components: any[] = [];
  if (Array.isArray(params.template?.components) && params.template.components.length > 0) {
    components = params.template.components;
  } else {
    if (params.template?.header_media_url) {
      const headerType = params.template.header_media_type || 'image';
      const mediaObj: Record<string, any> = { link: String(params.template.header_media_url).trim() };
      if (headerType === 'document' && params.template.header_document_filename) {
        mediaObj.filename = String(params.template.header_document_filename).trim().slice(0, 120);
      }
      components.push({
        type: 'header',
        parameters: [{ type: headerType, [headerType]: mediaObj }],
      });
    }

    if (Array.isArray(params.template?.body_parameters) && params.template.body_parameters.length > 0) {
      components.push({
        type: 'body',
        parameters: params.template.body_parameters.map((val) => ({
          type: 'text',
          text: String(val ?? ''),
        })),
      });
    }
  }

  return {
    messaging_product: 'whatsapp',
    to: params.to,
    type: 'template',
    template: {
      name,
      language: { code: languageCode },
      ...(components.length > 0 ? { components } : {}),
    },
  };
}

/**
 * GET /api/v1/templates (requires templates:read)
 */
export async function listPublicTemplates(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const rawLimit = Number.parseInt(String(req.query.limit || 50), 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : null;
  const categoryFilter = typeof req.query.category === 'string' ? req.query.category.trim().toUpperCase() : null;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';

  try {
    let query = supabase
      .from('w_templates')
      .select('id, name, language, category, status, components, created_at')
      .eq('organization_id', auth.organizationId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (statusFilter) {
      query = query.eq('status', statusFilter);
    }
    if (categoryFilter) {
      query = query.eq('category', categoryFilter);
    }
    if (search) {
      const safeSearch = search.replace(/[%_,()]/g, '');
      if (safeSearch) {
        query = query.ilike('name', `%${safeSearch}%`);
      }
    }

    const { data, error } = await query;
    if (error) throw error;

    const rows = data || [];
    return sendPublicApiSuccess(res, rows, 200, { count: rows.length });
  } catch (err: any) {
    console.error('[PublicAPI v1] listPublicTemplates error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'TEMPLATES_FETCH_FAILED',
      message: 'Failed to retrieve WhatsApp templates.',
      retryable: true,
    });
  }
}

/**
 * POST /api/v1/messages/template (requires templates:send)
 */
export async function postPublicSendTemplateMessage(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const body = req.body || {};
  const phoneDigits = normalizeWaIdToPhone(body.to);

  if (!phoneDigits || phoneDigits.length < 8 || phoneDigits.length > 15) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_RECIPIENT',
      message: 'Recipient "to" must be a valid WhatsApp phone number (8-15 digits).',
    });
  }

  const templateInput: PublicTemplateInput | null =
    body.template && typeof body.template === 'object' ? body.template : null;
  const templateName = String(templateInput?.name || '').trim();
  if (!templateName || !/^[a-z0-9_]+$/i.test(templateName)) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'INVALID_TEMPLATE_NAME',
      message: 'Field "template.name" is required and may only contain letters, digits, and underscores.',
    });
  }

  if (templateInput?.header_media_url) {
    try {
      await assertSafeExternalUrl(templateInput.header_media_url);
    } catch (urlErr: any) {
      return sendPublicApiError(res, {
        status: urlErr?.statusCode || 400,
        code: urlErr?.code || 'INVALID_MEDIA_URL',
        message: urlErr?.message || 'template.header_media_url must be a valid public HTTPS URL.',
      });
    }
  }

  try {
    // 1. Resolve target Meta Cloud WhatsApp account
    let account: any = null;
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
          message: 'This API key is not authorized to use the requested wa_account_id.',
        });
      }
      const { data, error } = await supabase
        .from('w_wa_accounts')
        .select('id, phone_number_id, display_phone_number, access_token_encrypted, status')
        .eq('id', cleanId)
        .eq('organization_id', auth.organizationId)
        .maybeSingle();
      if (error) throw error;
      account = data;
    } else {
      let q = supabase
        .from('w_wa_accounts')
        .select('id, phone_number_id, display_phone_number, access_token_encrypted, status')
        .eq('organization_id', auth.organizationId)
        .not('access_token_encrypted', 'is', null)
        .order('created_at', { ascending: false });

      if (auth.allowedWaAccountIds && auth.allowedWaAccountIds.length > 0) {
        q = q.in('id', auth.allowedWaAccountIds);
      }

      const { data, error } = await q;
      if (error) throw error;
      const cloudAccounts = data || [];
      if (cloudAccounts.length === 0) {
        return sendPublicApiError(res, {
          status: 400,
          code: 'META_CLOUD_REQUIRED',
          message: 'No Meta Cloud API WhatsApp account is connected for this key. Templates require Meta Cloud API.',
        });
      }
      if (cloudAccounts.length > 1) {
        return sendPublicApiError(res, {
          status: 400,
          code: 'AMBIGUOUS_WA_ACCOUNT',
          message: 'Multiple Meta Cloud accounts exist. Specify wa_account_id in the request body.',
          details: { available_account_ids: cloudAccounts.map((a: any) => a.id) },
        });
      }
      account = cloudAccounts[0];
    }

    if (!account) {
      return sendPublicApiError(res, {
        status: 404,
        code: 'ACCOUNT_NOT_FOUND',
        message: 'WhatsApp account not found.',
      });
    }

    if (!account.access_token_encrypted || !account.phone_number_id) {
      return sendPublicApiError(res, {
        status: 400,
        code: 'META_CLOUD_REQUIRED',
        message: 'Selected WhatsApp account does not have Meta Cloud API credentials. Templates require Meta Cloud API.',
      });
    }

    await assertWhatsAppSendingAllowed(account.phone_number_id);

    // 2. Look up template metadata in w_templates (for default language & billing category)
    const { data: tmplRow } = await supabase
      .from('w_templates')
      .select('language, category, status')
      .eq('organization_id', auth.organizationId)
      .eq('name', templateName)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const metaPayload = buildMetaTemplatePayload({
      to: phoneDigits,
      template: templateInput!,
      fallbackLanguage: tmplRow?.language || 'en_US',
    });

    const token = decryptToken(account.access_token_encrypted);
    const metaResp = await fetch(
      `https://graph.facebook.com/${GRAPH_API_VERSION}/${account.phone_number_id}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(metaPayload),
      },
    );

    const metaJson: any = await metaResp.json().catch(() => ({}));
    if (!metaResp.ok) {
      const metaErrMsg = metaJson?.error?.message || `Meta Graph API returned HTTP ${metaResp.status}`;
      return sendPublicApiError(res, {
        status: metaResp.status >= 500 ? 502 : 400,
        code: 'META_TEMPLATE_SEND_FAILED',
        message: metaErrMsg,
        retryable: metaResp.status >= 500,
        details: metaJson?.error ? { meta_code: metaJson.error.code, meta_subcode: metaJson.error.error_subcode } : undefined,
      });
    }

    const waMessageId = metaJson?.messages?.[0]?.id || null;

    // 3. Persist contact, conversation, message (auto-emits message.sent webhook), billing, and Socket.io
    const contact = await upsertContact(auth.organizationId, account.id, phoneDigits, body.contact_name || null, {
      skipProfilePhoto: true,
    });
    const preview = `[Template: ${templateName}]`;
    const conversation = await upsertConversation(auth.organizationId, account.id, contact.id, {
      direction: 'outbound',
      preview,
    });

    const stored = await storeMessage({
      organization_id: auth.organizationId,
      contact_id: contact.id,
      conversation_id: conversation.id,
      wa_message_id: waMessageId,
      direction: 'outbound',
      type: 'template',
      content: {
        text: preview,
        template: metaPayload.template,
        transport: 'meta',
      },
      status: 'sent',
      sender_type: 'system',
      automation_source: 'manual',
      metadata: {
        source: 'public_api_v1',
        api_key_id: auth.apiKeyId,
        request_id: req.requestId || null,
        wa_account_id: account.id,
        template_name: templateName,
      },
    });

    const billingCategory = normalizeWhatsappBillingCategory(
      body.template?.category || tmplRow?.category || 'marketing',
    );
    void recordWhatsappMessageUsage({
      organization_id: auth.organizationId,
      wa_account_id: account.id,
      conversation_id: conversation.id,
      contact_id: contact.id,
      message_id: stored?.id || null,
      wa_message_id: waMessageId,
      category: billingCategory,
      template_name: templateName,
      source: 'manual',
    });

    io.to(`org:${auth.organizationId}`).emit('new_message', {
      organization_id: auth.organizationId,
      wa_account_id: account.id,
      phone_number_id: account.phone_number_id,
      from: account.display_phone_number || account.phone_number_id,
      phone: phoneDigits,
      text: preview,
      sender: 'system',
      conversation_id: conversation.id,
      contact_id: contact.id,
      message_id: stored?.id || null,
      id: stored?.id || null,
      wa_message_id: waMessageId,
      created_at: stored?.created_at || new Date().toISOString(),
      type: 'template',
    });

    return sendPublicApiSuccess(
      res,
      {
        message_id: stored?.id || null,
        wa_message_id: waMessageId,
        conversation_id: conversation.id,
        contact_id: contact.id,
        wa_account_id: account.id,
        to: phoneDigits,
        template_name: templateName,
        language: metaPayload.template.language.code,
        category: billingCategory,
        status: 'sent',
        transport: 'meta',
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
    console.error('[PublicAPI v1] postPublicSendTemplateMessage error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 502,
      code: 'TEMPLATE_SEND_FAILED',
      message: err?.message || 'Failed to send template message.',
      retryable: true,
    });
  }
}

/**
 * POST /api/v1/media (requires messages:send)
 * Accepts multipart/form-data field "file", validates safe MIME type & 16MB cap,
 * uploads to Supabase Storage, and returns a hosted public HTTPS media_url.
 */
export async function postPublicUploadMedia(req: PublicApiRequest, res: Response) {
  const auth = req.publicAuth!;
  const file = (req as any).file as Express.Multer.File | undefined;

  if (!file || !file.buffer || file.buffer.length === 0) {
    return sendPublicApiError(res, {
      status: 400,
      code: 'MISSING_FILE',
      message: 'Upload a file in multipart/form-data under the "file" field.',
    });
  }

  const mediaType = classifyPublicMediaMime(file.mimetype);
  if (!mediaType) {
    return sendPublicApiError(res, {
      status: 415,
      code: 'UNSUPPORTED_MEDIA_MIME',
      message: `MIME type "${file.mimetype}" is not allowed for WhatsApp media uploads.`,
      details: { allowed_mime_types: Object.keys(ALLOWED_PUBLIC_MEDIA_MIMES) },
    });
  }

  try {
    const uploaded = await uploadMediaToStorage({
      organization_id: auth.organizationId,
      conversation_id: 'api-media',
      fileName: file.originalname || `upload.${mediaType}`,
      mimeType: file.mimetype,
      buffer: file.buffer,
    });

    return sendPublicApiSuccess(
      res,
      {
        media_url: uploaded.publicUrl,
        storage_path: uploaded.path,
        media_type: mediaType,
        mime_type: file.mimetype,
        file_name: file.originalname || 'attachment',
        size_bytes: file.size,
      },
      201,
    );
  } catch (err: any) {
    console.error('[PublicAPI v1] postPublicUploadMedia error:', err?.message || err);
    return sendPublicApiError(res, {
      status: 500,
      code: 'MEDIA_UPLOAD_FAILED',
      message: 'Failed to store uploaded media file.',
      retryable: true,
    });
  }
}
