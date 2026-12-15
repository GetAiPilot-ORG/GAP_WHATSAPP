import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeExternalUrl,
  buildWebhookDeliveryHeaders,
  computeNextRetryDate,
  computeRetentionCutoffs,
  enrichMessageWebhookData,
  evictOrgWebhooksCache,
  getActiveWebhooksForOrg,
  isPrivateOrReservedIp,
  isRetryableWebhookStatus,
  signWebhookPayload,
  validateWebhookEvents,
  verifyWebhookSignature,
} from '../clientWebhooks.service.js';
import {
  listPublicContacts,
  listPublicConversations,
  postPublicSendMessage,
} from '../../controllers/publicV1Resources.controller.js';
import {
  buildMetaTemplatePayload,
  classifyPublicMediaMime,
  postPublicSendTemplateMessage,
  postPublicUploadMedia,
} from '../../controllers/publicV1MediaAndTemplates.controller.js';
import {
  getPublicQrSessionStatus,
  postPublicDisconnectAccount,
  postPublicStartQrSession,
} from '../../controllers/publicV1.controller.js';
import { publicApiRequestContext } from '../../middlewares/publicApi.middleware.js';

function createMockRes(req: any) {
  let statusCode = 200;
  let body: any = null;
  const res: any = {
    req,
    get statusCode() {
      return statusCode;
    },
    set statusCode(c: number) {
      statusCode = c;
    },
    setHeader() {},
    status(c: number) {
      statusCode = c;
      return res;
    },
    json(payload: any) {
      body = payload;
      return res;
    },
    _getBody: () => body,
  };
  return res;
}

describe('Client Webhooks - Events & SSRF Protection', () => {
  it('validates and deduplicates allowed webhook events', () => {
    assert.equal(validateWebhookEvents([]).valid, false);
    assert.equal(validateWebhookEvents(['*']).valid, false);
    assert.equal(validateWebhookEvents(['message.received', 'unknown.event']).valid, false);

    const ok = validateWebhookEvents([
      'message.received',
      'message.sent',
      'message.reaction',
      'conversation.updated',
      'contact.updated',
      'message.received',
    ]);
    assert.equal(ok.valid, true);
    assert.deepEqual(ok.normalized, [
      'message.received',
      'message.sent',
      'message.reaction',
      'conversation.updated',
      'contact.updated',
    ]);
  });

  it('enriches message webhook payloads with inline contact_phone, contact_name, and wa_account_id', () => {
    const enriched = enrichMessageWebhookData(
      { message_id: 'm1', conversation_id: 'c1', text: 'Hello' },
      { name: 'Rahul', custom_name: 'Rahul VIP', phone: '919876543210', wa_id: '919876543210@s.whatsapp.net' },
      'acc-123',
    );
    assert.equal(enriched.wa_account_id, 'acc-123');
    assert.equal(enriched.contact_phone, '919876543210');
    assert.equal(enriched.contact_name, 'Rahul VIP');
    assert.equal(enriched.contact_wa_id, '919876543210@s.whatsapp.net');
  });

  it('blocks private, loopback, metadata, and link-local IPs while allowing public IPs', () => {
    assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
    assert.equal(isPrivateOrReservedIp('172.16.12.1'), true);
    assert.equal(isPrivateOrReservedIp('192.168.1.50'), true);
    assert.equal(isPrivateOrReservedIp('169.254.169.254'), true); // Cloud metadata
    assert.equal(isPrivateOrReservedIp('::1'), true);
    assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('fc00::1'), true);
    assert.equal(isPrivateOrReservedIp('fe80::1'), true);

    assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
    assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);
    assert.equal(isPrivateOrReservedIp('2606:4700:4700::1111'), false);
  });

  it('rejects insecure or SSRF URLs and accepts valid public HTTPS URLs', async () => {
    await assert.rejects(
      () => assertSafeExternalUrl('http://example.com/hook', { allowInsecureLocal: false, resolveDns: false }),
      (err: any) => err?.code === 'INSECURE_URL',
    );

    await assert.rejects(
      () => assertSafeExternalUrl('https://localhost/hook', { allowInsecureLocal: false, resolveDns: false }),
      (err: any) => err?.code === 'SSRF_BLOCKED',
    );

    await assert.rejects(
      () => assertSafeExternalUrl('https://169.254.169.254/latest/meta-data', { allowInsecureLocal: false, resolveDns: false }),
      (err: any) => err?.code === 'SSRF_BLOCKED',
    );

    await assert.rejects(
      () => assertSafeExternalUrl('https://user:pass@example.com/hook', { allowInsecureLocal: false, resolveDns: false }),
      (err: any) => err?.code === 'INVALID_URL',
    );

    const safe = await assertSafeExternalUrl('https://hooks.client.example/whatsapp', {
      allowInsecureLocal: false,
      resolveDns: false,
    });
    assert.equal(safe.hostname, 'hooks.client.example');
  });
});

