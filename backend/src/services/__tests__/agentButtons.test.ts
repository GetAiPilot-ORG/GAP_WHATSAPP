import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInteractiveReply, extractInteractiveReply, extractPlainTextFromStructuredReply } from '../agentButtons.js';

test('booking choices preserve actionable IDs and enforce WhatsApp limits', () => {
  const result = parseInteractiveReply(JSON.stringify({ text: 'Confirm these details?', buttons: [
    { id: 'Confirm booking request', text: 'Confirm' },
    { id: 'Change booking details', text: 'Change Details' },
    { id: 'flow_keyword', text: 'A label exceeding twenty characters' },
    { id: 'extra', text: 'Extra' },
  ] }));
  assert.equal(result?.buttons.length, 3);
  assert.equal(result?.buttons[0].id, 'Confirm booking request');
  assert.equal(result?.buttons[2].text.length, 20);
});

test('malformed, duplicate and empty buttons are not sent as interactive messages', () => {
  for (const text of ['Hello', '{broken}', JSON.stringify({ text: 'Body', buttons: [] }),
    JSON.stringify({ text: 'Body', buttons: [{ id: 'same', text: 'Yes' }, { id: 'same', text: 'No' }] }),
    JSON.stringify({ text: 'Body', buttons: [{ text: ' ' }] })]) {
    assert.equal(parseInteractiveReply(text), null);
  }
});

test('wrapped JSON is decoded and URL actions retain their target', () => {
  const result = parseInteractiveReply('```json\n' + JSON.stringify({ text: 'Register', buttons: [{ id: 'registration', text: 'Open', type: 'url', url: 'https://example.com/register' }] }) + '\n```');
  assert.equal(result?.buttons[0].url, 'https://example.com/register');
});

import { formatAgentLinks, resolveLinkAction } from '../agentButtons.js';
test('Markdown registration URLs with parentheses become exact URL buttons', () => {
  const url = 'https://www.cofee.life/register/events/(workshop)-dance/evnt_123';
  const reply = JSON.parse(formatAgentLinks(`Register here: [Workshop Payment Link](${url}).`));
  assert.equal(reply.buttons[0].url, url);
  assert.equal(reply.buttons[0].type, 'url');
  assert.ok(!reply.text.includes('https://'));
});
test('contact menus retain trusted followup actions', () => {
  const menu = formatAgentLinks('Contact +91 9860949200 or kriyastudio1224@gmail.com');
  const decoded = JSON.parse(menu);
  assert.equal(decoded.buttons.length, 2);
  assert.ok(decoded.text.includes('9860949200'));
  assert.ok(decoded.text.includes('kriyastudio1224@gmail.com'));
  const action = decoded.buttons.find((b: any) => b.text === 'Email via Gmail');
  const resolved = JSON.parse(resolveLinkAction(action.id, [{ role: 'assistant', content: menu }])!);
  assert.match(resolved.buttons[0].url, /^https:\/\/mail.google.com/);
  assert.equal(resolveLinkAction('agent_open:https://attacker.example', [{ role: 'assistant', content: menu }]), null);
});
test('ordinary text and booking buttons are preserved', () => {
  const reply = JSON.stringify({ text: 'Review request', buttons: [{ id: 'Confirm booking request', text: 'Confirm' }] });
  assert.equal(formatAgentLinks(reply), reply);
  assert.equal(formatAgentLinks('Hello!'), 'Hello!');
});

import { agentButtonsEnabled, presentAgentReply } from '../agentButtons.js';
test('stored false preference is respected while legacy agents keep buttons enabled', () => {
  assert.equal(agentButtonsEnabled({}), true);
  assert.equal(agentButtonsEnabled({ knowledge_base_content: [{ type: '__agent_settings', settings: { use_buttons: false } }] }), false);
  assert.equal(agentButtonsEnabled({ automation_settings: { use_buttons: false } }), false);
});
test('buttons OFF always exposes direct URLs even if the model generated button JSON', () => {
  const payload = JSON.stringify({ text: 'Register for the workshop.', buttons: [{ id: 'register', text: 'Register', type: 'url', url: 'https://example.com/workshop' }] });
  const reply = presentAgentReply(payload, false);
  assert.match(reply, /https:\/\/example.com\/workshop/);
  assert.equal(parseInteractiveReply(reply), null);
  assert.equal(parseInteractiveReply(presentAgentReply(payload, true))?.buttons[0].type, 'url');
});
test('buttons OFF restores email and contact actions and preserves fallback classification', () => {
  const payload = formatAgentLinks('Contact +91 9860949200 or kriyastudio1224@gmail.com');
  const plain = presentAgentReply(payload, false);
  assert.match(plain, /kriyastudio1224@gmail.com/);
  assert.match(plain, /https:\/\/wa.me\/919860949200/);
  assert.equal(parseInteractiveReply(plain), null);
  const fallback = presentAgentReply('[FALLBACK] ' + JSON.stringify({ text: 'Contact team', buttons: [{ id: 'human', text: 'Talk to Agent' }] }), false);
  assert.ok(fallback.startsWith('[FALLBACK]'));
  assert.equal(parseInteractiveReply(fallback), null);
});

