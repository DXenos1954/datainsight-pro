export type Lang = 'el' | 'en';

const STORAGE_KEY = 'datainsight_lang';

export function getInitialLang(): Lang {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'el') return saved;
  } catch {
    // ignore storage access errors
  }
  return 'el';
}

export function persistLang(lang: Lang): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // ignore
  }
}

const DICT = {
  el: {
    loading: 'Φόρτωση DataInsight Pro...',
    navData: 'Δεδομένα & Έλεγχος',
    navStats: 'Στατιστική',
    navCharts: 'Γραφήματα',
    navDiff: 'Σύγκριση',
    navAI: 'Ανάλυση AI',
    navPresentation: 'Παρουσίαση',
    history: 'Ιστορικό',
    admin: 'Διαχειριστής',
    newFile: 'Νέο Αρχείο',
    sampleData: 'Δείγμα Δεδομένων',
    logout: 'Αποσύνδεση',
    heroTitle: 'Καθαρισμός, μαθηματική επικύρωση, στατιστική & παρουσιάσεις',
    heroSubtitle:
      'Ανεβάστε ένα αρχείο Excel ή CSV για αυτόματο καθαρισμό, επαλήθευση μαθηματικών εκφράσεων, αυτόματη διόρθωση λαθών, γραφήματα και εξαγωγή σε PowerPoint ή Word.',
    dropTitle: 'Σύρετε εδώ το αρχείο Excel ή CSV',
    dropSubtitle:
      'Υποστηρίζονται .xlsx, .xls και .csv — με αυτόματη επικύρωση τύπων Excel & διόρθωση σφαλμάτων',
    chooseFile: 'Επιλογή Αρχείου',
    loadSample: 'Φόρτωση Δείγματος Δεδομένων',
    cap1Title: '01. Μαθηματική Επικύρωση & Διόρθωση',
    cap1Desc:
      'Επανυπολογισμός Excel τύπων, εντοπισμός #DIV/0!, ασυμφωνιών αθροισμάτων και αυτόματη διόρθωση σφαλμάτων.',
    cap2Title: '02. Στατιστική, Παλινδρόμηση & Γραφήματα',
    cap2Desc:
      'Μέσος όρος, διάμεσος, IQR, 95% CI, συσχετίσεις Pearson, γραμμική πρόβλεψη & διαδραστικά γραφήματα PNG.',
    cap3Title: '03. AI Insights & Αναφορές',
    cap3Desc:
      'Εξαγωγή σε PowerPoint (.pptx), Word (.docx) με ενσωματωμένα γραφήματα, PDF, Excel & CSV.',
    rowsLabel: 'εγγραφές',
    colsLabel: 'στήλες',
    autoFixesLabel: 'αυτόματες διορθώσεις',
    aiRunning: 'Ανάλυση AI σε εξέλιξη',
    sheetLabel: 'Φύλλο:',
    runAI: 'Ανάλυση AI',
    oneCredit: '(1 μονάδα)',
    downloadPDF: 'Λήψη PDF',
    print: 'Εκτύπωση',
    terms: 'Όροι Χρήσης',
    privacy: 'Πολιτική Απορρήτου (GDPR)',
    refunds: 'Πληρωμές & Επιστροφές',
    close: 'Κλείσιμο',
    login: 'Είσοδος',
    freeRegister: 'Δωρεάν Εγγραφή',
    authHeroTitle:
      'Επαγγελματική ανάλυση, μαθηματικός έλεγχος και παρουσιάσεις από αρχεία Excel & CSV',
    authHeroSubtitle:
      'Αυτόματος καθαρισμός δεδομένων, επαλήθευση και επανυπολογισμός Excel τύπων, αυτόματη διόρθωση σφαλμάτων, γραμμική πρόβλεψη και έτοιμες εξαγωγές PowerPoint, Word & PDF.',
    darkModeTitle: 'Εναλλαγή Σκοτεινού / Φωτεινού θέματος',
    langTitle: 'Αλλαγή γλώσσας (EL / EN)',
  },
  en: {
    loading: 'Loading DataInsight Pro...',
    navData: 'Data & Audit',
    navStats: 'Statistics',
    navCharts: 'Charts',
    navDiff: 'Compare',
    navAI: 'AI Insights',
    navPresentation: 'Presentation',
    history: 'History',
    admin: 'Admin',
    newFile: 'New File',
    sampleData: 'Sample Data',
    logout: 'Sign Out',
    heroTitle: 'Cleaning, mathematical validation, statistics & presentations',
    heroSubtitle:
      'Upload an Excel or CSV file for automatic cleaning, formula verification, error auto-correction, regression forecasting, charts, and PowerPoint or Word exports.',
    dropTitle: 'Drag & drop your Excel or CSV file here',
    dropSubtitle:
      'Supports .xlsx, .xls, and .csv — with automatic Excel formula validation & error auto-correction',
    chooseFile: 'Choose File',
    loadSample: 'Load Sample Dataset',
    cap1Title: '01. Math Validation & Auto-Fix',
    cap1Desc:
      'Recalculates Excel formulas, catches #DIV/0!, sum mismatches, and automatically repairs corrupted cells.',
    cap2Title: '02. Statistics, Regression & Charts',
    cap2Desc:
      'Mean, median, IQR, 95% CI, Pearson correlations, linear trend forecasting, and interactive PNG charts.',
    cap3Title: '03. AI Insights & Reports',
    cap3Desc:
      'One-click export to PowerPoint (.pptx), Word (.docx) with embedded charts, PDF, Excel & CSV.',
    rowsLabel: 'rows',
    colsLabel: 'columns',
    autoFixesLabel: 'auto-fixes',
    aiRunning: 'AI analysis running',
    sheetLabel: 'Sheet:',
    runAI: 'Run AI Analysis',
    oneCredit: '(1 credit)',
    downloadPDF: 'Download PDF',
    print: 'Print',
    terms: 'Terms of Service',
    privacy: 'Privacy Policy (GDPR)',
    refunds: 'Payments & Refunds',
    close: 'Close',
    login: 'Sign In',
    freeRegister: 'Free Sign Up',
    authHeroTitle:
      'Professional analytics, formula auditing & executive decks from Excel & CSV',
    authHeroSubtitle:
      'Automatic data cleaning, Excel formula recalculation, auto error correction, linear forecasting, and ready-to-share PowerPoint, Word & PDF reports.',
    darkModeTitle: 'Toggle Dark / Light theme',
    langTitle: 'Switch language (EL / EN)',
  },
} as const;

export type I18nKey = keyof typeof DICT.el;

export function t(lang: Lang, key: I18nKey): string {
  return DICT[lang][key];
}
