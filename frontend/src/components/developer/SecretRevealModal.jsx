import { useState } from 'react';
import { AlertTriangle, Check, Copy, KeyRound, ShieldCheck, X } from 'lucide-react';
import { toast } from 'sonner';

export default function SecretRevealModal({
  open,
  title,
  subtitle,
  secretLabel = 'Secret',
  secretValue,
  notice,
  extraInfo,
  onClose,
}) {
  const [copied, setCopied] = useState(false);

  if (!open || !secretValue) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(secretValue);
      setCopied(true);
      toast.success(`${secretLabel} copied to clipboard`);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Unable to copy automatically — please copy manually.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="secret-reveal-title"
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-lg border border-slate-200 bg-white"
        style={{ boxShadow: '0 24px 48px -12px rgba(15, 23, 42, 0.18)' }}
      >
        <div className="flex items-start justify-between border-b border-[#e8edf3] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#cfe5fb] bg-[#eef7ff] text-[#0070d1]">
              <KeyRound className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 id="secret-reveal-title" className="text-[15px] font-semibold leading-tight text-slate-900">
                {title}
              </h3>
              {subtitle ? (
                <p className="mt-0.5 truncate text-xs text-slate-500">{subtitle}</p>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          <div className="flex items-start gap-2.5 rounded-md border border-amber-200/80 bg-amber-50/70 px-3.5 py-3 text-xs text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="leading-relaxed">
              <p className="font-semibold text-amber-950">Shown once only</p>
              <p className="mt-0.5 text-amber-900/85">
                {notice ||
                  'Copy and save this secret in your environment variables or Secret Manager now. For security, we never store or display it again.'}
              </p>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              {secretLabel}
            </label>
            <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 p-2">
              <code className="flex-1 select-all break-all px-1.5 font-mono text-[12px] text-slate-900">
                {secretValue}
              </code>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#0070d1] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0064b7]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          {extraInfo ? (
            <div className="flex items-center gap-2 rounded-lg border border-[#cfe5fb] bg-[#eef7ff] px-3 py-2 text-xs text-[#0064b7]">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#0070d1]" />
              <span>{extraInfo}</span>
            </div>
          ) : null}
        </div>

        <div className="flex justify-end border-t border-[#e8edf3] bg-[#f5f7fa] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-[#0070d1] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0064b7]"
          >
            I have saved this secret
          </button>
        </div>
      </div>
    </div>
  );
}
