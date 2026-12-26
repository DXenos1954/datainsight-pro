import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  ArrowRight,
  Download,
  FileSpreadsheet,
  GitCompare,
  MinusCircle,
  PlusCircle,
  Upload,
} from 'lucide-react';
import { DataRow } from '../types';
import { parseNumberSafely } from '../lib/statistics';
import { cn } from '../lib/utils';

interface DataDiffViewProps {
  baseData: DataRow[];
  baseHeaders: string[];
  baseFileName: string;
  baseSheetName: string;
  workbook: XLSX.WorkBook | null;
  sheetNames: string[];
}

interface CellDiff {
  column: string;
  before: string;
  after: string;
  delta?: number;
  pctChange?: number | null;
}

interface RowDiffItem {
  key: string;
  status: 'added' | 'removed' | 'changed';
  diffs: CellDiff[];
}

const SUMMARY_ROW_REGEX = /^(σύνολο|συνολο|γενικό σύνολο|total|grand total|subtotal)$/i;

function parseSheetToRows(ws: XLSX.WorkSheet): { headers: string[]; rows: DataRow[] } {
  const matrix = XLSX.utils.sheet_to_json(ws, { header: 1 }) as unknown[][];
  if (matrix.length < 2) return { headers: [], rows: [] };

  // Smart header detection: skip empty or single-cell title rows
  let headerIdx = 0;
  const nonEmptyCount = (row: unknown[] | undefined) =>
    (row || []).filter((c) => c !== undefined && c !== null && String(c).trim() !== '').length;
  const scanLimit = Math.min(6, matrix.length - 1);
  for (let i = 0; i < scanLimit; i++) {
    if (nonEmptyCount(matrix[i]) >= 2) {
      headerIdx = i;
      break;
    }
    if (nonEmptyCount(matrix[i]) > nonEmptyCount(matrix[headerIdx])) {
      headerIdx = i;
    }
  }

  const headerRow = matrix[headerIdx] || [];
  const headers: string[] = [];
  for (let i = 0; i < headerRow.length; i++) {
    const base =
      headerRow[i] !== undefined && headerRow[i] !== null && String(headerRow[i]).trim() !== ''
        ? String(headerRow[i]).trim()
        : `Στήλη_${i + 1}`;
    let unique = base;
    let c = 1;
    while (headers.includes(unique)) unique = `${base}_${c++}`;
    headers.push(unique);
  }

  const rows: DataRow[] = [];
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const rowArr = matrix[r];
    if (!rowArr || !rowArr.some((c) => c !== undefined && c !== null && String(c).trim() !== '')) {
      continue;
    }
    const firstCell = String(rowArr[0] ?? '').trim();
    if (SUMMARY_ROW_REGEX.test(firstCell)) continue;
    const obj: DataRow = {};
    headers.forEach((h, idx) => {
      obj[h] = (rowArr[idx] as DataRow[string]) ?? '';
    });
    rows.push(obj);
  }
  return { headers, rows };
}

