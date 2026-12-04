export interface ParsedInteractiveButton {
  id: string;
  text: string;
  type: 'reply' | 'url' | 'form' | 'phone';
  url?: string;
  phone?: string;
}

export interface ExtractedInteractiveReply {
  text: string;
  fullText: string;
  preambleText: string;
  jsonText: string;
  postambleText: string;
  buttons: ParsedInteractiveButton[];
  footer: string;
}

function cleanSurroundingProse(segment: string): string {
  return segment
    .replace(/```(?:json)?\s*$/i, '')
    .replace(/^\s*```/i, '')
    .trim();
}

function mergeProseWithJsonText(preamble: string, jsonText: string, postamble: string): string {
  const parts: string[] = [];
  const cleanJson = jsonText.trim();
  if (preamble) parts.push(preamble);
  if (cleanJson && (!preamble || !preamble.toLowerCase().includes(cleanJson.toLowerCase()))) {
    parts.push(cleanJson);
  }
  if (postamble && !parts.some((p) => p.toLowerCase().includes(postamble.toLowerCase()))) {
    parts.push(postamble);
  }
  return parts.join('\n\n').trim();
}

function findInteractiveJsonSpan(raw: string): { start: number; end: number; parsed: any } | null {
  const closeIndices: number[] = [];
  for (let i = raw.length - 1; i >= 0 && closeIndices.length < 16; i--) {
    if (raw[i] === '}') closeIndices.push(i);
  }
  if (!closeIndices.length) return null;

  for (const lastBrace of closeIndices) {
    let searchFrom = 0;
    let attempts = 0;
    while (searchFrom < lastBrace && attempts < 16) {
      const start = raw.indexOf('{', searchFrom);
      if (start < 0 || start >= lastBrace) break;
      attempts += 1;
      try {
        const parsed = JSON.parse(raw.slice(start, lastBrace + 1));
        if (
          parsed &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed) &&
          typeof parsed.text === 'string' &&
          parsed.text.trim() &&
          Array.isArray(parsed.buttons)
        ) {
          return { start, end: lastBrace + 1, parsed };
        }
      } catch {
        // Keep scanning in case prose around the JSON block contains stray '{' or '}'.
      }
      searchFrom = start + 1;
    }
  }
  return null;
}

/**
 * Extracts clean human-readable text from an AI reply that contains a structured JSON
 * button object, even if the buttons array itself is invalid (e.g. empty, duplicate IDs,
 * or mixed button types). Prevents raw JSON from ever leaking to WhatsApp users.
 */
export function extractPlainTextFromStructuredReply(text: string): string | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  const span = findInteractiveJsonSpan(text);
  if (!span) return null;
  const preambleText = cleanSurroundingProse(text.slice(0, span.start));
  const postambleText = cleanSurroundingProse(text.slice(span.end));
  const jsonText = String(span.parsed.text || '').trim();
  const merged = mergeProseWithJsonText(preambleText, jsonText, postambleText);
  return merged || null;
}

/**
 * Extracts a structured interactive button payload from an AI reply while preserving
 * any conversational prose emitted before/after the JSON block (preventing answers
 * from being stripped down to generic prompts like "Choose an option:").
 */
export function extractInteractiveReply(text: string): ExtractedInteractiveReply | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    const span = findInteractiveJsonSpan(text);
    if (!span) return null;

    const value = span.parsed;
    const ids = new Set<string>();
    const buttons: ParsedInteractiveButton[] = value.buttons.slice(0, 3).map((button: any) => {
      if (typeof button?.text !== 'string') throw new Error('Invalid label');
      const label = button.text.trim().slice(0, 20);
      const id = String(button.id || label).trim().slice(0, 256);
      if (!label || !id || ids.has(id)) throw new Error('Invalid button ID');
      ids.add(id);
      const type = button.type || 'reply';
      if (!['reply', 'url', 'form', 'phone'].includes(type)) throw new Error('Invalid type');
      if (['url', 'form'].includes(type) && !/^https?:\/\//i.test(button.url || '')) throw new Error('Invalid URL');
      if (type === 'phone' && !button.phone) throw new Error('Missing phone');
      return {
        id,
        text: label,
        type,
        ...(button.url ? { url: button.url } : {}),
        ...(button.phone ? { phone: button.phone } : {}),
      };
    });
    if (!buttons.length || new Set(buttons.map((b) => b.type)).size > 1) return null;

    const preambleText = cleanSurroundingProse(text.slice(0, span.start));
    const postambleText = cleanSurroundingProse(text.slice(span.end));
    const jsonText = value.text.trim();
    const fullText = mergeProseWithJsonText(preambleText, jsonText, postambleText);
    const bodyText = fullText.length <= 1024 ? fullText : jsonText.slice(0, 1024);

    return {
      text: bodyText,
      fullText,
      preambleText,
      jsonText,
      postambleText,
      buttons,
      footer: typeof value.footer === 'string' ? value.footer.slice(0, 60) : '',
    };
  } catch {
    return null;
  }
}

// Shared decoding for live agent delivery and the agent test chat.
export function parseInteractiveReply(text: string) {
  const extracted = extractInteractiveReply(text);
  if (!extracted) return null;
  return {
    text: extracted.text,
    buttons: extracted.buttons,
    footer: extracted.footer,
  };
}

const OPEN_ACTION = 'agent_open:';

