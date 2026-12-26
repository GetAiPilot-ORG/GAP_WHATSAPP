import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.resolve(__dirname, '../dist');

const BASE_URL = 'https://wb.getaipilot.in';

export const STATIC_ROUTES = [
  {
    route: '/',
    title: 'GAP WhatsApp Pilot — WhatsApp Business API Automation',
    description:
      'Automate WhatsApp with GAP WhatsApp Pilot. Build chat flows, manage a multi-agent inbox, send broadcasts, and sync Google Calendar via the Meta Cloud API.',
    h1: 'Enterprise WhatsApp Automation & Intelligent Scheduling',
    intro:
      'Build conversational flows, route support chats to a multi-agent desk, broadcast Meta-approved campaigns, and sync appointments directly into Google Calendar.',
  },
  {
    route: '/privacy-policy',
    title: 'Privacy Policy — GAP WhatsApp Pilot by GetAiPilot',
    description:
      'Read the GAP WhatsApp Pilot privacy policy covering Meta Cloud API data, WhatsApp messaging data, account information, retention, and user data rights.',
    h1: 'GAP WhatsApp Pilot Privacy Policy',
    intro:
      'Learn how GAP WhatsApp Pilot collects, uses, stores, and protects your account information and WhatsApp Business data.',
  },
  {
    route: '/terms',
    title: 'Terms of Service — GAP WhatsApp Pilot by GetAiPilot',
    description:
      'Review the GAP WhatsApp Pilot terms of service, acceptable use rules, billing terms, and Meta WhatsApp Business Platform compliance requirements.',
    h1: 'GAP WhatsApp Pilot Terms of Service',
    intro:
      'Review the terms, platform compliance rules, and service conditions governing your use of GAP WhatsApp Pilot.',
  },
  {
    route: '/login',
    title: 'Sign In to GAP WhatsApp Pilot — WhatsApp Automation',
    description:
      'Sign in to your GAP WhatsApp Pilot workspace to manage WhatsApp chat flows, live inbox conversations, broadcasts, and Google Calendar scheduling.',
    h1: 'Sign In to GAP WhatsApp Pilot',
    intro:
      'Access your WhatsApp automation workspace, multi-agent inbox, broadcast campaigns, and scheduling tools.',
  },
];

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/"/g, '&quot;');
}

function validateRouteSpec(spec) {
  if (spec.title.length < 40 || spec.title.length > 70) {
    throw new Error(
      `Title length out of range for ${spec.route}: ${spec.title.length} chars ("${spec.title}")`
    );
  }
  if (spec.description.length < 110 || spec.description.length > 170) {
    throw new Error(
      `Description length out of range for ${spec.route}: ${spec.description.length} chars`
    );
  }
}

function upsertMetaByName(html, name, content) {
  const safe = escapeAttr(content);
  const tag = `<meta name="${name}" content="${safe}" />`;
  const re = new RegExp(`<meta\\s+name="${name}"\\s+content="[^"]*"\\s*\\/?>`, 'i');
  if (re.test(html)) return html.replace(re, tag);
  return html.replace(/<title>[\s\S]*?<\/title>/i, (m) => `${m}\n    ${tag}`);
}

function upsertMetaByProperty(html, property, content) {
  const safe = escapeAttr(content);
  const tag = `<meta property="${property}" content="${safe}" />`;
  const re = new RegExp(`<meta\\s+property="${property}"\\s+content="[^"]*"\\s*\\/?>`, 'i');
  if (re.test(html)) return html.replace(re, tag);
  return html.replace(/<meta\s+name="description"[^>]*>/i, (m) => `${m}\n    ${tag}`);
}

function upsertLinkCanonical(html, href) {
  const safe = escapeAttr(href);
  const tag = `<link rel="canonical" href="${safe}" />`;
  const re = /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i;
  if (re.test(html)) return html.replace(re, tag);
  return html.replace(/<meta\s+name="description"[^>]*>/i, (m) => `${m}\n    ${tag}`);
}

