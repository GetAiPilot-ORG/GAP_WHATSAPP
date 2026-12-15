import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react'
import { supabase } from '../supabaseClient'
import { BACKEND_URL } from '../config/api'

const AuthContext = createContext({})

export const useAuth = () => useContext(AuthContext)

// Map raw plan IDs → display names (only Global or WhatsApp plans; other platform plans show Free Plan)
function resolvePlanName(plan) {
    if (!plan) return 'Free Plan'
    const raw = String(plan).trim()
    if (raw.startsWith('[') && raw.endsWith(']')) {
        try {
            const parsed = JSON.parse(raw)
            if (Array.isArray(parsed)) {
                const resolved = parsed.map(resolvePlanName)
                const paid = resolved.find(name => name !== 'Free Plan' && name !== 'Free Trial')
                if (paid) return paid
                if (resolved.includes('Free Trial')) return 'Free Trial'
                return 'Free Plan'
            }
        } catch {
            // fall through
        }
    }
    const p = raw.toLowerCase()
    if (p === 'free' || p === 'whatsapp_free' || p === '' || p === 'free plan' || p === 'no active plan') return 'Free Plan'

    const isGlobal =
        p.includes('enterprise') ||
        p.includes('enterprice') ||
        p.includes('gap_scale') ||
        p.includes('gap_core') ||
        p.includes('gap core') ||
        p.includes('gap_max') ||
        p.includes('all_in_one') ||
        p.includes('bundle') ||
        p.includes('ultimate')

    const isOtherPlatformOnly =
        !isGlobal &&
        ['calling', 'call_', 'call ', 'voice', 'telecalling', 'telegram', 'tg_', 'tg ', 'social', 'spstarter', 'spgrowth', 'slite', 'sgrowth', 'crm_', 'standard crm'].some(
            prefix => p.includes(prefix)
        )
    if (isOtherPlatformOnly) return 'Free Plan'

    if (p === 'free_trial' || p === 'free trial' || p.includes('trial')) return 'Free Trial'

    // Preserve dynamic plan_label from pricing_plans when already human-readable
    if (!raw.includes('_') && !raw.startsWith('[')) {
        return raw
    }

    if (p.includes('enterprise') || p.includes('enterprice') || p.includes('scale') || p.includes('ultimate')) return 'GAP Enterprise'
    if (p.includes('max')) return 'GAP Max'
    if (p.includes('core') || p.includes('all_in_one') || p.includes('bundle')) return 'GAP Core'
    if (p.includes('gap_pro') || p === 'pro') return 'GAP Pro'
    if (p.includes('whatsapp_pro') || p.includes('wa_pro') || p.includes('wp_pro') || p.includes('wa pro')) return 'WA Pro'
    if (p.includes('growth') || p.includes('whatsapp_growth') || p.includes('wa_growth') || p.includes('wp_growth')) return 'WA Growth'
    if (p.includes('starter') || p.includes('whatsapp_starter') || p.includes('wa_starter') || p.includes('wp_starter')) return 'WA Starter'
    return 'Free Plan'
}