describe('Client Webhooks - HMAC-SHA256 Signing & Retry Policy', () => {
  it('signs and verifies payloads while rejecting tampered bodies, wrong secrets, and stale timestamps', () => {
    const secret = 'whsec_test_secret_1234567890abcdef';
    const rawBody = JSON.stringify({ id: 'evt_1', type: 'message.received', data: { text: 'Hi' } });
    const nowSec = 1_750_000_000;

    const signed = signWebhookPayload(rawBody, secret, nowSec);
    assert.ok(signed.header.startsWith(`t=${nowSec},v1=`));

    assert.equal(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: signed.header,
        secret,
        nowSeconds: nowSec + 30,
      }),
      true,
    );

    // Tampered payload fails
    assert.equal(
      verifyWebhookSignature({
        rawBody: rawBody.replace('Hi', 'Hacked'),
        signatureHeader: signed.header,
        secret,
        nowSeconds: nowSec + 30,
      }),
      false,
    );

    // Wrong secret fails
    assert.equal(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: signed.header,
        secret: 'whsec_wrong_secret',
        nowSeconds: nowSec + 30,
      }),
      false,
    );

    // Replay outside 5-minute tolerance fails
    assert.equal(
      verifyWebhookSignature({
        rawBody,
        signatureHeader: signed.header,
        secret,
        nowSeconds: nowSec + 301,
      }),
      false,
    );
  });

  it('retries transient HTTP/network failures and does not retry permanent 4xx errors', () => {
    assert.equal(isRetryableWebhookStatus(null), true);
    assert.equal(isRetryableWebhookStatus(408), true);
    assert.equal(isRetryableWebhookStatus(429), true);
    assert.equal(isRetryableWebhookStatus(500), true);
    assert.equal(isRetryableWebhookStatus(503), true);

    assert.equal(isRetryableWebhookStatus(400), false);
    assert.equal(isRetryableWebhookStatus(401), false);
    assert.equal(isRetryableWebhookStatus(403), false);
    assert.equal(isRetryableWebhookStatus(404), false);

    const base = 1_750_000_000_000;
    const t1 = Date.parse(computeNextRetryDate(1, base));
    const t2 = Date.parse(computeNextRetryDate(2, base));
    assert.ok(t1 >= base + 10_000);
    assert.ok(t2 >= base + 30_000);
    assert.ok(t2 > t1);
  });

  it('caches org webhooks (including empty orgs), deduplicates concurrent cold lookups, and evicts immediately', async () => {
    evictOrgWebhooksCache();
    let dbCalls = 0;
    const loader = async () => {
      dbCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return [];
    };

    const t0 = 1_750_000_000_000;
    // 5 simultaneous broadcast messages on a cold cache should trigger only 1 DB lookup
    const [r1, r2, r3, r4, r5] = await Promise.all([
      getActiveWebhooksForOrg('org-broadcast-1', loader, t0),
      getActiveWebhooksForOrg('org-broadcast-1', loader, t0),
      getActiveWebhooksForOrg('org-broadcast-1', loader, t0),
      getActiveWebhooksForOrg('org-broadcast-1', loader, t0),
      getActiveWebhooksForOrg('org-broadcast-1', loader, t0),
    ]);
    assert.equal(dbCalls, 1);
    assert.deepEqual(r1, []);
    assert.deepEqual(r5, []);
    assert.ok(r2 && r3 && r4);

    // Subsequent call within 60s hits negative cache (still 1 DB call)
    await getActiveWebhooksForOrg('org-broadcast-1', loader, t0 + 30_000);
    assert.equal(dbCalls, 1);

    // Explicit eviction forces immediate reload on next call
    evictOrgWebhooksCache('org-broadcast-1');
    await getActiveWebhooksForOrg('org-broadcast-1', loader, t0 + 31_000);
    assert.equal(dbCalls, 2);

    // TTL expiry (>60s) reloads fresh data
    await getActiveWebhooksForOrg('org-broadcast-1', loader, t0 + 95_000);
    assert.equal(dbCalls, 3);
  });

  it('computes 30-day default retention cutoffs cleanly', () => {
    const nowMs = Date.UTC(2026, 11, 11, 3, 23, 0);
    const cutoffs = computeRetentionCutoffs(nowMs);
    assert.equal(cutoffs.nowIso, '2026-12-11T03:23:00.000Z');
    assert.equal(cutoffs.apiLogsCutoffIso, '2026-11-11T03:23:00.000Z');
    assert.equal(cutoffs.webhookDeliveriesCutoffIso, '2026-11-11T03:23:00.000Z');
  });

  it('emits neutral X-Webhook-* headers and supports strict white-label header mode', () => {
    const dual = buildWebhookDeliveryHeaders({
      eventType: 'message.received',
      eventId: 'evt_1',
      deliveryId: 'del_1',
      timestamp: 1750000000,
      signatureHeader: 't=1750000000,v1=abc',
      includeBrandHeaders: true,
    });
    assert.equal(dual['X-Webhook-Signature'], 't=1750000000,v1=abc');
    assert.equal(dual['X-GAP-Signature'], 't=1750000000,v1=abc');
    assert.equal(dual['User-Agent'], 'WhatsApp-Webhook/1.0');

    const neutralOnly = buildWebhookDeliveryHeaders({
      eventType: 'message.received',
      eventId: 'evt_1',
      deliveryId: 'del_1',
      timestamp: 1750000000,
      signatureHeader: 't=1750000000,v1=abc',
      includeBrandHeaders: false,
    });
    assert.equal(neutralOnly['X-Webhook-Signature'], 't=1750000000,v1=abc');
    assert.equal(neutralOnly['X-GAP-Signature'], undefined);
  });
});

