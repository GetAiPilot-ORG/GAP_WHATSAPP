import { Response } from 'express';
import { supabase } from '../config/supabase.js';
import { encryptToken } from '../utils/crypto.js';
import { AccountHealthService } from '../services/accountHealth.service.js';
import { getMetaErrorMessage, getMetaAccountDiagnostics, toSafeWhatsappAccount, buildAccountReadinessSummary, subscribeMetaAppToWaba, normalizeMessagingLimitTier } from '../services/meta.service.js';
import { enforceWhatsAppCloudNumberLimit } from '../services/billing.service.js';
import { sessions } from '../services/whatsapp.service.js';
import { bulkUpsertLocalTemplateSubmissions } from './whatsapp.controller.js';
import * as fs from 'fs';
import path from 'path';

const GRAPH_API_VERSION = process.env.META_GRAPH_VERSION || 'v21.0';
const META_EMBEDDED_SIGNUP_VERSION = process.env.META_EMBEDDED_SIGNUP_VERSION || 'v4';
const META_EMBEDDED_SESSION_INFO_VERSION = process.env.META_EMBEDDED_SESSION_INFO_VERSION || '3';
const META_REGISTER_TIMEOUT_MS = Math.max(10000, Number(process.env.META_REGISTER_TIMEOUT_MS || 30000));

function buildMetaEmbeddedSignupUrl() {
    if (process.env.META_EMBEDDED_SIGNUP_URL) return process.env.META_EMBEDDED_SIGNUP_URL;
    const appId = process.env.META_APP_ID || '';
    const configId = process.env.META_CONFIG_ID || '';
    const extras = {
        sessionInfoVersion: META_EMBEDDED_SESSION_INFO_VERSION,
        version: META_EMBEDDED_SIGNUP_VERSION,
    };
    const url = new URL('https://business.facebook.com/messaging/whatsapp/onboard/');
    if (appId) url.searchParams.set('app_id', appId);
    if (configId) url.searchParams.set('config_id', configId);
    url.searchParams.set('extras', JSON.stringify(extras));
    return url.toString();
}

export async function connectStart(req: any, res: Response) {
    const appId = process.env.META_APP_ID;
    const configId = process.env.META_CONFIG_ID;
    const redirectUri = process.env.META_REDIRECT_URI || "https://wb.getaipilot.in/wa-callback";
    const scope = "whatsapp_business_management,whatsapp_business_messaging";

    res.json({
        appId,
        configId,
        redirectUri,
        scope,
        hostedSignupUrl: buildMetaEmbeddedSignupUrl(),
        sessionInfoVersion: META_EMBEDDED_SESSION_INFO_VERSION,
        version: META_EMBEDDED_SIGNUP_VERSION
    });
}

async function fetchSignupMeta(url: string, init: RequestInit = {}) {
    const started = Date.now();
    // Log only the Graph path; query strings contain credentials and signup codes.
    const step = new URL(url).pathname;
    try {
        const response = await fetch(url, { ...init, signal: init.signal || AbortSignal.timeout(10000) });
        console.info(`[ConnectCallback] Meta ${step}: HTTP ${response.status} in ${Date.now() - started}ms`);
        return response;
    } catch (error: any) {
        console.warn(`[ConnectCallback] Meta ${step}: ${error.name || 'Error'} after ${Date.now() - started}ms`);
        throw error;
    }
}

