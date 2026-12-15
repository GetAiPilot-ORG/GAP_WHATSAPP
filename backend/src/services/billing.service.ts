import { supabase } from '../config/supabase.js';

const PLAN_RANKS: Record<string, number> = {
    free: 0,
    starter: 10,
    growth: 20,
    pro: 30,
    enterprise: 40,
};

const NON_WHATSAPP_PREFIXES = [
    'calling', 'call_', 'voice', 'telecalling',
    'telegram', 'tg_', 'social', 'spstarter', 'spgrowth', 'slite', 'sgrowth', 'crm_'
];

function parsePlanList(raw: any): string[] {
    if (!raw) return [];
    const s = String(raw).trim();
    if (!s) return [];
    if (s.startsWith('[') && s.endsWith(']')) {
        try {
            const parsed = JSON.parse(s);
            if (Array.isArray(parsed)) return parsed.map(v => String(v || '').trim()).filter(Boolean);
        } catch {
            // fall through
        }
    }
    return [s];
}

function isGlobalBundlePlan(value: string): boolean {
    return (
        value.includes('enterprise') ||
        value.includes('enterprice') ||
        value.includes('gap_scale') ||
        value.includes('gap_core') ||
        value.includes('gap core') ||
        value.includes('gap_max') ||
        value.includes('all_in_one') ||
        value.includes('bundle') ||
        value.includes('ultimate')
    );
}

function normalizeSingleWhatsappPlanId(raw: any): string | null {
    const value = String(raw || '').trim().toLowerCase();
    if (!value || value === 'free' || value === 'free_trial' || value.includes('trial')) {
        return value === 'free' || value.includes('trial') ? 'free' : null;
    }

    if (!isGlobalBundlePlan(value) && NON_WHATSAPP_PREFIXES.some(prefix => value.includes(prefix))) {
        return null;
    }

    if (value.includes('enterprise') || value.includes('enterprice') || value.includes('gap_scale') || value.includes('ultimate') || value.includes('gap_max')) return 'enterprise';
    if (value === 'pro' || value.includes('whatsapp_pro') || value.includes('wa_pro') || value.includes('wp_pro') || value.includes('whatsapp_premium')) return 'pro';
    if (value.includes('gap_core') || value.includes('gap core') || value.includes('all_in_one') || value.includes('bundle') || value === 'growth' || value.includes('whatsapp_growth') || value.includes('wa_growth') || value.includes('wp_growth')) return 'growth';
    if (value === 'starter' || value.includes('whatsapp_starter') || value.includes('wa_starter') || value.includes('wp_starter')) return 'starter';
    return null;
}

export function normalizeWhatsappPlanId(planId: any): string | null {
    const items = parsePlanList(planId);
    if (!items.length) return null;
    const normalized = items
        .map(normalizeSingleWhatsappPlanId)
        .filter((id): id is string => !!id && PLAN_RANKS[id] !== undefined)
        .sort((a, b) => PLAN_RANKS[b] - PLAN_RANKS[a]);
    return normalized[0] || null;
}

export async function getOrganizationPlanLimits(organizationId: string) {
    const { data: org } = await supabase
        .from('organizations')
        .select('plan_id')
        .eq('id', organizationId)
        .maybeSingle();

    const { data: owner } = await supabase
        .from('organization_members')
        .select('user_id')
        .eq('organization_id', organizationId)
        .eq('role', 'owner')
        .maybeSingle();

    const [{ data: subscription }, { data: ownerProf }] = owner?.user_id
        ? await Promise.all([
            supabase
                .from('app_user_subscriptions')
                .select('plan_id, status, subscription_status, expires_at')
                .eq('user_id', owner.user_id)
                .maybeSingle(),
            supabase
                .from('profiles')
                .select('is_admin, role')
                .eq('id', owner.user_id)
                .maybeSingle(),
        ])
        : [{ data: null }, { data: null }];

    const ownerRole = String(ownerProf?.role || '').toLowerCase();
    const isOwnerAdmin = Boolean(ownerProf?.is_admin) || ownerRole === 'admin';
    const isOwnerTester = !isOwnerAdmin && ownerRole === 'tester';

    const subStatus = String(subscription?.status || subscription?.subscription_status || '').toLowerCase();
    const subscriptionActive = Boolean(
        subscription &&
        (subStatus === '' || ['active', 'trial', 'prepaid', 'captured', 'trialing', 'authenticated'].includes(subStatus)) &&
        (!subscription.expires_at || new Date(subscription.expires_at).getTime() > Date.now())
    );
    const planId = isOwnerAdmin
        ? 'enterprise'
        : isOwnerTester
            ? 'growth'
            : subscriptionActive
                ? normalizeWhatsappPlanId(subscription?.plan_id)
                : null;
    const { data: plan } = planId
        ? await supabase
            .from('whatsapp_subscription_plans')
            .select('id, name, limits')
            .eq('id', planId)
            .maybeSingle()
        : { data: null };

    return {
        plan_id: plan?.id || planId,
        plan_name: plan?.name || 'No active plan',
        limits: plan?.limits || {},
    };
}

export async function enforcePlanResourceLimit(params: {
    organization_id: string;
    resource: 'contacts' | 'flows' | 'ai_agents' | 'agents' | 'numbers';
    table: string;
    countColumn?: string;
    filters?: Record<string, any>;
    label: string;
}) {
    const planInfo = await getOrganizationPlanLimits(params.organization_id);
    const limit = Number(planInfo.limits?.[params.resource] ?? -1);
    if (limit < 0) return { allowed: true, limit, used: 0, plan: planInfo };

    let query = supabase
        .from(params.table)
        .select(params.countColumn || 'id', { count: 'exact', head: true })
        .eq('organization_id', params.organization_id);

    for (const [key, value] of Object.entries(params.filters || {})) {
        if (Array.isArray(value)) query = query.in(key, value);
        else query = query.eq(key, value);
    }

    const { count, error } = await query;
    if (error) throw error;
    const used = Number(count || 0);

    if (used >= limit) {
        const err: any = new Error(`${params.label} limit reached for ${planInfo.plan_name} plan (${used}/${limit}). Upgrade your plan to add more.`);
        err.statusCode = 402;
        err.limit = { resource: params.resource, used, limit, plan: planInfo };
        throw err;
    }

    return { allowed: true, limit, used, plan: planInfo };
}

export async function enforceWhatsAppCloudNumberLimit(organizationId: string, phoneNumberId: string) {
    const { data: existingAccount, error: existingAccountErr } = await supabase
        .from('w_wa_accounts')
        .select('id')
        .eq('organization_id', organizationId)
        .eq('phone_number_id', phoneNumberId)
        .maybeSingle();
    if (existingAccountErr) throw existingAccountErr;
    if (existingAccount?.id) return existingAccount;

    const planInfo = await getOrganizationPlanLimits(organizationId);
    const limit = Number(planInfo.limits?.numbers ?? -1);
    if (limit < 0) return null;

    const { count, error } = await supabase
        .from('w_wa_accounts')
        .select('id', { count: 'exact', head: true })
        .eq('organization_id', organizationId)
        .in('status', ['connected', 'active'])
        .not('whatsapp_business_account_id', 'is', null);
    if (error) throw error;

    const used = Number(count || 0);
    if (used >= limit) {
        const err: any = new Error(`WhatsApp number limit reached for ${planInfo.plan_name} plan (${used}/${limit}). Upgrade your plan to add more.`);
        err.statusCode = 402;
        err.limit = { resource: 'numbers', used, limit, plan: planInfo };
        throw err;
    }

    return null;
}
