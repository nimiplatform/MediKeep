import {
  Activity,
  AlertTriangle,
  Calendar,
  ChevronRight,
  Pill,
  ShieldAlert,
  Sparkles,
  Syringe,
} from 'lucide-react';
import {
  buildLabTrends,
  calculateAge,
  evaluateImmunizationReminders,
  getFlaggedLabTrends,
} from '@/lib/lab-classifier';
import type { FamilyMember } from '@/lib/types';
import { AllergySeverityBadge, BoosterStatusBadge, LabStatusBadge } from './StatusBadge';

export type NavTab =
  | 'overview'
  | 'labs'
  | 'medications'
  | 'allergies'
  | 'visits'
  | 'emergency';

interface OverviewTabProps {
  member: FamilyMember;
  onNavigate: (tab: NavTab) => void;
  onOpenAssistant: (mode: 'labs' | 'visit' | 'checklist') => void;
}

export function OverviewTab({
  member,
  onNavigate,
  onOpenAssistant,
}: OverviewTabProps) {
  const age = calculateAge(member.dateOfBirth);
  const allTrends = buildLabTrends(member.labs);
  const flaggedTrends = getFlaggedLabTrends(member.labs);
  const activeMeds = member.medications.filter((m) => m.status === 'active');
  const activeAllergies = member.allergies.filter((a) => a.status === 'active');
  const reminders = evaluateImmunizationReminders(member.immunizations);
  const actionableBoosters = reminders.filter(
    (r) => r.status === 'overdue' || r.status === 'due-soon',
  );
  const upcomingVisits = member.visits
    .filter((v) => v.status === 'upcoming')
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="space-y-6">
      {/* Member summary card */}
      <section className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2
                data-testid="active-member-name"
                className="text-xl font-bold tracking-tight"
              >
                {member.fullName}
              </h2>
              <span className="rounded-full bg-[var(--mk-primary-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--mk-primary)]">
                {member.relationship}
              </span>
              <span className="rounded-full border border-[var(--mk-border)] px-2.5 py-0.5 text-xs font-semibold tabular-nums">
                Blood Type {member.bloodType}
              </span>
            </div>
            <p className="text-sm text-[var(--mk-text-muted)]">
              DOB {member.dateOfBirth}
              {age !== null ? ` (${age} yrs)` : ''} · Primary Care:{' '}
              <strong className="font-medium text-[var(--mk-text)]">
                {member.primaryCarePhysician}
              </strong>
              {member.clinicName ? ` · ${member.clinicName}` : ''}
            </p>
            {member.conditions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {member.conditions.map((c, idx) => (
                  <span
                    key={idx}
                    className="rounded-lg border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] px-2.5 py-1 text-xs text-[var(--mk-text)]"
                  >
                    {c}
                  </span>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onNavigate('emergency')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] px-3.5 py-2 text-xs font-semibold text-[var(--mk-text)] transition hover:border-[var(--mk-primary)] hover:text-[var(--mk-primary)]"
          >
            <ShieldAlert className="h-4 w-4 text-[var(--mk-danger)]" />
            <span>Emergency Card</span>
          </button>
        </div>
      </section>

      {/* Key metrics row */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('labs')}
          className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-4 text-left transition hover:border-[var(--mk-primary)]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[var(--mk-text-muted)]">
            <span>Tracked Biomarkers</span>
            <Activity className="h-4 w-4 text-[var(--mk-primary)]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums">{allTrends.length}</span>
            <span className="text-xs font-medium text-[var(--mk-warn)]">
              {flaggedTrends.length} flagged
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('medications')}
          className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-4 text-left transition hover:border-[var(--mk-primary)]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[var(--mk-text-muted)]">
            <span>Active Medications</span>
            <Pill className="h-4 w-4 text-[var(--mk-primary)]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums">{activeMeds.length}</span>
            <span className="text-xs text-[var(--mk-text-muted)]">
              of {member.medications.length} total
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('allergies')}
          className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-4 text-left transition hover:border-[var(--mk-primary)]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[var(--mk-text-muted)]">
            <span>Known Allergies</span>
            <AlertTriangle className="h-4 w-4 text-[var(--mk-danger)]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums">
              {activeAllergies.length}
            </span>
            <span className="text-xs text-[var(--mk-text-muted)]">active</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('allergies')}
          className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-4 text-left transition hover:border-[var(--mk-primary)]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[var(--mk-text-muted)]">
            <span>Immunizations</span>
            <Syringe className="h-4 w-4 text-[var(--mk-accent)]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums">
              {member.immunizations.length}
            </span>
            <span className="text-xs font-medium text-[var(--mk-warn)]">
              {actionableBoosters.length > 0
                ? `${actionableBoosters.length} due`
                : 'up to date'}
            </span>
          </div>
        </button>
      </div>

      {/* Main 2-column detail grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Flagged & Recent Labs */}
        <section className="flex flex-col rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Latest Lab Markers</h3>
            <button
              type="button"
              onClick={() => onNavigate('labs')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--mk-primary)] hover:underline"
            >
              <span>View Trends</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {allTrends.length === 0 ? (
            <p className="mt-4 text-sm text-[var(--mk-text-muted)]">
              No lab results logged yet for {member.fullName}.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--mk-border)]">
              {allTrends.slice(0, 5).map((trend) => (
                <li
                  key={trend.testName}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">
                      {trend.testName}
                    </div>
                    <div className="text-xs text-[var(--mk-text-muted)] tabular-nums">
                      Ref {trend.latestClassification.rangeLabel} · {trend.latest.date}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="text-sm font-bold tabular-nums">
                      {trend.latest.value}{' '}
                      <span className="text-xs font-normal text-[var(--mk-text-muted)]">
                        {trend.unit}
                      </span>
                    </span>
                    <LabStatusBadge status={trend.latestClassification.status} />
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-auto pt-4">
            <button
              type="button"
              onClick={() => onOpenAssistant('labs')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--mk-text)] transition hover:border-[var(--mk-primary)] hover:text-[var(--mk-primary)]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--mk-primary)]" />
              <span>Explain Lab Trends</span>
            </button>
          </div>
        </section>

        {/* Upcoming Visits, Medications & Boosters */}
        <div className="space-y-5">
          <section className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Upcoming Visits</h3>
              <button
                type="button"
                onClick={() => onNavigate('visits')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--mk-primary)] hover:underline"
              >
                <span>All Visits</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {upcomingVisits.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--mk-text-muted)]">
                No upcoming visits scheduled.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {upcomingVisits.slice(0, 2).map((visit) => (
                  <div
                    key={visit.id}
                    className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{visit.reason}</span>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--mk-primary)] tabular-nums">
                        <Calendar className="h-3.5 w-3.5" />
                        {visit.date}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[var(--mk-text-muted)]">
                      {visit.provider} · {visit.specialty}
                    </p>
                    {visit.notes && (
                      <p className="mt-1.5 line-clamp-2 text-xs text-[var(--mk-text)]">
                        {visit.notes}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="mt-3">
              <button
                type="button"
                onClick={() => onOpenAssistant('visit')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--mk-text)] transition hover:border-[var(--mk-primary)] hover:text-[var(--mk-primary)]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--mk-primary)]" />
                <span>Prepare Visit Brief</span>
              </button>
            </div>
          </section>

          <section className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5">
            <h3 className="text-sm font-semibold">Alerts &amp; Reminders</h3>
            <div className="mt-3 space-y-2.5">
              {activeAllergies.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--mk-border)] px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-semibold">Allergy: {a.allergen}</span>
                    <span className="ml-1.5 text-[var(--mk-text-muted)]">
                      — {a.reaction}
                    </span>
                  </div>
                  <AllergySeverityBadge severity={a.severity} />
                </div>
              ))}
              {actionableBoosters.map((r) => (
                <div
                  key={r.immunization.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--mk-border)] px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-semibold">
                      {r.immunization.vaccineName}
                    </span>
                    <span className="ml-1.5 text-[var(--mk-text-muted)] tabular-nums">
                      Due {r.immunization.nextDueDate}
                    </span>
                  </div>
                  <BoosterStatusBadge
                    status={r.status}
                    daysUntilDue={r.daysUntilDue}
                  />
                </div>
              ))}
              {activeAllergies.length === 0 && actionableBoosters.length === 0 && (
                <p className="text-xs text-[var(--mk-text-muted)]">
                  No active allergies or overdue boosters recorded.
                </p>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