export async function connectCallback(req: any, res: Response) {
    const { code, waba_id, phone_number_id: requestedPhoneNumberId } = req.body;

    if (!code) return res.status(400).json({ error: "Missing code" });

    try {
        const appId = process.env.META_APP_ID;
        const appSecret = process.env.META_APP_SECRET;
        const redirectUri = req.body.redirect_uri || '';
        const targetOrgId = req.organization_id;

        if (!targetOrgId) return res.status(400).json({ error: 'No organization found for this user.' });
        if (!appId || !appSecret) {
            return res.status(500).json({ error: 'Meta app configuration is missing. Set META_APP_ID and META_APP_SECRET.' });
        }

        // SDK signup has no application redirect URI. Only include an explicit
        // URI for callers that actually used it in their OAuth dialog.
        const tokenParams = new URLSearchParams({
            client_id: appId,
            client_secret: appSecret,
            code: String(code),
        });
        if (redirectUri) tokenParams.set('redirect_uri', redirectUri);
        const tokenUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/oauth/access_token?${tokenParams}`;
        const tokenRes = await fetchSignupMeta(tokenUrl);
        const tokenData: any = await tokenRes.json();

        if (!tokenRes.ok || tokenData.error || !tokenData.access_token) {
            console.warn('[ConnectCallback] Token exchange rejected', {
                status: tokenRes.status,
                error_code: tokenData.error?.code || null,
                error_subcode: tokenData.error?.error_subcode || null,
                has_redirect_uri: Boolean(redirectUri),
            });
            return res.status(400).json({
                error: getMetaErrorMessage(tokenData, 'Meta could not exchange the signup code. Please retry Connect with Meta.'),
                error_code: tokenData.error?.code,
                error_subcode: tokenData.error?.error_subcode,
                stage: 'token_exchange'
            });
        }

        const shortToken = tokenData.access_token;
        // Token extension is optional. Overlap it with required setup instead of
        // holding every subsequent request behind its five-second timeout.
        const longTokenUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/oauth/access_token?grant_type=fb_exchange_token&client_id=${appId}&client_secret=${appSecret}&fb_exchange_token=${encodeURIComponent(shortToken)}`;
        const extendedToken = (async () => {
            try {
                const longRes = await fetchSignupMeta(longTokenUrl, { signal: AbortSignal.timeout(5000) });
                const longData: any = await longRes.json();
                return longRes.ok && longData.access_token ? longData.access_token : shortToken;
            } catch {
                console.warn('[ConnectCallback] Token extension unavailable; using the exchanged signup token.');
                return shortToken;
            }
        })();
        let finalToken = shortToken;
        const insertedAccounts = [];
        const discoveryErrors: string[] = [];

        let discoveredWabaIds: { id: string }[] = [];
        if (waba_id) {
            discoveredWabaIds = [{ id: String(waba_id).trim() }];
        } else {
            const wabaDiscoveryUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/me/assigned_whatsapp_business_accounts?access_token=${encodeURIComponent(finalToken)}`;
            const wabaRes = await fetchSignupMeta(wabaDiscoveryUrl);
            const wabaData: any = await wabaRes.json();

            if (Array.isArray(wabaData?.data) && wabaData.data.length) {
                discoveredWabaIds = wabaData.data;
            }
        }

        if (discoveredWabaIds.length === 0) {
            return res.status(400).json({
                error: 'No WhatsApp Business Account was found. Select/create a WABA during Meta onboarding, add a phone number, then try again.'
            });
        }

        for (const waba of discoveredWabaIds) {
            const currentWabaId = waba.id;
            const numberPath = requestedPhoneNumberId
                ? encodeURIComponent(String(requestedPhoneNumberId).trim())
                : `${currentWabaId}/phone_numbers`;
            const numbersUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/${numberPath}?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status,status&access_token=${encodeURIComponent(finalToken)}`;
            // Both operations depend only on the exchanged token, not each other.
            // allSettled observes both failures, even if one request fails first.
            const [subscription, numbers] = await Promise.allSettled([
                subscribeMetaAppToWaba(currentWabaId, finalToken),
                fetchSignupMeta(numbersUrl)
            ]);
            if (subscription.status === 'rejected') {
                discoveryErrors.push(`Could not enable inbound webhooks for WABA ${currentWabaId}: ${subscription.reason?.message || 'Meta request failed'}`);
                continue;
            }
            if (numbers.status === 'rejected') throw numbers.reason;
            const numRes = numbers.value;
            const numData: any = await numRes.json();

            if (!numRes.ok || numData.error) {
                discoveryErrors.push(getMetaErrorMessage(numData, `Could not fetch phone numbers for WABA ${currentWabaId}`));
                continue;
            }
            let candidateNumbers = requestedPhoneNumberId && numData.id ? [numData] : (Array.isArray(numData.data) ? numData.data : []);

            // If a specific phone_number_id was selected during embedded signup, only connect that single number
            if (requestedPhoneNumberId) {
                candidateNumbers = candidateNumbers.filter((item: any) => String(item.id) === String(requestedPhoneNumberId).trim());

                // Fallback: If not found in WABA list, fetch the specific phone number directly
                if (candidateNumbers.length === 0) {
                    try {
                        const directNumUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(String(requestedPhoneNumberId).trim())}?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status,status&access_token=${encodeURIComponent(finalToken)}`;
                        const directRes = await fetchSignupMeta(directNumUrl);
                        const directData: any = await directRes.json();
                        if (directRes.ok && directData?.id) {
                            candidateNumbers = [directData];
                        }
                    } catch (e: any) {
                        console.warn('[ConnectCallback] Direct phone number fetch error:', e.message);
                    }
                }
            } else if (candidateNumbers.length > 1) {
                // If multiple numbers exist but none was specifically requested, only connect the first number to prevent unwanted multi-number flood
                candidateNumbers = [candidateNumbers[0]];
            }

            if (candidateNumbers.length) {
                for (const item of candidateNumbers) {
                    const phone_number_id = item.id;
                    const display_phone_number = item.display_phone_number;

                    const limitCheckStarted = Date.now();
                    await enforceWhatsAppCloudNumberLimit(targetOrgId, phone_number_id);
                    console.info(`[ConnectCallback] Number limit check: ${Date.now() - limitCheckStarted}ms`);

                    // Registration is required before reporting a connected account,
                    // unless Meta already reports the number as CONNECTED (e.g. Coexistence or retry after slow /register).
                    const alreadyConnectedOnMeta = String(item.status || '').toUpperCase() === 'CONNECTED';
                    if (alreadyConnectedOnMeta) {
                        console.info(`[ConnectCallback] Phone ${phone_number_id} is already CONNECTED on Meta; skipping /register.`);
                    } else {
                        const registerUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/${phone_number_id}/register`;
                        let registerCompleted = false;
                        try {
                            const registerRes = await fetchSignupMeta(registerUrl, {
                                method: 'POST',
                                headers: {
                                    'Authorization': `Bearer ${finalToken}`,
                                    'Content-Type': 'application/json'
                                },
                                body: JSON.stringify({ messaging_product: 'whatsapp', pin: '123456' }),
                                signal: AbortSignal.timeout(META_REGISTER_TIMEOUT_MS),
                            });
                            const registerData: any = await registerRes.json();
                            if (!registerRes.ok || registerData.error || registerData.success !== true) {
                                const registrationError: any = new Error(getMetaErrorMessage(registerData, 'Meta could not register this phone number. Please retry Connect with Meta.'));
                                registrationError.statusCode = 400;
                                throw registrationError;
                            }
                            registerCompleted = true;
                        } catch (regErr: any) {
                            const isTimeout = regErr?.name === 'TimeoutError' || regErr?.name === 'AbortError';
                            if (isTimeout) {
                                // Meta sometimes completes /register right around the timeout boundary; verify live status once before failing.
                                try {
                                    const statusCheckUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(String(phone_number_id))}?fields=status&access_token=${encodeURIComponent(finalToken)}`;
                                    const statusRes = await fetchSignupMeta(statusCheckUrl, { signal: AbortSignal.timeout(5000) });
                                    const statusData: any = await statusRes.json();
                                    if (statusRes.ok && String(statusData?.status || '').toUpperCase() === 'CONNECTED') {
                                        console.info(`[ConnectCallback] Phone ${phone_number_id} verified CONNECTED after /register timeout.`);
                                        registerCompleted = true;
                                    }
                                } catch {
                                    // Fall through and throw original timeout error.
                                }
                            }
                            if (!registerCompleted) throw regErr;
                        }
                    }

                    finalToken = await extendedToken;
                    const now = new Date().toISOString();
                    const saveStarted = Date.now();
                    const { data, error } = await supabase.from('w_wa_accounts').upsert({
                        organization_id: targetOrgId,
                        whatsapp_business_account_id: currentWabaId,
                        phone_number_id,
                        display_phone_number,
                        name: item.verified_name || display_phone_number || 'WhatsApp Business',
                        access_token_encrypted: encryptToken(finalToken),
                        status: 'connected',
                        connection_status: 'CONNECTED',
                        token_status: 'VALID',
                        has_access_token: true,
                        last_health_check_at: now
                    }, { onConflict: 'phone_number_id' }).select();

                    console.info(`[ConnectCallback] Account save: ${Date.now() - saveStarted}ms`);
                    if (error) {
                        console.error(`DB Save Error for phone ${phone_number_id}:`, error);
                        discoveryErrors.push(`Could not save phone ${display_phone_number || phone_number_id}: ${error.message}`);
                    } else if (data && data[0]) {
                        // Connection is persisted; diagnostics must not delay the signup response.
                        insertedAccounts.push({
                            ...toSafeWhatsappAccount(data[0]),
                            diagnostics_pending: true,
                            diagnostics_summary: 'Account connected. Health checks are running in the background.'
                        });
                        void (async () => {
                            const diagnostics = await getMetaAccountDiagnostics(data[0]);

                            const tokenStatus = diagnostics.reconnect_required || diagnostics.issue_codes?.includes('token_expired')
                                ? 'EXPIRED'
                                : (diagnostics.issue_codes?.includes('token_missing') ? 'MISSING' : 'VALID');

                            const bizStatus = diagnostics.business_verification?.status
                                ? String(diagnostics.business_verification.status).toUpperCase()
                                : 'UNKNOWN';

                            const qualityRating = diagnostics.phone_number_access?.quality_rating
                                ? String(diagnostics.phone_number_access.quality_rating).toUpperCase()
                                : 'UNKNOWN';

                            const rawLimit = diagnostics.phone_number_access?.messaging_limit_tier || diagnostics.phone_number_access?.messaging_limit;
                            const messagingLimit = rawLimit ? normalizeMessagingLimitTier(rawLimit) : null;
                            const webhookStatus = diagnostics.webhook_subscription && !diagnostics.webhook_subscription.error ? 'SUBSCRIBED' : 'NOT_SUBSCRIBED';

                            await AccountHealthService.updateHealth(data[0].id, {
                                connection_status: tokenStatus === 'EXPIRED' ? 'TOKEN_INVALID' : 'CONNECTED',
                                token_status: tokenStatus as any,
                                business_verification_status: bizStatus as any,
                                business_name: diagnostics.business_verification?.business_name || null,
                                business_id: diagnostics.business_verification?.business_id || null,
                                quality_rating: qualityRating as any,
                                messaging_limit: messagingLimit,
                                webhook_status: webhookStatus,
                                diagnostics_json: diagnostics,
                            }).catch(err => {
                                console.error('[ConnectCallback] Failed to persist initial health update:', err.message);
                                return data[0];
                            });

                        })().catch(err => console.warn('[ConnectCallback] Background health check failed:', err.message));

                        // Trigger background template sync from Meta for newly connected WABA
                        fetchSignupMeta(`https://graph.facebook.com/${GRAPH_API_VERSION}/${currentWabaId}/message_templates?fields=id,name,language,status,category,components,quality_score,rejected_reason&limit=250`, {
                            headers: { Authorization: `Bearer ${finalToken}` }
                        })
                            .then(res => res.json())
                            .then(async (json) => {
                                if (json?.data && Array.isArray(json.data)) {
                                    await bulkUpsertLocalTemplateSubmissions(targetOrgId, data[0].id, currentWabaId, json.data);
                                }
                            })
                            .catch(tErr => console.warn('[ConnectCallback] Background template sync error:', tErr.message));
                    }
                }
            } else {
                discoveryErrors.push(`No phone numbers found in WABA ${currentWabaId}. Add/verify a dedicated number in Meta onboarding first.`);
            }
        }

        if (insertedAccounts.length === 0) {
            return res.status(400).json({
                error: discoveryErrors[0] || 'No WhatsApp phone number could be connected. Add a dedicated number and complete OTP verification in Meta.',
                details: discoveryErrors
            });
        }

        res.json({ success: true, accounts: insertedAccounts, warnings: discoveryErrors });

    } catch (e: any) {
        console.error("Connect Error:", e.message);
        const timedOut = e.name === 'TimeoutError' || e.name === 'AbortError';
        res.status(timedOut ? 504 : (e.statusCode || 500)).json({
            error: timedOut ? 'Meta took too long to respond. Refresh your accounts before retrying Connect with Meta.' : e.message,
            limit: e.limit
        });
    }
}

