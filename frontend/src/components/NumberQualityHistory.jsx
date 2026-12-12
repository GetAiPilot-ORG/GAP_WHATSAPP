import { useEffect, useState } from "react";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { API_BASE } from "../config/api";
import { getMessagingTierLabel } from "../utils/messagingLimits";

const quality = {
  GREEN: { rank: 3, label: "High", style: "bg-emerald-50 text-emerald-800" },
  YELLOW: { rank: 2, label: "Medium", style: "bg-amber-50 text-amber-900" },
  RED: { rank: 1, label: "Low", style: "bg-rose-50 text-rose-800" },
};
const ranks = { 1: "Low", 2: "Medium", 3: "High" };
const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const dateTime = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function QualityTooltip({ active, payload }) {
  const sample = active && payload?.[0]?.payload;
  if (!sample) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 shadow-sm">
      <p className="font-semibold text-slate-900">{sample.label} quality</p>
      <p className="mt-1">{dateTime.format(sample.time)}</p>
      {sample.tier && <p>Meta tier {sample.tier}</p>}
    </div>
  );
}

export default function NumberQualityHistory({ accountId, diagnostics }) {
  const { apiCall } = useAuth();
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let ignore = false;
    setLoading(true);
    apiCall(`${API_BASE}/whatsapp/accounts/${encodeURIComponent(accountId)}/quality-history`)
      .then(response => {
        if (!response.ok) throw new Error("Quality history unavailable");
        return response.json();
      })
      .then(data => { if (!ignore) setResult(data); })
      .catch(() => { if (!ignore) setResult(null); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [accountId, apiCall, diagnostics]);

  const current = result?.current;
  const currentQuality = quality[current?.quality_rating];
  const history = (result?.history || []).filter(row => quality[row.quality_rating]).map(row => ({
    ...quality[row.quality_rating],
    time: Date.parse(row.observed_at),
    tier: getMessagingTierLabel(row.messaging_limit_tier),
  }));
  const lastChange = history.findLastIndex((sample, index) => index > 0 && sample.rank !== history[index - 1].rank);

  return (
    <section aria-label="WhatsApp number health" aria-busy={loading} className="mb-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Number health</h3>
          <p className="mt-1 text-xs text-slate-600">{loading ? "Checking Meta…" : current?.checked_at ? `Meta checked ${dateTime.format(new Date(current.checked_at))}` : "Live check unavailable"}</p>
        </div>
        {currentQuality && (
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${currentQuality.style}`}>
            <ShieldCheck className="size-4" aria-hidden="true" /> {currentQuality.label} quality
          </span>
        )}
      </div>
      <dl className="my-4 grid grid-cols-2 gap-4 rounded-lg bg-slate-50 px-3 py-2.5 text-xs">
        <div><dt className="text-slate-600">Meta number rating</dt><dd className="mt-0.5 font-semibold text-slate-900">{currentQuality ? `${currentQuality.label} · ${current.quality_rating.toLowerCase()}` : "Unavailable"}</dd></div>
        <div><dt className="text-slate-600">Portfolio messaging limit</dt><dd className="mt-0.5 font-semibold tabular-nums text-slate-900">{getMessagingTierLabel(current?.messaging_limit_tier) || "Unavailable"}</dd></div>
      </dl>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="text-xs font-semibold text-slate-900">Quality trend</h4>
        <span className="text-xs text-slate-600">Last 30 days · Hourly checks</span>
      </div>
      {history.length > 1 ? (
        <div className="mt-3 h-40 min-w-0" aria-label="Recorded WhatsApp number quality over time">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={history} margin={{ top: 8, right: 12, bottom: 2, left: 0 }}>
              <XAxis dataKey="time" type="number" domain={["dataMin", "dataMax"]} tickFormatter={value => day.format(value)} minTickGap={42} tick={{ fontSize: 11, fill: "#475569" }} tickLine={false} />
              <YAxis domain={[0.75, 3.25]} ticks={[1, 2, 3]} tickFormatter={value => ranks[value]} width={55} tick={{ fontSize: 11, fill: "#475569" }} tickLine={false} axisLine={false} />
              <Tooltip content={<QualityTooltip />} />
              <Line type="stepAfter" dataKey="rank" stroke="#1d4ed8" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="mt-3 rounded-lg bg-slate-50 px-3 py-4 text-xs text-slate-600">
          {loading ? "Loading quality history…" : result?.history == null ? "Quality history is unavailable." : history.length ? "First rating recorded. The graph appears after another check." : "Waiting for the first rating from Meta."}
        </p>
      )}
      {lastChange > 0 && (
        <p className="mt-2 text-xs text-slate-600">
          Last observed change <strong className="text-slate-900">{history[lastChange - 1].label} → {history[lastChange].label}</strong> · {dateTime.format(history[lastChange].time)}
        </p>
      )}
    </section>
  );
}
