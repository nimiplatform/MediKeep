import { useState } from 'react';
import { Calendar, Plus, Save, Sparkles, Trash2, X } from 'lucide-react';
import type { MedicalVisit } from '@/lib/types';

interface VisitsTabProps {
  visits: readonly MedicalVisit[];
  defaultProvider: string;
  defaultClinic?: string;
  onAddVisit: (input: Omit<MedicalVisit, 'id'>) => void;
  onUpdateNotes: (visitId: string, notes: string) => void;
  onDeleteVisit: (visitId: string) => void;
  onOpenVisitPrep: () => void;
}

export function VisitsTab({
  visits,
  defaultProvider,
  defaultClinic,
  onAddVisit,
  onUpdateNotes,
  onDeleteVisit,
  onOpenVisitPrep,
}: VisitsTabProps) {
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftNotes, setDraftNotes] = useState('');

  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [provider, setProvider] = useState(defaultProvider);
  const [specialty, setSpecialty] = useState('Primary Care');
  const [clinic, setClinic] = useState(defaultClinic || '');
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState<'upcoming' | 'completed'>('upcoming');
  const [notes, setNotes] = useState('');

  const sortedVisits = [...visits].sort((a, b) => b.date.localeCompare(a.date));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim() || !provider.trim()) return;
    onAddVisit({
      date: date || new Date().toISOString().slice(0, 10),
      provider: provider.trim(),
      specialty: specialty.trim() || 'General',
      clinic: clinic.trim() || undefined,
      reason: reason.trim(),
      status,
      notes: notes.trim(),
    });
    setReason('');
    setNotes('');
    setShowAddModal(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold">Doctor Visits &amp; Visit Notes</h3>
          <p className="text-xs text-[var(--mk-text-muted)]">
            Keep appointment summaries and saved preparation briefs together.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenVisitPrep}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface)] px-3.5 py-2 text-sm font-semibold text-[var(--mk-text)] transition hover:border-[var(--mk-primary)] hover:text-[var(--mk-primary)]"
          >
            <Sparkles className="h-4 w-4 text-[var(--mk-primary)]" />
            <span>Prepare Visit Brief</span>
          </button>
          <button
            type="button"
            data-testid="add-visit-btn"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--mk-primary)] px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-[var(--mk-primary-hover)]"
          >
            <Plus className="h-4 w-4" />
            <span>Add Visit</span>
          </button>
        </div>
      </div>

      {sortedVisits.length === 0 ? (
        <div className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-6 text-sm text-[var(--mk-text-muted)]">
          No medical visits recorded yet.
        </div>
      ) : (
        <div className="space-y-3.5">
          {sortedVisits.map((visit) => {
            const isEditing = editingId === visit.id;
            return (
              <article
                key={visit.id}
                data-testid="visit-card"
                className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-base font-bold">{visit.reason}</h4>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          visit.status === 'upcoming'
                            ? 'bg-[var(--mk-primary-soft)] text-[var(--mk-primary)]'
                            : 'bg-[var(--mk-surface-subtle)] text-[var(--mk-text-muted)]'
                        }`}
                      >
                        {visit.status === 'upcoming' ? 'Upcoming' : 'Completed'}
                      </span>
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-[var(--mk-text-muted)] tabular-nums">
                      <span className="inline-flex items-center gap-1 font-medium text-[var(--mk-text)]">
                        <Calendar className="h-3.5 w-3.5" />
                        {visit.date}
                      </span>
                      <span>{visit.provider}</span>
                      <span>{visit.specialty}</span>
                      {visit.clinic && <span>{visit.clinic}</span>}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {!isEditing ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(visit.id);
                          setDraftNotes(visit.notes);
                        }}
                        className="rounded-xl border border-[var(--mk-border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--mk-surface-subtle)]"
                      >
                        Edit Notes
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateNotes(visit.id, draftNotes);
                          setEditingId(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-xl bg-[var(--mk-primary)] px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>Save</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteVisit(visit.id)}
                      aria-label={`Delete visit ${visit.reason}`}
                      className="rounded-xl p-1.5 text-[var(--mk-text-muted)] hover:bg-[var(--mk-danger-soft)] hover:text-[var(--mk-danger)]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-3">
                  {isEditing ? (
                    <textarea
                      rows={6}
                      value={draftNotes}
                      onChange={(e) => setDraftNotes(e.target.value)}
                      className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] p-3 text-sm outline-none focus:border-[var(--mk-primary)]"
                    />
                  ) : (
                    <pre
                      data-testid="visit-notes-body"
                      className="whitespace-pre-wrap rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)]/70 p-3.5 font-sans text-sm leading-relaxed text-[var(--mk-text)]"
                    >
                      {visit.notes || 'No notes yet.'}
                    </pre>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add Visit"
        >
          <div className="w-full max-w-lg rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--mk-border)] pb-3">
              <h3 className="text-base font-bold">Add Medical Visit</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close modal"
                className="rounded-lg p-1 text-[var(--mk-text-muted)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-sm">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                  Reason / Visit Title
                </label>
                <input
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Annual Preventive Physical"
                  className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) =>
                      setStatus(e.target.value as 'upcoming' | 'completed')
                    }
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  >
                    <option value="upcoming">Upcoming</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Provider
                  </label>
                  <input
                    required
                    value={provider}
                    onChange={(e) => setProvider(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Specialty
                  </label>
                  <input
                    value={specialty}
                    onChange={(e) => setSpecialty(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                  Clinic
                </label>
                <input
                  value={clinic}
                  onChange={(e) => setClinic(e.target.value)}
                  className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                  Visit Notes
                </label>
                <textarea
                  rows={4}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Questions to ask, symptoms to mention, or post-visit instructions..."
                  className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] p-3 text-sm"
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
                  className="rounded-xl bg-[var(--mk-primary)] px-4 py-2 text-sm font-semibold text-white"
                >
                  Save Visit
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