export async function logout(req: any, res: Response) {
    const { sessionId, phone_number_id } = req.body;
    if (!sessionId) return res.status(400).json({ error: "Missing sessionId" });

    try {
        console.log(`Logout requested for session ${sessionId}`);
        const sock = sessions.get(sessionId);
        let derivedPhone = phone_number_id || null;
        if (sock) {
            if (!derivedPhone && sock.user?.id) {
                derivedPhone = String(sock.user.id).split(':')[0].split('@')[0].replace(/\D+/g, '') || null;
            }
            try {
                await sock.logout();
                sock.end(undefined);
            } catch (e) {
                console.error("Baileys logout error:", e);
            }
            sessions.delete(sessionId);
        }

        const sessionPath = path.join("baileys_auth_info", sessionId);
        if (fs.existsSync(sessionPath)) {
            fs.rmSync(sessionPath, { recursive: true, force: true });
        }

        if (derivedPhone) {
            const { error: dbErr } = await supabase
                .from('w_wa_accounts')
                .update({ status: 'disconnected', connection_status: 'DISCONNECTED' })
                .eq('phone_number_id', derivedPhone);

            if (dbErr) console.error(`DB Update Error for ${derivedPhone}:`, dbErr);
        }

        res.json({ success: true });
    } catch (err: any) {
        console.error("Logout error:", err);
        res.status(500).json({ error: err.message || "Failed to logout" });
    }
}
