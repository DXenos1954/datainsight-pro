import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FolderClock,
  Loader2,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { SavedAnalysis } from '../types';

interface SavedAnalysesModalProps {
  isOpen: boolean;
  onClose: () => void;
  canSaveCurrent: boolean;
  onSaveCurrent: () => Promise<void>;
}

export const SavedAnalysesModal: React.FC<SavedAnalysesModalProps> = ({
  isOpen,
  onClose,
  canSaveCurrent,
  onSaveCurrent,
}) => {
  const [analyses, setAnalyses] = useState<SavedAnalysis[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const loadList = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/analyses');
      if (res.ok) {
        const data = await res.json();
        setAnalyses(Array.isArray(data.analyses) ? data.analyses : []);
      }
    } catch {
      // ignore
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setMessage(null);
      loadList();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSave = async () => {
    setIsSaving(true);
    setMessage(null);
    try {
      await onSaveCurrent();
      setMessage('Η τρέχουσα ανάλυση αποθηκεύτηκε στο ιστορικό σας!');
      await loadList();
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/analyses/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setAnalyses((prev) => prev.filter((a) => a.id !== id));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FolderClock className="w-4 h-4 text-blue-600" />
              Αποθηκευμένες Αναλύσεις &amp; Ιστορικό
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Αποθηκεύστε τις αναφορές AI και τον δείκτη ακεραιότητας των αρχείων σας για μελλοντική αναφορά.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {canSaveCurrent && (
              <button
                type="button"
                disabled={isSaving}
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
              >
                {isSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                Αποθήκευση Τρέχουσας
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto custom-scrollbar space-y-4">
          {message && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs text-emerald-800">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{message}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              Φόρτωση ιστορικού...
            </div>
          ) : analyses.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Δεν υπάρχουν αποθηκευμένες αναλύσεις ακόμα. Φορτώστε ένα αρχείο και πατήστε «Αποθήκευση Τρέχουσας».
            </div>
          ) : (
            analyses.map((item) => (
              <div
                key={item.id}
                className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {item.fileName}{' '}
                      <span className="font-normal text-slate-500">· {item.sheetName}</span>
                    </h3>
                    <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                      {new Date(item.createdAt).toLocaleString('el-GR')} · {item.rowCount} εγγραφές ·{' '}
                      {item.columnCount} στήλες · Ακεραιότητα {item.healthScore}% ·{' '}
                      {item.totalAutoFixed} διορθώσεις
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg"
                    title="Διαγραφή"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {item.summary && (
                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line bg-white border border-slate-200 rounded-lg p-3">
                    {item.summary}
                  </p>
                )}

                {item.keyFindings.length > 0 && (
                  <ul className="space-y-1 text-xs text-slate-700 list-disc pl-5">
                    {item.keyFindings.map((f, idx) => (
                      <li key={idx}>{f}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
