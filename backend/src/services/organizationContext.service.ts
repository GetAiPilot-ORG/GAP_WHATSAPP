import { supabase } from '../config/supabase.js';

export interface ResolvedOrganizationContext {
  organizationId: string;
  role: string;
  memberId?: string;
  isActive: boolean;
}

/**
 * Checks whether an organization possesses an active, valid subscription for GAP WhatsApp.
 */
export async function checkOrganizationSubscription(orgId: string): Promise<boolean> {
  if (!supabase) return true;

  try {
    const { data: org, error: orgErr } = await supabase
      .from('organizations')
      .select('id, is_active, plan_id, plan_status, created_at')
      .eq('id', orgId)
      .maybeSingle();

    if (orgErr || !org) return false;
    if (org.is_active === false) return false;

    // Check organization members for owner user ID
    const { data: ownerMember } = await supabase
      .from('organization_members')
      .select('user_id')
      .eq('organization_id', orgId)
      .eq('role', 'owner')
      .limit(1)
      .maybeSingle();

    const targetUserId = ownerMember?.user_id;
    let sub: any = null;

    if (targetUserId) {
      const { data: s } = await supabase
        .from('app_user_subscriptions')
        .select('plan_id, plan_label, expires_at, status')
        .eq('user_id', targetUserId)
        .maybeSingle();
      sub = s;
    }

    if (!sub) {
      // Fallback: If org is active or no subscription explicitly restricting, allow access
      return org.is_active ?? true;
    }

    const expiresAt = sub.expires_at ? new Date(sub.expires_at).getTime() : 0;
    const isActive = sub.status === 'active' || !sub.expires_at || expiresAt > Date.now();
    if (!isActive) return false;

    const rawPlan = `${sub.plan_id || ''} ${sub.plan_label || ''}`.toLowerCase();
    const isGlobalPlan =
      rawPlan.includes('all_in_one') ||
      rawPlan.includes('bundle') ||
      rawPlan.includes('ultimate') ||
      rawPlan.includes('gap_core') ||
      rawPlan.includes('gap core') ||
      rawPlan.includes('gap_max') ||
      rawPlan.includes('gap_pro') ||
      rawPlan.includes('gap_enterprise') ||
      rawPlan.includes('gap_enterprice') ||
      rawPlan.includes('gap_scale') ||
      rawPlan.includes('enterprise') ||
      rawPlan.includes('enterprice');

    const isOtherPlatformOnly =
      !isGlobalPlan &&
      ['calling', 'call_', 'voice', 'telecalling', 'telegram', 'tg_', 'social', 'crm_'].some(p => rawPlan.includes(p));

    const isWhatsAppPlan =
      !isOtherPlatformOnly &&
      (isGlobalPlan ||
        rawPlan.includes('whatsapp') ||
        rawPlan.includes('wa_') ||
        rawPlan.includes('wp_') ||
        rawPlan.includes('starter') ||
        rawPlan.includes('growth') ||
        rawPlan.includes('pro') ||
        rawPlan.includes('trial'));

    return isWhatsAppPlan;
  } catch (err: any) {
    console.error(`[Subscription Check] Error checking subscription for org ${orgId}:`, err.message);
    return true;
  }
}

export interface DeveloperApiAccessResult {
  allowed: boolean;
  reason: 'eligible_plan' | 'allowlisted' | 'org_inactive' | 'plan_ineligible' | 'subscription_inactive';
  currentPlan: string;
  requiredPlans: ['WP Pro', 'GAP Enterprise'];
}

const DEVELOPER_API_ACCESS_CACHE_TTL_MS = 60_000;
const developerApiAccessCache = new Map<string, { result: DeveloperApiAccessResult; cachedAt: number }>();

export function evictDeveloperApiAccessCache(orgId?: string): void {
  if (orgId) {
    developerApiAccessCache.delete(orgId);
  } else {
    developerApiAccessCache.clear();
  }
}

/**
 * Strictly checks whether a plan ID / label qualifies for Developer API access:
 *  - Individual WhatsApp plan: WP Pro / WA Pro (pro, whatsapp_pro*, wa_pro*, wp_pro*)
 *  - Combo GetAiPilot plan:    GAP Enterprise (enterprise, gap_enterprise, gap_enterprice)
 *
 * Explicitly rejects TG Pro (telegram_monthly), GAP Core, WA Starter, WA Growth, CRM Lite, Free Trial.
 */
