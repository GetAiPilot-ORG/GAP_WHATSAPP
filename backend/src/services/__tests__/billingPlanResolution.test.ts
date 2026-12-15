import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAN_RANKS as SERVICE_PLAN_RANKS,
  normalizeWhatsappPlanId,
  parsePlanList,
} from '../billing.service.js';
import {
  PLAN_RANKS as CONTROLLER_PLAN_RANKS,
  calculateProration,
  getHighestRankedPlanId,
  normalizePlanId,
  normalizeSinglePlanId,
  resolveDynamicPlanLabel,
} from '../../controllers/billing.controller.js';

describe('Billing Plan Resolution - Free Trial & Multi-Plan Arrays', () => {
  it('resolves free and free_trial to "free" in both billing.service and billing.controller', () => {
    assert.equal(SERVICE_PLAN_RANKS.free, 0);
    assert.equal(CONTROLLER_PLAN_RANKS.free, 0);

    for (const input of ['free', 'free_trial', 'Free_Trial', '["free_trial"]', 'whatsapp_trial']) {
      assert.equal(normalizeWhatsappPlanId(input), 'free', `service failed for ${input}`);
      assert.equal(normalizePlanId(input), 'free', `controller failed for ${input}`);
    }
  });

  it('picks the highest-ranked WhatsApp plan from JSON-array subscriptions', () => {
    assert.equal(normalizePlanId('["free_trial", "whatsapp_starter_monthly"]'), 'starter');
    assert.equal(normalizeWhatsappPlanId('["free_trial", "whatsapp_starter_monthly"]'), 'starter');

    assert.equal(normalizePlanId('["free_trial", "telegram_monthly"]'), 'free');
    assert.equal(normalizeWhatsappPlanId('["free_trial", "telegram_monthly"]'), 'free');

    assert.equal(normalizePlanId('["whatsapp_starter_monthly", "whatsapp_pro_yearly"]'), 'pro');
    assert.equal(getHighestRankedPlanId(null, 'free_trial', undefined), 'free');
    assert.equal(getHighestRankedPlanId('free_trial', 'whatsapp_growth_monthly'), 'growth');
  });

  it('blocks non-WhatsApp standalone plans (including non-WhatsApp trials)', () => {
    for (const input of ['telegram_monthly', 'tg_pro', 'calling_starter', 'crm_standard', 'telegram_trial', 'crm_trial', '']) {
      assert.equal(normalizeWhatsappPlanId(input), null, `service should reject ${input}`);
      assert.equal(normalizePlanId(input), null, `controller should reject ${input}`);
      assert.equal(normalizeSinglePlanId(input), null, `normalizeSinglePlanId should reject ${input}`);
    }
  });

  it('preserves existing paid & bundle plan mappings cleanly', () => {
    assert.equal(normalizePlanId('whatsapp_starter_monthly'), 'starter');
    assert.equal(normalizePlanId('whatsapp_growth_yearly'), 'growth');
    assert.equal(normalizePlanId('whatsapp_pro_monthly'), 'pro');
    assert.equal(normalizePlanId('gap_core'), 'growth');
    assert.equal(normalizePlanId('gap_enterprice'), 'enterprise');
    assert.equal(normalizePlanId('gap_enterprise'), 'enterprise');
    assert.deepEqual(parsePlanList('["free_trial", "whatsapp_starter_monthly"]'), [
      'free_trial',
      'whatsapp_starter_monthly',
    ]);
  });

  it('resolves clean display labels without leaking raw JSON array brackets', () => {
    assert.equal(
      resolveDynamicPlanLabel({
        actualPlanId: 'free',
        rawSubscriptionPlanId: 'free_trial',
        rawSubscriptionPlanLabel: 'Free Trial',
        pricingRows: [],
      }),
      'Free Trial',
    );

    assert.equal(
      resolveDynamicPlanLabel({
        actualPlanId: 'starter',
        rawSubscriptionPlanId: '["free_trial", "whatsapp_starter_monthly"]',
        rawSubscriptionPlanLabel: '["Free Trial", "WA Starter"]',
        pricingRows: [
          { plan_name: 'free_trial', plan_label: 'Free Trial' },
          { plan_name: 'whatsapp_starter_monthly', plan_label: 'WA Starter' },
        ],
      }),
      'WA Starter',
    );

    assert.equal(
      resolveDynamicPlanLabel({
        actualPlanId: 'starter',
        rawSubscriptionPlanId: '["free_trial", "whatsapp_starter_monthly"]',
        rawSubscriptionPlanLabel: '["Free Trial", "WA Starter"]',
        pricingRows: [],
      }),
      'WA Starter',
    );
  });

  it('charges full price without mid-cycle proration discount when upgrading from Free Trial', () => {
    const now = Date.now();
    const trialStart = new Date(now - 3.5 * 24 * 60 * 60 * 1000).toISOString();
    const trialEnd = new Date(now + 3.5 * 24 * 60 * 60 * 1000).toISOString();

    const freeUpgrade = calculateProration({
      currentPlanId: 'free',
      targetPlanId: 'starter',
      interval: 1,
      currentPlanPricePaise: 0,
      periodStart: trialStart,
      periodEnd: trialEnd,
    });

    assert.equal(freeUpgrade.remaining_ratio, 1);
    assert.equal(freeUpgrade.unused_current_credit_paise, 0);
    assert.equal(freeUpgrade.total_payable_paise, 99900);
    assert.equal(freeUpgrade.target_full_price_paise, 99900);

    // Paid Starter -> Growth mid-cycle upgrade still prorates normally
    const paidStart = new Date(now - 15 * 24 * 60 * 60 * 1000).toISOString();
    const paidEnd = new Date(now + 15 * 24 * 60 * 60 * 1000).toISOString();
    const paidUpgrade = calculateProration({
      currentPlanId: 'starter',
      targetPlanId: 'growth',
      interval: 1,
      currentPlanPricePaise: 99900,
      periodStart: paidStart,
      periodEnd: paidEnd,
    });

    assert.ok(paidUpgrade.remaining_ratio > 0.45 && paidUpgrade.remaining_ratio < 0.55);
    assert.ok(paidUpgrade.unused_current_credit_paise > 45000);
    assert.ok(paidUpgrade.total_payable_paise < 199900);
  });
});
