import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setBotDebounce, clearBotDebounce, hasBotDebounce, getBotLock, setBotLock, bumpBotTurn, isCurrentBotTurn, cancelBotReplies } from '../botDebounce.service.js';
import { resolveAutoAssignHandoffStatus } from '../assignment.service.js';

test('botDebounce.service sets, checks, and clears debounce timers reliably', () => {
  const convId = 'conv-debounce-test-1';
  assert.equal(hasBotDebounce(convId), false);

  let fired = false;
  const timeout = setTimeout(() => {
    fired = true;
  }, 5000);

  setBotDebounce(convId, timeout);
  assert.equal(hasBotDebounce(convId), true);

  const cleared = clearBotDebounce(convId);
  assert.equal(cleared, true);
  assert.equal(hasBotDebounce(convId), false);
  assert.equal(fired, false);
});

test('botDebounce.service replaces existing timer when set again', () => {
  const convId = 'conv-debounce-test-2';
  let firstFired = false;
  let secondFired = false;

  const timer1 = setTimeout(() => { firstFired = true; }, 5000);
  const timer2 = setTimeout(() => { secondFired = true; }, 5000);

  setBotDebounce(convId, timer1);
  setBotDebounce(convId, timer2);

  clearBotDebounce(convId);
  assert.equal(firstFired, false);
  assert.equal(secondFired, false);
  assert.equal(hasBotDebounce(convId), false);
});

test('botDebounce.service sequential lock chain resolves correctly', async () => {
  const convId = 'conv-lock-test-1';
  let order: number[] = [];

  const lock1 = getBotLock(convId).then(() => {
    order.push(1);
  });
  setBotLock(convId, lock1);

  const lock2 = getBotLock(convId).then(() => {
    order.push(2);
  });
  setBotLock(convId, lock2);

  await getBotLock(convId);
  assert.deepEqual(order, [1, 2]);
});

test('botDebounce.service turn generation drops superseded in-flight reply when newer message arrives', async () => {
  const convId = 'conv-turn-supersede-1';
  const sentReplies: string[] = [];

  // Customer taps "Yes"
  const turn1 = bumpBotTurn(convId);
  assert.equal(isCurrentBotTurn(convId, turn1), true);

  // Simulate in-flight LLM call for "Yes"
  const inFlightYes = new Promise<void>((resolve) => {
    setTimeout(() => {
      if (isCurrentBotTurn(convId, turn1)) {
        sentReplies.push('Yes -> proceed to payment');
      }
      resolve();
    }, 25);
  });

  // Before "Yes" finishes, customer taps "No"
  const turn2 = bumpBotTurn(convId);
  assert.equal(isCurrentBotTurn(convId, turn1), false);
  assert.equal(isCurrentBotTurn(convId, turn2), true);

  await inFlightYes;

  if (isCurrentBotTurn(convId, turn2)) {
    sentReplies.push('No -> happy to share more info');
  }

  assert.deepEqual(sentReplies, ['No -> happy to share more info']);
});

test('cancelBotReplies clears pending timer and invalidates already-in-flight bot turn on human reply', () => {
  const convId = 'conv-human-cancel-1';
  const activeTurn = bumpBotTurn(convId);
  const timer = setTimeout(() => {}, 5000);
  setBotDebounce(convId, timer);

  assert.equal(hasBotDebounce(convId), true);
  assert.equal(isCurrentBotTurn(convId, activeTurn), true);

  const hadTimer = cancelBotReplies(convId);
  assert.equal(hadTimer, true);
  assert.equal(hasBotDebounce(convId), false);
  assert.equal(isCurrentBotTurn(convId, activeTurn), false);
});

test('resolveAutoAssignHandoffStatus keeps bot_active on bot-handled chats and flips to human_active only on handoff or bot off', () => {
  assert.equal(resolveAutoAssignHandoffStatus({ bot_enabled: true, handoff_status: 'bot_active' }, true), 'bot_active');
  assert.equal(resolveAutoAssignHandoffStatus({ bot_enabled: true, handoff_status: 'bot_active' }, false), 'bot_active');
  assert.equal(resolveAutoAssignHandoffStatus({ bot_enabled: true, handoff_status: 'handoff_requested' }, true), 'human_active');
  assert.equal(resolveAutoAssignHandoffStatus({ bot_enabled: true, handoff_status: 'handoff_requested' }, false), 'handoff_requested');
  assert.equal(resolveAutoAssignHandoffStatus({ bot_enabled: false, handoff_status: 'bot_active' }, true), 'human_active');
  assert.equal(resolveAutoAssignHandoffStatus({ bot_enabled: false, handoff_status: 'bot_active' }, false), 'handoff_requested');
});