describe('Public API v1 - Message Input Validation & SSRF Guard', () => {
  const baseAuth = {
    apiKeyId: 'key-1',
    organizationId: 'org-1',
    name: 'Test',
    environment: 'live' as const,
    keyPrefix: 'gap_live_12345678',
    scopes: ['messages:send' as const],
    allowedWaAccountIds: null,
    rateLimitPerMinute: 120,
  };

  it('rejects invalid recipient phone numbers with 400 INVALID_RECIPIENT', async () => {
    const req: any = {
      requestId: 'req_1',
      publicAuth: baseAuth,
      body: { to: 'abc', type: 'text', text: 'Hello' },
    };
    const res = createMockRes(req);
    await postPublicSendMessage(req, res);

    assert.equal(res.statusCode, 400);
    assert.equal(res._getBody().error.code, 'INVALID_RECIPIENT');
  });

  it('rejects empty text and oversized text (>4096 chars)', async () => {
    const reqEmpty: any = {
      requestId: 'req_2',
      publicAuth: baseAuth,
      body: { to: '+919876543210', type: 'text', text: '   ' },
    };
    const resEmpty = createMockRes(reqEmpty);
    await postPublicSendMessage(reqEmpty, resEmpty);
    assert.equal(resEmpty.statusCode, 400);
    assert.equal(resEmpty._getBody().error.code, 'MISSING_TEXT');

    const reqLong: any = {
      requestId: 'req_3',
      publicAuth: baseAuth,
      body: { to: '+919876543210', type: 'text', text: 'a'.repeat(4097) },
    };
    const resLong = createMockRes(reqLong);
    await postPublicSendMessage(reqLong, resLong);
    assert.equal(resLong.statusCode, 400);
    assert.equal(resLong._getBody().error.code, 'TEXT_TOO_LONG');
  });

  it('blocks private/SSRF media.url on image sends', async () => {
    const req: any = {
      requestId: 'req_4',
      publicAuth: baseAuth,
      body: {
        to: '+919876543210',
        type: 'image',
        media: { url: 'https://169.254.169.254/latest/meta-data/iam' },
      },
    };
    const res = createMockRes(req);
    await postPublicSendMessage(req, res);

    assert.equal(res.statusCode, 400);
    assert.equal(res._getBody().error.code, 'SSRF_BLOCKED');
  });

  it('rejects invalid updated_after timestamps on conversations and contacts sync endpoints', async () => {
    const convReq: any = {
      requestId: 'req_5',
      publicAuth: { ...baseAuth, scopes: ['conversations:read'] },
      query: { updated_after: 'not-a-date' },
    };
    const convRes = createMockRes(convReq);
    await listPublicConversations(convReq, convRes);
    assert.equal(convRes.statusCode, 400);
    assert.equal(convRes._getBody().error.code, 'INVALID_UPDATED_AFTER');

    const contactReq: any = {
      requestId: 'req_6',
      publicAuth: { ...baseAuth, scopes: ['contacts:read'] },
      query: { updated_after: 'bad-timestamp' },
    };
    const contactRes = createMockRes(contactReq);
    await listPublicContacts(contactReq, contactRes);
    assert.equal(contactRes.statusCode, 400);
    assert.equal(contactRes._getBody().error.code, 'INVALID_UPDATED_AFTER');
  });
});

