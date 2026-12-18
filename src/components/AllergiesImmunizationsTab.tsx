import { useState } from 'react';
import { Plus, ShieldAlert, Syringe, Trash2, X } from 'lucide-react';
import {
  ALLERGY_CATEGORY_LABELS,
  ALLERGY_SEVERITY_LABELS,
  VACCINE_PRESETS,
} from '@/lib/catalog';
import { evaluateImmunizationReminders } from '@/lib/lab-classifier';
import type {
  Allergy,
  AllergyCategory,
  AllergySeverity,
  Immunization,
} from '@/lib/types';
import { AllergySeverityBadge, BoosterStatusBadge } from './StatusBadge';

interface AllergiesImmunizationsTabProps {
  allergies: readonly Allergy[];
  immunizations: readonly Immunization[];
  onAddAllergy: (input: Omit<Allergy, 'id'>) => void;
  onDeleteAllergy: (id: string) => void;
  onAddImmunization: (input: Omit<Immunization, 'id'>) => void;
  onDeleteImmunization: (id: string) => void;
}

export function AllergiesImmunizationsTab({
  allergies,
  immunizations,
  onAddAllergy,
  onDeleteAllergy,
  onAddImmunization,
  onDeleteImmunization,
}: AllergiesImmunizationsTabProps) {
  const [showAllergyModal, setShowAllergyModal] = useState(false);
  const [showImmModal, setShowImmModal] = useState(false);

  // Allergy form
  const [allergen, setAllergen] = useState('');
  const [category, setCategory] = useState<AllergyCategory>('medication');
  const [severity, setSeverity] = useState<AllergySeverity>('moderate');
  const [reaction, setReaction] = useState('');
  const [allergyNotes, setAllergyNotes] = useState('');

  // Immunization form
  const [vaccinePresetIdx, setVaccinePresetIdx] = useState('0');
  const [vaccineName, setVaccineName] = useState(VACCINE_PRESETS[0].vaccineName);
  const [shortName, setShortName] = useState(VACCINE_PRESETS[0].shortName);
  const [vaccineCategory, setVaccineCategory] = useState(VACCINE_PRESETS[0].category);
  const [dateAdministered, setDateAdministered] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [doseLabel, setDoseLabel] = useState('');
  const [nextDueDate, setNextDueDate] = useState('');
  const [location, setLocation] = useState('');

  const reminders = evaluateImmunizationReminders(immunizations);

  const handleAddAllergy = (e: React.FormEvent) => {
    e.preventDefault();
    if (!allergen.trim() || !reaction.trim()) return;
    onAddAllergy({
      allergen: allergen.trim(),
      category,
      severity,
      reaction: reaction.trim(),
      status: 'active',
      notes: allergyNotes.trim() || undefined,
    });
    setAllergen('');
    setReaction('');
    setAllergyNotes('');
    setShowAllergyModal(false);
  };

  const applyVaccinePreset = (idxStr: string) => {
    setVaccinePresetIdx(idxStr);
    const preset = VACCINE_PRESETS[Number(idxStr)];
    if (!preset) return;
    setVaccineName(preset.vaccineName);
    setShortName(preset.shortName);
    setVaccineCategory(preset.category);
  };

  const handleAddImmunization = (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaccineName.trim()) return;
    onAddImmunization({
      vaccineName: vaccineName.trim(),
      shortName: shortName.trim() || vaccineName.trim().slice(0, 10),
      category: vaccineCategory.trim() || 'Vaccine',
      dateAdministered: dateAdministered || new Date().toISOString().slice(0, 10),
      doseLabel: doseLabel.trim() || undefined,
      nextDueDate: nextDueDate.trim() || undefined,
      location: location.trim() || undefined,
    });
    setDoseLabel('');
    setNextDueDate('');
    setLocation('');
    setShowImmModal(false);
  };

  return (
    <div className="space-y-8">
      {/* Allergies section */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-[var(--mk-danger)]" />
            <div>
              <h3 className="text-base font-bold">Allergies ({allergies.length})</h3>
              <p className="text-xs text-[var(--mk-text-muted)]">
                Critical reactions automatically appear on the Emergency Medical Card.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="add-allergy-btn"
            onClick={() => setShowAllergyModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--mk-primary)] px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-[var(--mk-primary-hover)]"
          >
            <Plus className="h-4 w-4" />
            <span>Add Allergy</span>
          </button>
        </div>

        {allergies.length === 0 ? (
          <div className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5 text-sm text-[var(--mk-text-muted)]">
            No allergies recorded.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {allergies.map((item) => (
              <div
                key={item.id}
                data-testid="allergy-card"
                className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold">{item.allergen}</span>
                      <AllergySeverityBadge severity={item.severity} />
                    </div>
                    <div className="text-xs text-[var(--mk-text-muted)]">
                      {ALLERGY_CATEGORY_LABELS[item.category]}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteAllergy(item.id)}
                    aria-label={`Delete allergy ${item.allergen}`}
                    className="rounded-lg p-1 text-[var(--mk-text-muted)] hover:bg-[var(--mk-danger-soft)] hover:text-[var(--mk-danger)]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-2 text-sm text-[var(--mk-text)]">{item.reaction}</p>
                {item.notes && (
                  <p className="mt-1.5 text-xs text-[var(--mk-text-muted)]">{item.notes}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Immunizations section */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Syringe className="h-5 w-5 text-[var(--mk-accent)]" />
            <div>
              <h3 className="text-base font-bold">
                Immunizations ({immunizations.length})
              </h3>
              <p className="text-xs text-[var(--mk-text-muted)]">
                Track administered doses and upcoming booster schedules.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="add-immunization-btn"
            onClick={() => setShowImmModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface)] px-3.5 py-2 text-sm font-semibold text-[var(--mk-text)] transition hover:border-[var(--mk-primary)] hover:text-[var(--mk-primary)]"
          >
            <Plus className="h-4 w-4" />
            <span>Add Immunization</span>
          </button>
        </div>

        {reminders.length === 0 ? (
          <div className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5 text-sm text-[var(--mk-text-muted)]">
            No immunizations recorded.
          </div>
        ) : (
          <div className="space-y-2.5">
            {reminders.map(({ immunization, status, daysUntilDue }) => (
              <div
                key={immunization.id}
                data-testid="immunization-card"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold">{immunization.vaccineName}</span>
                    {immunization.doseLabel && (
                      <span className="rounded-lg bg-[var(--mk-surface-subtle)] px-2 py-0.5 text-xs text-[var(--mk-text-muted)]">
                        {immunization.doseLabel}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 text-xs text-[var(--mk-text-muted)] tabular-nums">
                    <span>Given {immunization.dateAdministered}</span>
                    {immunization.nextDueDate && (
                      <span>Next due {immunization.nextDueDate}</span>
                    )}
                    {immunization.location && <span>{immunization.location}</span>}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <BoosterStatusBadge status={status} daysUntilDue={daysUntilDue} />
                  <button
                    type="button"
                    onClick={() => onDeleteImmunization(immunization.id)}
                    aria-label={`Delete ${immunization.vaccineName}`}
                    className="rounded-lg p-1.5 text-[var(--mk-text-muted)] hover:bg-[var(--mk-danger-soft)] hover:text-[var(--mk-danger)]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Add Allergy Modal */}
      {showAllergyModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add Allergy"
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--mk-border)] pb-3">
              <h3 className="text-base font-bold">Add Allergy</h3>
              <button
                type="button"
                onClick={() => setShowAllergyModal(false)}
                aria-label="Close modal"
                className="rounded-lg p-1 text-[var(--mk-text-muted)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleAddAllergy} className="mt-4 space-y-3 text-sm">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                  Allergen
                </label>
                <input
                  required
                  value={allergen}
                  onChange={(e) => setAllergen(e.target.value)}
                  placeholder="e.g. Penicillin, Peanuts"
                  className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as AllergyCategory)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  >
                    {Object.entries(ALLERGY_CATEGORY_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Severity
                  </label>
                  <select
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value as AllergySeverity)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  >
                    {Object.entries(ALLERGY_SEVERITY_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                  Reaction
                </label>
                <input
                  required
                  value={reaction}
                  onChange={(e) => setReaction(e.target.value)}
                  placeholder="e.g. Hives, swelling, shortness of breath"
                  className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                  Notes
                </label>
                <input
                  value={allergyNotes}
                  onChange={(e) => setAllergyNotes(e.target.value)}
                  placeholder="Optional precautions"
                  className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAllergyModal(false)}
                  className="rounded-xl border border-[var(--mk-border)] px-4 py-2 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[var(--mk-primary)] px-4 py-2 text-sm font-semibold text-white"
                >
                  Save Allergy
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Immunization Modal */}
      {showImmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add Immunization"
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--mk-border)] pb-3">
              <h3 className="text-base font-bold">Add Immunization</h3>
              <button
                type="button"
                onClick={() => setShowImmModal(false)}
                aria-label="Close modal"
                className="rounded-lg p-1 text-[var(--mk-text-muted)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleAddImmunization} className="mt-4 space-y-3 text-sm">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                  Common Vaccine Preset
                </label>
                <select
                  value={vaccinePresetIdx}
                  onChange={(e) => applyVaccinePreset(e.target.value)}
                  className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                >
                  {VACCINE_PRESETS.map((v, idx) => (
                    <option key={v.shortName} value={idx}>
                      {v.vaccineName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                  Vaccine Name
                </label>
                <input
                  required
                  value={vaccineName}
                  onChange={(e) => setVaccineName(e.target.value)}
                  className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Date Given
                  </label>
                  <input
                    type="date"
                    required
                    value={dateAdministered}
                    onChange={(e) => setDateAdministered(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Next Booster Due
                  </label>
                  <input
                    type="date"
                    value={nextDueDate}
                    onChange={(e) => setNextDueDate(e.target.value)}
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Dose / Series
                  </label>
                  <input
                    value={doseLabel}
                    onChange={(e) => setDoseLabel(e.target.value)}
                    placeholder="e.g. Annual booster"
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                    Clinic / Pharmacy
                  </label>
                  <input
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowImmModal(false)}
                  className="rounded-xl border border-[var(--mk-border)] px-4 py-2 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[var(--mk-primary)] px-4 py-2 text-sm font-semibold text-white"
                >
                  Save Immunization
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
