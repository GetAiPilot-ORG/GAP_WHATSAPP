import { Router } from 'express';
import { authMiddleware } from '../middlewares/auth.middleware.js';
import { requireDeveloperApiPlan } from '../middlewares/publicApi.middleware.js';
import {
  getDeveloperEntitlement,
  getAvailableApiScopes,
  listApiKeys,
  createApiKey,
  rotateApiKey,
  revokeApiKey,
  listApiRequestLogs,
} from '../controllers/apiKeys.controller.js';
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

// Mounted at /api/developer (Dashboard owner/admin API key & webhook management)
// Entitlement check is accessible to any owner/admin so the UI can show upgrade status cleanly
router.get('/entitlement', authMiddleware, getDeveloperEntitlement);

// All Developer API management routes require an active WP Pro or GAP Enterprise plan
router.use(authMiddleware, requireDeveloperApiPlan);

router.get('/api-keys/scopes', getAvailableApiScopes);
router.get('/api-keys', listApiKeys);
router.post('/api-keys', createApiKey);
router.post('/api-keys/:id/rotate', rotateApiKey);
router.delete('/api-keys/:id', revokeApiKey);
router.get('/api-logs', listApiRequestLogs);

router.get('/webhooks/events', getAvailableWebhookEvents);
router.get('/webhooks', listWebhooksHandler);
router.post('/webhooks', createWebhookHandler);
router.patch('/webhooks/:id', updateWebhookHandler);
router.post('/webhooks/:id/rotate-secret', rotateWebhookSecretHandler);
router.post('/webhooks/:id/test', testWebhookHandler);
router.delete('/webhooks/:id', deleteWebhookHandler);
router.get('/webhooks/:id/deliveries', listWebhookDeliveriesHandler);
router.post('/webhooks/deliveries/:deliveryId/replay', replayWebhookDeliveryHandler);

export default router;