export const DataDiffView: React.FC<DataDiffViewProps> = ({
  baseData,
  baseHeaders,
  baseFileName,
  baseSheetName,
  workbook,
  sheetNames,
}) => {
  const [compareSource, setCompareSource] = useState<'sheet' | 'file'>(
    sheetNames.length > 1 ? 'sheet' : 'file'
  );
  const [selectedOtherSheet, setSelectedOtherSheet] = useState<string>(
    sheetNames.find((s) => s !== baseSheetName) || sheetNames[0] || ''
  );
  const [uploadedCompare, setUploadedCompare] = useState<{
    label: string;
    headers: string[];
    rows: DataRow[];
  } | null>(null);
  const [keyColumn, setKeyColumn] = useState<string>(baseHeaders[0] || '');
  const [statusFilter, setStatusFilter] = useState<'all' | 'changed' | 'added' | 'removed'>('all');
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const compareDataset = useMemo(() => {
    if (compareSource === 'sheet' && workbook && selectedOtherSheet && workbook.Sheets[selectedOtherSheet]) {
      const parsed = parseSheetToRows(workbook.Sheets[selectedOtherSheet]);
      return {
        label: selectedOtherSheet,
        headers: parsed.headers,
        rows: parsed.rows,
      };
    }
    return uploadedCompare;
  }, [compareSource, workbook, selectedOtherSheet, uploadedCompare]);

  const commonHeaders = useMemo(() => {
    if (!compareDataset) return [];
    const setB = new Set(compareDataset.headers);
    return baseHeaders.filter((h) => setB.has(h));
  }, [baseHeaders, compareDataset]);

  const effectiveKey = commonHeaders.includes(keyColumn) ? keyColumn : commonHeaders[0] || baseHeaders[0] || '';

  const diffResults = useMemo(() => {
    if (!compareDataset || !effectiveKey) return null;

    const mapA = new Map<string, DataRow>();
    const countsA = new Map<string, number>();
    let duplicateKeyCount = 0;

    baseData.forEach((row, idx) => {
      const baseKey = String(row[effectiveKey] ?? `Γραμμή ${idx + 1}`).trim();
      const seen = countsA.get(baseKey) || 0;
      countsA.set(baseKey, seen + 1);
      if (seen > 0) duplicateKeyCount++;
      const uniqueKey = seen === 0 ? baseKey : `${baseKey} #${seen + 1}`;
      mapA.set(uniqueKey, row);
    });

    const mapB = new Map<string, DataRow>();
    const countsB = new Map<string, number>();
    compareDataset.rows.forEach((row, idx) => {
      const baseKey = String(row[effectiveKey] ?? `Γραμμή ${idx + 1}`).trim();
      const seen = countsB.get(baseKey) || 0;
      countsB.set(baseKey, seen + 1);
      if (seen > 0) duplicateKeyCount++;
      const uniqueKey = seen === 0 ? baseKey : `${baseKey} #${seen + 1}`;
      mapB.set(uniqueKey, row);
    });

    const items: RowDiffItem[] = [];
    let added = 0;
    let removed = 0;
    let changed = 0;
    let unchanged = 0;

    for (const [k, rowA] of mapA.entries()) {
      const rowB = mapB.get(k);
      if (!rowB) {
        removed++;
        items.push({ key: k, status: 'removed', diffs: [] });
        continue;
      }

      const diffs: CellDiff[] = [];
      for (const col of commonHeaders) {
        if (col === effectiveKey) continue;
        const valA = rowA[col];
        const valB = rowB[col];
        const numA = parseNumberSafely(valA);
        const numB = parseNumberSafely(valB);

        if (Number.isFinite(numA) && Number.isFinite(numB)) {
          if (Math.abs(numB - numA) > 1e-6) {
            const delta = numB - numA;
            const pctChange = numA !== 0 ? (delta / Math.abs(numA)) * 100 : null;
            diffs.push({
              column: col,
              before: numA.toLocaleString('el-GR', { maximumFractionDigits: 3 }),
              after: numB.toLocaleString('el-GR', { maximumFractionDigits: 3 }),
              delta,
              pctChange,
            });
          }
        } else {
          const strA = String(valA ?? '').trim();
          const strB = String(valB ?? '').trim();
          if (strA !== strB) {
            diffs.push({
              column: col,
              before: strA || '—',
              after: strB || '—',
            });
          }
        }
      }

      if (diffs.length > 0) {
        changed++;
        items.push({ key: k, status: 'changed', diffs });
      } else {
        unchanged++;
      }
    }

    for (const k of mapB.keys()) {
      if (!mapA.has(k)) {
        added++;
        items.push({ key: k, status: 'added', diffs: [] });
      }
    }

    return { items, added, removed, changed, unchanged, duplicateKeyCount };
  }, [baseData, compareDataset, commonHeaders, effectiveKey]);

  const handleUploadCompare = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadErr(null);
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const wb = XLSX.read(evt.target?.result, { type: 'array' });
        const firstSheet = wb.SheetNames[0];
        if (!firstSheet) throw new Error('Κενό αρχείο.');
        const parsed = parseSheetToRows(wb.Sheets[firstSheet]);
        if (!parsed.rows.length) throw new Error('Δεν βρέθηκαν γραμμές δεδομένων.');
        setUploadedCompare({
          label: `${file.name} (${firstSheet})`,
          headers: parsed.headers,
          rows: parsed.rows,
        });
        setCompareSource('file');
      } catch (err) {
        setUploadErr(err instanceof Error ? err.message : 'Αποτυχία ανάγνωσης αρχείου σύγκρισης.');
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleExportDiff = async () => {
    if (!diffResults || !compareDataset) return;
    const flatRows: Record<string, string | number>[] = [];
    for (const item of diffResults.items) {
      if (item.status === 'changed') {
        for (const d of item.diffs) {
          flatRows.push({
            [effectiveKey]: item.key,
            Κατάσταση: 'Μεταβολή',
            Στήλη: d.column,
            'Αρχική Τιμή': d.before,
            'Νέα Τιμή': d.after,
            Διαφορά: d.delta !== undefined ? Number(d.delta.toFixed(4)) : '—',
            'Μεταβολή (%)':
              d.pctChange !== undefined && d.pctChange !== null
                ? `${d.pctChange >= 0 ? '+' : ''}${d.pctChange.toFixed(2)}%`
                : '—',
          });
        }
      } else {
        flatRows.push({
          [effectiveKey]: item.key,
          Κατάσταση: item.status === 'added' ? 'Νέα Εγγραφή' : 'Αφαιρέθηκε',
          Στήλη: '—',
          'Αρχική Τιμή': '—',
          'Νέα Τιμή': '—',
          Διαφορά: '—',
          'Μεταβολή (%)': '—',
        });
      }
    }
    const { exportDiffReportExcel } = await import('../lib/exporters');
    exportDiffReportExcel(flatRows, `${baseFileName}_${baseSheetName}`, compareDataset.label);
  };

  const visibleItems = useMemo(() => {
    if (!diffResults) return [];
    if (statusFilter === 'all') return diffResults.items;
    return diffResults.items.filter((i) => i.status === statusFilter);
  }, [diffResults, statusFilter]);

  return (
    <div className="space-y-6">
      <section className="bg-white rounded-xl border border-slate-200 p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <GitCompare className="w-5 h-5 text-blue-600" />
              Σύγκριση Αρχείων / Φύλλων (Data Diff)
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Συγκρίνετε το τρέχον φύλλο ({baseSheetName}) με ένα 2ο αρχείο Excel/CSV ή άλλο φύλλο για εντοπισμό νέων, αφαιρεμένων και μεταβληθέντων τιμών (%).
            </p>
          </div>

          {diffResults && diffResults.items.length > 0 && (
            <button
              type="button"
              onClick={handleExportDiff}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors self-start"
            >
              <Download className="w-3.5 h-3.5" />
              Εξαγωγή Σύγκρισης (.xlsx)
            </button>
          )}
        </div>

        {/* Comparison Controls */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="space-y-1.5">
            <label className="font-medium text-slate-700 block">Πηγή Σύγκρισης</label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCompareSource('file')}
                className={cn(
                  'flex-1 px-3 py-2 rounded-lg border font-medium transition-colors inline-flex items-center justify-center gap-1.5',
                  compareSource === 'file'
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                )}
              >
                <Upload className="w-3.5 h-3.5" />
                2ο Αρχείο Excel/CSV
              </button>
              {sheetNames.length > 1 && (
                <button
                  type="button"
                  onClick={() => setCompareSource('sheet')}
                  className={cn(
                    'flex-1 px-3 py-2 rounded-lg border font-medium transition-colors inline-flex items-center justify-center gap-1.5',
                    compareSource === 'sheet'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  )}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Άλλο Φύλλο
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="font-medium text-slate-700 block">
              {compareSource === 'sheet' ? 'Επιλογή Φύλλου Σύγκρισης' : 'Επιλογή 2ου Αρχείου'}
            </label>
            {compareSource === 'sheet' ? (
              <select
                value={selectedOtherSheet}
                onChange={(e) => setSelectedOtherSheet(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {sheetNames.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            ) : (
              <div>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="w-full px-3 py-2 bg-slate-50 hover:bg-slate-100 border border-dashed border-slate-300 rounded-lg text-slate-700 font-medium truncate"
                >
                  {uploadedCompare ? uploadedCompare.label : 'Κλικ για επιλογή 2ου αρχείου (.xlsx / .csv)'}
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={handleUploadCompare}
                />
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="font-medium text-slate-700 block">Στήλη Κλειδί (Αντιστοίχιση)</label>
            <select
              value={effectiveKey}
              onChange={(e) => setKeyColumn(e.target.value)}
              disabled={commonHeaders.length === 0}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
            >
              {commonHeaders.length > 0 ? (
                commonHeaders.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))
              ) : (
                <option value="">Δεν βρέθηκαν κοινές στήλες</option>
              )}
            </select>
          </div>
        </div>

        {uploadErr && <p className="text-xs text-red-600 font-medium">{uploadErr}</p>}

        {diffResults && diffResults.duplicateKeyCount > 0 && (
          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Σημείωση: Εντοπίστηκαν {diffResults.duplicateKeyCount} επαναλαμβανόμενες τιμές στη στήλη «{effectiveKey}» — αριθμήθηκαν αυτόματα (#2, #3...) ώστε να μη χαθεί καμία γραμμή.
          </p>
        )}

        {/* KPI Summary */}
        {diffResults && compareDataset && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200">
              <p className="text-xs text-amber-800">Μεταβολές Τιμών</p>
              <p className="text-2xl font-bold font-mono text-amber-700 mt-1">{diffResults.changed}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
              <p className="text-xs text-emerald-800">Νέες Εγγραφές</p>
              <p className="text-2xl font-bold font-mono text-emerald-700 mt-1">{diffResults.added}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-red-50/70 border border-red-200">
              <p className="text-xs text-red-800">Αφαιρεμένες Εγγραφές</p>
              <p className="text-2xl font-bold font-mono text-red-700 mt-1">{diffResults.removed}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs text-slate-600">Αμετάβλητες</p>
              <p className="text-2xl font-bold font-mono text-slate-800 mt-1">{diffResults.unchanged}</p>
            </div>
          </div>
        )}
      </section>

      {/* Diff Table */}
      {diffResults && compareDataset && (
        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-6 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900">
              Διαφορές: {baseSheetName} → {compareDataset.label} ({commonHeaders.length} κοινές στήλες)
            </span>
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `Όλες (${diffResults.items.length})` },
                  { id: 'changed', label: `Μεταβολές (${diffResults.changed})` },
                  { id: 'added', label: `Νέες (${diffResults.added})` },
                  { id: 'removed', label: `Αφαιρέθηκαν (${diffResults.removed})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  onClick={() => setStatusFilter(f.id)}
                  className={cn(
                    'px-2.5 py-1 rounded-md font-medium transition-colors',
                    statusFilter === f.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {visibleItems.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400">
              {commonHeaders.length === 0
                ? 'Τα δύο σύνολα δεδομένων δεν έχουν κοινά ονόματα στηλών για σύγκριση.'
                : 'Δεν εντοπίστηκαν διαφορές σε αυτή την κατηγορία.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto custom-scrollbar">
              {visibleItems.map((item) => (
                <div key={`${item.status}-${item.key}`} className="p-4 hover:bg-slate-50/70">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">{item.key}</span>
                    {item.status === 'added' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-medium">
                        <PlusCircle className="w-3 h-3" />
                        Νέα εγγραφή
                      </span>
                    )}
                    {item.status === 'removed' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[11px] font-medium">
                        <MinusCircle className="w-3 h-3" />
                        Αφαιρέθηκε
                      </span>
                    )}
                    {item.status === 'changed' && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[11px] font-medium">
                        {item.diffs.length} μεταβολές
                      </span>
                    )}
                  </div>

                  {item.diffs.length > 0 && (
                    <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {item.diffs.map((d) => (
                        <div
                          key={d.column}
                          className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                        >
                          <p className="text-[11px] font-semibold text-slate-600">{d.column}</p>
                          <div className="flex items-center gap-1.5 font-mono mt-1">
                            <span className="text-slate-500">{d.before}</span>
                            <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="font-semibold text-slate-900">{d.after}</span>
                          </div>
                          {d.delta !== undefined && (
                            <p
                              className={cn(
                                'text-[11px] font-mono font-semibold mt-0.5',
                                d.delta >= 0 ? 'text-emerald-700' : 'text-red-600'
                              )}
                            >
                              {d.delta >= 0 ? '+' : ''}
                              {d.delta.toLocaleString('el-GR', { maximumFractionDigits: 2 })}
                              {d.pctChange !== null && d.pctChange !== undefined
                                ? ` (${d.pctChange >= 0 ? '+' : ''}${d.pctChange.toFixed(1)}%)`
                                : ''}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