// Route our own link-choice replies without asking the model to recreate a URL.
export function resolveLinkAction(text: string, history: Array<{ role: string; content: string }>): string | null {
  if (!text.startsWith(OPEN_ACTION)) return null;
  const previous = [...history].reverse().find(m => m.role === 'assistant' && m.content.includes(text));
  if (!previous) return null;
  const url = text.slice(OPEN_ACTION.length);
  try {
    const target = new URL(url);
    if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) return null;
  } catch { return null; }
  return JSON.stringify({ text: 'Please use the button below to open the link:', buttons: [{ id: 'open_link', text: 'Open Link', type: 'url', url }] });
}

// Convert model-produced links/contact information into actual action buttons.
// Multiple actions use a reply menu, since a native URL CTA carries one URL.
export function formatAgentLinks(reply: string): string {
  if (reply.startsWith('[FALLBACK]')) return reply;
  const interactive = extractInteractiveReply(reply);
  let body: string = interactive?.fullText || reply;
  const actions: Array<{ label: string; url: string }> = [];
  const add = (label: string, url: string) => {
    try {
      const parsed = new URL(url);
      if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) return;
      if (!actions.some(a => a.url === url)) actions.push({ label: label.slice(0, 20), url });
    } catch { /* Never manufacture an invalid action. */ }
  };
  for (const button of interactive?.buttons || []) {
    if ((button.type === 'url' || button.type === 'form') && button.url) add(button.text, button.url);
    if (button.type === 'phone' && button.phone) add('WhatsApp Chat', `https://wa.me/${String(button.phone).replace(/\D/g, '')}`);
  }
  // Match Markdown first, preserving balanced parentheses inside real URLs.
  body = body.replace(/\[([^\]]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/g, (_all, label, url) => {
    add(label, url);
    return label;
  });
  body = body.replace(/https?:\/\/[^\s<>]+/g, raw => {
    let url = raw.replace(/[.,;!?]+$/, '');
    while (url.endsWith(')') && (url.match(/\)/g) || []).length > (url.match(/\(/g) || []).length) url = url.slice(0, -1);
    const label = /maps\.|google.*maps/i.test(url) ? 'View Location' : /pay|payment/i.test(body) ? 'Open Payment Link' : /register|registration/i.test(url) ? 'Register' : 'Open Link';
    add(label, url);
    return '';
  });
  body = body.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, email => {
    add('Email via Gmail', `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}`);
    return email;
  });
  body = body.replace(/(?:\+91[\s-]?)?[6-9]\d{9}\b/g, phone => {
    let digits = phone.replace(/\D/g, '');
    if (digits.length === 10) digits = `91${digits}`;
    add('WhatsApp Chat', `https://wa.me/${digits}`);
    return phone;
  });
  if (!actions.length) return reply;
  const cleaned = body.replace(/\(\s*\)/g, '').replace(/\n{3,}/g, '\n\n').trim() || 'Please use the button below to proceed:';
  if (actions.length === 1 && !interactive?.buttons.some((b: any) => b.type === 'reply')) {
    return JSON.stringify({ text: cleaned.slice(0, 1024), buttons: [{ id: 'open_link', text: actions[0].label, type: 'url', url: actions[0].url }] });
  }
  const buttons = [...(interactive?.buttons.filter((b: any) => b.type === 'reply') || [])];
  for (const action of actions) {
    if (OPEN_ACTION.length + action.url.length > 256 || buttons.length === 3) break;
    buttons.push({ id: `${OPEN_ACTION}${action.url}`, text: action.label, type: 'reply' });
  }
  // A long URL still gets an actionable CTA rather than a broken/truncated ID.
  if (!buttons.length) return JSON.stringify({ text: cleaned.slice(0, 1024), buttons: [{ id: 'open_link', text: actions[0].label, type: 'url', url: actions[0].url }] });
  return JSON.stringify({ text: cleaned.slice(0, 1024), buttons });
}


export function agentButtonsEnabled(agent: any): boolean {
  const metadata = (Array.isArray(agent?.knowledge_base_content) ? agent.knowledge_base_content : [])
    .find((item: any) => item?.type === '__agent_settings');
  return (metadata?.settings || agent?.automation_settings)?.use_buttons !== false;
}

// Enforce the stored preference even if an older system prompt generates JSON.
export function presentAgentReply(reply: string, useButtons: boolean): string {
  if (useButtons) return formatAgentLinks(reply);
  const fallback = reply.startsWith('[FALLBACK]');
  const content = fallback ? reply.slice('[FALLBACK]'.length).trim() : reply;
  const parsed = extractInteractiveReply(content);
  if (!parsed) return reply;
  const actions = parsed.buttons.map((button: any) => {
    const target = button.url || (button.id.startsWith(OPEN_ACTION) ? button.id.slice(OPEN_ACTION.length) : null);
    if (target) {
      try {
        const url = new URL(target);
        if (url.hostname === 'mail.google.com' && url.searchParams.has('to')) return `Email: ${url.searchParams.get('to')}`;
      } catch { /* Keep the original link. */ }
      return `${button.text}: ${target}`;
    }
    if (button.phone) return `${button.text}: ${button.phone}`;
    return button.text;
  });
  return `${fallback ? '[FALLBACK] ' : ''}${parsed.fullText}\n\n${actions.join('\n')}`;
}