function upsertNamedMeta(html, name, content) {
  // for twitter:* which use name=
  const safe = escapeAttr(content);
  const tag = `<meta name="${name}" content="${safe}" />`;
  const re = new RegExp(`<meta\\s+name="${name}"\\s+content="[^"]*"\\s*\\/?>`, 'i');
  if (re.test(html)) return html.replace(re, tag);
  return html;
}

export function renderRouteHtml(templateHtml, spec) {
  validateRouteSpec(spec);

  const canonicalUrl = spec.route === '/' ? `${BASE_URL}/` : `${BASE_URL}${spec.route}`;
  const safeTitle = escapeHtml(spec.title);
  const safeTitleAttr = escapeAttr(spec.title);
  const safeDescAttr = escapeAttr(spec.description);
  const safeCanonical = escapeAttr(canonicalUrl);

  let html = templateHtml;

  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
  html = upsertMetaByName(html, 'description', spec.description);
  html = upsertLinkCanonical(html, canonicalUrl);

  // Open Graph
  html = upsertMetaByProperty(html, 'og:title', spec.title);
  html = upsertMetaByProperty(html, 'og:description', spec.description);
  html = upsertMetaByProperty(html, 'og:url', canonicalUrl);
  html = upsertMetaByProperty(html, 'og:type', 'website');

  // Twitter (insert if missing; place after og tags block)
  const twitterTags = [
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:url" content="${safeCanonical}" />`,
    `<meta name="twitter:title" content="${safeTitleAttr}" />`,
    `<meta name="twitter:description" content="${safeDescAttr}" />`,
  ];
  const hasTwitter = /<meta\s+name="twitter:title"/i.test(html);
  if (hasTwitter) {
    html = upsertNamedMeta(html, 'twitter:card', 'summary_large_image');
    html = upsertNamedMeta(html, 'twitter:url', canonicalUrl);
    html = upsertNamedMeta(html, 'twitter:title', spec.title);
    html = upsertNamedMeta(html, 'twitter:description', spec.description);
  } else {
    html = html.replace(/<meta\s+property="og:type"[^>]*>/i, (m) => `${m}\n    ${twitterTags.join('\n    ')}`);
  }

  const shellMarkup =
    `<div id="root" data-static-shell="true">` +
    `<main style="max-width:760px;margin:48px auto;padding:0 20px;font-family:Outfit,'Plus Jakarta Sans',system-ui,-apple-system,sans-serif;color:#1f2937;">` +
    `<h1 style="font-size:28px;line-height:1.25;margin:0 0 12px;font-weight:700;">${escapeHtml(spec.h1)}</h1>` +
    `<p style="font-size:15px;line-height:1.6;margin:0;color:#4b5563;">${escapeHtml(spec.intro)}</p>` +
    `</main>` +
    `</div>`;

  if (!/<div\s+id="root"[^>]*>[\s\S]*?<\/div>/i.test(html)) {
    throw new Error('Could not locate <div id="root">...</div> in dist/index.html');
  }
  html = html.replace(/<div\s+id="root"[^>]*>[\s\S]*?<\/div>/i, shellMarkup);

  return html;
}

function main() {
  const indexPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Missing build output at ${indexPath}. Run "vite build" first.`);
  }

  const templateHtml = fs.readFileSync(indexPath, 'utf8');

  for (const spec of STATIC_ROUTES) {
    const rendered = renderRouteHtml(templateHtml, spec);
    const targetPath =
      spec.route === '/'
        ? indexPath
        : path.join(distDir, spec.route.replace(/^\/+/, ''), 'index.html');

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, rendered, 'utf8');
    console.log(
      `✓ Generated ${path.relative(distDir, targetPath)} (title=${spec.title.length}c, desc=${spec.description.length}c, canonical=${spec.route})`
    );
  }
}

main();
