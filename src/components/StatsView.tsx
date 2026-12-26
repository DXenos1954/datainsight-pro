import React, { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, Grid3X3, Layout, ArrowRight, TrendingUp } from 'lucide-react';
import { DataRow } from '../types';
import {
  calculateCorrelationMatrix,
  calculateFullStats,
  calculateRegressionAndForecast,
  getColumnStatsForDataset,
  parseNumberSafely,
} from '../lib/statistics';
import { cn } from '../lib/utils';

interface StatsViewProps {
  data: DataRow[];
  headers: string[];
  numericHeaders: string[];
  currentSheet: string;
  onExportExcel: (referenceColumn: string) => void;
}

type StatsSubMode = 'vertical' | 'horizontal' | 'correlation' | 'forecast';

const VERTICAL_PARAMS = [
  { label: 'Μέση Τιμή (Mean)', key: 'mean' },
  { label: 'Διάμεσος (Median)', key: 'median' },
  { label: 'Άθροισμα (Sum)', key: 'sum' },
  { label: 'Τυπική Απόκλιση (StdDev)', key: 'stdDev' },
  { label: 'Τυπικό Σφάλμα (StdError)', key: 'stdError' },
  { label: 'Συντ. Μεταβλητότητας (%)', key: 'cv', isPercent: true },
  { label: '1ο Τεταρτημόριο (Q1)', key: 'q1' },
  { label: '3ο Τεταρτημόριο (Q3)', key: 'q3' },
  { label: 'Ενδοτεταρτ. Εύρος (IQR)', key: 'iqr' },
  { label: 'Κύρτωση (Kurtosis)', key: 'kurtosis' },
  { label: 'Ασυμμετρία (Skewness)', key: 'skewness' },
  { label: 'Συσχέτιση Pearson (r)', key: 'correlation', usesRef: true },
  { label: 'Κλίση Παλινδρόμησης (Slope)', key: 'dependency', usesRef: true },
  { label: 't-statistic (vs 0)', key: 'tTest' },
  { label: 'Μέγιστη Τιμή (Max)', key: 'max' },
  { label: 'Ελάχιστη Τιμή (Min)', key: 'min' },
  { label: 'Εύρος (Range)', key: 'range' },
  { label: '95% CI Κάτω Όριο', key: 'ciLower' },
  { label: '95% CI Άνω Όριο', key: 'ciUpper' },
  { label: 'Πλήθος Έγκυρων (N)', key: 'count', isInt: true },
] as const;

