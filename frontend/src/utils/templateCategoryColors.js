const CATEGORY_COLOR_PALETTE = [
    {
        pill: 'border-emerald-200/80 bg-emerald-50/70 text-emerald-700 hover:border-emerald-300 hover:bg-emerald-50',
        activePill: 'border-emerald-400 bg-emerald-100/80 text-emerald-900 shadow-sm',
        badge: 'border-emerald-200/80 bg-emerald-50/80 text-emerald-700',
        dot: 'bg-emerald-500',
    },
    {
        pill: 'border-sky-200/80 bg-sky-50/70 text-sky-700 hover:border-sky-300 hover:bg-sky-50',
        activePill: 'border-sky-400 bg-sky-100/80 text-sky-900 shadow-sm',
        badge: 'border-sky-200/80 bg-sky-50/80 text-sky-700',
        dot: 'bg-sky-500',
    },
    {
        pill: 'border-violet-200/80 bg-violet-50/70 text-violet-700 hover:border-violet-300 hover:bg-violet-50',
        activePill: 'border-violet-400 bg-violet-100/80 text-violet-900 shadow-sm',
        badge: 'border-violet-200/80 bg-violet-50/80 text-violet-700',
        dot: 'bg-violet-500',
    },
    {
        pill: 'border-amber-200/80 bg-amber-50/70 text-amber-800 hover:border-amber-300 hover:bg-amber-50',
        activePill: 'border-amber-400 bg-amber-100/80 text-amber-900 shadow-sm',
        badge: 'border-amber-200/80 bg-amber-50/80 text-amber-800',
        dot: 'bg-amber-500',
    },
    {
        pill: 'border-rose-200/80 bg-rose-50/70 text-rose-700 hover:border-rose-300 hover:bg-rose-50',
        activePill: 'border-rose-400 bg-rose-100/80 text-rose-900 shadow-sm',
        badge: 'border-rose-200/80 bg-rose-50/80 text-rose-700',
        dot: 'bg-rose-500',
    },
    {
        pill: 'border-teal-200/80 bg-teal-50/70 text-teal-700 hover:border-teal-300 hover:bg-teal-50',
        activePill: 'border-teal-400 bg-teal-100/80 text-teal-900 shadow-sm',
        badge: 'border-teal-200/80 bg-teal-50/80 text-teal-700',
        dot: 'bg-teal-500',
    },
    {
        pill: 'border-indigo-200/80 bg-indigo-50/70 text-indigo-700 hover:border-indigo-300 hover:bg-indigo-50',
        activePill: 'border-indigo-400 bg-indigo-100/80 text-indigo-900 shadow-sm',
        badge: 'border-indigo-200/80 bg-indigo-50/80 text-indigo-700',
        dot: 'bg-indigo-500',
    },
    {
        pill: 'border-orange-200/80 bg-orange-50/70 text-orange-700 hover:border-orange-300 hover:bg-orange-50',
        activePill: 'border-orange-400 bg-orange-100/80 text-orange-900 shadow-sm',
        badge: 'border-orange-200/80 bg-orange-50/80 text-orange-700',
        dot: 'bg-orange-500',
    },
];

const NEUTRAL_COLOR = {
    pill: 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
    activePill: 'border-slate-400 bg-slate-100 text-slate-900 shadow-sm',
    badge: 'border-slate-200 bg-slate-50 text-slate-500',
    dot: 'bg-slate-400',
};

/**
 * Return a deterministic subtle color scheme for a template custom category.
 */
export function getTemplateCategoryColor(key) {
    const raw = String(key || '').trim();
    if (!raw) return NEUTRAL_COLOR;
    let hash = 0;
    for (let i = 0; i < raw.length; i += 1) {
        hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
    }
    return CATEGORY_COLOR_PALETTE[hash % CATEGORY_COLOR_PALETTE.length];
}
