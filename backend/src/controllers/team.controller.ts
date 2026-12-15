import { Response } from 'express';
import { supabase } from '../config/supabase.js';
import { enforcePlanResourceLimit } from '../services/billing.service.js';
import { encryptToken, decryptToken } from '../utils/crypto.js';
import { getIO } from '../config/socket.js';
import { reassignPendingChats } from '../services/assignment.service.js';

import { 
    createInviteToken, 
    hashInviteToken, 
    createTemporaryPassword, 
    getInviteExpiryDate, 
    getFrontendBaseUrl, 
    getMemberInviteState, 
    sendTeamInviteEmail 
} from '../utils/team.js';

export async function getMembers(req: any, res: Response) {
    const orgId = req.organization_id;
    try {
        const { data, error } = await supabase
            .from('organization_members')
            .select('*')
            .eq('organization_id', orgId)
            .order('created_at', { ascending: true });

        if (error) throw error;

        // Fetch active chats count for each agent in this org
        const { data: convCounts } = await supabase
            .from('w_conversations')
            .select('assigned_to')
            .eq('organization_id', orgId)
            .eq('status', 'open');

        const activeChatsMap: Record<string, number> = {};
        if (convCounts) {
            for (const c of convCounts) {
                if (c.assigned_to) {
                    activeChatsMap[c.assigned_to] = (activeChatsMap[c.assigned_to] || 0) + 1;
                }
            }
        }

        // Fetch last active timestamp for each agent in this org
        const enrichedMembers = await Promise.all((data || []).map(async (member: any) => {
            let lastActiveAt = member.invite_accepted_at || member.created_at;
            
            if (member.user_id) {
                const { data: lastMsg } = await supabase
                    .from('w_messages')
                    .select('created_at')
                    .eq('organization_id', orgId)
                    .eq('sender_user_id', member.user_id)
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();

                if (lastMsg?.created_at) {
                    lastActiveAt = lastMsg.created_at;
                }
            }

            const now = new Date();
            const todayStr = now.toISOString().split('T')[0];

            let onlineTimeToday = member.online_time_today || 0;
            if (member.last_reset_date !== todayStr) {
                onlineTimeToday = 0;
            }

            if (member.is_online && member.last_online_at) {
                const lastOnline = new Date(member.last_online_at);
                const diffMs = now.getTime() - lastOnline.getTime();
                const diffSecs = Math.max(0, Math.floor(diffMs / 1000));
                onlineTimeToday += diffSecs;
            }

            const {
                invite_temp_password_encrypted,
                invite_token_hash,
                ...safeMember
            } = member;

            return {
                ...safeMember,
                invite_status: getMemberInviteState(member),
                active_chats_count: member.user_id ? (activeChatsMap[member.user_id] || 0) : 0,
                last_active_at: lastActiveAt,
                online_time_today: onlineTimeToday
            };
        }));

        res.json(enrichedMembers);
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
}

export async function inviteMember(req: any, res: Response) {
    const orgId = req.organization_id;
    const { email, name, role, password } = req.body;
    const normalizedEmail = String(email || '').trim().toLowerCase();

    if (!normalizedEmail || !name || !password) return res.status(400).json({ error: 'Email, name and password are required' });

    try {
        const inviteToken = createInviteToken();
        const inviteExpiresAt = getInviteExpiryDate();
        const temporaryPassword = password || createTemporaryPassword();

        const { data: existing } = await supabase
            .from('organization_members')
            .select('*')
            .eq('organization_id', orgId)
            .ilike('email', normalizedEmail)
            .maybeSingle();

        if (!existing?.id) {
            await enforcePlanResourceLimit({
                organization_id: orgId,
                resource: 'agents',
                table: 'organization_members',
                filters: { role: ['agent', 'admin'] },
                label: 'Team member',
            });
        }

        let userId: string;
        if (existing?.user_id) {
            userId = existing.user_id;
            const { error: updateErr } = await supabase.auth.admin.updateUserById(userId, {
                password: temporaryPassword,
                email_confirm: true,
                user_metadata: { organization_id: orgId, role: role || 'agent', name }
            });
            if (updateErr) throw updateErr;
        } else {
            const { data: inviteData, error: inviteErr } = await supabase.auth.admin.createUser({
                email: normalizedEmail,
                password: temporaryPassword,
                email_confirm: true,
                user_metadata: { organization_id: orgId, role, name }
            });

            if (inviteErr) {
                if (inviteErr.message.includes('already been registered') || inviteErr.status === 422) {
                    let page = 1;
                    let existingUser;
                    while (true) {
                        const { data: users, error: listErr } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
                        if (listErr) throw listErr;
                        if (!users?.users?.length) break;

                        existingUser = users.users.find((u: any) => u.email?.toLowerCase() === normalizedEmail);
                        if (existingUser) break;

                        if (users.users.length < 1000) break;
                        page++;
                    }

                    if (!existingUser) throw new Error('User already registered but could not be found');
                    userId = existingUser.id;

                    const { error: updateErr } = await supabase.auth.admin.updateUserById(userId, {
                        password: temporaryPassword,
                        email_confirm: true,
                        user_metadata: {
                            ...(existingUser.user_metadata || {}),
                            organization_id: orgId,
                            role: role || 'agent',
                            name
                        }
                    });
                    if (updateErr) throw updateErr;
                } else {
                    throw inviteErr;
                }
            } else {
                userId = inviteData.user.id;
            }
        }

        const memberPayload = {
            organization_id: orgId,
            user_id: userId,
            email: normalizedEmail,
            name,
            role: role || 'agent',
            is_active: false,
            invite_token_hash: hashInviteToken(inviteToken),
            invite_expires_at: inviteExpiresAt.toISOString(),
            invite_sent_at: new Date().toISOString(),
            invite_accepted_at: null,
            invite_temp_password_encrypted: encryptToken(temporaryPassword)
        };

        const memberQuery = existing?.id
            ? supabase.from('organization_members').update(memberPayload).eq('id', existing.id).eq('organization_id', orgId)
            : supabase.from('organization_members').insert(memberPayload);

        const { error: insertErr } = await memberQuery;

        if (insertErr) throw insertErr;

        try {
            const inviteLink = `${getFrontendBaseUrl()}/accept-invite?token=${encodeURIComponent(inviteToken)}`;
            await sendTeamInviteEmail({
                email: normalizedEmail,
                name,
                role: role || 'agent',
                password: temporaryPassword,
                inviteLink,
                expiresAt: inviteExpiresAt
            });
        } catch (mailErr) {
            console.error("Failed to send invitation email:", mailErr);
        }

        res.json({ success: true, message: 'Member invited successfully and email sent', expires_at: inviteExpiresAt.toISOString() });
    } catch (err: any) {
        res.status(err.statusCode || 500).json({ error: err.message, limit: err.limit });
    }
}

export async function acceptInvite(req: any, res: Response) {
    const { token } = req.body || {};
    if (!token) return res.status(400).json({ error: 'Invitation token is required' });

    try {
        const tokenHash = hashInviteToken(String(token));
        const { data: member, error } = await supabase
            .from('organization_members')
            .select('*')
            .eq('invite_token_hash', tokenHash)
            .maybeSingle();

        if (error) throw error;
        if (!member) return res.status(404).json({ error: 'Invitation link is invalid or has already been used' });
        if (member.invite_accepted_at) return res.status(409).json({ error: 'Invitation has already been accepted' });

        const expiresAt = member.invite_expires_at ? new Date(member.invite_expires_at) : null;
        if (!expiresAt || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
            await supabase.from('organization_members').update({ is_active: false }).eq('id', member.id);
            return res.status(410).json({ error: 'Invitation link has expired. Please ask your admin to resend it.' });
        }

        const temporaryPassword = member.invite_temp_password_encrypted
            ? decryptToken(member.invite_temp_password_encrypted)
            : null;

        if (!temporaryPassword) {
            return res.status(400).json({ error: 'Invitation is missing login credentials. Please ask your admin to resend it.' });
        }

        const { error: updateErr } = await supabase
            .from('organization_members')
            .update({
                is_active: true,
                invite_accepted_at: new Date().toISOString(),
                invite_token_hash: null
            })
            .eq('id', member.id);

        if (updateErr) throw updateErr;

        res.json({
            success: true,
            email: member.email,
            password: temporaryPassword,
            role: member.role || 'agent'
        });
    } catch (err: any) {
        console.error('Accept invitation error:', err);
        res.status(500).json({ error: err.message || 'Failed to accept invitation' });
    }
}

export async function resendInvite(req: any, res: Response) {
    const orgId = req.organization_id;
    const { id } = req.params;

    try {
        const { data: member, error: memberErr } = await supabase
            .from('organization_members')
            .select('*')
            .eq('id', id)
            .eq('organization_id', orgId)
            .maybeSingle();

        if (memberErr) throw memberErr;
        if (!member) return res.status(404).json({ error: 'Member not found' });
        if (member.role === 'owner') return res.status(400).json({ error: 'Owner invitations cannot be resent' });
        if (getMemberInviteState(member) === 'active') return res.status(400).json({ error: 'This member is already active' });

        const inviteToken = createInviteToken();
        const inviteExpiresAt = getInviteExpiryDate();
        
        // Retain the custom password originally configured for this member
        const existingPassword = member.invite_temp_password_encrypted
            ? decryptToken(member.invite_temp_password_encrypted)
            : null;
        const temporaryPassword = req.body?.password || existingPassword || createTemporaryPassword();

        const { error: authErr } = await supabase.auth.admin.updateUserById(member.user_id, {
            password: temporaryPassword,
            email_confirm: true,
            user_metadata: {
                organization_id: orgId,
                role: member.role || 'agent',
                name: member.name
            }
        });
        if (authErr) throw authErr;

        const { error: updateErr } = await supabase
            .from('organization_members')
            .update({
                is_active: false,
                invite_token_hash: hashInviteToken(inviteToken),
                invite_expires_at: inviteExpiresAt.toISOString(),
                invite_sent_at: new Date().toISOString(),
                invite_accepted_at: null,
                invite_temp_password_encrypted: encryptToken(temporaryPassword)
            })
            .eq('id', member.id)
            .eq('organization_id', orgId);

        if (updateErr) throw updateErr;

        const inviteLink = `${getFrontendBaseUrl()}/accept-invite?token=${encodeURIComponent(inviteToken)}`;
        await sendTeamInviteEmail({
            email: member.email,
            name: member.name || member.email,
            role: member.role || 'agent',
            password: temporaryPassword,
            inviteLink,
            expiresAt: inviteExpiresAt
        });

        res.json({ success: true, message: 'Invitation resent', expires_at: inviteExpiresAt.toISOString() });
    } catch (err: any) {
        console.error('Resend invitation error:', err);
        res.status(500).json({ error: err.message || 'Failed to resend invitation' });
    }
}

export async function updateMember(req: any, res: Response) {
    const orgId = req.organization_id;
    const { id } = req.params;
    const { role, is_active, name } = req.body;

    try {
        const { error } = await supabase
            .from('organization_members')
            .update({ role, is_active, name })
            .eq('id', id)
            .eq('organization_id', orgId);

        if (error) throw error;
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
}

export async function deleteMember(req: any, res: Response) {
    const orgId = req.organization_id;
    const { id } = req.params;

    try {
        const { data: member } = await supabase
            .from('organization_members')
            .select('user_id')
            .eq('id', id)
            .eq('organization_id', orgId)
            .single();

        if (member && member.user_id) {
            await supabase.auth.admin.deleteUser(member.user_id);
        }

        const { error } = await supabase
            .from('organization_members')
            .delete()
            .eq('id', id)
            .eq('organization_id', orgId);

        if (error) throw error;
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
}

export async function getMyProfile(req: any, res: Response) {
    try {
        const orgId = req.organization_id;
        let { data: member, error } = await supabase
            .from('organization_members')
            .select('*')
            .eq('user_id', req.user.id)
            .eq('organization_id', orgId)
            .maybeSingle();

        if (error) throw error;
        if (!member) {
            // Fallback: check any membership for this user
            const { data: anyMember } = await supabase
                .from('organization_members')
                .select('*')
                .eq('user_id', req.user.id)
                .maybeSingle();
            if (anyMember) {
                member = anyMember;
            } else {
                return res.status(404).json({ error: 'Member profile not found in this organization' });
            }
        }

        // Fetch subscription info from organization owner or requesting user
        const { data: ownerMember } = await supabase
            .from('organization_members')
            .select('user_id')
            .eq('organization_id', orgId)
            .eq('role', 'owner')
            .maybeSingle();

        const parsePlanTokens = (rawVal: any): string[] => {
            if (!rawVal) return [];
            const s = String(rawVal).trim();
            if (!s) return [];
            if (s.startsWith('[') && s.endsWith(']')) {
                try {
                    const parsed = JSON.parse(s);
                    if (Array.isArray(parsed)) return parsed.map((v: any) => String(v || '').trim()).filter(Boolean);
                } catch {
                    // fall through
                }
            }
            return [s];
        };

        const OTHER_PLATFORM_PREFIXES = ['calling', 'call_', 'voice', 'telecalling', 'telegram', 'tg_', 'social', 'spstarter', 'spgrowth', 'slite', 'sgrowth', 'crm_'];

        const isWhatsAppOrGlobalToken = (planIdRaw: any, planLabelRaw?: any): boolean => {
            const combined = `${planIdRaw || ''} ${planLabelRaw || ''}`.trim().toLowerCase();
            if (!combined || combined === 'free' || combined === 'free_trial') return false;
            const isGlobal =
                combined.includes('enterprise') ||
                combined.includes('enterprice') ||
                combined.includes('gap_scale') ||
                combined.includes('gap_core') ||
                combined.includes('gap core') ||
                combined.includes('gap_max') ||
                combined.includes('all_in_one') ||
                combined.includes('bundle') ||
                combined.includes('ultimate');
            if (isGlobal) return true;

            const isOtherPlatformOnly = OTHER_PLATFORM_PREFIXES.some(prefix => combined.includes(prefix));
            if (isOtherPlatformOnly) return false;

            return (
                combined.includes('whatsapp') ||
                combined.includes('wa_') ||
                combined.includes('wp_') ||
                combined === 'starter' ||
                combined === 'growth' ||
                combined === 'pro'
            );
        };

        const isFreeTrialToken = (planIdRaw: any, planLabelRaw?: any): boolean => {
            const idLower = String(planIdRaw || '').trim().toLowerCase();
            const combined = `${planIdRaw || ''} ${planLabelRaw || ''}`.trim().toLowerCase();
            if (!combined) return false;
            if (OTHER_PLATFORM_PREFIXES.some(prefix => combined.includes(prefix))) return false;
            return idLower === 'free_trial' || idLower === 'free' || combined.includes('trial');
        };

        const filterWhatsAppSubscription = (sub: any) => {
            if (!sub) return null;
            const ids = parsePlanTokens(sub.plan_id);
            const labels = parsePlanTokens(sub.plan_label);
            if (!ids.length) {
                if (isWhatsAppOrGlobalToken(sub.plan_id, sub.plan_label)) return sub;
                if (isFreeTrialToken(sub.plan_id, sub.plan_label)) {
                    return { ...sub, plan_id: 'free_trial', plan_label: sub.plan_label || 'Free Trial' };
                }
                return null;
            }
            const eligibleIndices = ids
                .map((id, idx) => (isWhatsAppOrGlobalToken(id, labels[idx]) ? idx : -1))
                .filter(idx => idx !== -1);
            if (eligibleIndices.length) {
                const bestIdx = eligibleIndices[0];
                return {
                    ...sub,
                    plan_id: eligibleIndices.length === 1 ? ids[bestIdx] : JSON.stringify(eligibleIndices.map(i => ids[i])),
                    plan_label: eligibleIndices.length === 1 ? (labels[bestIdx] || ids[bestIdx]) : JSON.stringify(eligibleIndices.map(i => labels[i] || ids[i])),
                };
            }
            const trialIdx = ids.findIndex((id, idx) => isFreeTrialToken(id, labels[idx]));
            if (trialIdx !== -1) {
                return {
                    ...sub,
                    plan_id: ids[trialIdx],
                    plan_label: labels[trialIdx] || 'Free Trial',
                };
            }
            return null;
        };

        let subscription: any = null;
        const isSubActive = (sub: any) => {
            if (!sub || (!sub.plan_id && !sub.plan_label)) return false;
            const st = String(sub.status || sub.subscription_status || '').toLowerCase();
            if (!['active', 'trial', 'authenticated', 'created', 'verified', 'prepaid', 'captured', 'trialing'].includes(st) && st !== '') return false;
            return !sub.expires_at || new Date(sub.expires_at).getTime() > Date.now();
        };

        const targetUserId = ownerMember?.user_id || req.user.id;
        if (targetUserId) {
            const [{ data: sub }, { data: pricingRows }, { data: ownerProf }] = await Promise.all([
                supabase
                    .from('app_user_subscriptions')
                    .select('plan_id, plan_label, expires_at, status, subscription_status')
                    .eq('user_id', targetUserId)
                    .maybeSingle(),
                supabase
                    .from('pricing_plans')
                    .select('plan_name, plan_label')
                    .eq('is_active', true),
                supabase
                    .from('profiles')
                    .select('is_admin, role')
                    .eq('id', targetUserId)
                    .maybeSingle(),
            ]);
            const pricingMap = new Map<string, string>();
            for (const row of pricingRows || []) {
                if (row.plan_name && row.plan_label) {
                    pricingMap.set(String(row.plan_name).toLowerCase(), String(row.plan_label));
                }
            }
            const roleLower = String(ownerProf?.role || '').toLowerCase();
            const isOwnerAdmin = Boolean(ownerProf?.is_admin) || roleLower === 'admin';
            const isOwnerTester = !isOwnerAdmin && roleLower === 'tester';

            if (isOwnerAdmin) {
                subscription = {
                    plan_id: 'gap_enterprice',
                    plan_label: pricingMap.get('gap_enterprice') || pricingMap.get('gap_enterprise') || 'GAP Enterprise',
                    status: 'active',
                    expires_at: null,
                };
            } else if (isOwnerTester) {
                subscription = {
                    plan_id: 'gap_core',
                    plan_label: pricingMap.get('gap_core') || 'GAP Core',
                    status: 'active',
                    expires_at: null,
                };
            } else {
                const filteredSub = filterWhatsAppSubscription(sub);
                if (isSubActive(filteredSub)) {
                    const pidLower = String(filteredSub.plan_id || '').trim().toLowerCase();
                    const dynamicLabel = pricingMap.get(pidLower);
                    subscription = dynamicLabel
                        ? { ...filteredSub, plan_label: dynamicLabel }
                        : filteredSub;
                }
            }
        }

        const {
            invite_temp_password_encrypted,
            invite_token_hash,
            ...safeMember
        } = member;

        res.json({
            ...safeMember,
            organization_id: orgId || member.organization_id,
            subscription
        });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
}

export async function updateMyProfile(req: any, res: Response) {
    try {
        const name = String(req.body?.name || '').trim();
        const avatarColor = String(req.body?.avatar_color || '').trim();

        if (!name) return res.status(400).json({ error: 'Name is required' });
        if (name.length > 80) return res.status(400).json({ error: 'Name must be 80 characters or less' });
        if (avatarColor) {
            const isHex = /^#[0-9a-fA-F]{6}$/.test(avatarColor);
            const isAvatarPath = avatarColor.startsWith('/images/avatars/') && avatarColor.endsWith('.png');
            if (!isHex && !isAvatarPath) {
                return res.status(400).json({ error: 'Invalid avatar color or image path' });
            }
        }

        const updatePayload: any = {
            name,
            avatar_color: avatarColor || '#4f46e5'
        };

        const { data, error } = await supabase
            .from('organization_members')
            .update(updatePayload)
            .eq('user_id', req.user.id)
            .eq('organization_id', req.organization_id)
            .select('*')
            .maybeSingle();

        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'Profile not found' });

        try {
            await supabase.auth.admin.updateUserById(req.user.id, {
                user_metadata: {
                    ...(req.user.user_metadata || {}),
                    full_name: name,
                    name,
                    avatar_color: updatePayload.avatar_color
                }
            });
        } catch (metadataErr: any) {
            console.warn('[Profile] Failed to sync auth metadata:', metadataErr?.message || metadataErr);
        }

        res.json(data);
    } catch (err: any) {
        res.status(500).json({ error: err.message || 'Failed to update profile' });
    }
}

export async function updateMyStatus(req: any, res: Response) {
    const orgId = req.organization_id;
    const userId = req.user?.id;
    const isOnline = Boolean(req.body?.is_online);

    if (!userId || !orgId) {
        return res.status(400).json({ error: 'User or organization context is missing' });
    }

    try {
        const { data, error } = await supabase
            .from('organization_members')
            .update({
                is_online: isOnline,
                last_seen_at: new Date().toISOString()
            })
            .eq('user_id', userId)
            .eq('organization_id', orgId)
            .select('user_id, name, email, role, is_active, is_online, last_seen_at')
            .maybeSingle();

        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'Team profile not found' });

        res.json(data);
    } catch (err: any) {
        res.status(500).json({ error: err.message || 'Failed to update team status' });
    }
}

