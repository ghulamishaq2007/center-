import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Modal } from '../Modal';

interface ConfirmActionModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  description: ReactNode;
  impactItems?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'neutral';
  requireText?: string; // e.g. 'DELETE' for permanent deletions
  busy?: boolean;
  confirmDisabled?: boolean;
  alternativeLabel?: string;
  onAlternative?: () => void;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmActionModal({
  open,
  onClose,
  title,
  subtitle,
  description,
  impactItems,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  requireText,
  busy = false,
  confirmDisabled = false,
  alternativeLabel,
  onAlternative,
  onConfirm,
}: ConfirmActionModalProps) {
  const [typed, setTyped] = useState('');

  useEffect(() => {
    if (open) setTyped('');
  }, [open]);

  const textMatches = !requireText || typed.trim().toUpperCase() === requireText.toUpperCase();
  const canSubmit = !busy && !confirmDisabled && textMatches;

  const buttonClass =
    tone === 'danger'
      ? 'bg-red-600 hover:bg-red-700 text-white'
      : tone === 'warning'
      ? 'bg-amber-600 hover:bg-amber-700 text-white'
      : 'bg-[#1D4ED8] hover:bg-[#1E40AF] text-white';

  const bannerClass =
    tone === 'danger'
      ? 'bg-red-50 border-red-200 text-red-900'
      : tone === 'warning'
      ? 'bg-amber-50 border-amber-200 text-amber-900'
      : 'bg-blue-50 border-blue-200 text-[#0B192C]';

  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={subtitle} size="md">
      <div className="space-y-4">
        <div className={`p-3.5 rounded-xl border flex items-start gap-3 text-sm ${bannerClass}`}>
          {tone === 'danger' ? (
            <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1.5 leading-relaxed">{description}</div>
        </div>

        {impactItems && impactItems.length > 0 && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
              Impact &amp; Linked Records
            </p>
            <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
              {impactItems.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        )}

        {requireText && !confirmDisabled && (
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Type <span className="font-mono font-bold text-red-700">{requireText}</span> to confirm permanent deletion
            </label>
            <input
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={requireText}
              autoFocus
              className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500/25 focus:border-red-500"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg"
          >
            {cancelLabel}
          </button>
          {alternativeLabel && onAlternative && (
            <button
              type="button"
              disabled={busy}
              onClick={onAlternative}
              className="px-4 py-2 text-sm font-semibold text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
            >
              {alternativeLabel}
            </button>
          )}
          {!confirmDisabled && (
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void onConfirm()}
              className={`px-5 py-2 text-sm font-semibold rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${buttonClass}`}
            >
              {busy ? 'Processing...' : confirmLabel}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
