import { useState } from 'react';
import { CheckCircle2, PauseCircle, Pill, Plus, Trash2, X } from 'lucide-react';
import { MEDICATION_TYPE_LABELS } from '@/lib/catalog';
import type { Medication, MedicationType } from '@/lib/types';

interface MedicationsTabProps {
  medications: readonly Medication[];
  onAddMedication: (input: Omit<Medication, 'id'>) => void;
  onToggleStatus: (medId: string) => void;
  onDeleteMedication: (medId: string) => void;
}

export function MedicationsTab({
  medications,
  onAddMedication,
  onToggleStatus,
  onDeleteMedication,
}: MedicationsTabProps) {
  const [showAddModal, setShowAddModal] = useState(false);
  const [name, setName] = useState('');
  const [dosage, setDosage] = useState('');
  const [frequency, setFrequency] = useState('');
  const [type, setType] = useState<MedicationType>('prescription');
  const [prescriber, setPrescriber] = useState('');
  const [purpose, setPurpose] = useState('');
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [refillDueDate, setRefillDueDate] = useState('');
  const [notes, setNotes] = useState('');

  const activeMeds = medications.filter((m) => m.status === 'active');
  const pastMeds = medications.filter((m) => m.status === 'stopped');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !dosage.trim()) return;
    onAddMedication({
      name: name.trim(),
      dosage: dosage.trim(),
      frequency: frequency.trim() || 'Once daily',
      type,
      status: 'active',
      prescriber: prescriber.trim() || undefined,
      purpose: purpose.trim() || undefined,
      startDate: startDate || new Date().toISOString().slice(0, 10),
      refillDueDate: refillDueDate.trim() || undefined,
      notes: notes.trim() || undefined,
    });
    setName('');
    setDosage('');
    setFrequency('');
    setPrescriber('');
    setPurpose('');
    setRefillDueDate('');
    setNotes('');
    setShowAddModal(false);
  };

  const renderCard = (med: Medication) => (
    <div
      key={med.id}
      data-testid="medication-card"
      className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Pill className="h-4 w-4 text-[var(--mk-primary)]" />
            <span className="text-base font-bold">{med.name}</span>
            <span className="rounded-lg bg-[var(--mk-surface-subtle)] px-2 py-0.5 text-xs font-semibold tabular-nums">
              {med.dosage}
            </span>
            <span className="rounded-full border border-[var(--mk-border)] px-2.5 py-0.5 text-xs text-[var(--mk-text-muted)]">
              {MEDICATION_TYPE_LABELS[med.type]}
            </span>
          </div>
          <div className="text-sm text-[var(--mk-text)]">{med.frequency}</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--mk-text-muted)] tabular-nums">
            <span>Started {med.startDate}</span>
            {med.endDate && <span>Ended {med.endDate}</span>}
            {med.prescriber && <span>Prescriber: {med.prescriber}</span>}
            {med.purpose && <span>Purpose: {med.purpose}</span>}
            {med.refillDueDate && (
              <span className="font-semibold text-[var(--mk-warn)]">
                Refill due {med.refillDueDate}
              </span>
            )}
          </div>
          {med.notes && (
            <p className="pt-1 text-xs text-[var(--mk-text-muted)]">{med.notes}</p>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onToggleStatus(med.id)}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--mk-border)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--mk-surface-subtle)]"
          >
            {med.status === 'active' ? (
              <>
                <PauseCircle className="h-3.5 w-3.5" />
                <span>Mark Stopped</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--mk-accent)]" />
                <span>Reactivate</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => onDeleteMedication(med.id)}
            aria-label={`Delete ${med.name}`}
            className="rounded-xl p-1.5 text-[var(--mk-text-muted)] hover:bg-[var(--mk-danger-soft)] hover:text-[var(--mk-danger)]"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold">
            Active Medications ({activeMeds.length})
          </h3>
          <p className="text-xs text-[var(--mk-text-muted)]">
            Prescriptions, over-the-counter medicines, and daily supplements.
          </p>
        </div>
        <button
          type="button"
          data-testid="add-medication-btn"
          onClick={() => setShowAddModal(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--mk-primary)] px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-[var(--mk-primary-hover)]"
        >
          <Plus className="h-4 w-4" />
          <span>Add Medication</span>
        </button>
      </div>

      {activeMeds.length === 0 ? (
        <div className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-6 text-sm text-[var(--mk-text-muted)]">
          No active medications recorded.
        </div>
      ) : (
        <div className="space-y-3">{activeMeds.map(renderCard)}</div>
      )}

      {pastMeds.length > 0 && (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-[var(--mk-text-muted)]">
            Past / Completed Medications ({pastMeds.length})
          </h4>
          <div className="space-y-3 opacity-85">{pastMeds.map(renderCard)}</div>
        </div>
      )}

      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add Medication"
        >
          <div className="w-full max-w-lg rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--mk-border)] pb-3">
              <h3 className="text-base font-bold">Add Medication</h3>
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
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Medication Name
                  </label>
                  <input
                    data-testid="med-name-input"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Lisinopril"
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Dosage
                  </label>
                  <input
                    data-testid="med-dosage-input"
                    required
                    value={dosage}
                    onChange={(e) => setDosage(e.target.value)}
                    placeholder="e.g. 10 mg"
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Frequency / Schedule
                  </label>
                  <input
                    data-testid="med-frequency-input"
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value)}
                    placeholder="Once daily with food"
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Type
                  </label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as MedicationType)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  >
                    {Object.entries(MEDICATION_TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Prescriber
                  </label>
                  <input
                    value={prescriber}
                    onChange={(e) => setPrescriber(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Purpose
                  </label>
                  <input
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Refill Due Date
                  </label>
                  <input
                    type="date"
                    value={refillDueDate}
                    onChange={(e) => setRefillDueDate(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                  Notes
                </label>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional administration or tolerance notes"
                  className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                />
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
                  data-testid="med-save-btn"
                  className="rounded-xl bg-[var(--mk-primary)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--mk-primary-hover)]"
                >
                  Save Medication
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
