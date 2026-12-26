import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  BarChart2,
  BarChart3,
  CheckCircle2,
  CreditCard,
  FileDown,
  FileSpreadsheet,
  FolderClock,
  GitCompare,
  Languages,
  Loader2,
  LogOut,
  Moon,
  Presentation,
  Printer,
  Shield,
  Sparkles,
  Sun,
  Table as TableIcon,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import {
  ChartSuggestion,
  ChatMessage,
  CleaningOptions,
  DataInsight,
  DataRow,
  PaymentSettings,
  PlanInfo,
  UserProfile,
  WorkspaceTab,
} from './types';
import {
  buildLocalStatsSummaryForAI,
  cleanDataset,
  getColumnStatsForDataset,
} from './lib/statistics';
import { validateAndRepairWorksheet } from './lib/formulaValidator';
import { createSampleWorkbook } from './lib/sampleData';
import { getInitialLang, Lang, persistLang, t } from './lib/i18n';
import { DataView } from './components/DataView';
import { StatsView } from './components/StatsView';
import { ChartsView } from './components/ChartsView';
import { AIInsightsView } from './components/AIInsightsView';
import { PresentationView } from './components/PresentationView';
import { DataDiffView } from './components/DataDiffView';
import { ChartRenderer } from './components/ChartRenderer';
import { AuthView } from './components/AuthView';
import { BillingModal } from './components/BillingModal';
import { AdminPanel } from './components/AdminPanel';
import { AccountModal } from './components/AccountModal';
import { SavedAnalysesModal } from './components/SavedAnalysesModal';
import { LegalModal, LegalTab } from './components/LegalModal';
import { cn } from './lib/utils';

const DEFAULT_CLEANING_OPTIONS: CleaningOptions = {
  removeSummaryRows: true,
  removeDuplicates: false,
  missingValueStrategy: 'omit',
  trimWhitespace: true,
  autoFixErrors: true,
};

interface WorksheetMeta {
  ws: XLSX.WorkSheet;
  headerRowIndex: number;
  colStartOffset: number;
  headers: string[];
}

