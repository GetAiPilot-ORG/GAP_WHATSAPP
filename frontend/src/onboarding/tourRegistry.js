export const GLOBAL_TOUR_ID = 'global-setup-v1'

const copy = {
    nextBtnText: 'Next',
    prevBtnText: 'Back',
    doneBtnText: 'Done',
}

const step = (selector, title, description, side = 'bottom', align = 'start') => ({
    element: selector,
    popover: { title, description, side, align },
})

export const tours = {
    [GLOBAL_TOUR_ID]: {
        id: GLOBAL_TOUR_ID,
        route: '*',
        ...copy,
        steps: [
            step('[data-tour="sidebar-nav"]', 'Main navigation', 'Navigate across Dashboard, Accounts, Live Chat, Scheduled Meetings, Contacts, AI Agents, Team Members, Flows, Templates, Broadcasts, and WA Link Generator.', 'right'),
            step('[data-tour="account-switcher"]', 'WhatsApp account switcher', 'Switch between connected WhatsApp Business numbers or view all accounts together.', 'right'),
            step('[data-tour="nav-whatsapp-connect"], [data-tour="mobile-menu-button"]', 'Connect WhatsApp', 'Connect an official Meta Cloud API or QR WhatsApp account as your first setup step.', 'right'),
            step('[data-tour="appearance-toggle"]', 'Appearance modes', 'Switch anytime between Light mode, Eye comfort mode, and Dark mode.', 'bottom', 'end'),
            step('[data-tour="notifications-tray"]', 'Notifications & alerts', 'Track wallet recharges, payment updates, and broadcast campaign alerts live.', 'bottom', 'end'),
            step('[data-tour="tour-menu"]', 'Page tours & rules', 'Open this menu anytime to tour the current page, start the full workspace tour, or check WhatsApp 24-hour messaging rules.', 'bottom', 'end'),
        ],
    },
    dashboard: {
        id: 'dashboard',
        route: '/dashboard',
        ...copy,
        steps: [
            step('[data-tour="dashboard-range"]', 'Date range', 'Switch quickly between today, 7-day, and 30-day metrics.', 'bottom'),
            step('[data-tour="dashboard-metrics"]', 'Core metrics', 'Review total messages, inbound customer messages, AI and team replies, and delivery failures at a glance.', 'bottom'),
            step('[data-tour="dashboard-wallet"]', 'Wallet & spend overview', 'Monitor your message wallet balance, monthly spend, and Marketing/Utility breakdown.', 'bottom'),
            step('[data-tour="dashboard-health"]', 'System health & readiness', 'Check connected accounts, inbox activity, active automations, and quick actions.', 'left'),
        ],
    },
    'whatsapp-connect': {
        id: 'whatsapp-connect',
        route: '/whatsapp-connect',
        ...copy,
        steps: [
            step('[data-tour="connect-primary"]', 'Official Meta setup', 'Use Meta Embedded Signup to connect WhatsApp Cloud API through the recommended path.', 'bottom'),
            step('[data-tour="connect-manual"]', 'Manual advanced setup', 'Advanced users can connect directly with a WABA ID and access token.', 'top'),
            step('[data-tour="connect-accounts"]', 'Connected accounts & diagnostics', 'Inspect connected numbers, run health checks, and verify send readiness.', 'top'),
        ],
    },
    'whatsapp-number': {
        id: 'whatsapp-number',
        route: '/whatsapp-number',
        ...copy,
        steps: [
            step('[data-tour="number-tabs"]', 'Choose setup type', 'Request an official dedicated WhatsApp Business number through assisted setup.', 'bottom'),
            step('[data-tour="number-form"]', 'Assisted setup form', 'Submit your business details so the team can process your number setup request.', 'top'),
            step('[data-tour="number-requests"]', 'Request status', 'Track the latest status of your submitted setup requests here.', 'top'),
        ],
    },
    'live-chat': {
        id: 'live-chat',
        route: '/live-chat',
        ...copy,
        steps: [
            step('[data-tour="chat-search"]', 'Search chats', 'Find any conversation quickly by customer name or phone number.', 'bottom'),
            step('[data-tour="chat-filters"]', 'Chat filters', 'Filter inbox conversations by status, AI agent state, unread, or assigned owner.', 'bottom'),
            step('[data-tour="chat-header"]', 'Chat controls & 24-hour window', 'Manage assignment, toggle the AI agent on/off, check WhatsApp rules, and view the reply window.', 'bottom'),
            step('[data-tour="chat-composer"]', 'Reply box & template sender', 'Send free-form replies inside the 24-hour window, or send an approved template to start or reopen a chat.', 'top'),
        ],
    },
    'scheduled-meetings': {
        id: 'scheduled-meetings',
        route: '/scheduled-meetings',
        ...copy,
        steps: [
            step('[data-tour="meetings-tabs"]', 'Meetings workspace', 'Switch between your upcoming Meetings list, Client preview, and Booking settings.', 'bottom'),
            step('[data-tour="meetings-booking-link"]', 'Shareable booking link', 'Copy your public booking link, share on WhatsApp or email, generate a QR code, or embed it on your site.', 'bottom'),
            step('[data-tour="meetings-summary"]', 'Booking summary', 'Monitor total bookings, today’s schedule, and upcoming meetings this week.', 'bottom'),
            step('[data-tour="meetings-create"]', 'Create meeting link', 'Create a new scheduling link with Google Meet, Zoom, Microsoft Teams, or Jitsi Meet.', 'bottom', 'end'),
        ],
    },
    contacts: {
        id: 'contacts',
        route: '/contacts',
        ...copy,
        steps: [
            step('[data-tour="contacts-import"]', 'Import CSV', 'Upload contacts in bulk. Extra CSV columns automatically become custom fields.', 'bottom'),
            step('[data-tour="contacts-add"]', 'Add contact', 'Save a single customer contact manually.', 'bottom'),
            step('[data-tour="contacts-filters"]', 'Search & filters', 'Narrow contacts by name, phone, tags, connected account, or custom fields.', 'bottom'),
            step('[data-tour="contacts-table"]', 'Contact directory', 'Open any contact profile from the table. Remember: first outbound message requires an approved template.', 'top'),
        ],
    },
    'bot-agents': {
        id: 'bot-agents',
        route: '/bot-agents',
        ...copy,
        steps: [
            step('[data-tour="agents-create"]', 'Create AI agent', 'Create and train a WhatsApp AI assistant with custom instructions and Google Calendar sync.', 'bottom'),
            step('[data-tour="agents-api"]', 'API settings', 'Configure your AI provider key before enabling automated replies.', 'bottom'),
            step('[data-tour="agents-knowledge"]', 'Knowledge sync', 'Upload PDF, DOCX, TXT, or CSV documents so agents answer using your real business info.', 'left'),
            step('[data-tour="agents-list"]', 'Agent cards', 'Configure policies, test saved agents live, and check synced docs and active status.', 'top'),
        ],
    },
    'team-members': {
        id: 'team-members',
        route: '/team-members',
        ...copy,
        steps: [
            step('[data-tour="team-invite"]', 'Invite team member', 'Invite agents or admins and assign workspace access.', 'bottom', 'end'),
            step('[data-tour="team-stats"]', 'Team overview', 'See total members, online vs offline agents, and assigned conversations.', 'bottom'),
            step('[data-tour="team-filters"]', 'Search & role filters', 'Filter members by name, email, role (Owner/Admin/Agent), or online status.', 'bottom'),
            step('[data-tour="team-list"]', 'Member roster', 'Click any member to inspect active chats, resend invites, change roles, or remove access.', 'top'),
        ],
    },
    'flow-builder': {
        id: 'flow-builder',
        route: '/flow-builder',
        ...copy,
        steps: [
            step('[data-tour="flows-create"]', 'Create flow', 'Start a visual WhatsApp automation flow from scratch.', 'bottom'),
            step('[data-tour="flows-templates"]', 'Flow templates', 'Launch faster with a ready-made automation template.', 'bottom'),
            step('[data-tour="flows-list"]', 'Your flows', 'Manage live/paused status, duplicates, node counts, triggers, and run history.', 'top'),
            step('[data-tour="flow-editor-sidebar"]', 'Drag blocks', 'Drag triggers, message blocks, inputs, Google Sheets, and HTTP API nodes onto the canvas.', 'right'),
            step('[data-tour="flow-editor-canvas"]', 'Flow canvas', 'Connect blocks to build conversation paths, then test, save draft, and publish.', 'left'),
        ],
    },
    templates: {
        id: 'templates',
        route: '/templates',
        ...copy,
        steps: [
            step('[data-tour="templates-create"]', 'New template', 'Create a Meta-approved template required to initiate new conversations or reopen closed 24-hour windows.', 'bottom'),
            step('[data-tour="templates-filters"]', 'Status filters', 'Filter approved, pending, rejected, and draft templates.', 'bottom'),
            step('[data-tour="templates-library-search"]', 'Industry library', 'Browse ready-made industry templates and add one to your account in seconds.', 'bottom'),
        ],
    },
    broadcast: {
        id: 'broadcast',
        route: '/broadcast',
        ...copy,
        steps: [
            step('[data-tour="broadcast-tabs"]', 'Campaign workspace', 'Switch between creating a new campaign and reviewing campaign history & delivery reports.', 'bottom'),
            step('[data-tour="broadcast-stepper"]', 'Step-by-step builder', 'Complete Setup, Audience, Message, and Review & Launch in 4 short steps.', 'bottom'),
            step('[data-tour="broadcast-recipients"]', 'Recipients', 'Choose saved contacts, tags, all contacts, or upload a CSV file.', 'bottom'),
            step('[data-tour="broadcast-template"]', 'Approved template', 'Select a Meta-approved template and map dynamic variables.', 'bottom'),
            step('[data-tour="broadcast-cost"]', 'Cost estimate & launch', 'Review estimated wallet spend, balance after launch, and launch now or schedule.', 'top'),
            step('[data-tour="broadcast-send"]', 'Send or schedule', 'Confirm and dispatch the campaign immediately or schedule it for later.', 'top'),
        ],
    },
    'wa-link-generator': {
        id: 'wa-link-generator',
        route: '/wa-link-generator',
        ...copy,
        steps: [
            step('[data-tour="links-phone"]', 'WhatsApp number', 'Pick your country code and enter the WhatsApp number for the click-to-chat link.', 'bottom'),
            step('[data-tour="links-message"]', 'Custom pre-filled message', 'Add a greeting or use a quick snippet that automatically fills when customers tap your link.', 'bottom'),
            step('[data-tour="links-generate"]', 'Generate & share', 'Create the link, copy it, share directly, or test it in WhatsApp.', 'top'),
            step('[data-tour="links-preview"]', 'Live phone preview', 'Preview how your pre-filled message appears inside WhatsApp before sharing.', 'left'),
        ],
    },
    'developer-api': {
        id: 'developer-api',
        route: '/developer-api',
        ...copy,
        steps: [
            step('[data-tour="dev-base-url"]', 'Base URL & sidebar pin', 'Copy your Public API v1 Base URL and pin or hide Developer API from the main sidebar anytime.', 'bottom', 'end'),
            step('[data-tour="dev-telemetry"]', 'Live telemetry rail', 'Track active keys, webhooks, recent API calls, and HTTP success rate at a glance.', 'bottom'),
            step('[data-tour="dev-tabs"]', 'Developer sections', 'Switch between API Keys, Webhooks, Request Logs, and Quickstart & Docs.', 'bottom'),
            step('[data-tour="dev-primary-action"]', 'Create API key / webhook', 'Issue least-privilege Bearer API keys or register HMAC-SHA256 webhook endpoints.', 'bottom', 'end'),
        ],
    },
    billing: {
        id: 'billing',
        route: '/billing',
        ...copy,
        steps: [
            step('[data-tour="billing-wallet"]', 'Message wallet', 'Check your available wallet balance used for template and broadcast charges.', 'bottom'),
            step('[data-tour="billing-recharge"]', 'Recharge wallet', 'Add funds anytime using secure Razorpay checkout.', 'bottom'),
            step('[data-tour="billing-plans"]', 'Subscription plans', 'Switch between Monthly/Yearly billing, compare plans, or upgrade/downgrade access.', 'top'),
            step('[data-tour="billing-activity"]', 'Billing activity', 'Track subscription invoices, scheduled downgrades, and recent wallet transactions.', 'top'),
        ],
    },
    settings: {
        id: 'settings',
        route: '/settings',
        ...copy,
        steps: [
            step('[data-tour="settings-notifications"]', 'Notifications', 'Configure incoming-message alerts, desktop notifications, and sound preferences.', 'bottom'),
            step('[data-tour="settings-knowledge"]', 'Knowledge base', 'Upload and manage reusable business documents used by AI agents.', 'top'),
            step('[data-tour="settings-integrations"]', 'Integrations', 'Connect Google Calendar, set your default video meeting platform (Google Meet, Zoom, Teams, Jitsi), and access built-in tools.', 'top'),
            step('[data-tour="settings-developer"]', 'Developer API shortcut', 'Toggle Developer API visibility in the main sidebar and jump straight to the Developer Portal.', 'top'),
        ],
    },
    help: {
        id: 'help',
        route: '/help',
        ...copy,
        steps: [
            step('[data-tour="help-search"]', 'Search help', 'Enter any feature name to find concise answers instantly.', 'bottom'),
            step('[data-tour="help-categories"]', 'Categories', 'Browse guides and troubleshooting topics by area.', 'bottom'),
            step('[data-tour="help-faqs"]', 'FAQs', 'Expand any question to read step-by-step guidance.', 'top'),
            step('[data-tour="help-support"]', 'Contact support', 'Reach out directly if you need hands-on assistance.', 'top'),
        ],
    },
}

export function getTourForPath(pathname) {
    if (!pathname) return null
    if (pathname.startsWith('/templates/new')) return null
    if (pathname.startsWith('/templates/industries')) return tours.templates
    if (pathname.startsWith('/broadcast/history')) return tours.broadcast
    const key = pathname.replace(/^\//, '').split('/')[0] || 'dashboard'
    return tours[key] || null
}

export function getGlobalTour() {
    return tours[GLOBAL_TOUR_ID]
}