export async function getAgents(req: any, res: Response) {
    const organization_id = req.organization_id;

    try {
        const { data, error } = await supabase
            .from('organization_members')
            .select('user_id, name, email, role, is_active, is_online')
            .eq('organization_id', organization_id)
            .in('role', ['agent', 'admin', 'owner'])
            .eq('is_active', true);

        if (error) throw error;
        res.json(data || []);
    } catch (err: any) {
        console.error('Error fetching agents for auto assign:', err);
        res.status(500).json({ error: err.message || 'Failed to fetch agents' });
    }
}

export async function updateMyOnlineStatus(req: any, res: Response) {
    try {
        const isOnline = req.body?.is_online;
        if (typeof isOnline !== 'boolean') {
            return res.status(400).json({ error: 'is_online must be a boolean' });
        }

        const { data: member, error: fetchError } = await supabase
            .from('organization_members')
            .select('*')
            .eq('user_id', req.user.id)
            .eq('organization_id', req.organization_id)
            .maybeSingle();

        if (fetchError) throw fetchError;
        if (!member) return res.status(404).json({ error: 'Profile not found' });
        if (!['agent', 'admin', 'owner'].includes(member.role)) {
            return res.status(400).json({ error: 'Online/offline status is not applicable' });
        }

        const now = new Date();
        const todayStr = now.toISOString().split('T')[0];

        let nextOnlineTime = member.online_time_today || 0;
        if (member.last_reset_date !== todayStr) {
            nextOnlineTime = 0;
        }

        const updatePayload: any = {
            is_online: isOnline,
            last_reset_date: todayStr
        };

        if (isOnline) {
            updatePayload.last_online_at = now.toISOString();
            updatePayload.online_time_today = nextOnlineTime;
        } else {
            if (member.is_online && member.last_online_at) {
                const lastOnline = new Date(member.last_online_at);
                const diffMs = now.getTime() - lastOnline.getTime();
                const diffSecs = Math.max(0, Math.floor(diffMs / 1000));
                updatePayload.online_time_today = nextOnlineTime + diffSecs;
            } else {
                updatePayload.online_time_today = nextOnlineTime;
            }
            updatePayload.last_online_at = null;
        }

        let { data, error } = await supabase
            .from('organization_members')
            .update(updatePayload)
            .eq('user_id', req.user.id)
            .eq('organization_id', req.organization_id)
            .select('*')
            .maybeSingle();

        if (error) {
            if (error.code === '42703') {
                console.warn("[Availability] Timing columns not found in database. Running fallback status update.");
                const { data: fallbackData, error: fallbackErr } = await supabase
                    .from('organization_members')
                    .update({ is_online: isOnline })
                    .eq('user_id', req.user.id)
                    .eq('organization_id', req.organization_id)
                    .select('*')
                    .maybeSingle();
                data = fallbackData;
                error = fallbackErr;
            }
        }

        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'Profile not found' });

        // Emit online/offline status changes to client rooms
        try {
            getIO().to(`org:${req.organization_id}`).emit(isOnline ? 'agent_online' : 'agent_offline', {
                user_id: req.user.id,
                organization_id: req.organization_id,
                name: data.name
            });
        } catch (socketErr) {
            console.error("Failed to emit agent online status change:", socketErr);
        }

        // Trigger auto-reassignment asynchronously if agent went online
        if (isOnline) {
            reassignPendingChats(req.organization_id).catch(reassignErr => {
                console.error("Error running reassignPendingChats on agent login/online toggle:", reassignErr);
            });
        }

        res.json(data);
    } catch (err: any) {
        res.status(500).json({ error: err.message || 'Failed to update online status' });
    }
}