export default function App() {
  // Auth, Billing & Admin State
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [vivaConfigured, setVivaConfigured] = useState(false);
  const [stripeConfigured, setStripeConfigured] = useState(false);
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings | null>(null);
  const [showBillingModal, setShowBillingModal] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showSavedModal, setShowSavedModal] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalTab | null>(null);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [paymentBanner, setPaymentBanner] = useState<string | null>(null);
  const [isExportingPDF, setIsExportingPDF] = useState(false);

  // Theme & Language State
  const [lang, setLang] = useState<Lang>(() => getInitialLang());
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('datainsight_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      window.localStorage.setItem('datainsight_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [darkMode]);

  useEffect(() => {
    document.documentElement.lang = lang;
    persistLang(lang);
  }, [lang]);

  const toggleDarkMode = () => setDarkMode((d) => !d);
  const toggleLang = () => setLang((l) => (l === 'el' ? 'en' : 'el'));

  // Workbook State
  const [workbook, setWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [currentSheet, setCurrentSheet] = useState<string>('');
  const [fileName, setFileName] = useState<string>('');
  const [sheetMeta, setSheetMeta] = useState<WorksheetMeta | null>(null);
  const [overrideHistory, setOverrideHistory] = useState<Record<string, string>[]>([{}]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);
  const [rejectedIssueIds, setRejectedIssueIds] = useState<Set<string>>(new Set());

  const cellOverrides = overrideHistory[historyIndex] || {};

  const pushCellOverride = (rowIndex: number, column: string, nextValue: string) => {
    const nextMap = { ...cellOverrides, [`${rowIndex}::${column}`]: nextValue };
    setOverrideHistory((prev) => [...prev.slice(0, historyIndex + 1), nextMap]);
    setHistoryIndex((idx) => idx + 1);
  };

  const resetCellOverrides = () => {
    setOverrideHistory([{}]);
    setHistoryIndex(0);
  };

  const toggleIssueReject = (issueId: string) => {
    setRejectedIssueIds((prev) => {
      const next = new Set(prev);
      if (next.has(issueId)) next.delete(issueId);
      else next.add(issueId);
      return next;
    });
  };

  const [cleaningOptions, setCleaningOptions] = useState<CleaningOptions>(
    DEFAULT_CLEANING_OPTIONS
  );
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('data');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // AI State
  const [insights, setInsights] = useState<DataInsight | null>(null);
  const [orderedCharts, setOrderedCharts] = useState<ChartSuggestion[]>([]);
  const [isAnalyzingAI, setIsAnalyzingAI] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Interactive Q&A State
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isAskingAI, setIsAskingAI] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const printReportRef = useRef<HTMLDivElement>(null);
  const analysisAbortRef = useRef<AbortController | null>(null);

  const fetchSession = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me');
      if (res.ok) {
        const payload = await res.json();
        setCurrentUser(payload.user || null);
        setPlans(Array.isArray(payload.plans) ? payload.plans : []);
        setVivaConfigured(Boolean(payload.vivaConfigured));
        setStripeConfigured(Boolean(payload.stripeConfigured));
        setPaymentSettings(payload.paymentSettings || null);
      }
    } catch {
      // ignore network boot errors
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSession();
    const params = new URLSearchParams(window.location.search);
    const paymentStatus = params.get('payment');
    const vivaTxId = params.get('t');
    const vivaOrderCode = params.get('s');

    if (vivaTxId) {
      // Immediate server-side Viva.com Smart Checkout transaction verification
      fetch('/api/billing/viva-confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionId: vivaTxId, orderCode: vivaOrderCode }),
      })
        .then((res) => res.json())
        .then((payload) => {
          if (payload?.user) setCurrentUser(payload.user);
          if (payload?.message) {
            setPaymentBanner(payload.message);
          } else if (payload?.error) {
            setPaymentBanner(payload.error);
          } else {
            setPaymentBanner('Η πληρωμή Viva.com επαληθεύτηκε! Το πακέτο σας ενημερώθηκε.');
          }
          fetchSession();
        })
        .catch(() => {
          setPaymentBanner(
            'Η πληρωμή σας καταχωρήθηκε. Εάν οι μονάδες δεν ενημερώθηκαν άμεσα, ανανεώστε τη σελίδα.'
          );
        });
      window.history.replaceState({}, '', window.location.pathname);
    } else if (paymentStatus === 'success') {
      setPaymentBanner('Η πληρωμή σας ολοκληρώθηκε! Το πακέτο και οι μονάδες ενημερώθηκαν.');
      window.history.replaceState({}, '', window.location.pathname);
    } else if (paymentStatus === 'cancelled') {
      setPaymentBanner('Η διαδικασία πληρωμής ακυρώθηκε.');
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [fetchSession]);

  const handleLogout = async () => {
    analysisAbortRef.current?.abort();
    await fetch('/api/auth/logout', { method: 'POST' });
    setCurrentUser(null);
    setShowAdminPanel(false);
    setShowBillingModal(false);
  };

  // Step 1: Mathematical formula validation & error auto-correction (reactive to autoFixErrors & per-issue rejections)
  const validationResult = useMemo(() => {
    if (!sheetMeta) return null;
    return validateAndRepairWorksheet(
      sheetMeta.ws,
      sheetMeta.headerRowIndex,
      sheetMeta.headers,
      cleaningOptions.autoFixErrors,
      sheetMeta.colStartOffset,
      rejectedIssueIds
    );
  }, [sheetMeta, cleaningOptions.autoFixErrors, rejectedIssueIds]);

  // Step 2: Clean dataset reactively from mathematically validated rows + manual inline cell edits (preserving removed row counts!)
  const cleanedResult = useMemo(() => {
    if (!sheetMeta || !validationResult) return null;
    const baseClean = cleanDataset(
      validationResult.rawRows,
      validationResult.rawDisplayRows,
      sheetMeta.headers,
      cleaningOptions
    );
    const overrideKeys = Object.keys(cellOverrides);
    if (overrideKeys.length === 0) return baseClean;

    const overriddenRaw = baseClean.cleaned.map((row, idx) => {
      const copy = { ...row };
      for (const h of sheetMeta.headers) {
        const key = `${idx}::${h}`;
        if (key in cellOverrides) {
          copy[h] = cellOverrides[key];
        }
      }
      return copy;
    });
    const overriddenDisplay = baseClean.display.map((row, idx) => {
      const copy = { ...row };
      for (const h of sheetMeta.headers) {
        const key = `${idx}::${h}`;
        if (key in cellOverrides) {
          copy[h] = cellOverrides[key];
        }
      }
      return copy;
    });

    const recomputed = cleanDataset(overriddenRaw, overriddenDisplay, sheetMeta.headers, {
      ...cleaningOptions,
      removeSummaryRows: false,
      removeDuplicates: false,
    });
    return {
      ...recomputed,
      log: Array.from(new Set([...baseClean.log, ...recomputed.log])).slice(0, 30),
      stats: {
        ...recomputed.stats,
        removedSummaryRows: baseClean.stats.removedSummaryRows,
        removedDuplicateRows: baseClean.stats.removedDuplicateRows,
      },
    };
  }, [sheetMeta, validationResult, cleaningOptions, cellOverrides]);

  const data = cleanedResult?.cleaned ?? [];
  const displayData = cleanedResult?.display ?? [];
  const headers = sheetMeta?.headers ?? [];
  const cleaningStats = cleanedResult?.stats ?? null;
  const cleaningLog = cleanedResult?.log ?? [];
  const validationReport = validationResult?.report ?? null;
  const numericColumns = cleaningStats?.numericColumns ?? [];

  const runAIAnalysis = useCallback(
    async (
      targetData: DataRow[],
      targetHeaders: string[],
      sheetLabel: string,
      fileLabel: string
    ) => {
      if (targetData.length === 0 || targetHeaders.length === 0) return;

      analysisAbortRef.current?.abort();
      const controller = new AbortController();
      analysisAbortRef.current = controller;

      setIsAnalyzingAI(true);
      setAiError(null);

      try {
        const computedColStats = buildLocalStatsSummaryForAI(targetData, targetHeaders);
        const sample = targetData.slice(0, 6).map((row) => {
          const obj: DataRow = {};
          targetHeaders.slice(0, 15).forEach((k) => {
            const val = row[k];
            obj[k] = typeof val === 'string' && val.length > 60 ? val.slice(0, 60) + '…' : val;
          });
          return obj;
        });

        const res = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            headers: targetHeaders,
            computedColStats,
            sample,
            rowCount: targetData.length,
            sheetName: sheetLabel,
            fileName: fileLabel,
            healthScore: validationReport?.healthScore ?? 100,
            totalAutoFixed: validationReport?.totalAutoFixed ?? 0,
          }),
        });

        const payload = await res.json();
        if (!res.ok) {
          if (res.status === 402) {
            setShowBillingModal(true);
          }
          throw new Error(payload?.error || `Σφάλμα εξυπηρετητή (${res.status})`);
        }

        if (payload.user) {
          setCurrentUser(payload.user);
        }

        const validTypes = new Set(['bar', 'line', 'pie', 'scatter']);
        const validSeriesModes = new Set(['avg', 'sum', 'row', 'multi']);
        const chartsWithIds: ChartSuggestion[] = (payload.suggestedCharts || [])
          .filter((c: ChartSuggestion) => c && (c.orientation === 'columns' || (c.xAxis && c.yAxis)))
          .map((c: ChartSuggestion, idx: number) => ({
            ...c,
            type: validTypes.has(c.type) ? c.type : 'bar',
            orientation: c.orientation === 'columns' ? 'columns' : 'rows',
            xColumns: Array.isArray(c.xColumns) ? c.xColumns : undefined,
            seriesMode:
              c.seriesMode && validSeriesModes.has(c.seriesMode) ? c.seriesMode : undefined,
            id: `ai-chart-${Date.now()}-${idx}`,
            aggregation: 'none',
          }));

        const slidesWithIds = (payload.presentationOutline?.slides || []).map(
          (s: { title: string; content: string[]; chartIndex?: number }, idx: number) => ({
            ...s,
            id: `slide-${Date.now()}-${idx}`,
            content: Array.isArray(s.content) ? s.content : [],
          })
        );

        const normalizedInsight: DataInsight = {
          summary: payload.summary || '',
          keyFindings: Array.isArray(payload.keyFindings) ? payload.keyFindings : [],
          statistics: Array.isArray(payload.statistics) ? payload.statistics : [],
          suggestedCharts: chartsWithIds,
          presentationOutline: {
            title: payload.presentationOutline?.title || `Αναφορά Ανάλυσης — ${sheetLabel}`,
            slides: slidesWithIds,
          },
        };

        setInsights(normalizedInsight);
        setOrderedCharts(chartsWithIds);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const message =
          err instanceof Error ? err.message : 'Αδυναμία επικοινωνίας με την υπηρεσία AI.';
        setAiError(message);
      } finally {
        if (!controller.signal.aborted) {
          setIsAnalyzingAI(false);
        }
      }
    },
    [validationReport]
  );

  const extractSheet = useCallback(
    (wb: XLSX.WorkBook, sheetName: string) => {
      const ws = wb.Sheets[sheetName];
      if (!ws) return;

      const ref = ws['!ref'];
      const range = ref ? XLSX.utils.decode_range(ref) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
      const colStartOffset = range.s.c;
      const rawMatrix = XLSX.utils.sheet_to_json(ws, { header: 1 }) as unknown[][];

      if (rawMatrix.length < 2) {
        setUploadError(`Το φύλλο «${sheetName}» δεν περιέχει αρκετές γραμμές δεδομένων.`);
        setSheetMeta(null);
        return;
      }

      setUploadError(null);

      // Smart header row detection: skip leading empty/title rows
      let localHeaderIdx = 0;
      const nonEmptyCount = (row: unknown[] | undefined) =>
        (row || []).filter((c) => c !== undefined && c !== null && String(c).trim() !== '').length;

      const scanLimit = Math.min(6, rawMatrix.length - 1);
      for (let i = 0; i < scanLimit; i++) {
        const count = nonEmptyCount(rawMatrix[i]);
        if (count >= 2) {
          localHeaderIdx = i;
          break;
        }
        if (count > nonEmptyCount(rawMatrix[localHeaderIdx])) {
          localHeaderIdx = i;
        }
      }

      const headerRow = rawMatrix[localHeaderIdx] || [];
      const maxCols = Math.max(
        headerRow.length,
        ...rawMatrix.slice(localHeaderIdx + 1, localHeaderIdx + 20).map((r) => (r ? r.length : 0))
      );

      const computedHeaders: string[] = [];
      for (let idx = 0; idx < maxCols; idx++) {
        const val = headerRow[idx];
        const base =
          val !== undefined && val !== null && String(val).trim() !== ''
            ? String(val).trim()
            : `Στήλη_${idx + 1}`;
        let unique = base;
        let counter = 1;
        while (computedHeaders.includes(unique)) {
          unique = `${base}_${counter++}`;
        }
        computedHeaders.push(unique);
      }

      // Convert matrix row index to actual Excel sheet row index
      const sheetHeaderRowIndex = range.s.r + localHeaderIdx;

      setSheetMeta({
        ws,
        headerRowIndex: sheetHeaderRowIndex,
        colStartOffset,
        headers: computedHeaders,
      });
      setOverrideHistory([{}]);
      setHistoryIndex(0);
      setRejectedIssueIds(new Set());
      setInsights(null);
      setOrderedCharts([]);
      setChatMessages([]);
      setAiError(null);
      setAskError(null);
    },
    []
  );

  const loadFile = useCallback(
    (file: File) => {
      setUploadError(null);
      const reader = new FileReader();
      reader.onload = (evt) => {
        try {
          const buffer = evt.target?.result;
          if (!buffer) throw new Error('Αδυναμία ανάγνωσης του αρχείου.');
          const wb = XLSX.read(buffer, { type: 'array', cellFormula: true, cellNF: true });
          if (!wb.SheetNames.length) {
            throw new Error('Το αρχείο δεν περιέχει φύλλα εργασίας.');
          }
          setWorkbook(wb);
          setSheetNames(wb.SheetNames);
          setCurrentSheet(wb.SheetNames[0]);
          setFileName(file.name);
          setActiveTab('data');
          setShowAdminPanel(false);
          extractSheet(wb, wb.SheetNames[0]);
        } catch (err) {
          setUploadError(
            err instanceof Error
              ? err.message
              : 'Μη έγκυρη μορφή αρχείου. Υποστηρίζονται .xlsx, .xls και .csv.'
          );
        }
      };
      reader.readAsArrayBuffer(file);
    },
    [extractSheet]
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) loadFile(file);
    e.target.value = '';
  };

  const handleLoadSample = () => {
    const sample = createSampleWorkbook();
    setWorkbook(sample.workbook);
    setSheetNames(sample.workbook.SheetNames);
    setCurrentSheet(sample.workbook.SheetNames[0]);
    setFileName(sample.fileName);
    setActiveTab('data');
    setShowAdminPanel(false);
    extractSheet(sample.workbook, sample.workbook.SheetNames[0]);
  };

  const handleSheetChange = (nextSheet: string) => {
    if (!workbook) return;
    setCurrentSheet(nextSheet);
    extractSheet(workbook, nextSheet);
  };

  const handleResetWorkspace = () => {
    analysisAbortRef.current?.abort();
    setWorkbook(null);
    setSheetNames([]);
    setCurrentSheet('');
    setFileName('');
    setSheetMeta(null);
    setInsights(null);
    setOrderedCharts([]);
    setChatMessages([]);
    setAiError(null);
    setAskError(null);
    setUploadError(null);
    setShowAdminPanel(false);
  };

  const handleAskQuestion = async (question: string) => {
    if (!data.length) return;
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: question,
    };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    setIsAskingAI(true);
    setAskError(null);

    try {
      const computedColStats = buildLocalStatsSummaryForAI(data, headers);
      const sample = data.slice(0, 6);
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question,
          headers,
          computedColStats,
          sample,
          rowCount: data.length,
          history: nextHistory,
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        if (res.status === 402) setShowBillingModal(true);
        throw new Error(payload?.error || 'Αποτυχία απάντησης από την AI.');
      }
      setChatMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'assistant', text: payload.answer },
      ]);
    } catch (err) {
      setAskError(err instanceof Error ? err.message : 'Σφάλμα επικοινωνίας.');
    } finally {
      setIsAskingAI(false);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center gap-2.5 text-sm text-slate-600">
        <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
        {t(lang, 'loading')}
      </div>
    );
  }

  if (!currentUser) {
    return (
      <AuthView
        plans={plans}
        onAuthenticated={(u) => setCurrentUser(u)}
        lang={lang}
        onToggleLang={toggleLang}
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
      />
    );
  }

  const navItems: { id: WorkspaceTab; label: string; icon: React.ReactNode }[] = [
    { id: 'data', label: t(lang, 'navData'), icon: <TableIcon className="w-3.5 h-3.5" /> },
    { id: 'stats', label: t(lang, 'navStats'), icon: <BarChart3 className="w-3.5 h-3.5" /> },
    { id: 'charts', label: t(lang, 'navCharts'), icon: <BarChart2 className="w-3.5 h-3.5" /> },
    { id: 'diff', label: t(lang, 'navDiff'), icon: <GitCompare className="w-3.5 h-3.5" /> },
    { id: 'ai', label: t(lang, 'navAI'), icon: <Sparkles className="w-3.5 h-3.5" /> },
    {
      id: 'presentation',
      label: t(lang, 'navPresentation'),
      icon: <Presentation className="w-3.5 h-3.5" />,
    },
  ];

  const handleSaveCurrentAnalysis = async () => {
    await fetch('/api/analyses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName,
        sheetName: currentSheet,
        rowCount: data.length,
        columnCount: headers.length,
        healthScore: validationReport?.healthScore ?? 100,
        totalAutoFixed: validationReport?.totalAutoFixed ?? 0,
        summary: insights?.summary || 'Αποθηκευμένος έλεγχος & καθαρισμός δεδομένων.',
        keyFindings: insights?.keyFindings || [],
      }),
    });
  };

  const handleExportPDF = async () => {
    setIsExportingPDF(true);
    try {
      const { exportReportElementToPDF } = await import('./lib/exporters');
      await exportReportElementToPDF(printReportRef.current, fileName);
    } finally {
      setIsExportingPDF(false);
    }
  };

  const hasData = data.length > 0;
  const planLabels: Record<UserProfile['plan'], string> = {
    free: 'Free',
    starter: 'Starter',
    pro_pack: 'Pro Pack',
    ultimate: 'Ultimate',
    pro_monthly: 'Pro Monthly',
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40 no-print">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Wordmark */}
          <button
            onClick={() => {
              setShowAdminPanel(false);
              if (hasData) setActiveTab('data');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            DataInsight <span className="text-blue-600">Pro</span>
          </button>

          {/* Zone 2: Clean Single-Line Navigation Links */}
          {hasData && !showAdminPanel ? (
            <nav className="flex items-center gap-1 overflow-x-auto custom-scrollbar">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0',
                    activeTab === item.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  )}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
            </nav>
          ) : (
            <div />
          )}

          {/* Zone 3: Account, Billing, Admin & Primary Action */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              title={t(lang, 'langTitle')}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
            >
              <Languages className="w-3.5 h-3.5" />
              {lang.toUpperCase()}
            </button>

            <button
              type="button"
              onClick={toggleDarkMode}
              title={t(lang, 'darkModeTitle')}
              aria-label={t(lang, 'darkModeTitle')}
              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            <button
              onClick={() => setShowSavedModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
              title={t(lang, 'history')}
            >
              <FolderClock className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">{t(lang, 'history')}</span>
            </button>

            <button
              onClick={() => setShowBillingModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap"
              title="Πακέτα & Πληρωμές"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>{planLabels[currentUser.plan]}</span>
              <span className="text-blue-400">·</span>
              <span className="font-mono font-semibold">
                {currentUser.credits < 0 ? '∞ AI' : `${currentUser.credits} AI`}
              </span>
            </button>

            {currentUser.role === 'admin' && (
              <button
                onClick={() => setShowAdminPanel((prev) => !prev)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap',
                  showAdminPanel
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                )}
              >
                <Shield className="w-3.5 h-3.5" />
                {t(lang, 'admin')}
              </button>
            )}

            {hasData && !showAdminPanel ? (
              <button
                onClick={handleResetWorkspace}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {t(lang, 'newFile')}
              </button>
            ) : !showAdminPanel ? (
              <button
                onClick={handleLoadSample}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
              >
                {t(lang, 'sampleData')}
              </button>
            ) : null}

            <button
              onClick={() => setShowAccountModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
              title={`Προφίλ & Αλλαγή κωδικού (${currentUser.email})`}
            >
              <UserIcon className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">{currentUser.name.split(' ')[0]}</span>
            </button>

            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
              title={t(lang, 'logout')}
              aria-label={t(lang, 'logout')}
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-8 no-print">
        {paymentBanner && (
          <div className="mb-6 p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3 text-xs text-emerald-800">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="font-medium">{paymentBanner}</span>
            </div>
            <button
              onClick={() => setPaymentBanner(null)}
              className="text-emerald-700 hover:underline font-semibold"
            >
              Κλείσιμο
            </button>
          </div>
        )}

        {showAdminPanel && currentUser.role === 'admin' ? (
          <AdminPanel
            currentUser={currentUser}
            onBack={() => setShowAdminPanel(false)}
            onRefreshCurrentUser={fetchSession}
          />
        ) : !hasData ? (
          <div className="max-w-3xl mx-auto pt-6">
            <div className="text-center mb-8">
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
                {t(lang, 'heroTitle')}
              </h1>
              <p className="text-sm sm:text-base text-slate-500 mt-3 max-w-xl mx-auto leading-relaxed">
                {t(lang, 'heroSubtitle')}
              </p>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingFile(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) loadFile(dropped);
              }}
              className={cn(
                'bg-white rounded-2xl border-2 border-dashed p-12 text-center transition-colors',
                isDraggingFile
                  ? 'border-blue-500 bg-blue-50/40'
                  : 'border-slate-200 hover:border-slate-300'
              )}
            >
              <div className="w-14 h-14 bg-slate-100 text-blue-600 rounded-xl flex items-center justify-center mx-auto mb-5">
                <Upload className="w-7 h-7" />
              </div>

              <h2 className="text-lg font-semibold text-slate-900">
                {t(lang, 'dropTitle')}
              </h2>
              <p className="text-xs text-slate-500 mt-1.5 mb-6">
                {t(lang, 'dropSubtitle')}
              </p>

              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  {t(lang, 'chooseFile')}
                </button>
                <button
                  onClick={handleLoadSample}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  {t(lang, 'loadSample')}
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={handleFileInputChange}
              />

              {uploadError && (
                <p className="mt-5 text-xs font-medium text-red-600">{uploadError}</p>
              )}
            </div>

            {/* Capabilities Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 mt-10 pt-8 border-t border-slate-200 text-left">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">{t(lang, 'cap1Title')}</h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{t(lang, 'cap1Desc')}</p>
              </div>
              <div>
                <h3 className="text-xs font-semibold text-slate-900">{t(lang, 'cap2Title')}</h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{t(lang, 'cap2Desc')}</p>
              </div>
              <div>
                <h3 className="text-xs font-semibold text-slate-900">{t(lang, 'cap3Title')}</h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{t(lang, 'cap3Desc')}</p>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Workbook Context Bar */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                <span className="font-semibold text-slate-900">{fileName}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {data.length.toLocaleString('el-GR')} {t(lang, 'rowsLabel')}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {headers.length} {t(lang, 'colsLabel')}
                </span>
                {validationReport && validationReport.totalAutoFixed > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                      <CheckCircle2 className="w-3 h-3" />
                      {validationReport.totalAutoFixed} {t(lang, 'autoFixesLabel')}
                    </span>
                  </>
                )}
                {isAnalyzingAI && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1.5 text-blue-600 font-medium">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      {t(lang, 'aiRunning')}
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {sheetNames.length > 1 && (
                  <div className="flex items-center gap-2 text-xs">
                    <label htmlFor="sheet-select" className="text-slate-500 font-medium">
                      {t(lang, 'sheetLabel')}
                    </label>
                    <select
                      id="sheet-select"
                      value={currentSheet}
                      onChange={(e) => handleSheetChange(e.target.value)}
                      className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {sheetNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {!insights && !isAnalyzingAI && (
                  <button
                    onClick={() => {
                      setActiveTab('ai');
                      runAIAnalysis(data, headers, currentSheet, fileName);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {t(lang, 'runAI')} {currentUser.credits >= 0 ? t(lang, 'oneCredit') : ''}
                  </button>
                )}

                <button
                  onClick={handleExportPDF}
                  disabled={isExportingPDF}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  {isExportingPDF ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileDown className="w-3.5 h-3.5" />
                  )}
                  {t(lang, 'downloadPDF')}
                </button>

                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {t(lang, 'print')}
                </button>
              </div>
            </div>

            {/* Active Workspace View */}
            {activeTab === 'data' && (
              <DataView
                data={data}
                displayData={displayData}
                headers={headers}
                currentSheet={currentSheet}
                cleaningOptions={cleaningOptions}
                onUpdateCleaningOptions={(updates) =>
                  setCleaningOptions((prev) => ({ ...prev, ...updates }))
                }
                cleaningStats={cleaningStats}
                cleaningLog={cleaningLog}
                validationReport={validationReport}
                rejectedIssueIds={rejectedIssueIds}
                onToggleIssueReject={toggleIssueReject}
                manualEditCount={Object.keys(cellOverrides).length}
                canUndo={historyIndex > 0}
                canRedo={historyIndex < overrideHistory.length - 1}
                onUndo={() => setHistoryIndex((i) => Math.max(0, i - 1))}
                onRedo={() => setHistoryIndex((i) => Math.min(overrideHistory.length - 1, i + 1))}
                onEditCell={pushCellOverride}
                onResetManualEdits={resetCellOverrides}
                onDownloadValidationReport={async () => {
                  if (validationReport) {
                    const { exportValidationReportExcel } = await import('./lib/exporters');
                    exportValidationReportExcel(validationReport, fileName, currentSheet);
                  }
                }}
                onDownloadExcel={async () => {
                  const { exportCleanedWorkbook } = await import('./lib/exporters');
                  exportCleanedWorkbook(
                    workbook,
                    sheetNames,
                    currentSheet,
                    data,
                    fileName,
                    validationReport
                  );
                }}
                onDownloadCSV={async () => {
                  const { exportCleanedCSV } = await import('./lib/exporters');
                  exportCleanedCSV(headers, data, fileName);
                }}
              />
            )}

            {activeTab === 'stats' && (
              <StatsView
                data={data}
                headers={headers}
                numericHeaders={numericColumns}
                currentSheet={currentSheet}
                onExportExcel={async (refCol) => {
                  const { exportStatsToExcel } = await import('./lib/exporters');
                  exportStatsToExcel(data, headers, numericColumns, refCol, currentSheet);
                }}
              />
            )}

            {activeTab === 'charts' && (
              <ChartsView
                charts={orderedCharts}
                onSetCharts={setOrderedCharts}
                data={data}
                headers={headers}
                numericColumns={numericColumns}
                isLoadingAI={isAnalyzingAI}
                aiError={aiError}
                onRequestAICharts={() => runAIAnalysis(data, headers, currentSheet, fileName)}
                onExportWord={async (images) => {
                  const { exportChartsToWord } = await import('./lib/exporters');
                  await exportChartsToWord(
                    orderedCharts,
                    data,
                    fileName,
                    images,
                    headers,
                    numericColumns
                  );
                }}
              />
            )}

            {activeTab === 'diff' && (
              <DataDiffView
                baseData={data}
                baseHeaders={headers}
                baseFileName={fileName}
                baseSheetName={currentSheet}
                workbook={workbook}
                sheetNames={sheetNames}
              />
            )}

            {activeTab === 'ai' && (
              <AIInsightsView
                insights={insights}
                isLoading={isAnalyzingAI}
                error={aiError}
                onRefresh={() => runAIAnalysis(data, headers, currentSheet, fileName)}
                onExportWord={async () => {
                  if (insights) {
                    const { exportSummaryToWord } = await import('./lib/exporters');
                    await exportSummaryToWord(insights, fileName, currentSheet);
                  }
                }}
                chatMessages={chatMessages}
                isAsking={isAskingAI}
                askError={askError}
                onAskQuestion={handleAskQuestion}
              />
            )}

            {activeTab === 'presentation' && (
              <PresentationView
                insights={insights}
                charts={orderedCharts}
                data={data}
                headers={headers}
                numericColumns={numericColumns}
                currentSheet={currentSheet}
                isLoading={isAnalyzingAI}
                error={aiError}
                onUpdatePresentation={(updater) =>
                  setInsights((prev) =>
                    prev
                      ? { ...prev, presentationOutline: updater(prev.presentationOutline) }
                      : prev
                  )
                }
                onRefreshAI={() => runAIAnalysis(data, headers, currentSheet, fileName)}
                onExportPPTX={async () => {
                  if (insights) {
                    const { exportPresentationPPTX } = await import('./lib/exporters');
                    await exportPresentationPPTX(
                      insights,
                      orderedCharts,
                      data,
                      fileName,
                      currentSheet,
                      headers,
                      numericColumns
                    );
                  }
                }}
              />
            )}
          </div>
        )}
      </main>

      {/* Footer with Legal / GDPR Links */}
      <footer className="border-t border-slate-200 bg-white py-3.5 px-6 no-print">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>© {new Date().getFullYear()} DataInsight Pro</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setLegalModalTab('terms')}
              className="hover:text-slate-800 hover:underline"
            >
              Όροι Χρήσης
            </button>
            <button
              type="button"
              onClick={() => setLegalModalTab('privacy')}
              className="hover:text-slate-800 hover:underline"
            >
              Πολιτική Απορρήτου (GDPR)
            </button>
            <button
              type="button"
              onClick={() => setLegalModalTab('refunds')}
              className="hover:text-slate-800 hover:underline"
            >
              Πληρωμές &amp; Επιστροφές
            </button>
          </div>
        </div>
      </footer>

      {/* Billing & Plans Modal */}
      <BillingModal
        isOpen={showBillingModal}
        onClose={() => setShowBillingModal(false)}
        user={currentUser}
        plans={plans}
        vivaConfigured={vivaConfigured}
        stripeConfigured={stripeConfigured}
        paymentSettings={paymentSettings}
        onUserUpdated={(updated) => setCurrentUser(updated)}
      />

      {/* Account & Change Password Modal */}
      <AccountModal
        isOpen={showAccountModal}
        onClose={() => setShowAccountModal(false)}
        user={currentUser}
        onOpenBilling={() => setShowBillingModal(true)}
      />

      {/* Saved Analyses Modal */}
      <SavedAnalysesModal
        isOpen={showSavedModal}
        onClose={() => setShowSavedModal(false)}
        canSaveCurrent={hasData}
        onSaveCurrent={handleSaveCurrentAnalysis}
      />

      {/* Legal / GDPR Modal */}
      <LegalModal
        isOpen={legalModalTab !== null}
        initialTab={legalModalTab || 'terms'}
        onClose={() => setLegalModalTab(null)}
      />

      {/* Dedicated Print / PDF Report Layout */}
      {hasData && (
        <div
          ref={printReportRef}
          className="hidden print-only print-report-light p-6 space-y-8 bg-white text-slate-900"
        >
          <div className="border-b-2 border-slate-900 pb-4 flex items-end justify-between">
            <div>
              <h1 className="text-2xl font-bold">Ολοκληρωμένη Έκθεση Ανάλυσης Δεδομένων</h1>
              <p className="text-xs text-slate-500 mt-1">
                DataInsight Pro · {fileName} · Φύλλο: {currentSheet}
              </p>
            </div>
            <div className="text-xs text-slate-500 text-right tabular-nums">
              Ημερομηνία: {new Date().toLocaleDateString('el-GR')}
              <br />
              Εγγραφές: {data.length.toLocaleString('el-GR')}
            </div>
          </div>

          {insights?.summary && (
            <section>
              <h2 className="text-base font-bold mb-2">1. Επιτελική Σύνοψη</h2>
              <p className="text-xs leading-relaxed whitespace-pre-line">{insights.summary}</p>
            </section>
          )}

          {validationReport && (
            <section>
              <h2 className="text-base font-bold mb-2">
                2. Μαθηματική Επικύρωση &amp; Έλεγχος Λαθών
              </h2>
              <div className="grid grid-cols-4 gap-3 mb-3 text-[10px]">
                <div className="p-2 border border-slate-300 rounded">
                  <div className="text-slate-500">Ακεραιότητα</div>
                  <div className="text-sm font-bold font-mono">{validationReport.healthScore}%</div>
                </div>
                <div className="p-2 border border-slate-300 rounded">
                  <div className="text-slate-500">Τύποι Excel</div>
                  <div className="text-sm font-bold font-mono">
                    {validationReport.totalFormulas}
                  </div>
                </div>
                <div className="p-2 border border-slate-300 rounded">
                  <div className="text-slate-500">Λάθη που Εντοπίστηκαν</div>
                  <div className="text-sm font-bold font-mono">
                    {validationReport.totalErrorsFound}
                  </div>
                </div>
                <div className="p-2 border border-slate-300 rounded">
                  <div className="text-slate-500">Αυτόματες Διορθώσεις</div>
                  <div className="text-sm font-bold font-mono">
                    {validationReport.totalAutoFixed}
                  </div>
                </div>
              </div>
              {validationReport.issues.length > 0 && (
                <table className="w-full text-left border-collapse text-[9px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="p-1.5 border border-slate-300">Κελί</th>
                      <th className="p-1.5 border border-slate-300">Στήλη</th>
                      <th className="p-1.5 border border-slate-300">Πριν</th>
                      <th className="p-1.5 border border-slate-300">Μετά</th>
                      <th className="p-1.5 border border-slate-300">Επεξήγηση</th>
                    </tr>
                  </thead>
                  <tbody>
                    {validationReport.issues.slice(0, 15).map((iss) => (
                      <tr key={iss.id}>
                        <td className="p-1.5 border border-slate-200 font-mono font-semibold">
                          {iss.cellRef}
                        </td>
                        <td className="p-1.5 border border-slate-200">{iss.column}</td>
                        <td className="p-1.5 border border-slate-200 font-mono">
                          {iss.originalValue}
                        </td>
                        <td className="p-1.5 border border-slate-200 font-mono font-semibold">
                          {iss.correctedValue}
                        </td>
                        <td className="p-1.5 border border-slate-200">{iss.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          )}

          <section>
            <h2 className="text-base font-bold mb-3">3. Περιγραφική Στατιστική ανά Στήλη</h2>
            <table className="w-full text-left border-collapse text-[10px]">
              <thead>
                <tr className="bg-slate-100">
                  <th className="p-2 border border-slate-300">Παράμετρος</th>
                  {numericColumns.map((h) => (
                    <th key={h} className="p-2 border border-slate-300 text-right">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[
                  { label: 'Μέση Τιμή', key: 'mean' },
                  { label: 'Διάμεσος', key: 'median' },
                  { label: 'Τυπ. Απόκλιση', key: 'stdDev' },
                  { label: 'Ελάχιστο', key: 'min' },
                  { label: 'Μέγιστο', key: 'max' },
                  { label: 'Πλήθος (N)', key: 'count' },
                ].map((param) => (
                  <tr key={param.key}>
                    <td className="p-2 border border-slate-200 font-semibold">{param.label}</td>
                    {numericColumns.map((h) => {
                      const s = getColumnStatsForDataset(data, h, numericColumns[0]);
                      const val = s ? (s as unknown as Record<string, number | null>)[param.key] : null;
                      return (
                        <td
                          key={h}
                          className="p-2 border border-slate-200 text-right font-mono tabular-nums"
                        >
                          {typeof val === 'number'
                            ? val.toLocaleString('el-GR', { maximumFractionDigits: 2 })
                            : '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {orderedCharts.length > 0 && (
            <section className="space-y-6">
              <h2 className="text-base font-bold">4. Γραφικές Παραστάσεις</h2>
              <div className="grid grid-cols-2 gap-6">
                {orderedCharts.slice(0, 6).map((chart) => (
                  <div
                    key={chart.id}
                    className="border border-slate-200 rounded-lg p-4 break-inside-avoid"
                  >
                    <h3 className="text-xs font-bold mb-1">{chart.title}</h3>
                    <p className="text-[10px] text-slate-500 mb-2">{chart.description}</p>
                    <div className="h-[220px]">
                      <ChartRenderer
                        chart={chart}
                        data={data}
                        headers={headers}
                        numericColumns={numericColumns}
                        height={220}
                        disableAnimation
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