test('prose before JSON button block is preserved instead of stripped down to generic prompt', () => {
  const raw = [
    'Real estate leads jo Meta Ads se aati hain, unko hum WhatsApp par auto-capture karke instant reply aur CRM sync kar sakte hain.',
    '',
    '```json',
    JSON.stringify({
      text: 'Choose an option:',
      buttons: [
        { id: 'Demo', text: 'Book a Demo' },
        { id: 'Pricing', text: 'Check Pricing' },
      ],
      footer: 'Select your choice.',
    }),
    '```',
  ].join('\n');

  const parsed = parseInteractiveReply(raw);
  assert.ok(parsed);
  assert.match(parsed.text, /Real estate leads jo Meta Ads se aati hain/);
  assert.match(parsed.text, /Choose an option:/);
  assert.ok(!parsed.text.includes('```'));
  assert.equal(parsed.buttons.length, 2);

  const plainOff = presentAgentReply(raw, false);
  assert.match(plainOff, /Real estate leads jo Meta Ads se aati hain/);
  assert.match(plainOff, /Book a Demo/);
});

test('stray curly braces in leading prose do not break interactive JSON extraction', () => {
  const raw = 'Use {name} personalization for leads.\n\n' + JSON.stringify({
    text: 'Aap kya karna chahenge?',
    buttons: [{ id: 'Demo', text: 'Book Demo' }],
  });
  const extracted = extractInteractiveReply(raw);
  assert.ok(extracted);
  assert.match(extracted.text, /Use \{name\} personalization/);
  assert.match(extracted.text, /Aap kya karna chahenge\?/);
  assert.equal(extracted.buttons[0].id, 'Demo');
});

test('long prose exceeding 1024 chars is preserved via fullText and preambleText for split delivery', () => {
  const longExplanation = 'A'.repeat(1100);
  const raw = `${longExplanation}\n\n${JSON.stringify({
    text: 'Choose an option:',
    buttons: [{ id: 'Demo', text: 'Book a Demo' }],
  })}`;

  const extracted = extractInteractiveReply(raw);
  assert.ok(extracted);
  assert.equal(extracted.preambleText, longExplanation);
  assert.equal(extracted.jsonText, 'Choose an option:');
  assert.equal(extracted.text, 'Choose an option:');
  assert.ok(extracted.fullText.startsWith(longExplanation));
  assert.ok(extracted.fullText.length > 1100);
});

test('trailing curly braces after JSON block do not break interactive extraction', () => {
  const raw = JSON.stringify({
    text: 'Choose a plan:',
    buttons: [{ id: 'starter', text: 'WA Starter' }],
  }) + '\n\nNote: {prices exclude GST}';

  const extracted = extractInteractiveReply(raw);
  assert.ok(extracted);
  assert.match(extracted.text, /Choose a plan:/);
  assert.match(extracted.text, /Note: \{prices exclude GST\}/);
  assert.equal(extracted.buttons[0].id, 'starter');
});

test('invalid buttons never leak raw JSON when falling back to plain text', () => {
  const mixedTypes = 'WA Starter costs ₹999/month.\n\n' + JSON.stringify({
    text: 'Pick next step:',
    buttons: [
      { id: 'pay', text: 'Pay Now', type: 'url', url: 'https://example.com/pay' },
      { id: 'more', text: 'More Info', type: 'reply' },
    ],
  });
  assert.equal(parseInteractiveReply(mixedTypes), null);
  const plain = extractPlainTextFromStructuredReply(mixedTypes);
  assert.ok(plain);
  assert.match(plain, /WA Starter costs ₹999\/month/);
  assert.match(plain, /Pick next step:/);
  assert.ok(!plain.includes('"buttons"'));

  const duplicateIds = JSON.stringify({
    text: 'Select option',
    buttons: [{ id: 'same', text: 'Yes' }, { id: 'same', text: 'No' }],
  });
  assert.equal(parseInteractiveReply(duplicateIds), null);
  assert.equal(extractPlainTextFromStructuredReply(duplicateIds), 'Select option');
});
