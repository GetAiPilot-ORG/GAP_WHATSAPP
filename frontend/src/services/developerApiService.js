import { API_BASE } from '../config/api';

function extractErrorMessage(payload, fallback) {
  if (!payload) return fallback;
  if (typeof payload.error === 'string') return payload.error;
  if (payload.error && typeof payload.error.message === 'string') return payload.error.message;
  if (typeof payload.message === 'string') return payload.message;
  return fallback;
}

async function requestJson(apiCall, path, options = {}) {
  const res = await apiCall(`${API_BASE}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });

  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(extractErrorMessage(payload, `Request failed (${res.status})`));
  }
  return payload;
}

export function createDeveloperApiClient(apiCall) {
  return {
    // Plan entitlement
    getEntitlement: async () => {
      return requestJson(apiCall, '/developer/entitlement');
    },

    // API Keys
    getScopes: async () => {
      const res = await requestJson(apiCall, '/developer/api-keys/scopes');
      return Array.isArray(res?.scopes) ? res.scopes : [];
    },
    listApiKeys: async () => {
      const res = await requestJson(apiCall, '/developer/api-keys');
      return Array.isArray(res?.items) ? res.items : [];
    },
    createApiKey: async (body) => {
      return requestJson(apiCall, '/developer/api-keys', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    rotateApiKey: async (keyId, graceHours = 24) => {
      return requestJson(apiCall, `/developer/api-keys/${keyId}/rotate`, {
        method: 'POST',
        body: JSON.stringify({ grace_hours: graceHours }),
      });
    },
    revokeApiKey: async (keyId) => {
      return requestJson(apiCall, `/developer/api-keys/${keyId}`, {
        method: 'DELETE',
      });
    },
    listApiLogs: async (limit = 100) => {
      const res = await requestJson(apiCall, `/developer/api-logs?limit=${limit}`);
      return Array.isArray(res?.items) ? res.items : [];
    },

    // Client Webhooks
    getWebhookEvents: async () => {
      const res = await requestJson(apiCall, '/developer/webhooks/events');
      return Array.isArray(res?.data?.events) ? res.data.events : [];
    },
    listWebhooks: async () => {
      const res = await requestJson(apiCall, '/developer/webhooks');
      return Array.isArray(res?.data) ? res.data : [];
    },
    createWebhook: async (body) => {
      const res = await requestJson(apiCall, '/developer/webhooks', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return res?.data;
    },
    updateWebhook: async (webhookId, body) => {
      const res = await requestJson(apiCall, `/developer/webhooks/${webhookId}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      return res?.data;
    },
    rotateWebhookSecret: async (webhookId) => {
      const res = await requestJson(apiCall, `/developer/webhooks/${webhookId}/rotate-secret`, {
        method: 'POST',
      });
      return res?.data;
    },
    testWebhook: async (webhookId) => {
      const res = await requestJson(apiCall, `/developer/webhooks/${webhookId}/test`, {
        method: 'POST',
      });
      return res?.data;
    },
    deleteWebhook: async (webhookId) => {
      const res = await requestJson(apiCall, `/developer/webhooks/${webhookId}`, {
        method: 'DELETE',
      });
      return res?.data;
    },
    listWebhookDeliveries: async (webhookId, limit = 50) => {
      const res = await requestJson(apiCall, `/developer/webhooks/${webhookId}/deliveries?limit=${limit}`);
      return Array.isArray(res?.data) ? res.data : [];
    },
    replayWebhookDelivery: async (deliveryId) => {
      const res = await requestJson(apiCall, `/developer/webhooks/deliveries/${deliveryId}/replay`, {
        method: 'POST',
      });
      return res?.data;
    },
  };
}