export function isPlanEligibleForDeveloperApi(
  planId: string | null | undefined,
  planLabel?: string | null | undefined,
): boolean {
  const id = String(planId || '').trim().toLowerCase();
  const label = String(planLabel || '').trim().toLowerCase();
  if (!id && !label) return false;

  // Exclude non-WhatsApp standalone product plans (e.g., telegram_monthly | TG Pro, crm_standard)
  const isOtherStandaloneProduct =
    id.startsWith('telegram') ||
    id.startsWith('tg_') ||
    id.startsWith('crm_') ||
    label.startsWith('tg ') ||
    label.startsWith('telegram') ||
    label.includes('crm lite') ||
    label.includes('standard crm');
  if (isOtherStandaloneProduct) return false;

  // 1. Combo plan: GAP Enterprise (supports legacy DB spelling "gap_enterprice")
  const isEnterprise =
    id === 'enterprise' ||
    id === 'gap_enterprise' ||
    id === 'gap_enterprice' ||
    id.startsWith('gap_enterprise') ||
    id.startsWith('gap_enterprice') ||
    id.startsWith('whatsapp_enterprise') ||
    label.includes('gap enterprise') ||
    label === 'enterprise';
  if (isEnterprise) return true;

  // 2. Individual WhatsApp Pro plan (WP Pro / WA Pro)
  const isWpPro =
    id === 'pro' ||
    id === 'wa_pro' ||
    id === 'wp_pro' ||
    id === 'whatsapp_pro' ||
    id.startsWith('whatsapp_pro_') ||
    id.startsWith('wa_pro_') ||
    id.startsWith('wp_pro_') ||
    /^(wa|wp|whatsapp)\s+pro\b/.test(label);

  return isWpPro;
}

function formatReadablePlanName(planId?: string | null, planLabel?: string | null): string {
  const cleanLabel = String(planLabel || '').replace(/^\[?"?|"?\]?$/g, '').trim();
  if (cleanLabel) return cleanLabel;
  const id = String(planId || '').trim().toLowerCase();
  if (!id) return 'Free Plan';
  if (id.includes('enterpri')) return 'GAP Enterprise';
  if (id === 'pro' || id.startsWith('whatsapp_pro') || id.startsWith('wa_pro') || id.startsWith('wp_pro')) return 'WP Pro';
  if (id.includes('core')) return 'GAP Core';
  if (id.includes('growth')) return 'WA Growth';
  if (id.includes('starter')) return 'WA Starter';
  if (id.includes('trial')) return 'Free Trial';
  return id;
}

function isOrgAllowlistedForDeveloperApi(orgId: string): boolean {
  const raw = String(process.env.DEVELOPER_API_ALLOWLIST_ORG_IDS || '').trim();
  if (!raw) return false;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(orgId);
}

/**
 * Single source of truth for Developer API & Public /api/v1 plan entitlement.
 * Allowed plans: WP Pro (individual) or GAP Enterprise (combo).
 */
export async function checkDeveloperApiAccess(orgId: string): Promise<DeveloperApiAccessResult> {
  const requiredPlans: ['WP Pro', 'GAP Enterprise'] = ['WP Pro', 'GAP Enterprise'];

  if (isOrgAllowlistedForDeveloperApi(orgId)) {
    return {
      allowed: true,
      reason: 'allowlisted',
      currentPlan: 'Internal Allowlist',
      requiredPlans,
    };
  }

  if (!supabase) {
    return {
      allowed: false,
      reason: 'subscription_inactive',
      currentPlan: 'Unknown',
      requiredPlans,
    };
  }

  const cached = developerApiAccessCache.get(orgId);
  if (cached && Date.now() - cached.cachedAt < DEVELOPER_API_ACCESS_CACHE_TTL_MS) {
    return cached.result;
  }

  const cacheAndReturn = (result: DeveloperApiAccessResult): DeveloperApiAccessResult => {
    if (developerApiAccessCache.size > 5000) developerApiAccessCache.clear();
    developerApiAccessCache.set(orgId, { result, cachedAt: Date.now() });
    return result;
  };

  const { data: org, error: orgErr } = await supabase
    .from('organizations')
    .select('id, is_active, plan_id, plan_status')
    .eq('id', orgId)
    .maybeSingle();

  if (orgErr || !org || org.is_active === false) {
    return cacheAndReturn({
      allowed: false,
      reason: 'org_inactive',
      currentPlan: 'Inactive Organization',
      requiredPlans,
    });
  }

  // Check owner's app_user_subscriptions record
  const { data: ownerMember } = await supabase
    .from('organization_members')
    .select('user_id')
    .eq('organization_id', orgId)
    .eq('role', 'owner')
    .limit(1)
    .maybeSingle();

  let sub: any = null;
  if (ownerMember?.user_id) {
    const { data: subRow } = await supabase
      .from('app_user_subscriptions')
      .select('plan_id, plan_label, expires_at, status')
      .eq('user_id', ownerMember.user_id)
      .maybeSingle();
    sub = subRow || null;
  }

  const nowMs = Date.now();
  const subStatus = String(sub?.status || '').toLowerCase();
  const subNotExpired = !sub?.expires_at || new Date(sub.expires_at).getTime() > nowMs;
  const subActive = Boolean(sub) && subStatus === 'active' && subNotExpired;

  const orgStatus = String(org.plan_status || '').toLowerCase();
  const orgPlanActive = orgStatus === 'active';

  const eligibleViaSub = subActive && isPlanEligibleForDeveloperApi(sub?.plan_id, sub?.plan_label);
  const eligibleViaOrg = orgPlanActive && isPlanEligibleForDeveloperApi(org.plan_id, null);

  if (eligibleViaSub || eligibleViaOrg) {
    const label = eligibleViaSub
      ? formatReadablePlanName(sub?.plan_id, sub?.plan_label)
      : formatReadablePlanName(org.plan_id, null);
    return cacheAndReturn({
      allowed: true,
      reason: 'eligible_plan',
      currentPlan: label,
      requiredPlans,
    });
  }

  const currentPlan = sub
    ? formatReadablePlanName(sub.plan_id, sub.plan_label)
    : formatReadablePlanName(org.plan_id, null);

  return cacheAndReturn({
    allowed: false,
    reason: subActive || orgPlanActive ? 'plan_ineligible' : 'subscription_inactive',
    currentPlan,
    requiredPlans,
  });
}

