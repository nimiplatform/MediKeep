import type { NimiLocalAppTextMessage } from '@nimiplatform/sdk/app';
import {
  buildLabTrends,
  calculateAge,
  evaluateImmunizationReminders,
} from './lab-classifier';
import type { FamilyMember } from './types';

export type AssistantMode = 'labs' | 'visit' | 'checklist';

export const ASSISTANT_MODE_META: Record<
  AssistantMode,
  {
    title: string;
    shortTitle: string;
    feature: string;
    actionLabel: string;
    placeholder: string;
    defaultNoteTitle: string;
  }
> = {
  labs: {
    title: 'Lab Result Explainer',
    shortTitle: 'Lab Explainer',
    feature: 'Lab Result Explainer',
    actionLabel: 'Explain Lab Trends',
    placeholder:
      'Optional focus (e.g. Focus on LDL cholesterol and HbA1c trends over the past two years)...',
    defaultNoteTitle: 'Lab Trend Explanation',
  },
  visit: {
    title: 'Doctor Visit Prep',
    shortTitle: 'Visit Prep',
    feature: 'Doctor Visit Prep',
    actionLabel: 'Prepare Visit Brief',
    placeholder:
      'Optional focus (e.g. Mention mild afternoon fatigue or ask whether to recheck Vitamin D)...',
    defaultNoteTitle: 'Doctor Visit Prep Brief',
  },
  checklist: {
    title: 'Medication & Checkup Checklist',
    shortTitle: 'Meds & Checkups',
    feature: 'Medication & Checkup Checklist',
    actionLabel: 'Build Checkup Checklist',
    placeholder:
      'Optional focus (e.g. Highlight timing interactions, refills, or overdue vaccines)...',
    defaultNoteTitle: 'Medication & Checkup Checklist',
  },
};

/**
 * Formats the active family member's local health records into a concise, transparent
 * clinical summary for on-device (`local_only: true`) analysis.
 */
export function formatMemberHealthContext(member: FamilyMember): string {
  const age = calculateAge(member.dateOfBirth);
  const trends = buildLabTrends(member.labs);
  const activeMeds = member.medications.filter((m) => m.status === 'active');
  const activeAllergies = member.allergies.filter((a) => a.status === 'active');
  const reminders = evaluateImmunizationReminders(member.immunizations);
  const upcomingVisits = member.visits.filter((v) => v.status === 'upcoming');

  const lines: string[] = [
    `Profile: ${member.fullName} (${member.relationship}${age !== null ? `, age ${age}` : ''}, blood type ${member.bloodType})`,
    `Primary Care: ${member.primaryCarePhysician}${member.clinicName ? ` — ${member.clinicName}` : ''}`,
  ];

  if (member.conditions.length > 0) {
    lines.push(`Recorded Conditions: ${member.conditions.join('; ')}`);
  }

  lines.push('');
  lines.push('Lab Trends:');
  if (trends.length === 0) {
    lines.push('- No lab results recorded yet.');
  } else {
    for (const t of trends) {
      const history = t.points
        .map((p) => `${p.date}: ${p.value} ${p.unit}`)
        .join(' -> ');
      const status = t.latestClassification.status.toUpperCase();
      lines.push(
        `- ${t.testName} (${t.abbreviation}) [${status}, ref ${t.latestClassification.rangeLabel}]: ${history}`,
      );
    }
  }

  lines.push('');
  lines.push('Active Medications & Supplements:');
  if (activeMeds.length === 0) {
    lines.push('- None recorded.');
  } else {
    for (const m of activeMeds) {
      const refill = m.refillDueDate ? `, refill due ${m.refillDueDate}` : '';
      const purpose = m.purpose ? ` — ${m.purpose}` : '';
      lines.push(`- ${m.name} ${m.dosage} (${m.type}, ${m.frequency}${refill})${purpose}`);
    }
  }

  lines.push('');
  lines.push('Active Allergies:');
  if (activeAllergies.length === 0) {
    lines.push('- None known.');
  } else {
    for (const a of activeAllergies) {
      lines.push(`- ${a.allergen} [${a.severity.toUpperCase()}, ${a.category}]: ${a.reaction}`);
    }
  }

  lines.push('');
  lines.push('Immunizations & Reminders:');
  if (reminders.length === 0) {
    lines.push('- None recorded.');
  } else {
    for (const r of reminders) {
      const dueStr = r.immunization.nextDueDate
        ? ` | next due ${r.immunization.nextDueDate} (${r.status})`
        : ' | series complete';
      lines.push(
        `- ${r.immunization.vaccineName}: last given ${r.immunization.dateAdministered}${dueStr}`,
      );
    }
  }

  if (upcomingVisits.length > 0) {
    lines.push('');
    lines.push('Upcoming Visits:');
    for (const v of upcomingVisits) {
      lines.push(`- ${v.date} with ${v.provider} (${v.specialty}): ${v.reason}`);
    }
  }

  return lines.join('\n');
}

export function buildAssistantMessages(
  mode: AssistantMode,
  member: FamilyMember,
  userFocus: string,
): readonly NimiLocalAppTextMessage[] {
  const safetyBlock = [
    'You are MediKeep Private Health Assistant running strictly on an on-device local model (local_only: true).',
    'Safety & Accuracy Rules:',
    '- You are NOT a doctor. Never provide a medical diagnosis, prescribe or change medication doses, or give emergency medical instructions.',
    '- Begin or end clearly with a brief reminder that this summary is informational only and should be reviewed with a qualified clinician.',
    '- Ground every number, date, medication, allergy, and trend strictly in the provided local health record. Never invent values.',
    '- Keep language calm, clear, plain, well-structured, and easy to bring to an appointment.',
  ];

  const taskBlock =
    mode === 'labs'
      ? [
          'Task: Produce a plain-language **Lab Result & Trend Explanation**:',
          '1. Highlight each out-of-range or borderline marker, what the test generally measures in plain words, and how its values changed over time.',
          '2. Summarize markers that improved or stayed comfortably within reference range.',
          '3. Suggest 2–3 grounded follow-up questions to verify with the clinician (e.g., fasting conditions, repeat interval).',
        ]
      : mode === 'visit'
        ? [
            'Task: Compile a crisp **Doctor Visit Preparation Brief** ready to save into Visit Notes:',
            '1. Snapshot: Active medications, critical allergies, and recorded conditions in 3–5 concise bullets.',
            '2. Flagged Labs to Discuss: Out-of-range or borderline lab trends with exact values and dates.',
            '3. Top 4–6 Specific Questions to Ask the Doctor during the upcoming visit.',
            '4. Reminders to mention (e.g., refills, overdue/upcoming boosters).',
          ]
        : [
            'Task: Generate a practical **Medication & Checkup Checklist**:',
            '1. Active prescriptions, OTC medications, and supplements grouped by daily routine / timing notes.',
            '2. Refill dates and allergy/administration awareness notes already present in the record (never change prescribed doses).',
            '3. Upcoming or overdue immunizations and routine lab/visit checkup reminders.',
          ];

  const context = formatMemberHealthContext(member);
  const trimmedFocus = userFocus.trim();

  const userParts = [
    `Local MediKeep Health Record:\n${context}`,
    trimmedFocus ? `\nSpecific question or focus from user:\n${trimmedFocus}` : '',
  ].filter(Boolean);

  return [
    { role: 'system', text: [...safetyBlock, '', ...taskBlock].join('\n') },
    { role: 'user', text: userParts.join('\n') },
  ];
}
