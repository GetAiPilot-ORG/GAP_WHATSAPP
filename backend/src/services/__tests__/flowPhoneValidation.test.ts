import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveFlowInputType, validateFlowUserInput } from '../flows.service.js';

test('resolveFlowInputType infers phone validation when inputType is omitted on phone_number node', () => {
  const onboardingNodeConfig = {
    question: 'Aapka contact number kya hai, taaki appointment ke regarding aapse contact kiya ja sake?',
    saveToField: 'phone_number',
  };
  assert.equal(resolveFlowInputType(onboardingNodeConfig), 'phone');
  assert.equal(resolveFlowInputType({ saveToField: 'contact_number' }), 'phone');
  assert.equal(resolveFlowInputType({ saveToField: 'mobile' }), 'phone');
  assert.equal(resolveFlowInputType({ saveToField: 'customer_email' }), 'email');
  assert.equal(resolveFlowInputType({ saveToField: 'name' }), 'text');

  // Explicit inputType always wins
  assert.equal(resolveFlowInputType({ saveToField: 'phone_number', inputType: 'text' }), 'text');
});

test('validateFlowUserInput rejects 9-digit phone numbers and accepts valid 10-digit / +91 numbers', () => {
  assert.equal(validateFlowUserInput('987654321', 'phone').isValid, false);
  assert.equal(validateFlowUserInput('abc1234567', 'phone').isValid, false);

  const valid10 = validateFlowUserInput('9876543210', 'phone');
  assert.equal(valid10.isValid, true);
  assert.equal(valid10.formatted, '9876543210');

  const valid91 = validateFlowUserInput('919876543210', 'phone');
  assert.equal(valid91.isValid, true);
  assert.equal(valid91.formatted, '9876543210');

  const validIntl = validateFlowUserInput('+14155552671', 'phone');
  assert.equal(validIntl.isValid, true);
  assert.equal(validIntl.formatted, '+14155552671');
});
