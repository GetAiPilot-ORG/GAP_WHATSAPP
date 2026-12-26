import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
process.env.SUPABASE_KEY_ROLE = 'anon';

const { mergeTemplateRows, normalizeTemplateCategoryName } = await import('../whatsapp.controller.js');

test('normalizeTemplateCategoryName trims, collapses spaces, and enforces 1..40 chars', () => {
  assert.equal(normalizeTemplateCategoryName('  Festival   Offers  '), 'Festival Offers');
  assert.equal(normalizeTemplateCategoryName('Onboarding'), 'Onboarding');
  assert.equal(normalizeTemplateCategoryName('   '), null);
  assert.equal(normalizeTemplateCategoryName(''), null);
  assert.equal(normalizeTemplateCategoryName('a'.repeat(41)), null);
  assert.equal(normalizeTemplateCategoryName('a'.repeat(40)), 'a'.repeat(40));
});

test('mergeTemplateRows preserves custom_category_id and resolves custom_category_name during Meta sync', () => {
  const categoryMap = new Map<string, string>([
    ['cat-1', 'Lead Follow-up'],
    ['cat-2', 'Festival Offers'],
  ]);

  const localRows = [
    {
      id: 'local-1',
      template_id: 'meta-1',
      name: 'welcome_offer',
      language: 'en_US',
      category: 'MARKETING',
      status: 'APPROVED',
      custom_category_id: 'cat-1',
      components: [],
    },
    {
      id: 'local-2',
      template_id: 'meta-2',
      name: 'order_receipt',
      language: 'en_US',
      category: 'UTILITY',
      status: 'APPROVED',
      custom_category_id: null,
      components: [],
    },
  ];

  const metaRows = [
    {
      id: 'meta-1',
      name: 'welcome_offer',
      language: 'en_US',
      category: 'MARKETING',
      status: 'APPROVED',
      components: [{ type: 'BODY', text: 'Hello' }],
    },
    {
      id: 'meta-2',
      name: 'order_receipt',
      language: 'en_US',
      category: 'UTILITY',
      status: 'APPROVED',
      components: [{ type: 'BODY', text: 'Receipt' }],
    },
    {
      id: 'meta-3',
      name: 'brand_new_meta_only',
      language: 'en_US',
      category: 'UTILITY',
      status: 'PENDING',
      components: [{ type: 'BODY', text: 'New' }],
    },
  ];

  const merged = mergeTemplateRows(metaRows, localRows, categoryMap);
  assert.equal(merged.length, 3);

  const welcome = merged.find((t: any) => t.name === 'welcome_offer');
  assert.equal(welcome.custom_category_id, 'cat-1');
  assert.equal(welcome.custom_category_name, 'Lead Follow-up');
  assert.equal(welcome.local_id, 'local-1');
  assert.equal(welcome.source, 'meta+local');

  const receipt = merged.find((t: any) => t.name === 'order_receipt');
  assert.equal(receipt.custom_category_id, null);
  assert.equal(receipt.custom_category_name, null);

  const metaOnly = merged.find((t: any) => t.name === 'brand_new_meta_only');
  assert.equal(metaOnly.custom_category_id, null);
  assert.equal(metaOnly.custom_category_name, null);
  assert.equal(metaOnly.source, 'meta');
});
