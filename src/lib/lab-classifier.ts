import type { Immunization, LabResult, LabStatus } from './types';

export interface LabClassification {
  status: LabStatus;
  deltaFromRange: number;
  rangeLabel: string;
}

export interface LabTrendSummary {
  testName: string;
  abbreviation: string;
  unit: string;
  category: LabResult['category'];
  points: LabResult[];
  latest: LabResult;
  previous: LabResult | null;
  latestClassification: LabClassification;
  delta: number | null;
  percentChange: number | null;
  direction: 'up' | 'down' | 'flat' | 'single';
}

export interface ImmunizationReminder {
  immunization: Immunization;
  status: 'overdue' | 'due-soon' | 'upcoming' | 'complete';
  daysUntilDue: number | null;
}

export function formatReferenceRange(
  refLow: number | null,
  refHigh: number | null,
  unit: string,
): string {
  if (refLow !== null && refHigh !== null) {
    if (refLow === 0) {
      return `< ${refHigh} ${unit}`;
    }
    return `${refLow}–${refHigh} ${unit}`;
  }
  if (refHigh !== null) return `<= ${refHigh} ${unit}`;
  if (refLow !== null) return `>= ${refLow} ${unit}`;
  return 'No reference range';
}

/**
 * Classifies a quantitative lab reading against its reference range.
 * Handles two-sided ranges, upper-bound-only ranges (e.g. LDL < 100),
 * optional borderline zones (e.g. HbA1c 5.7–6.4%), and extreme critical deviations.
 */
export function classifyLabValue(
  value: number,
  refLow: number | null,
  refHigh: number | null,
  borderlineHigh?: number | null,
  unit = '',
): LabClassification {
  const rangeLabel = formatReferenceRange(refLow, refHigh, unit);

  if (!Number.isFinite(value)) {
    return { status: 'normal', deltaFromRange: 0, rangeLabel };
  }

  // Check below lower bound
  if (refLow !== null && refLow > 0 && value < refLow) {
    const span = refHigh !== null && refHigh > refLow ? refHigh - refLow : refLow;
    const deficit = refLow - value;
    const isCritical = value <= refLow * 0.5 || deficit >= span * 0.85;
    return {
      status: isCritical ? 'critical' : 'low',
      deltaFromRange: Number((value - refLow).toFixed(2)),
      rangeLabel,
    };
  }

  // Check above upper bound
  if (refHigh !== null && value > refHigh) {
    if (
      borderlineHigh !== null &&
      borderlineHigh !== undefined &&
      borderlineHigh > refHigh &&
      value <= borderlineHigh
    ) {
      return {
        status: 'borderline',
        deltaFromRange: Number((value - refHigh).toFixed(2)),
        rangeLabel,
      };
    }

    const span = refLow !== null && refHigh > refLow ? refHigh - refLow : refHigh;
    const excess = value - refHigh;
    const isCritical = value >= refHigh * 1.65 || (span > 0 && excess >= span * 1.25);
    return {
      status: isCritical ? 'critical' : 'high',
      deltaFromRange: Number((value - refHigh).toFixed(2)),
      rangeLabel,
    };
  }

  return { status: 'normal', deltaFromRange: 0, rangeLabel };
}

export function classifyLabResult(result: LabResult): LabClassification {
  return classifyLabValue(
    result.value,
    result.refLow,
    result.refHigh,
    result.borderlineHigh,
    result.unit,
  );
}

/**
 * Groups lab results by testName and computes chronological trends for each biomarker.
 */
export function buildLabTrends(labs: readonly LabResult[]): LabTrendSummary[] {
  const grouped = new Map<string, LabResult[]>();
  for (const lab of labs) {
    const key = lab.testName.trim().toLowerCase();
    const bucket = grouped.get(key) ?? [];
    bucket.push(lab);
    grouped.set(key, bucket);
  }

  const summaries: LabTrendSummary[] = [];
  for (const bucket of grouped.values()) {
    const sorted = [...bucket].sort((a, b) => a.date.localeCompare(b.date));
    const latest = sorted[sorted.length - 1];
    const previous = sorted.length >= 2 ? sorted[sorted.length - 2] : null;
    const latestClassification = classifyLabResult(latest);

    let delta: number | null = null;
    let percentChange: number | null = null;
    let direction: LabTrendSummary['direction'] = 'single';

    if (previous) {
      delta = Number((latest.value - previous.value).toFixed(2));
      if (previous.value !== 0) {
        percentChange = Number(((delta / Math.abs(previous.value)) * 100).toFixed(1));
      }
      if (Math.abs(delta) < 0.001) {
        direction = 'flat';
      } else {
        direction = delta > 0 ? 'up' : 'down';
      }
    }

    summaries.push({
      testName: latest.testName,
      abbreviation: latest.abbreviation,
      unit: latest.unit,
      category: latest.category,
      points: sorted,
      latest,
      previous,
      latestClassification,
      delta,
      percentChange,
      direction,
    });
  }

  // Sort flagged/out-of-range markers first, then alphabetically
  const rank: Record<LabStatus, number> = {
    critical: 0,
    high: 1,
    low: 2,
    borderline: 3,
    normal: 4,
  };
  return summaries.sort((a, b) => {
    const diff = rank[a.latestClassification.status] - rank[b.latestClassification.status];
    if (diff !== 0) return diff;
    return a.testName.localeCompare(b.testName);
  });
}

export function getFlaggedLabTrends(labs: readonly LabResult[]): LabTrendSummary[] {
  return buildLabTrends(labs).filter(
    (trend) => trend.latestClassification.status !== 'normal',
  );
}

export function evaluateImmunizationReminders(
  immunizations: readonly Immunization[],
  referenceDateIso = new Date().toISOString().slice(0, 10),
): ImmunizationReminder[] {
  const refMs = Date.parse(`${referenceDateIso}T00:00:00Z`);

  return immunizations.map((immunization) => {
    if (!immunization.nextDueDate) {
      return { immunization, status: 'complete', daysUntilDue: null };
    }
    const dueMs = Date.parse(`${immunization.nextDueDate}T00:00:00Z`);
    if (Number.isNaN(dueMs) || Number.isNaN(refMs)) {
      return { immunization, status: 'upcoming', daysUntilDue: null };
    }
    const daysUntilDue = Math.round((dueMs - refMs) / (1000 * 60 * 60 * 24));
    if (daysUntilDue < 0) {
      return { immunization, status: 'overdue', daysUntilDue };
    }
    if (daysUntilDue <= 90) {
      return { immunization, status: 'due-soon', daysUntilDue };
    }
    return { immunization, status: 'upcoming', daysUntilDue };
  });
}

export function calculateAge(dobIso: string, referenceDateIso = new Date().toISOString().slice(0, 10)): number | null {
  const dob = new Date(`${dobIso}T00:00:00Z`);
  const ref = new Date(`${referenceDateIso}T00:00:00Z`);
  if (Number.isNaN(dob.getTime()) || Number.isNaN(ref.getTime())) return null;
  let age = ref.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = ref.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && ref.getUTCDate() < dob.getUTCDate())) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}