export const StatsView: React.FC<StatsViewProps> = ({
  data,
  headers,
  numericHeaders,
  onExportExcel,
}) => {
  const [mode, setMode] = useState<StatsSubMode>('vertical');
  const [referenceColumn, setReferenceColumn] = useState<string>(numericHeaders[0] || '');
  const [horizontalLimit, setHorizontalLimit] = useState<number>(150);
  const [forecastX, setForecastX] = useState<string>('__INDEX__');
  const [forecastY, setForecastY] = useState<string>(numericHeaders[0] || '');
  const [customXInput, setCustomXInput] = useState<string>('');

  useEffect(() => {
    if (numericHeaders.length > 0) {
      if (!numericHeaders.includes(referenceColumn)) setReferenceColumn(numericHeaders[0]);
      if (!numericHeaders.includes(forecastY)) setForecastY(numericHeaders[0]);
      if (forecastX !== '__INDEX__' && !numericHeaders.includes(forecastX)) {
        setForecastX('__INDEX__');
      }
    }
  }, [numericHeaders, referenceColumn, forecastX, forecastY]);

  const regressionResult = useMemo(() => {
    if (!forecastY || !numericHeaders.includes(forecastY)) return null;
    return calculateRegressionAndForecast(data, forecastX, forecastY, 3);
  }, [data, forecastX, forecastY, numericHeaders]);

  const verticalStatsMap = useMemo(() => {
    const map: Record<string, ReturnType<typeof getColumnStatsForDataset>> = {};
    headers.forEach((h) => {
      map[h] = getColumnStatsForDataset(data, h, referenceColumn || undefined);
    });
    return map;
  }, [data, headers, referenceColumn]);

  const correlationMatrix = useMemo(
    () => calculateCorrelationMatrix(data, numericHeaders),
    [data, numericHeaders]
  );

  const getCorrCellClasses = (val: number | null) => {
    if (val === null) return 'bg-slate-50 text-slate-300';
    if (val >= 0.75) return 'bg-blue-600 text-white font-semibold';
    if (val >= 0.4) return 'bg-blue-100 text-blue-900 font-medium';
    if (val <= -0.75) return 'bg-red-600 text-white font-semibold';
    if (val <= -0.4) return 'bg-red-100 text-red-900 font-medium';
    return 'bg-slate-50 text-slate-700';
  };

  return (
    <div className="space-y-6">
      <section className="bg-white rounded-xl border border-slate-200 p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Εκτενής Στατιστική Επεξεργασία
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Περιγραφική στατιστική, ζευγαρωτή συσχέτιση Pearson, γραμμική παλινδρόμηση και διαστήματα εμπιστοσύνης 95%.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex bg-slate-100 p-1 rounded-lg">
              <button
                onClick={() => setMode('vertical')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0',
                  mode === 'vertical'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                <Layout className="w-3.5 h-3.5" />
                Κάθετη (Στήλες)
              </button>
              <button
                onClick={() => setMode('horizontal')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0',
                  mode === 'horizontal'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                <ArrowRight className="w-3.5 h-3.5" />
                Οριζόντια (Γραμμές)
              </button>
              <button
                onClick={() => setMode('correlation')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0',
                  mode === 'correlation'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                <Grid3X3 className="w-3.5 h-3.5" />
                Συσχετίσεις
              </button>
              <button
                onClick={() => setMode('forecast')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0',
                  mode === 'forecast'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                <TrendingUp className="w-3.5 h-3.5" />
                Παλινδρόμηση &amp; Πρόβλεψη
              </button>
            </div>

            <button
              onClick={() => onExportExcel(referenceColumn)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Εξαγωγή Excel (3 Φύλλα)
            </button>
          </div>
        </div>

        {/* Contextual Controls */}
        {mode === 'vertical' && numericHeaders.length > 0 && (
          <div className="py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
            <p className="text-slate-600">
              Οι συντελεστές Pearson (r) και Slope υπολογίζονται σε ζευγαρωτές έγκυρες παρατηρήσεις ως προς τη στήλη αναφοράς.
            </p>
            <div className="flex items-center gap-2">
              <label htmlFor="ref-col-select" className="text-slate-500 font-medium whitespace-nowrap">
                Στήλη αναφοράς:
              </label>
              <select
                id="ref-col-select"
                value={referenceColumn}
                onChange={(e) => setReferenceColumn(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {numericHeaders.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {mode === 'horizontal' && (
          <div className="py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div>
              Οριζόντιος υπολογισμός ανά εγγραφή στις αριθμητικές στήλες:{' '}
              <span className="font-mono font-medium text-slate-800">
                {numericHeaders.length > 0 ? numericHeaders.join(' · ') : 'Καμία αριθμητική στήλη'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-slate-500">
                Εμφάνιση {Math.min(data.length, horizontalLimit === -1 ? data.length : horizontalLimit)} από {data.length}:
              </span>
              <select
                value={horizontalLimit}
                onChange={(e) => setHorizontalLimit(Number(e.target.value))}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-medium text-slate-700"
              >
                <option value={150}>150 γραμμές</option>
                <option value={500}>500 γραμμές</option>
                <option value={-1}>Όλες ({data.length})</option>
              </select>
            </div>
          </div>
        )}

        {/* Table Content */}
        <div className="mt-4 overflow-x-auto max-h-[600px] overflow-y-auto custom-scrollbar">
          {mode === 'vertical' && (
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead className="sticky top-0 z-20 bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 text-xs font-semibold text-slate-600 sticky left-0 bg-slate-50 z-30 min-w-[210px] border-r border-slate-200">
                    Στατιστική Παράμετρος
                  </th>
                  {headers.map((h) => (
                    <th
                      key={h}
                      className="py-3 px-4 text-xs font-semibold text-slate-800 text-right whitespace-nowrap"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {VERTICAL_PARAMS.map((param) => (
                  <tr key={param.key} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-4 text-xs font-medium text-slate-700 sticky left-0 bg-white border-r border-slate-100">
                      {param.label}
                    </td>
                    {headers.map((h) => {
                      const stats = verticalStatsMap[h];
                      const raw = stats
                        ? (stats as unknown as Record<string, number | null>)[param.key]
                        : null;
                      if (raw === null || raw === undefined || !Number.isFinite(raw)) {
                        return (
                          <td
                            key={h}
                            className="py-2.5 px-4 text-xs font-mono tabular-nums text-right text-slate-300"
                          >
                            —
                          </td>
                        );
                      }
                      let formatted: string;
                      if ('isInt' in param && param.isInt) {
                        formatted = raw.toLocaleString('el-GR');
                      } else if ('isPercent' in param && param.isPercent) {
                        formatted = `${raw.toFixed(2)}%`;
                      } else {
                        formatted = raw.toLocaleString('el-GR', { maximumFractionDigits: 3 });
                      }
                      return (
                        <td
                          key={h}
                          className={cn(
                            'py-2.5 px-4 text-xs font-mono tabular-nums text-right',
                            param.key === 'correlation' && Math.abs(raw) >= 0.7
                              ? 'text-blue-700 font-semibold'
                              : 'text-slate-800'
                          )}
                        >
                          {formatted}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {mode === 'horizontal' && (
            <table className="w-full text-left border-collapse min-w-[960px]">
              <thead className="sticky top-0 z-20 bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 text-xs font-semibold text-slate-700 sticky left-0 bg-slate-50 z-30 border-r border-slate-200">
                    {headers[0] || 'Γραμμή'}
                  </th>
                  <th className="py-3 px-3 text-xs font-semibold text-slate-600 text-right">Μέση Τιμή</th>
                  <th className="py-3 px-3 text-xs font-semibold text-slate-600 text-right">Διάμεσος</th>
                  <th className="py-3 px-3 text-xs font-semibold text-slate-600 text-right">Άθροισμα</th>
                  <th className="py-3 px-3 text-xs font-semibold text-slate-600 text-right">Τυπ. Απόκλιση</th>
                  <th className="py-3 px-3 text-xs font-semibold text-slate-600 text-right">CV (%)</th>
                  <th className="py-3 px-3 text-xs font-semibold text-slate-600 text-right">Min</th>
                  <th className="py-3 px-3 text-xs font-semibold text-slate-600 text-right">Max</th>
                  <th className="py-3 px-3 text-xs font-semibold text-slate-600 text-right">Εύρος</th>
                  <th className="py-3 px-3 text-xs font-semibold text-slate-600 text-right">95% CI</th>
                  <th className="py-3 px-3 text-xs font-semibold text-slate-600 text-right">N</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(horizontalLimit === -1 ? data : data.slice(0, horizontalLimit)).map((row, idx) => {
                  const nums = numericHeaders
                    .map((h) => parseNumberSafely(row[h]))
                    .filter((v) => Number.isFinite(v));
                  const s = calculateFullStats(nums);
                  if (!s) return null;
                  return (
                    <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4 text-xs font-medium text-slate-800 sticky left-0 bg-white border-r border-slate-100 whitespace-nowrap">
                        {String(row[headers[0]] || `Γραμμή ${idx + 1}`)}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right">
                        {s.mean.toLocaleString('el-GR', { maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right">
                        {s.median.toLocaleString('el-GR', { maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right">
                        {s.sum.toLocaleString('el-GR', { maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right">
                        {s.stdDev.toLocaleString('el-GR', { maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right text-blue-700">
                        {s.cv.toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right">
                        {s.min.toLocaleString('el-GR', { maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right">
                        {s.max.toLocaleString('el-GR', { maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right">
                        {s.range.toLocaleString('el-GR', { maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                        [{s.ciLower.toLocaleString('el-GR', { maximumFractionDigits: 1 })},{' '}
                        {s.ciUpper.toLocaleString('el-GR', { maximumFractionDigits: 1 })}]
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right text-slate-500">
                        {s.count}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {mode === 'correlation' && (
            <div>
              {numericHeaders.length < 2 ? (
                <div className="py-16 text-center text-sm text-slate-500">
                  Απαιτούνται τουλάχιστον 2 αριθμητικές στήλες για τον υπολογισμό του πίνακα συσχετίσεων.
                </div>
              ) : (
                <>
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-20 bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-4 text-xs font-semibold text-slate-600 sticky left-0 bg-slate-50 z-30 border-r border-slate-200">
                          Μεταβλητή (Pearson r)
                        </th>
                        {numericHeaders.map((col) => (
                          <th
                            key={col}
                            className="py-3 px-3 text-xs font-semibold text-slate-800 text-center whitespace-nowrap"
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {numericHeaders.map((colA) => (
                        <tr key={colA}>
                          <td className="py-3 px-4 text-xs font-semibold text-slate-800 sticky left-0 bg-white border-r border-slate-200 whitespace-nowrap">
                            {colA}
                          </td>
                          {numericHeaders.map((colB) => {
                            const val = correlationMatrix[colA]?.[colB] ?? null;
                            return (
                              <td
                                key={colB}
                                title={`${colA} × ${colB}: ${val !== null ? val.toFixed(4) : 'N/A'}`}
                                className={cn(
                                  'py-3 px-3 text-xs font-mono tabular-nums text-center border border-white',
                                  getCorrCellClasses(val)
                                )}
                              >
                                {val !== null ? val.toFixed(2) : '—'}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-slate-500">
                    <span>Κλίμακα συσχέτισης Pearson:</span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-xs bg-blue-600 inline-block" /> Ισχυρή θετική (≥ 0,75)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-xs bg-blue-100 border border-blue-200 inline-block" /> Μέτρια θετική (0,40–0,74)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-xs bg-red-100 border border-red-200 inline-block" /> Μέτρια αρνητική (-0,74 έως -0,40)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded-xs bg-red-600 inline-block" /> Ισχυρή αρνητική (≤ -0,75)
                    </span>
                  </div>
                </>
              )}
            </div>
          )}
          {mode === 'forecast' && (
            <div className="space-y-5">
              {numericHeaders.length === 0 ? (
                <div className="py-16 text-center text-sm text-slate-500">
                  Απαιτείται τουλάχιστον 1 αριθμητική στήλη για γραμμική παλινδρόμηση και πρόβλεψη.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">
                        Ανεξάρτητη Μεταβλητή (X)
                      </label>
                      <select
                        value={forecastX}
                        onChange={(e) => setForecastX(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-800"
                      >
                        <option value="__INDEX__">Σειρά εγγραφής / Χρονική τάση (t = 1, 2, 3…)</option>
                        {numericHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">
                        Εξαρτημένη Μεταβλητή / Στόχος (Y)
                      </label>
                      <select
                        value={forecastY}
                        onChange={(e) => setForecastY(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-800"
                      >
                        {numericHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">
                        Υπολογισμός Πρόβλεψης για Τιμή X
                      </label>
                      <input
                        type="number"
                        step="any"
                        value={customXInput}
                        onChange={(e) => setCustomXInput(e.target.value)}
                        placeholder={
                          regressionResult
                            ? `π.χ. ${regressionResult.forecasts[0]?.x}`
                            : 'Εισάγετε X...'
                        }
                        className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono text-slate-800"
                      />
                    </div>
                  </div>

                  {regressionResult ? (
                    <>
                      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                        <div className="p-4 rounded-xl bg-white border border-slate-200 lg:col-span-2">
                          <p className="text-xs text-slate-500">Εξίσωση Γραμμικής Παλινδρόμησης</p>
                          <p className="text-base font-bold font-mono text-blue-700 mt-1">
                            {regressionResult.equation}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-1">
                            Βασισμένη σε N = {regressionResult.n} έγκυρες παρατηρήσεις
                          </p>
                        </div>

                        <div className="p-4 rounded-xl bg-white border border-slate-200">
                          <p className="text-xs text-slate-500">Συντελεστής R²</p>
                          <p className="text-xl font-bold font-mono text-slate-900 mt-1">
                            {(regressionResult.rSquared * 100).toFixed(1)}%
                          </p>
                          <p className="text-[11px] text-slate-500 mt-1">
                            r = {regressionResult.r.toFixed(3)}
                          </p>
                        </div>

                        <div className="p-4 rounded-xl bg-white border border-slate-200">
                          <p className="text-xs text-slate-500">Στατιστική Σημαντικότητα (p)</p>
                          <p
                            className={cn(
                              'text-xl font-bold font-mono mt-1',
                              regressionResult.pValue !== null && regressionResult.pValue < 0.05
                                ? 'text-emerald-600'
                                : 'text-amber-600'
                            )}
                          >
                            {regressionResult.pValue !== null
                              ? regressionResult.pValue < 0.0001
                                ? '< 0.0001'
                                : regressionResult.pValue.toFixed(4)
                              : '—'}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-1">
                            {regressionResult.pValue !== null && regressionResult.pValue < 0.05
                              ? 'Σημαντική (p < 0,05)'
                              : 'Μη σημαντική (p ≥ 0,05)'}
                          </p>
                        </div>

                        <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200">
                          <p className="text-xs text-blue-800">Πρόβλεψη για X</p>
                          <p className="text-xl font-bold font-mono text-blue-900 mt-1">
                            {customXInput !== '' && Number.isFinite(Number(customXInput))
                              ? (
                                  regressionResult.slope * Number(customXInput) +
                                  regressionResult.intercept
                                ).toLocaleString('el-GR', { maximumFractionDigits: 2 })
                              : '—'}
                          </p>
                          <p className="text-[11px] text-blue-700 mt-1">
                            {customXInput !== '' ? `Για X = ${customXInput}` : 'Πληκτρολογήστε X'}
                          </p>
                        </div>
                      </div>

                      <div className="border border-slate-200 rounded-xl overflow-hidden">
                        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-800">
                          Αυτόματη Πρόβλεψη Επόμενων 3 Βημάτων ({forecastY})
                        </div>
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="bg-white border-b border-slate-100 text-slate-500">
                            <tr>
                              <th className="px-4 py-2.5 font-semibold">Βήμα Πρόβλεψης</th>
                              <th className="px-4 py-2.5 font-semibold text-right">
                                {forecastX === '__INDEX__' ? 'Επόμενη Περίοδος (t)' : forecastX}
                              </th>
                              <th className="px-4 py-2.5 font-semibold text-right">
                                Προβλεπόμενη Τιμή ({forecastY})
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {regressionResult.forecasts.map((f) => (
                              <tr key={f.step} className="hover:bg-slate-50/70">
                                <td className="px-4 py-2.5 font-medium text-slate-800">
                                  Πρόβλεψη +{f.step}
                                </td>
                                <td className="px-4 py-2.5 font-mono text-right text-slate-600">
                                  {f.x.toLocaleString('el-GR', { maximumFractionDigits: 2 })}
                                </td>
                                <td className="px-4 py-2.5 font-mono font-bold text-right text-blue-700">
                                  {f.predictedY.toLocaleString('el-GR', {
                                    maximumFractionDigits: 2,
                                  })}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-slate-500">
                      Δεν υπάρχουν αρκετές έγκυρες ζευγαρωτές τιμές (απαιτούνται τουλάχιστον 3).
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