describe('Public API v1 - Templates & Direct Media Upload', () => {
  const baseAuth = {
    apiKeyId: 'key-1',
    organizationId: 'org-1',
    name: 'Test',
    environment: 'live' as const,
    keyPrefix: 'gap_live_12345678',
    scopes: ['templates:send' as const, 'messages:send' as const],
    allowedWaAccountIds: null,
    rateLimitPerMinute: 120,
  };

  it('builds Meta template payloads cleanly with body parameters and document header', () => {
    const payload = buildMetaTemplatePayload({
      to: '919876543210',
      template: {
        name: 'invoice_ready',
        body_parameters: ['Rahul', '#INV-42'],
        header_media_url: 'https://cdn.example.com/inv42.pdf',
        header_media_type: 'document',
        header_document_filename: 'Invoice-42.pdf',
      },
      fallbackLanguage: 'en',
    });

    assert.equal(payload.type, 'template');
    assert.equal(payload.template.name, 'invoice_ready');
    assert.equal(payload.template.language.code, 'en');
    assert.equal(payload.template.components?.length, 2);
    assert.equal(payload.template.components?.[0].type, 'header');
    assert.equal(payload.template.components?.[0].parameters[0].document.filename, 'Invoice-42.pdf');
    assert.equal(payload.template.components?.[1].type, 'body');
    assert.deepEqual(
      payload.template.components?.[1].parameters.map((p: any) => p.text),
      ['Rahul', '#INV-42'],
    );
  });

  it('blocks unsafe MIME types (SVG, HTML, JS) and classifies safe WhatsApp media MIME types', () => {
    assert.equal(classifyPublicMediaMime('image/jpeg'), 'image');
    assert.equal(classifyPublicMediaMime('application/pdf'), 'document');
    assert.equal(classifyPublicMediaMime('video/mp4'), 'video');
    assert.equal(classifyPublicMediaMime('audio/ogg; codecs=opus'), 'audio');

    assert.equal(classifyPublicMediaMime('image/svg+xml'), null);
    assert.equal(classifyPublicMediaMime('text/html'), null);
    assert.equal(classifyPublicMediaMime('application/javascript'), null);
  });

  it('validates template name and blocks SSRF header_media_url on /api/v1/messages/template', async () => {
    const reqBadName: any = {
      requestId: 'req_t1',
      publicAuth: baseAuth,
      body: { to: '+919876543210', template: { name: 'bad name!' } },
    };
    const resBadName = createMockRes(reqBadName);
    await postPublicSendTemplateMessage(reqBadName, resBadName);
    assert.equal(resBadName.statusCode, 400);
    assert.equal(resBadName._getBody().error.code, 'INVALID_TEMPLATE_NAME');

    const reqSsrf: any = {
      requestId: 'req_t2',
      publicAuth: baseAuth,
      body: {
        to: '+919876543210',
        template: { name: 'order_confirmed', header_media_url: 'https://169.254.169.254/latest/meta-data' },
      },
    };
    const resSsrf = createMockRes(reqSsrf);
    await postPublicSendTemplateMessage(reqSsrf, resSsrf);
    assert.equal(resSsrf.statusCode, 400);
    assert.equal(resSsrf._getBody().error.code, 'SSRF_BLOCKED');
  });

  it('rejects missing files and unsafe MIME types on /api/v1/media', async () => {
    const reqMissing: any = { requestId: 'req_m1', publicAuth: baseAuth };
    const resMissing = createMockRes(reqMissing);
    await postPublicUploadMedia(reqMissing, resMissing);
    assert.equal(resMissing.statusCode, 400);
    assert.equal(resMissing._getBody().error.code, 'MISSING_FILE');

    const reqSvg: any = {
      requestId: 'req_m2',
      publicAuth: baseAuth,
      file: { originalname: 'xss.svg', mimetype: 'image/svg+xml', size: 100, buffer: Buffer.from('<svg/>') },
    };
    const resSvg = createMockRes(reqSvg);
    await postPublicUploadMedia(reqSvg, resSvg);
    assert.equal(resSvg.statusCode, 415);
    assert.equal(resSvg._getBody().error.code, 'UNSUPPORTED_MEDIA_MIME');
  });

  it('allows multipart/form-data on /api/v1/media while blocking it on /api/v1/messages', () => {
    const reqMedia: any = {
      method: 'POST',
      path: '/media',
      originalUrl: '/api/v1/media',
      query: {},
      headers: { 'content-length': '2048', 'content-type': 'multipart/form-data; boundary=---123' },
    };
    const resMedia = createMockRes(reqMedia);
    resMedia.on = () => resMedia;
    let mediaNext = false;
    publicApiRequestContext(reqMedia, resMedia, () => {
      mediaNext = true;
    });
    assert.equal(mediaNext, true);

    const reqMsg: any = {
      method: 'POST',
      path: '/messages',
      originalUrl: '/api/v1/messages',
      query: {},
      headers: { 'content-length': '2048', 'content-type': 'multipart/form-data; boundary=---123' },
    };
    const resMsg = createMockRes(reqMsg);
    resMsg.on = () => resMsg;
    let msgNext = false;
    publicApiRequestContext(reqMsg, resMsg, () => {
      msgNext = true;
    });
    assert.equal(msgNext, false);
    assert.equal(resMsg.statusCode, 415);
  });
});

