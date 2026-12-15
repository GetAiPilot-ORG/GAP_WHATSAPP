import { Router } from 'express';
import {
  publicApiRequestContext,
  publicApiAuthMiddleware,
  publicApiRateLimit,
  publicApiIdempotency,
  requireApiScope,
  sendPublicApiError,
} from '../middlewares/publicApi.middleware.js';
import {
  getPublicApiMe,
  postPublicApiPing,
  listPublicAccounts,
  getPublicAccountHealth,
  postPublicStartQrSession,
  getPublicQrSessionStatus,
  postPublicDisconnectAccount,
} from '../controllers/publicV1.controller.js';
import {
  postPublicSendMessage,
  getPublicMessageById,
  listPublicConversations,
  getPublicConversationMessages,
  patchPublicConversation,
  listPublicContacts,
  postPublicContact,
  patchPublicContact,
} from '../controllers/publicV1Resources.controller.js';
import {
  listPublicTemplates,
  postPublicSendTemplateMessage,
  postPublicUploadMedia,
  publicApiMediaUpload,
} from '../controllers/publicV1MediaAndTemplates.controller.js';
import {
  getAvailableWebhookEvents,
  listWebhooksHandler,
  createWebhookHandler,
  updateWebhookHandler,
  rotateWebhookSecretHandler,
  testWebhookHandler,
  deleteWebhookHandler,
  listWebhookDeliveriesHandler,
  replayWebhookDeliveryHandler,
} from '../controllers/clientWebhooks.controller.js';

const router = Router();

// Mounted at /api/v1 — isolated public client API gateway
router.use(publicApiRequestContext);
router.use(publicApiAuthMiddleware);
router.use(publicApiRateLimit);
router.use(publicApiIdempotency);

// Identity & smoke-test endpoints (any valid API key)
router.get('/me', getPublicApiMe);
router.post('/ping', postPublicApiPing);

// Accounts, Connection Health & White-Label QR Connect (accounts:read / accounts:manage)
router.get('/accounts', requireApiScope('accounts:read'), listPublicAccounts);
router.post('/accounts/qr/start', requireApiScope('accounts:manage'), postPublicStartQrSession);
router.get('/accounts/qr/:sessionId/status', requireApiScope('accounts:manage'), getPublicQrSessionStatus);
router.get('/accounts/:id/health', requireApiScope('accounts:read'), getPublicAccountHealth);
router.post('/accounts/:id/disconnect', requireApiScope('accounts:manage'), postPublicDisconnectAccount);

// Messages (messages:send / messages:read / templates:send)
router.post('/messages', requireApiScope('messages:send'), postPublicSendMessage);
router.post('/messages/template', requireApiScope('templates:send'), postPublicSendTemplateMessage);
router.get('/messages/:id', requireApiScope('messages:read'), getPublicMessageById);

// Templates (templates:read)
router.get('/templates', requireApiScope('templates:read'), listPublicTemplates);

// Direct Media Upload (messages:send) — returns hosted HTTPS media_url
router.post(
  '/media',
  requireApiScope('messages:send'),
  (req, res, next) => {
    publicApiMediaUpload.single('file')(req, res, (err: any) => {
      if (!err) return next();
      if (err?.code === 'LIMIT_FILE_SIZE') {
        return sendPublicApiError(res, {
          status: 413,
          code: 'FILE_TOO_LARGE',
          message: 'Uploaded file exceeds the 16 MB WhatsApp media size limit.',
        });
      }
      return sendPublicApiError(res, {
        status: 400,
        code: 'INVALID_MULTIPART_UPLOAD',
        message: err?.message || 'Failed to parse multipart file upload.',
      });
    });
  },
  postPublicUploadMedia,
);

// Conversations (conversations:read / conversations:write / messages:read)
router.get('/conversations', requireApiScope('conversations:read'), listPublicConversations);
router.get('/conversations/:id/messages', requireApiScope('messages:read'), getPublicConversationMessages);
router.patch('/conversations/:id', requireApiScope('conversations:write'), patchPublicConversation);

// Contacts (contacts:read / contacts:write)
router.get('/contacts', requireApiScope('contacts:read'), listPublicContacts);
router.post('/contacts', requireApiScope('contacts:write'), postPublicContact);
router.patch('/contacts/:id', requireApiScope('contacts:write'), patchPublicContact);

// Outbound Client Webhooks (webhooks:read / webhooks:manage)
router.get('/webhooks/events', requireApiScope('webhooks:read'), getAvailableWebhookEvents);
router.get('/webhooks', requireApiScope('webhooks:read'), listWebhooksHandler);
router.post('/webhooks', requireApiScope('webhooks:manage'), createWebhookHandler);
router.patch('/webhooks/:id', requireApiScope('webhooks:manage'), updateWebhookHandler);
router.post('/webhooks/:id/rotate-secret', requireApiScope('webhooks:manage'), rotateWebhookSecretHandler);
router.post('/webhooks/:id/test', requireApiScope('webhooks:manage'), testWebhookHandler);
router.delete('/webhooks/:id', requireApiScope('webhooks:manage'), deleteWebhookHandler);
router.get('/webhooks/:id/deliveries', requireApiScope('webhooks:read'), listWebhookDeliveriesHandler);
router.post('/webhooks/deliveries/:deliveryId/replay', requireApiScope('webhooks:manage'), replayWebhookDeliveryHandler);

// Catch unknown /api/v1 routes with standardized JSON 404 envelope
router.use((req, res) => {
  const cleanPath = String(req.originalUrl || req.path || '').split('?')[0];
  const hasDuplicateBase = /\/api\/v1\/.*\/api\/v1(\/|$)/i.test(cleanPath);
  return sendPublicApiError(res, {
    status: 404,
    code: 'ROUTE_NOT_FOUND',
    message: hasDuplicateBase
      ? `Endpoint ${req.method} ${cleanPath} does not exist. Check your Base URL — it looks like /api/v1 was included twice (use https://whatsapp.getaipilot.in/api/v1 or https://whatsapp.getaipilot.in without /me).`
      : `The requested endpoint (${req.method} ${cleanPath}) does not exist.`,
  });
});

export default router;
