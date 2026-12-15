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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-gray-100 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E7F8EE] text-[#128C7E]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-gray-900">{title}</h3>
              {subtitle ? <p className="text-xs text-gray-500">{subtitle}</p> : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-6 py-5">
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">Shown once only</p>
              <p className="mt-0.5 text-amber-800">
                {notice || 'Copy and save this secret in your environment variables or Secret Manager now. For security, we never store or display it again.'}
              </p>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-600">{secretLabel}</label>
            <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 p-2.5">
              <code className="flex-1 break-all font-mono text-xs text-gray-900 select-all">
                {secretValue}
              </code>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#128C7E] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0f766a]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          {extraInfo ? (
            <div className="flex items-center gap-2 rounded-lg bg-[#F0FBF4] px-3 py-2 text-xs text-[#075E54]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#128C7E]" />
              <span>{extraInfo}</span>
            </div>
          ) : null}
        </div>

        <div className="flex justify-end border-t border-gray-100 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-gray-900 px-4 py-2 text-xs font-semibold text-white hover:bg-gray-800"
          >
            I have saved this secret
          </button>
        </div>
      </div>
    </div>
  );
}
