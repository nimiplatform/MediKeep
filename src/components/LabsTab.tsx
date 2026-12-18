import { useMemo, useState } from 'react';
import { Plus, Search, Trash2, TrendingDown, TrendingUp, X } from 'lucide-react';
import { LAB_CATEGORY_LABELS, LAB_TEST_PRESETS } from '@/lib/catalog';
import {
  buildLabTrends,
  classifyLabResult,
  classifyLabValue,
} from '@/lib/lab-classifier';
import type { LabCategory, LabResult } from '@/lib/types';
import { LabTrendChart } from './LabTrendChart';
import { LabStatusBadge } from './StatusBadge';

interface LabsTabProps {
  labs: readonly LabResult[];
  onAddLab: (input: Omit<LabResult, 'id'>) => void;
  onDeleteLab: (labId: string) => void;
}

export function LabsTab({ labs, onAddLab, onDeleteLab }: LabsTabProps) {
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [selectedTestName, setSelectedTestName] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);

  // Add Lab modal form state
  const [presetIdx, setPresetIdx] = useState('0');
  const [testName, setTestName] = useState(LAB_TEST_PRESETS[0].testName);
  const [abbreviation, setAbbreviation] = useState(LAB_TEST_PRESETS[0].abbreviation);
  const [category, setCategory] = useState<LabCategory>(LAB_TEST_PRESETS[0].category);
  const [panelName, setPanelName] = useState(LAB_TEST_PRESETS[0].panelName);
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState(LAB_TEST_PRESETS[0].defaultUnit);
  const [refLow, setRefLow] = useState(
    LAB_TEST_PRESETS[0].refLow !== null ? String(LAB_TEST_PRESETS[0].refLow) : '',
  );
  const [refHigh, setRefHigh] = useState(
    LAB_TEST_PRESETS[0].refHigh !== null ? String(LAB_TEST_PRESETS[0].refHigh) : '',
  );
  const [borderlineHigh, setBorderlineHigh] = useState(
    LAB_TEST_PRESETS[0].borderlineHigh ? String(LAB_TEST_PRESETS[0].borderlineHigh) : '',
  );
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [labFacility, setLabFacility] = useState('');
  const [notes, setNotes] = useState('');

  const allTrends = useMemo(() => buildLabTrends(labs), [labs]);

  const filteredTrends = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTrends.filter((t) => {
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (
        q &&
        !t.testName.toLowerCase().includes(q) &&
        !t.abbreviation.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allTrends, categoryFilter, search]);

  const activeTrend =
    filteredTrends.find((t) => t.testName === selectedTestName) ??
    filteredTrends[0] ??
    null;

  const liveClassification = useMemo(() => {
    const num = Number.parseFloat(value);
    if (!Number.isFinite(num)) return null;
    const low = refLow.trim() === '' ? null : Number.parseFloat(refLow);
    const high = refHigh.trim() === '' ? null : Number.parseFloat(refHigh);
    const borderline =
      borderlineHigh.trim() === '' ? null : Number.parseFloat(borderlineHigh);
    return classifyLabValue(
      num,
      Number.isFinite(low as number) ? low : null,
      Number.isFinite(high as number) ? high : null,
      Number.isFinite(borderline as number) ? borderline : null,
      unit,
    );
  }, [value, refLow, refHigh, borderlineHigh, unit]);

  const applyPreset = (indexStr: string) => {
    setPresetIdx(indexStr);
    const preset = LAB_TEST_PRESETS[Number(indexStr)];
    if (!preset) return;
    setTestName(preset.testName);
    setAbbreviation(preset.abbreviation);
    setCategory(preset.category);
    setPanelName(preset.panelName);
    setUnit(preset.defaultUnit);
    setRefLow(preset.refLow !== null ? String(preset.refLow) : '');
    setRefHigh(preset.refHigh !== null ? String(preset.refHigh) : '');
    setBorderlineHigh(
      preset.borderlineHigh !== undefined && preset.borderlineHigh !== null
        ? String(preset.borderlineHigh)
        : '',
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numericVal = Number.parseFloat(value);
    if (!testName.trim() || !Number.isFinite(numericVal)) return;
    const low = refLow.trim() === '' ? null : Number.parseFloat(refLow);
    const high = refHigh.trim() === '' ? null : Number.parseFloat(refHigh);
    const bHigh =
      borderlineHigh.trim() === '' ? null : Number.parseFloat(borderlineHigh);

    onAddLab({
      testName: testName.trim(),
      abbreviation: abbreviation.trim() || testName.trim().slice(0, 6).toUpperCase(),
      category,
      panelName: panelName.trim() || undefined,
      value: numericVal,
      unit: unit.trim() || 'units',
      refLow: Number.isFinite(low as number) ? low : null,
      refHigh: Number.isFinite(high as number) ? high : null,
      borderlineHigh: Number.isFinite(bHigh as number) ? bHigh : null,
      date: date || new Date().toISOString().slice(0, 10),
      labFacility: labFacility.trim() || undefined,
      notes: notes.trim() || undefined,
    });
    setSelectedTestName(testName.trim());
    setValue('');
    setNotes('');
    setShowAddModal(false);
  };

  const sortedHistory = useMemo(
    () => [...labs].sort((a, b) => b.date.localeCompare(a.date)),
    [labs],
  );

  return (
    <div className="space-y-5">
      {/* Filter & action toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[var(--mk-text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter biomarkers (LDL, HbA1c, TSH)..."
              className="w-60 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface)] py-2 pr-3 pl-9 text-sm outline-none focus:border-[var(--mk-primary)]"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by lab category"
            className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface)] px-3 py-2 text-sm outline-none focus:border-[var(--mk-primary)]"
          >
            <option value="all">All Categories</option>
            {Object.entries(LAB_CATEGORY_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          data-testid="add-lab-btn"
          onClick={() => setShowAddModal(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--mk-primary)] px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-[var(--mk-primary-hover)]"
        >
          <Plus className="h-4 w-4" />
          <span>Log Lab Result</span>
        </button>
      </div>

      {/* Biomarker selector pills + Interactive Trend Chart */}
      {filteredTrends.length === 0 ? (
        <div className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-8 text-center text-sm text-[var(--mk-text-muted)]">
          No matching lab results found. Click &ldquo;Log Lab Result&rdquo; to add a measurement.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Biomarker list */}
          <div className="space-y-2 lg:col-span-4">
            {filteredTrends.map((trend) => {
              const selected = activeTrend?.testName === trend.testName;
              return (
                <button
                  key={trend.testName}
                  type="button"
                  data-testid={`lab-trend-card-${trend.abbreviation.toLowerCase()}`}
                  onClick={() => setSelectedTestName(trend.testName)}
                  className={`w-full rounded-2xl border p-3.5 text-left transition ${
                    selected
                      ? 'border-[var(--mk-primary)] bg-[var(--mk-primary-soft)]/55 shadow-xs'
                      : 'border-[var(--mk-border)] bg-[var(--mk-surface)] hover:border-[var(--mk-border-strong)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">
                        {trend.testName}
                      </div>
                      <div className="text-xs text-[var(--mk-text-muted)]">
                        {trend.abbreviation} · {trend.points.length}{' '}
                        {trend.points.length === 1 ? 'reading' : 'readings'}
                      </div>
                    </div>
                    <LabStatusBadge status={trend.latestClassification.status} />
                  </div>
                  <div className="mt-2.5 flex items-baseline justify-between">
                    <div className="text-lg font-bold tabular-nums">
                      {trend.latest.value}{' '}
                      <span className="text-xs font-normal text-[var(--mk-text-muted)]">
                        {trend.unit}
                      </span>
                    </div>
                    {trend.delta !== null && (
                      <span className="inline-flex items-center gap-0.5 text-xs font-medium text-[var(--mk-text-muted)] tabular-nums">
                        {trend.delta > 0 ? (
                          <TrendingUp className="h-3.5 w-3.5" />
                        ) : (
                          <TrendingDown className="h-3.5 w-3.5" />
                        )}
                        {trend.delta > 0 ? `+${trend.delta}` : trend.delta}{' '}
                        {trend.unit}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Trend chart detail card */}
          {activeTrend && (
            <section className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5 lg:col-span-8">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-[var(--mk-text-muted)]">
                    {LAB_CATEGORY_LABELS[activeTrend.category]}
                    {activeTrend.latest.panelName
                      ? ` · ${activeTrend.latest.panelName}`
                      : ''}
                  </div>
                  <h3 className="mt-0.5 text-lg font-bold">
                    {activeTrend.testName} ({activeTrend.abbreviation})
                  </h3>
                  <p className="text-xs text-[var(--mk-text-muted)] tabular-nums">
                    Reference range: {activeTrend.latestClassification.rangeLabel} · Latest:{' '}
                    <strong className="text-[var(--mk-text)]">
                      {activeTrend.latest.value} {activeTrend.unit}
                    </strong>{' '}
                    on {activeTrend.latest.date}
                  </p>
                </div>
                <LabStatusBadge status={activeTrend.latestClassification.status} />
              </div>

              <div className="mt-4">
                <LabTrendChart trend={activeTrend} />
              </div>

              {activeTrend.latest.notes && (
                <div className="mt-3 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--mk-text)]">
                  <strong>Latest note:</strong> {activeTrend.latest.notes}
                </div>
              )}

              {/* Chronological readings for active biomarker */}
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--mk-border)] text-[var(--mk-text-muted)]">
                      <th className="py-2 pr-3 font-semibold">Date</th>
                      <th className="py-2 pr-3 font-semibold">Result</th>
                      <th className="py-2 pr-3 font-semibold">Status</th>
                      <th className="py-2 pr-3 font-semibold">Facility</th>
                      <th className="py-2 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--mk-border)]">
                    {[...activeTrend.points].reverse().map((pt) => {
                      const cls = classifyLabResult(pt);
                      return (
                        <tr key={pt.id} data-testid="lab-result-row">
                          <td className="py-2 pr-3 tabular-nums">{pt.date}</td>
                          <td className="py-2 pr-3 font-semibold tabular-nums">
                            {pt.value} {pt.unit}
                          </td>
                          <td className="py-2 pr-3">
                            <LabStatusBadge status={cls.status} />
                          </td>
                          <td className="py-2 pr-3 text-[var(--mk-text-muted)]">
                            {pt.labFacility || '—'}
                          </td>
                          <td className="py-2 text-right">
                            <button
                              type="button"
                              onClick={() => onDeleteLab(pt.id)}
                              aria-label={`Delete ${pt.testName} reading from ${pt.date}`}
                              className="rounded-lg p-1 text-[var(--mk-text-muted)] hover:bg-[var(--mk-danger-soft)] hover:text-[var(--mk-danger)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Full history count footer */}
      <div className="text-xs text-[var(--mk-text-muted)] tabular-nums">
        Showing {sortedHistory.length} total lab measurements stored locally on this device.
      </div>

      {/* Add Lab Result Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Log Lab Result"
        >
          <div className="w-full max-w-lg rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--mk-border)] pb-3">
              <h3 className="text-base font-bold">Log Lab Result</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close modal"
                className="rounded-lg p-1 text-[var(--mk-text-muted)] hover:bg-[var(--mk-surface-subtle)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-sm">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                  Quick Clinical Preset
                </label>
                <select
                  value={presetIdx}
                  onChange={(e) => applyPreset(e.target.value)}
                  className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                >
                  {LAB_TEST_PRESETS.map((p, idx) => (
                    <option key={p.loincCode} value={idx}>
                      {p.testName} ({p.abbreviation}) — {p.panelName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Test Name
                  </label>
                  <input
                    data-testid="lab-name-input"
                    required
                    value={testName}
                    onChange={(e) => setTestName(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Abbrev
                  </label>
                  <input
                    value={abbreviation}
                    onChange={(e) => setAbbreviation(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Value
                  </label>
                  <input
                    data-testid="lab-value-input"
                    type="number"
                    step="any"
                    required
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="e.g. 96"
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Unit
                  </label>
                  <input
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Date
                  </label>
                  <input
                    data-testid="lab-date-input"
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Ref Low
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={refLow}
                    onChange={(e) => setRefLow(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Ref High
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={refHigh}
                    onChange={(e) => setRefHigh(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Borderline High
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={borderlineHigh}
                    onChange={(e) => setBorderlineHigh(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>

              {liveClassification && (
                <div className="flex items-center justify-between rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] px-3 py-2 text-xs">
                  <span className="text-[var(--mk-text-muted)]">
                    Classification vs {liveClassification.rangeLabel}:
                  </span>
                  <LabStatusBadge status={liveClassification.status} />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Lab Facility
                  </label>
                  <input
                    value={labFacility}
                    onChange={(e) => setLabFacility(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Notes
                  </label>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Fasting 12h"
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-xl border border-[var(--mk-border)] px-4 py-2 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="lab-save-btn"
                  className="rounded-xl bg-[var(--mk-primary)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--mk-primary-hover)]"
                >
                  Save Reading
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