describe('Public API v1 - White-Label QR Connect & Disconnect Guards', () => {
  const manageAuth = {
    apiKeyId: 'key-qr-1',
    organizationId: 'org-1',
    name: 'White-Label App',
    environment: 'live' as const,
    keyPrefix: 'gap_live_12345678',
    scopes: ['accounts:manage' as const],
    allowedWaAccountIds: null as string[] | null,
    rateLimitPerMinute: 120,
  };

  it('blocks pinned API keys from spawning unpinned new QR sessions', async () => {
    const req: any = {
      requestId: 'req_qr_1',
      publicAuth: { ...manageAuth, allowedWaAccountIds: ['11111111-1111-4111-8111-111111111111'] },
      body: {},
    };
    const res = createMockRes(req);
    await postPublicStartQrSession(req, res);
    assert.equal(res.statusCode, 403);
    assert.equal(res._getBody().error.code, 'ACCOUNT_SCOPE_FORBIDDEN');
  });

  it('rejects malformed QR session IDs with 400 INVALID_SESSION_ID', async () => {
    const req: any = {
      requestId: 'req_qr_2',
      publicAuth: manageAuth,
      params: { sessionId: '../etc/passwd' },
    };
    const res = createMockRes(req);
    await getPublicQrSessionStatus(req, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res._getBody().error.code, 'INVALID_SESSION_ID');
  });

  it('enforces UUID validation and account pinning on /api/v1/accounts/:id/disconnect', async () => {
    const reqBadId: any = {
      requestId: 'req_qr_3',
      publicAuth: manageAuth,
      params: { id: 'not-a-uuid' },
    };
    const resBadId = createMockRes(reqBadId);
    await postPublicDisconnectAccount(reqBadId, resBadId);
    assert.equal(resBadId.statusCode, 400);
    assert.equal(resBadId._getBody().error.code, 'INVALID_ACCOUNT_ID');

    const reqForbidden: any = {
      requestId: 'req_qr_4',
      publicAuth: { ...manageAuth, allowedWaAccountIds: ['11111111-1111-4111-8111-111111111111'] },
      params: { id: '22222222-2222-4222-8222-222222222222' },
    };
    const resForbidden = createMockRes(reqForbidden);
    await postPublicDisconnectAccount(reqForbidden, resForbidden);
    assert.equal(resForbidden.statusCode, 403);
    assert.equal(resForbidden._getBody().error.code, 'ACCOUNT_SCOPE_FORBIDDEN');
  });
});