export function AuthProvider({ children }) {
    const [user, setUser] = useState(null)
    const [session, setSession] = useState(null)
    const [loading, setLoading] = useState(true)
    const [userRole, setUserRole] = useState(null)
    const [memberProfile, setMemberProfile] = useState(null)
    const [isProfileLoading, setIsProfileLoading] = useState(false)
    const fetchedForProfileKey = useRef(null) // tracks which user + portal we last fetched profile for
    const lastSubscriptionCheckRef = useRef(0)
    const [loginType, setLoginType] = useState(localStorage.getItem('auth_login_type') || 'owner')

    const fetchUserProfile = useCallback(async (sessionUser) => {
        try {
            const { data: { session } } = await supabase.auth.getSession();
            const token = session?.access_token;
            if (token) {
                const res = await fetch(`${BACKEND_URL}/api/team/my-profile`, {
                    headers: {
                        Authorization: `Bearer ${token}`,
                        'X-Auth-Portal': loginType || 'owner'
                    }
                });
                if (res.ok) {
                    const data = await res.json();
                    const role = data?.role || (loginType === 'agent' ? 'agent' : 'owner');
                    setUserRole(role);
                    setMemberProfile(data);

                    if (data?.subscription) {
                        console.log('[AUTH_DEBUG] Profile Subscription data:', data.subscription);
                        const expiresAt = data.subscription.expires_at ? new Date(data.subscription.expires_at).getTime() : 0;
                        const isSubActive = (data.subscription.status === 'active' || data.subscription.status === 'trial') && (!data.subscription.expires_at || expiresAt > Date.now());
                        let resolvedPlan = isSubActive
                            ? (data.subscription.plan_label || data.subscription.plan_id || 'Free Plan')
                            : 'Free Plan';
                        resolvedPlan = resolvePlanName(resolvedPlan);
                        const resolvedStatus = isSubActive
                            ? (resolvedPlan === 'Free Trial' ? 'trial' : 'active')
                            : 'expired';
                        console.log('[AUTH_DEBUG] Profile Resolved post-format:', resolvedPlan);

                        setUser(prev => prev ? {
                            ...prev,
                            plan: resolvedPlan,
                            subscription_status: role === 'agent' ? 'active' : resolvedStatus,
                            subscription_checked: true,
                            role: role
                        } : null);
                        return;
                    } else {
                        setUser(prev => prev ? {
                            ...prev,
                            plan: 'Free Plan',
                            subscription_status: role === 'agent' ? 'active' : 'inactive',
                            subscription_checked: true,
                            role: role
                        } : null);
                        return;
                    }
                }
            }

            // Fallback for direct owners if endpoint is loading, 404, or unreachable
            setUserRole(prev => prev || (loginType === 'agent' ? 'agent' : 'owner'));

            const [{ data: sub }, { data: prof }, { data: pricingRows }] = await Promise.all([
                supabase
                    .from('app_user_subscriptions')
                    .select('plan_id, plan_label, expires_at, status, subscription_status')
                    .eq('user_id', sessionUser.id)
                    .maybeSingle(),
                supabase
                    .from('profiles')
                    .select('is_admin, role, subscription')
                    .eq('id', sessionUser.id)
                    .maybeSingle(),
                supabase
                    .from('pricing_plans')
                    .select('plan_name, plan_label')
                    .eq('is_active', true),
            ]);

            const nowMs = Date.now();
            const pricingMap = {};
            for (const row of pricingRows || []) {
                if (row?.plan_name && row?.plan_label) {
                    pricingMap[String(row.plan_name).toLowerCase()] = String(row.plan_label);
                }
            }
            const roleLower = String(prof?.role || '').toLowerCase();
            const isAdminRole = Boolean(prof?.is_admin) || roleLower === 'admin';
            const isTesterRole = !isAdminRole && roleLower === 'tester';
            const subStatusStr = String(sub?.status || sub?.subscription_status || '').toLowerCase();
            const expiresAt = sub?.expires_at ? new Date(sub.expires_at).getTime() : 0;
            const isSubActive = Boolean(
                sub?.plan_id &&
                sub.plan_id !== 'free' &&
                (subStatusStr === 'active' || subStatusStr === 'trial' || subStatusStr === 'prepaid' || subStatusStr === 'captured' || subStatusStr === 'trialing' || subStatusStr === '') &&
                (!sub.expires_at || expiresAt > nowMs)
            );

            let resolvedPlan = 'Free Plan';
            let resolvedStatus = sub ? 'expired' : 'inactive';

            if (isAdminRole) {
                resolvedPlan = resolvePlanName(pricingMap['gap_enterprice'] || pricingMap['gap_enterprise'] || 'GAP Enterprise');
                resolvedStatus = 'active';
            } else if (isTesterRole) {
                resolvedPlan = resolvePlanName(pricingMap['gap_core'] || 'GAP Core');
                resolvedStatus = 'active';
            } else if (isSubActive) {
                const pidLower = String(sub?.plan_id || '').trim().toLowerCase();
                const rawResolved = pricingMap[pidLower] || sub?.plan_label || sub?.plan_id || 'Free Plan';
                resolvedPlan = resolvePlanName(rawResolved);
                if (resolvedPlan === 'Free Trial') {
                    resolvedStatus = 'trial';
                } else if (resolvedPlan === 'Free Plan') {
                    resolvedStatus = 'inactive';
                } else {
                    resolvedStatus = 'active';
                }
            }
            setUser(prev => prev ? { ...prev, plan: resolvedPlan, subscription_status: resolvedStatus, subscription_checked: true } : null);
        } catch (err) {
            console.error('[AUTH] fetchUserProfile error:', err);
            setUserRole(prev => prev || (loginType === 'agent' ? 'agent' : 'owner'));
            setUser(prev => prev ? { ...prev, subscription_checked: true } : null);
        }
    }, [loginType]);

    const refreshProfile = useCallback(async () => {
        const { data: { session: currentSession } } = await supabase.auth.getSession()
        if (currentSession?.user) {
            await supabase.auth.refreshSession()
            const { data: { session: fresh } } = await supabase.auth.getSession()
            if (fresh?.user) await fetchUserProfile(fresh.user)
        }
    }, [fetchUserProfile])

    const fetchMemberProfile = async (token, userId) => {
        // Avoid re-fetching on TOKEN_REFRESHED (tab focus) — only fetch when user actually changes
        const profileKey = `${userId}:${loginType || 'owner'}:${token}`
        if (fetchedForProfileKey.current === profileKey && userRole !== null) return
        fetchedForProfileKey.current = profileKey
        setIsProfileLoading(true)
        try {
            const res = await fetch(`${BACKEND_URL}/api/team/my-profile`, {
                headers: {
                    Authorization: `Bearer ${token}`,
                    'X-Auth-Portal': loginType
                }
            })
            if (res.ok) {
                const data = await res.json()
                const role = data?.role || (loginType === 'agent' ? 'agent' : 'owner')
                setUserRole(role)
                setMemberProfile(data)

                // Inherit the organization's subscription status
                if (data?.subscription) {
                    console.log('[AUTH_DEBUG] Subscription data:', data.subscription);
                    const expiresAt = data.subscription.expires_at ? new Date(data.subscription.expires_at).getTime() : 0
                    const isSubActive = (data.subscription.status === 'active' || data.subscription.status === 'trial') && (!data.subscription.expires_at || expiresAt > Date.now())
                    let resolvedPlan = isSubActive
                        ? (data.subscription.plan_label || data.subscription.plan_id || 'Free Plan')
                        : 'Free Plan'
                    resolvedPlan = resolvePlanName(resolvedPlan)
                    const resolvedStatus = isSubActive
                        ? (resolvedPlan === 'Free Trial' ? 'trial' : 'active')
                        : (data.subscription ? 'expired' : 'inactive')
                    console.log('[AUTH_DEBUG] Resolved post-format:', resolvedPlan);

                    setUser(prev => prev ? {
                        ...prev,
                        plan: resolvedPlan,
                        subscription_status: role === 'agent' ? 'active' : resolvedStatus,
                        subscription_checked: true,
                        role: role
                    } : null)
                }
            } else {
                const errorData = await res.json().catch(() => ({}))
                console.warn("Failed to resolve profile role:", res.status, errorData?.error || res.statusText)
                setUserRole(loginType === 'agent' ? 'agent' : 'owner')
                setMemberProfile(null)
            }
        } catch (e) {
            console.error("Failed to fetch member profile", e)
            setUserRole(loginType === 'agent' ? 'agent' : 'owner')
            setMemberProfile(null)
        } finally {
            setIsProfileLoading(false)
        }
    }

    useEffect(() => {
        // Initial session load — sets loading=false exactly once
        supabase.auth.getSession().then(({ data: { session } }) => {
            setSession(session ?? null)
            if (session?.user) {
                setUser({ ...session.user, plan: 'Free Plan', subscription_status: 'inactive' })
                fetchUserProfile(session.user)
                lastSubscriptionCheckRef.current = Date.now()
            } else {
                setUser(null)
            }
            setLoading(false)
        })

        // Listen for auth state changes (login, logout, token refresh on tab focus, etc.)
        // Do NOT call setLoading here — it causes children to unmount/remount on
        // TOKEN_REFRESHED events (tab switching), wiping form state in child pages.
        const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
            setSession(session ?? null)
            if (session?.user) {
                setUser(prev => {
                    const isSameUser = prev && prev.id === session.user.id;
                    return {
                        ...session.user,
                        plan: isSameUser && prev.subscription_checked ? prev.plan : 'Free Plan',
                        subscription_status: isSameUser && prev.subscription_checked ? prev.subscription_status : 'inactive',
                        subscription_checked: isSameUser ? (prev.subscription_checked || false) : false
                    };
                });
                if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
                    fetchUserProfile(session.user)
                    lastSubscriptionCheckRef.current = Date.now()
                } else if (event === 'TOKEN_REFRESHED') {
                    const fiveMinutes = 5 * 60 * 1000
                    if (Date.now() - lastSubscriptionCheckRef.current > fiveMinutes) {
                        fetchUserProfile(session.user)
                        lastSubscriptionCheckRef.current = Date.now()
                    }
                }
            } else {
                setUser(null)
            }

            // Handle sign out on token expiry
            if (event === 'SIGNED_OUT') {
                setUserRole(null)
                setMemberProfile(null)
                setIsProfileLoading(false)
                fetchedForProfileKey.current = null
            }
        })

        return () => subscription.unsubscribe()
    }, [fetchUserProfile])

    useEffect(() => {
        if (session?.access_token && session?.user?.id) {
            fetchMemberProfile(session.access_token, session.user.id)
        } else if (!session) {
            // Logged out — reset everything
            fetchedForProfileKey.current = null
            setUserRole(null)
            setMemberProfile(null)
            setIsProfileLoading(false)
        }
    }, [session?.user?.id, session?.access_token, loginType])

    const updateMyOnlineStatus = async (isOnline) => {
        const token = session?.access_token
        if (!token) throw new Error('No session token')

        const res = await fetch(`${BACKEND_URL}/api/team/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                'X-Auth-Portal': loginType || 'owner'
            },
            body: JSON.stringify({ is_online: isOnline })
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data?.error || 'Failed to update online status')

        setMemberProfile(prev => prev ? { ...prev, is_online: isOnline } : prev)
        return data
    }

    useEffect(() => {
        if (session?.access_token && memberProfile && memberProfile.role !== 'owner') {
            let sent = false;
            const handleUnload = () => {
                if (sent) return;
                sent = true;
                const token = session.access_token;
                const url = `${BACKEND_URL}/api/team/status`;
                fetch(url, {
                    method: 'PATCH',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`,
                        'X-Auth-Portal': loginType || 'owner'
                    },
                    body: JSON.stringify({ is_online: false }),
                    keepalive: true
                }).catch(() => { });
            };

            window.addEventListener('beforeunload', handleUnload);
            window.addEventListener('pagehide', handleUnload);
            return () => {
                window.removeEventListener('beforeunload', handleUnload);
                window.removeEventListener('pagehide', handleUnload);
            };
        }
    }, [session?.access_token, memberProfile, loginType]);

    const updateMyProfile = async ({ name, avatar_color }) => {
        const token = session?.access_token
        if (!token) throw new Error('No session token')

        const res = await fetch(`${BACKEND_URL}/api/team/my-profile`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                'X-Auth-Portal': loginType || 'owner'
            },
            body: JSON.stringify({ name, avatar_color })
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data?.error || 'Failed to update profile')

        setMemberProfile(data)
        setUser(prev => prev ? {
            ...prev,
            user_metadata: {
                ...(prev.user_metadata || {}),
                full_name: data.name || name,
                name: data.name || name,
                avatar_color: data.avatar_color || avatar_color
            }
        } : prev)
        return data
    }

    const value = {
        signUp: (data) => supabase.auth.signUp(data),
        signIn: async (data, type = 'owner') => {
            fetchedForProfileKey.current = null
            setUserRole(null)
            setMemberProfile(null)
            setLoginType(type)
            localStorage.setItem('auth_login_type', type)
            return supabase.auth.signInWithPassword(data)
        },
        signInWithGoogle: () => supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: `${window.location.origin}/dashboard`
            }
        }),
        signOut: async () => {
            if (session?.access_token && memberProfile && memberProfile.role !== 'owner') {
                try {
                    await fetch(`${BACKEND_URL}/api/team/status`, {
                        method: 'PATCH',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${session.access_token}`,
                            'X-Auth-Portal': loginType || 'owner'
                        },
                        body: JSON.stringify({ is_online: false })
                    });
                } catch (e) {
                    console.error("Failed to set offline status on signOut", e);
                }
            }
            setUserRole(null)
            setMemberProfile(null)
            fetchedForProfileKey.current = null
            localStorage.removeItem('auth_login_type')
            return supabase.auth.signOut()
        },
        refreshProfile,
        // Utility function for API calls with automatic token refresh
        apiCall: async (url, options = {}) => {
            const makeRequest = async (retryCount = 0, tokenOverride = null) => {
                try {
                    let { data: { session: currentSession } } = await supabase.auth.getSession()
                    const expiresAtMs = currentSession?.expires_at ? currentSession.expires_at * 1000 : null
                    const isExpiring = expiresAtMs && expiresAtMs < Date.now() + 60_000

                    if (!tokenOverride && isExpiring) {
                        const { data, error } = await supabase.auth.refreshSession()
                        if (error) {
                            supabase.auth.signOut().catch(() => { });
                            throw error;
                        }
                        currentSession = data.session
                        if (data.session) {
                            setSession(data.session)
                            setUser(prev => prev ? {
                                ...data.session.user,
                                subscription_checked: prev.subscription_checked,
                                role: prev.role,
                                plan: prev.plan,
                                subscription_status: prev.subscription_status
                            } : data.session.user)
                        }
                    }

                    const token = tokenOverride || currentSession?.access_token || session?.access_token;
                    if (!token) throw new Error('No session token');
                    const headers = {
                        'Authorization': `Bearer ${token}`,
                        'X-Auth-Portal': loginType || 'owner',
                        ...options.headers
                    }

                    if (!(options.body instanceof FormData)) {
                        headers['Content-Type'] = 'application/json'
                    }

                    const response = await fetch(url, {
                        ...options,
                        headers
                    });

                    // If 401, try to refresh token once
                    if (response.status === 401 && retryCount === 0) {
                        const { data, error } = await supabase.auth.refreshSession();
                        if (error) {
                            supabase.auth.signOut().catch(() => { });
                            throw error;
                        }
                        if (data.session) {
                            setSession(data.session);
                            setUser(data.session.user);
                            // Retry the request with new token
                            return makeRequest(1, data.session.access_token);
                        }
                    }

                    return response;
                } catch (error) {
                    console.error('API call error:', error);
                    throw error;
                }
            };

            return makeRequest();
        },
        user,
        session,
        userRole,
        memberProfile,
        isProfileLoading,
        loginType,
        updateMyProfile,
        updateMyOnlineStatus,
        setMemberProfile
    }

    return (
        <AuthContext.Provider value={value}>
            {!loading && children}
        </AuthContext.Provider>
    )
}
