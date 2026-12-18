import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  ShieldAlert,
} from 'lucide-react';
import { ALLERGY_SEVERITY_LABELS, LAB_STATUS_LABELS } from '@/lib/catalog';
import type { AllergySeverity, LabStatus } from '@/lib/types';

export function LabStatusBadge({ status }: { status: LabStatus }) {
  const styles: Record<LabStatus, string> = {
    normal:
      'border-emerald-600/30 bg-[var(--mk-accent-soft)] text-[var(--mk-accent)]',
    borderline:
      'border-amber-600/35 bg-[var(--mk-warn-soft)] text-[var(--mk-warn)]',
    low: 'border-orange-600/35 bg-[var(--mk-warn-soft)] text-[var(--mk-warn)]',
    high: 'border-orange-600/35 bg-[var(--mk-warn-soft)] text-[var(--mk-warn)]',
    critical:
      'border-red-600/40 bg-[var(--mk-danger-soft)] text-[var(--mk-danger)]',
  };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${styles[status]}`}
    >
      {status === 'normal' && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
      {status === 'borderline' && <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />}
      {status === 'high' && <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />}
      {status === 'low' && <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />}
      {status === 'critical' && <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}
      <span>{LAB_STATUS_LABELS[status]}</span>
    </span>
  );
}

export function AllergySeverityBadge({ severity }: { severity: AllergySeverity }) {
  const styles: Record<AllergySeverity, string> = {
    mild: 'border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] text-[var(--mk-text-muted)]',
    moderate: 'border-amber-600/35 bg-[var(--mk-warn-soft)] text-[var(--mk-warn)]',
    severe: 'border-red-600/40 bg-[var(--mk-danger-soft)] text-[var(--mk-danger)]',
    'life-threatening':
      'border-red-700 bg-red-700 text-white dark:border-red-500 dark:bg-red-600',
  };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${styles[severity]}`}
    >
      {(severity === 'severe' || severity === 'life-threatening') && (
        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {severity === 'moderate' && (
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span>{ALLERGY_SEVERITY_LABELS[severity]}</span>
    </span>
  );
}

export function BoosterStatusBadge({
  status,
  daysUntilDue,
}: {
  status: 'overdue' | 'due-soon' | 'upcoming' | 'complete';
  daysUntilDue: number | null;
}) {
  if (status === 'complete') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-600/30 bg-[var(--mk-accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--mk-accent)]">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Series Complete</span>
      </span>
    );
  }

  if (status === 'overdue') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-red-600/40 bg-[var(--mk-danger-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--mk-danger)]">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Booster Overdue</span>
      </span>
    );
  }

  if (status === 'due-soon') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-600/35 bg-[var(--mk-warn-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--mk-warn)]">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Due in {daysUntilDue}d</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--mk-text-muted)]">
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Scheduled</span>
    </span>
  );
}