/**
 * Automatically provisions a default organization and owner membership for a newly registered user.
 */
export async function provisionOrganizationForUser(user: any): Promise<string> {
  const orgName = `${(user.email || 'user').split('@')[0]}'s Workspace`;
  const slug = orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

  const { data: newOrg, error: orgErr } = await supabase
    .from('organizations')
    .insert({
      name: orgName,
      slug: slug,
      plan_id: 'starter',
      plan_status: 'trial',
      is_active: true,
    })
    .select()
    .single();

  if (orgErr) throw orgErr;

  const { error: memberErr } = await supabase.from('organization_members').insert({
    user_id: user.id,
    organization_id: newOrg.id,
    role: 'owner',
    name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Owner',
    email: user.email,
  });

  if (memberErr) throw memberErr;

  await supabase.auth.admin.updateUserById(user.id, {
    user_metadata: { ...user.user_metadata, organization_id: newOrg.id },
  });

  console.log(`[OrganizationContext] Successfully provisioned org ${newOrg.id} for ${user.email}`);
  return newOrg.id;
}

/**
 * Resolves user organization membership, handles email auto-healing,
 * portal role matching, and lazy workspace auto-provisioning.
 */
export async function resolveUserOrganizationContext(params: {
  user: any;
  portal?: string;
  targetOrgId?: string | null;
}): Promise<ResolvedOrganizationContext> {
  const { user, portal = 'owner', targetOrgId } = params;

  if (!supabase) throw new Error('Supabase client is not initialized');

  // 1. Fetch all memberships for this user ID
  let { data: memberRows } = await supabase
    .from('organization_members')
    .select('id, user_id, role, organization_id, is_active')
    .eq('user_id', user.id);

  // 2. Fallback: If no rows found by user.id, check by verified email and auto-heal
  const isEmailVerified = Boolean(
    user.email_confirmed_at ||
      user.user_metadata?.email_verified ||
      user.app_metadata?.provider === 'google'
  );

  if ((!memberRows || memberRows.length === 0) && user.email && isEmailVerified) {
    const { data: byEmail } = await supabase
      .from('organization_members')
      .select('id, user_id, role, organization_id, is_active')
      .ilike('email', user.email);

    if (byEmail && byEmail.length > 0) {
      memberRows = byEmail;
      const unlinked = byEmail.some((m: any) => m.user_id !== user.id);
      if (unlinked) {
        await supabase
          .from('organization_members')
          .update({ user_id: user.id })
          .ilike('email', user.email);
      }
    }
  }

  // 3. Select the most relevant membership
  let member: any = null;
  if (memberRows && memberRows.length > 0) {
    if (targetOrgId) {
      member = memberRows.find((m: any) => m.organization_id === targetOrgId);
    }
    if (!member && portal === 'agent') {
      member =
        memberRows.find((m: any) => m.role === 'agent' && m.is_active) ||
        memberRows.find((m: any) => m.role === 'agent') ||
        memberRows[0];
    } else if (!member) {
      member =
        memberRows.find((m: any) => m.role === 'owner' || m.role === 'admin') ||
        memberRows[0];
    }
  }

  const dbRole = member?.role;

  // 4. Portal-specific validation
  if (portal === 'agent') {
    if (!member) {
      throw new Error('Agent profile was not found');
    }
    if (dbRole !== 'agent') {
      throw new Error('This portal is only for team agents');
    }
    if (member.is_active === false) {
      throw new Error('Agent invitation is pending or expired');
    }
  }

  const effectiveRole = portal === 'agent' ? 'agent' : dbRole || 'owner';
  let orgId = member?.organization_id || targetOrgId || null;

  // 5. Lazy auto-provisioning for owners without an organization
  if (!orgId && effectiveRole !== 'agent') {
    orgId = await provisionOrganizationForUser(user);
  }

  if (!orgId) {
    throw new Error('User does not belong to any organization');
  }

  return {
    organizationId: orgId,
    role: effectiveRole,
    memberId: member?.id,
    isActive: member?.is_active ?? true,
  };
}
