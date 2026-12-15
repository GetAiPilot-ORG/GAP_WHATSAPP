export const MESSAGING_TIERS = [
    { value: 'TIER_250', label: '250', keys: ['TIER_250', '250'] },
    { value: 'TIER_2K', label: '2,000', keys: ['TIER_2K', '2,000', '2000', 'TIER_2000'] },
    { value: 'TIER_10K', label: '10,000', keys: ['TIER_10K', '10,000', '10000', 'TIER_10000', '10K'] },
    { value: 'TIER_100K', label: '100,000', keys: ['TIER_100K', '100,000', '100000', 'TIER_100000', '100K'] },
    { value: 'TIER_UNLIMITED', label: 'Unlimited', keys: ['TIER_UNLIMITED', 'UNLIMITED', 'TIER_INFINITE'] },
];

export function isCurrentTier(tier, rawValue) {
    return tier.keys.includes(String(rawValue ?? '').trim().toUpperCase());
}

export function getMessagingTierLabel(value) {
    if (String(value ?? "").trim().toUpperCase() === "TIER_50") return "50";
    return MESSAGING_TIERS.find(tier => isCurrentTier(tier, value))?.label ?? null;
}
