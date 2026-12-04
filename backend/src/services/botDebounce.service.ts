/**
 * Centralized bot debounce and sequential execution lock service.
 * Coordinates across Baileys socket, Meta Webhook, and Inbound Ingestion
 * so that any manual human agent response can instantly cancel pending bot replies.
 */

const botDebounceMap = new Map<string, NodeJS.Timeout>();
const botLockMap = new Map<string, Promise<any>>();
const botTurnMap = new Map<string, { turn: number; updatedAt: number }>();

const BOT_TURN_TTL_MS = 60 * 60 * 1000;
setInterval(() => {
  const cutoff = Date.now() - BOT_TURN_TTL_MS;
  for (const [convId, entry] of botTurnMap.entries()) {
    if (entry.updatedAt < cutoff && !botDebounceMap.has(convId)) {
      botTurnMap.delete(convId);
    }
  }
}, 15 * 60 * 1000).unref();

export function bumpBotTurn(conversationId: string): number {
  const nextTurn = (botTurnMap.get(conversationId)?.turn || 0) + 1;
  botTurnMap.set(conversationId, { turn: nextTurn, updatedAt: Date.now() });
  return nextTurn;
}

export function isCurrentBotTurn(conversationId: string, turn: number): boolean {
  return (botTurnMap.get(conversationId)?.turn || 0) === turn;
}

export function setBotDebounce(conversationId: string, timeout: NodeJS.Timeout): void {
  if (botDebounceMap.has(conversationId)) {
    clearTimeout(botDebounceMap.get(conversationId)!);
  }
  botDebounceMap.set(conversationId, timeout);
}

export function clearBotDebounce(conversationId: string): boolean {
  if (botDebounceMap.has(conversationId)) {
    clearTimeout(botDebounceMap.get(conversationId)!);
    botDebounceMap.delete(conversationId);
    return true;
  }
  return false;
}

/**
 * Cancels both pending debounce timers AND any already-in-flight AI completion
 * for a conversation (e.g. when a human agent replies manually or a flow takes over).
 */
export function cancelBotReplies(conversationId: string): boolean {
  const hadTimer = clearBotDebounce(conversationId);
  bumpBotTurn(conversationId);
  return hadTimer;
}

export function hasBotDebounce(conversationId: string): boolean {
  return botDebounceMap.has(conversationId);
}

export function getBotLock(conversationId: string): Promise<any> {
  return botLockMap.get(conversationId) || Promise.resolve();
}

export function setBotLock(conversationId: string, promise: Promise<any>): void {
  botLockMap.set(conversationId, promise);
}

export function clearBotLock(conversationId: string): void {
  botLockMap.delete(conversationId);
}
