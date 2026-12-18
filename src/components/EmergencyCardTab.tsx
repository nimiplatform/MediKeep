import { Phone, Printer, ShieldAlert } from 'lucide-react';
import { calculateAge } from '@/lib/lab-classifier';
import type { FamilyMember } from '@/lib/types';
import { AllergySeverityBadge } from './StatusBadge';

interface EmergencyCardTabProps {
  member: FamilyMember;
}

export function EmergencyCardTab({ member }: EmergencyCardTabProps) {
  const age = calculateAge(member.dateOfBirth);
  const activeAllergies = member.allergies.filter((a) => a.status === 'active');
  const activeMeds = member.medications.filter((m) => m.status === 'active');

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold">Emergency Medical Summary Card</h3>
          <p className="text-xs text-[var(--mk-text-muted)]">
            Print or save as PDF for wallets, travel kits, caregivers, or urgent care check-in.
          </p>
        </div>
        <button
          type="button"
          data-testid="print-emergency-card-btn"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--mk-primary)] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[var(--mk-primary-hover)]"
        >
          <Printer className="h-4 w-4" />
          <span>Print Emergency Card</span>
        </button>
      </div>

      <article
        data-testid="emergency-medical-card"
        className="print-card-only mx-auto max-w-3xl overflow-hidden rounded-2xl border-2 border-[var(--mk-danger)]/50 bg-[var(--mk-surface)] shadow-sm"
      >
        {/* Top emergency banner */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-red-700 px-6 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            <div>
              <div className="text-xs font-bold uppercase tracking-widest text-red-100">
                Emergency Medical Information
              </div>
              <h2 className="text-xl font-bold">{member.fullName}</h2>
            </div>
          </div>
          <div className="rounded-xl bg-white/15 px-3.5 py-2 text-right backdrop-blur-xs">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-red-100">
              Blood Type
            </div>
            <div className="text-xl font-extrabold tabular-nums">
              {member.bloodType}
            </div>
          </div>
        </div>

        {/* Body grid */}
        <div className="grid grid-cols-1 gap-6 p-6 md:grid-cols-2">
          {/* Patient & Emergency Contact */}
          <div className="space-y-4">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--mk-text-muted)]">
                Patient Identity
              </h4>
              <dl className="mt-2 space-y-1.5 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--mk-text-muted)]">Date of Birth</dt>
                  <dd className="font-semibold tabular-nums">
                    {member.dateOfBirth}
                    {age !== null ? ` (${age} yrs)` : ''}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--mk-text-muted)]">Primary Physician</dt>
                  <dd className="text-right font-semibold">
                    {member.primaryCarePhysician}
                  </dd>
                </div>
                {member.clinicName && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--mk-text-muted)]">Clinic</dt>
                    <dd className="text-right font-medium">{member.clinicName}</dd>
                  </div>
                )}
                {member.insuranceNote && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--mk-text-muted)]">Coverage Note</dt>
                    <dd className="text-right font-medium">{member.insuranceNote}</dd>
                  </div>
                )}
              </dl>
            </div>

            <div className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] p-4">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--mk-text-muted)]">
                <Phone className="h-3.5 w-3.5" />
                <span>Emergency Contact</span>
              </div>
              <div className="mt-1.5 text-base font-bold">
                {member.emergencyContact.name}
              </div>
              <div className="text-xs text-[var(--mk-text-muted)]">
                {member.emergencyContact.relationship}
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums">
                {member.emergencyContact.phone}
              </div>
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--mk-text-muted)]">
                Recorded Conditions
              </h4>
              {member.conditions.length === 0 ? (
                <p className="mt-1.5 text-sm text-[var(--mk-text-muted)]">
                  None listed.
                </p>
              ) : (
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-sm">
                  {member.conditions.map((cond, idx) => (
                    <li key={idx}>{cond}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Allergies & Active Medications */}
          <div className="space-y-5">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--mk-danger)]">
                Known Allergies
              </h4>
              {activeAllergies.length === 0 ? (
                <p className="mt-1.5 text-sm text-[var(--mk-text-muted)]">
                  No known drug or food allergies recorded.
                </p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {activeAllergies.map((a) => (
                    <li
                      key={a.id}
                      className="rounded-xl border border-[var(--mk-danger)]/30 bg-[var(--mk-danger-soft)]/50 p-3 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold">{a.allergen}</span>
                        <AllergySeverityBadge severity={a.severity} />
                      </div>
                      <p className="mt-1 text-xs text-[var(--mk-text)]">{a.reaction}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--mk-text-muted)]">
                Current Active Medications
              </h4>
              {activeMeds.length === 0 ? (
                <p className="mt-1.5 text-sm text-[var(--mk-text-muted)]">
                  No active medications listed.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-[var(--mk-border)] rounded-xl border border-[var(--mk-border)]">
                  {activeMeds.map((med) => (
                    <li key={med.id} className="px-3.5 py-2.5 text-sm">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold">{med.name}</span>
                        <span className="text-xs font-bold tabular-nums">
                          {med.dosage}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--mk-text-muted)]">
                        {med.frequency}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>

        <footer className="border-t border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] px-6 py-2.5 text-[11px] text-[var(--mk-text-muted)]">
          Self-maintained personal record exported from MediKeep (local-first vault). Verify critical allergies and doses with the patient or clinician when possible.
        </footer>
      </article>
    </div>
  );
}
