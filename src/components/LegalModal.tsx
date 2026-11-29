import React, { useState } from 'react';
import { FileText, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { cn } from '../lib/utils';

export type LegalTab = 'terms' | 'privacy' | 'refunds';

interface LegalModalProps {
  isOpen: boolean;
  initialTab?: LegalTab;
  onClose: () => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({
  isOpen,
  initialTab = 'terms',
  onClose,
}) => {
  const [tab, setTab] = useState<LegalTab>(initialTab);

  React.useEffect(() => {
    if (isOpen) setTab(initialTab);
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            Νομικές Πληροφορίες — DataInsight Pro
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
            aria-label="Κλείσιμο"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pt-3 border-b border-slate-100 flex items-center gap-2">
          {[
            { id: 'terms' as LegalTab, label: 'Όροι Χρήσης', icon: <FileText className="w-3.5 h-3.5" /> },
            { id: 'privacy' as LegalTab, label: 'Απόρρητο (GDPR)', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
            { id: 'refunds' as LegalTab, label: 'Πληρωμές & Επιστροφές', icon: <RefreshCw className="w-3.5 h-3.5" /> },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                'inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors',
                tab === item.id
                  ? 'border-blue-600 text-blue-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              )}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>

        <div className="p-6 overflow-y-auto custom-scrollbar text-xs text-slate-700 leading-relaxed space-y-4">
          {tab === 'terms' && (
            <>
              <h3 className="text-sm font-bold text-slate-900">1. Αντικείμενο Υπηρεσίας</h3>
              <p>
                Το <strong>DataInsight Pro</strong> παρέχει εργαλεία αυτόματου καθαρισμού αρχείων Excel/CSV, μαθηματικής επικύρωσης τύπων και εκφράσεων, στατιστικής ανάλυσης, οπτικοποίησης δεδομένων, ανάλυσης AI και εξαγωγής παρουσιάσεων (.pptx, .docx, .xlsx).
              </p>
              <h3 className="text-sm font-bold text-slate-900">2. Λογαριασμός &amp; Ευθύνη Χρήστη</h3>
              <p>
                Ο χρήστης ευθύνεται για τη διατήρηση της εμπιστευτικότητας των στοιχείων εισόδου του και για τη νομιμότητα των αρχείων δεδομένων που επεξεργάζεται στην πλατφόρμα. Απαγορεύεται η κατάχρηση των API ή η προσπάθεια μη εξουσιοδοτημένης πρόσβασης.
              </p>
              <h3 className="text-sm font-bold text-slate-900">3. Ακρίβεια Αποτελεσμάτων</h3>
              <p>
                Οι τοπικοί στατιστικοί υπολογισμοί και η μαθηματική επικύρωση εκτελούνται αλγοριθμικά με υψηλή ακρίβεια, ενώ οι εκθέσεις AI λειτουργούν υποστηρικτικά. Ο χρήστης οφείλει να επαληθεύει τα κρίσιμα οικονομικά ή επιχειρηματικά στοιχεία πριν από επίσημη χρήση.
              </p>
            </>
          )}

          {tab === 'privacy' && (
            <>
              <h3 className="text-sm font-bold text-slate-900">1. Συμμόρφωση με τον Κανονισμό (ΕΕ) 2016/679 (GDPR)</h3>
              <p>
                Συλλέγουμε μόνο τα απολύτως απαραίτητα προσωπικά δεδομένα για τη λειτουργία του λογαριασμού σας: ονοματεπώνυμο, διεύθυνση email, κρυπτογραφημένο κωδικό πρόσβασης (με αλγόριθμο scrypt) και προαιρετικά στοιχεία τιμολόγησης (ΑΦΜ, ΔΟΥ, επωνυμία) εφόσον ζητηθεί τιμολόγιο.
              </p>
              <h3 className="text-sm font-bold text-slate-900">2. Επεξεργασία Αρχείων Excel / CSV</h3>
              <p>
                Ο καθαρισμός, η μαθηματική επικύρωση, τα στατιστικά και τα γραφήματα εκτελούνται <strong>τοπικά στον browser σας</strong> — τα αρχεία σας δεν αποθηκεύονται μόνιμα στον server. Για τη λειτουργία AI Insights αποστέλλονται μόνο συγκεντρωτικά στατιστικά και μικρό δείγμα γραμμών (έως 6 γραμμές) προς το Gemini API.
              </p>
              <h3 className="text-sm font-bold text-slate-900">3. Δικαιώματα Χρήστη</h3>
              <p>
                Έχετε δικαίωμα πρόσβασης, διόρθωσης, φορητότητας και διαγραφής του λογαριασμού σας ανά πάσα στιγμή επικοινωνώντας με τον διαχειριστή της πλατφόρμας.
              </p>
            </>
          )}

          {tab === 'refunds' && (
            <>
              <h3 className="text-sm font-bold text-slate-900">1. Πακέτα &amp; Τρόποι Πληρωμής</h3>
              <p>
                Διατίθενται εφάπαξ πακέτα μονάδων (<strong>Starter Pack €20</strong>, <strong>Pro Pack €35</strong>, <strong>Ultimate Pack €50</strong>) και μηνιαία συνδρομή (<strong>Pro Monthly €60/μήνα</strong>). Οι πληρωμές γίνονται με Κάρτα (Viva.com / Stripe), IRIS Payments ή Web Banking (IBAN).
              </p>
              <h3 className="text-sm font-bold text-slate-900">2. Ενεργοποίηση &amp; Τιμολόγηση</h3>
              <p>
                Οι πληρωμές με κάρτα/αυτόματο IRIS ενεργοποιούνται αμέσως. Οι πληρωμές μέσω απευθείας IRIS ή Web Banking ενεργοποιούνται μόλις επιβεβαιωθεί η πίστωση από τον διαχειριστή. Μπορείτε να καταχωρήσετε στοιχεία τιμολογίου (ΑΦΜ, ΔΟΥ, Επωνυμία) κατά την παραγγελία.
              </p>
              <h3 className="text-sm font-bold text-slate-900">3. Πολιτική Επιστροφών &amp; Ακύρωσης</h3>
              <p>
                Για μη χρησιμοποιημένα πακέτα μονάδων ή εντός 14 ημερών χωρίς χρήση μονάδων AI, μπορείτε να αιτηθείτε πλήρη επιστροφή χρημάτων. Η μηνιαία συνδρομή Pro Monthly δεν ανανεώνεται αυτόματα χωρίς έγκριση και μπορεί να ακυρωθεί οποιαδήποτε στιγμή.
              </p>
            </>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-100 flex justify-end bg-slate-50">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
          >
            Κλείσιμο
          </button>
        </div>
      </div>
    </div>
  );
};
