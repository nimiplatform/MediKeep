import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiRequireRuntimeBlockedResult,
} from '@nimiplatform/app-shell';
import type {
  NimiDocumentOcr,
  NimiLocalAppArtifactUploadMime,
  NimiLocalAppTextMessage,
} from '@nimiplatform/sdk';

export const ASSISTANT_SLOT_ID = 'assistant';
export const OCR_SLOT_ID = 'ocr';

export type HealthCopilotMode = 'labs' | 'medications' | 'visit-prep';

export interface PatientListItem {
  readonly id: number;
  readonly display_name: string;
  readonly is_self_record: boolean;
  readonly birth_date: string | null;
}

export interface LabComponentSnapshot {
  readonly test_name: string;
  readonly abbreviation: string | null;
  readonly value: number | null;
  readonly unit: string | null;
  readonly qualitative_value: string | null;
  readonly textual_value: string | null;
  readonly ref_range_min: number | null;
  readonly ref_range_max: number | null;
  readonly ref_range_text: string | null;
  readonly status: string | null;
  readonly category: string | null;
}

export interface LabResultSnapshot {
  readonly id: number;
  readonly test_name: string;
  readonly test_code: string | null;
  readonly test_category: string | null;
  readonly status: string;
  readonly labs_result: string | null;
  readonly ordered_date: string | null;
  readonly completed_date: string | null;
  readonly value: number | null;
  readonly unit: string | null;
  readonly ref_range_min: number | null;
  readonly ref_range_max: number | null;
  readonly ref_range_text: string | null;
  readonly components: readonly LabComponentSnapshot[];
}

export interface MedicationSnapshot {
  readonly id: number;
  readonly medication_name: string;
  readonly alternative_name: string | null;
  readonly medication_type: string | null;
  readonly dosage: string | null;
  readonly frequency: string | null;
  readonly route: string | null;
  readonly indication: string | null;
  readonly status: string;
  readonly effective_period_start: string | null;
  readonly effective_period_end: string | null;
  readonly notes?: string | null;
  readonly side_effects?: string | null;
  readonly tags: readonly string[];
}

export interface ConditionSnapshot {
  readonly id: number;
  readonly condition_name: string | null;
  readonly diagnosis: string;
  readonly status: string;
  readonly severity: string | null;
  readonly onset_date: string | null;
  readonly end_date: string | null;
  readonly icd10_code: string | null;
  readonly notes?: string | null;
}

export interface AllergySnapshot {
  readonly id: number;
  readonly allergen: string;
  readonly reaction: string;
  readonly severity: string | null;
  readonly status: string | null;
  readonly onset_date: string | null;
}

export interface VitalsSnapshot {
  readonly id: number;
  readonly recorded_date: string | null;
  readonly systolic_bp: number | null;
  readonly diastolic_bp: number | null;
  readonly heart_rate: number | null;
  readonly temperature: number | null;
  readonly weight: number | null;
  readonly oxygen_saturation: number | null;
  readonly blood_glucose: number | null;
  readonly a1c: number | null;
  readonly bmi: number | null;
}

export interface EncounterSnapshot {
  readonly id: number;
  readonly reason: string;
  readonly date: string | null;
  readonly visit_type: string | null;
  readonly chief_complaint: string | null;
  readonly diagnosis: string | null;
  readonly follow_up_instructions?: string | null;
}

export interface ClinicalSnapshot {
  readonly patient: {
    readonly id: number;
    readonly display_name: string;
    readonly birth_date: string | null;
    readonly gender: string | null;
    readonly blood_type: string | null;
  };
  readonly counts: {
    readonly medications: number;
    readonly active_medications: number;
    readonly conditions: number;
    readonly active_conditions: number;
    readonly allergies: number;
    readonly lab_results: number;
    readonly vitals: number;
    readonly immunizations: number;
    readonly encounters: number;
  };
  readonly medications: readonly MedicationSnapshot[];
  readonly conditions: readonly ConditionSnapshot[];
  readonly allergies: readonly AllergySnapshot[];
  readonly lab_results: readonly LabResultSnapshot[];
  readonly vitals: readonly VitalsSnapshot[];
  readonly encounters: readonly EncounterSnapshot[];
}

export interface LiveHealthContext {
  readonly authenticated: boolean;
  readonly user_id?: number | null;
  readonly app_version: string;
  readonly active_patient_id: number | null;
  readonly patients: readonly PatientListItem[];
  readonly snapshot: ClinicalSnapshot | null;
}

export class MediKeepContextHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'MediKeepContextHttpError';
  }
}

export type HealthCopilotStreamResult =
  | {
      readonly status: 'completed';
      readonly text: string;
    }
  | {
      readonly status: 'canceled';
      readonly text: string;
    }
  | {
      readonly status: 'connection-required';
      readonly blocked: NimiRequireRuntimeBlockedResult;
    }
  | {
      readonly status: 'failed';
      readonly message: string;
      readonly text: string;
    };

export type DocumentOcrResult =
  | {
      readonly status: 'completed';
      readonly text: string;
    }
  | {
      readonly status: 'canceled';
    }
  | {
      readonly status: 'connection-required';
      readonly blocked: NimiRequireRuntimeBlockedResult;
    }
  | {
      readonly status: 'failed';
      readonly message: string;
    };

export type DocumentImageMime = Extract<
  NimiLocalAppArtifactUploadMime,
  'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
>;

export async function fetchLiveHealthContext(
  patientId?: number | null,
  fetchImpl: typeof fetch = fetch,
): Promise<LiveHealthContext> {
  const query = patientId && patientId > 0 ? `?patient_id=${encodeURIComponent(String(patientId))}` : '';
  const resp = await fetchImpl(`/_nimi_api/copilot/context${query}`, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    let detail = `Unable to read live MediKeep SQLite context (HTTP ${resp.status}).`;
    try {
      const payload = (await resp.json()) as { error?: string; detail?: string };
      if (typeof payload?.error === 'string' && payload.error.trim()) {
        detail = payload.error.trim();
      } else if (typeof payload?.detail === 'string' && payload.detail.trim()) {
        detail = payload.detail.trim();
      }
    } catch {
      // Ignore non-JSON error bodies.
    }
    throw new MediKeepContextHttpError(resp.status, detail);
  }
  return (await resp.json()) as LiveHealthContext;
}

function formatRefRange(min: number | null, max: number | null, text: string | null): string {
  if (text && text.trim()) return text.trim();
  if (min !== null && max !== null) return `${min}–${max}`;
  if (min !== null) return `>= ${min}`;
  if (max !== null) return `<= ${max}`;
  return '';
}

export function formatClinicalContextBlock(context: LiveHealthContext | null): string {
  if (!context || !context.authenticated || !context.snapshot) {
    return 'No signed-in MediKeep patient record is currently loaded. Rely strictly on the text supplied by the user.';
  }

  const snap = context.snapshot;
  const sections: string[] = [];

  const profileBits = [
    `Patient: ${snap.patient.display_name}`,
    snap.patient.birth_date ? `DOB: ${snap.patient.birth_date}` : '',
    snap.patient.gender ? `Gender: ${snap.patient.gender}` : '',
    snap.patient.blood_type ? `Blood type: ${snap.patient.blood_type}` : '',
  ].filter(Boolean);
  sections.push(profileBits.join(' | '));

  if (snap.medications.length > 0) {
    const medLines = snap.medications.slice(0, 25).map((m) => {
      const details = [
        m.dosage,
        m.frequency,
        m.route,
        m.indication ? `for ${m.indication}` : '',
        `[${m.status}]`,
      ].filter(Boolean).join(', ');
      return `- ${m.medication_name}${details ? ` (${details})` : ''}`;
    });
    sections.push(`Medications (${snap.counts.active_medications} active / ${snap.counts.medications} total):\n${medLines.join('\n')}`);
  } else {
    sections.push('Medications: none recorded.');
  }

  if (snap.conditions.length > 0) {
    const condLines = snap.conditions.slice(0, 20).map((c) => {
      const bits = [c.status, c.severity, c.onset_date ? `onset ${c.onset_date}` : ''].filter(Boolean).join(', ');
      return `- ${c.diagnosis}${bits ? ` (${bits})` : ''}`;
    });
    sections.push(`Conditions:\n${condLines.join('\n')}`);
  } else {
    sections.push('Conditions: none recorded.');
  }

  if (snap.allergies.length > 0) {
    const allergyLines = snap.allergies.slice(0, 20).map((a) => {
      const bits = [a.reaction, a.severity, a.status].filter(Boolean).join(', ');
      return `- ${a.allergen}${bits ? ` (${bits})` : ''}`;
    });
    sections.push(`Allergies:\n${allergyLines.join('\n')}`);
  } else {
    sections.push('Allergies: none recorded.');
  }

  if (snap.lab_results.length > 0) {
    const labLines: string[] = [];
    for (const lr of snap.lab_results.slice(0, 12)) {
      const dateStr = lr.completed_date || lr.ordered_date || 'undated';
      const valStr = lr.value !== null ? `${lr.value}${lr.unit ? ` ${lr.unit}` : ''}` : (lr.labs_result || lr.status);
      const refStr = formatRefRange(lr.ref_range_min, lr.ref_range_max, lr.ref_range_text);
      labLines.push(`- ${lr.test_name} (${dateStr}): ${valStr}${refStr ? ` [ref: ${refStr}]` : ''}`);
      for (const comp of lr.components.slice(0, 12)) {
        const compVal = comp.value !== null
          ? `${comp.value}${comp.unit ? ` ${comp.unit}` : ''}`
          : (comp.qualitative_value || comp.textual_value || '');
        const compRef = formatRefRange(comp.ref_range_min, comp.ref_range_max, comp.ref_range_text);
        const statusFlag = comp.status ? ` (${comp.status})` : '';
        labLines.push(`  * ${comp.test_name}: ${compVal}${compRef ? ` [ref: ${compRef}]` : ''}${statusFlag}`);
      }
    }
    sections.push(`Recent Lab Results:\n${labLines.join('\n')}`);
  } else {
    sections.push('Recent Lab Results: none recorded.');
  }

  if (snap.vitals.length > 0) {
    const latest = snap.vitals[0]!;
    const vBits = [
      latest.recorded_date ? `Date ${latest.recorded_date}` : '',
      latest.systolic_bp && latest.diastolic_bp ? `BP ${latest.systolic_bp}/${latest.diastolic_bp} mmHg` : '',
      latest.heart_rate ? `HR ${latest.heart_rate} bpm` : '',
      latest.blood_glucose ? `Glucose ${latest.blood_glucose} mg/dL` : '',
      latest.a1c ? `A1c ${latest.a1c}%` : '',
      latest.oxygen_saturation ? `SpO2 ${latest.oxygen_saturation}%` : '',
    ].filter(Boolean);
    if (vBits.length > 0) {
      sections.push(`Latest Vitals: ${vBits.join(', ')}`);
    }
  }

  if (snap.encounters.length > 0) {
    const encLines = snap.encounters.slice(0, 5).map((e) =>
      `- ${e.date || 'undated'}: ${e.reason}${e.diagnosis ? ` (assessment: ${e.diagnosis})` : ''}`,
    );
    sections.push(`Recent Visits:\n${encLines.join('\n')}`);
  }

  return sections.join('\n\n');
}

export function buildHealthCopilotMessages(
  mode: HealthCopilotMode,
  userPrompt: string,
  context: LiveHealthContext | null,
): NimiLocalAppTextMessage[] {
  const clinicalContext = formatClinicalContextBlock(context);
  const safetyGuard = [
    'STRICT PRIVACY & SAFETY BOUNDARY:',
    '- You are an informational personal health records organizer running strictly on the user\'s local PC.',
    '- NEVER diagnose medical conditions, prescribe medications, or advise changing doses.',
    '- Always clearly remind the user to confirm medical interpretations and decisions with a qualified clinician.',
    '- Ground all observations strictly in the provided MediKeep records or user-supplied text; clearly note missing data instead of inventing numbers.',
  ].join('\n');

  const modeInstructions =
    mode === 'labs'
      ? [
          'Task: Lab Result Plain-Language Explainer.',
          'Explain what each lab test measures in plain everyday language, highlight any values outside their printed reference ranges (if provided), and suggest 3–5 concrete clarifying questions to ask a doctor.',
        ].join('\n')
      : mode === 'medications'
        ? [
            'Task: Medication List Overview.',
            'Organize the patient\'s active and recent medications into a clear summary table/bullets (name, dose, schedule, stated indication), note any missing schedule/dose details worth filling in, and suggest practical questions for a pharmacist or prescribing clinician (such as timing with food or checking potential interactions).',
          ].join('\n')
        : [
            'Task: Doctor Visit Question Preparation.',
            'Build a concise, appointment-ready summary covering active conditions, allergies, current medications, recent notable labs/vitals, and 5 prioritized questions the patient can bring to their next clinic visit.',
          ].join('\n');

  const systemText = `${safetyGuard}\n\n${modeInstructions}\n\nLIVE MEDIKEEP SQLITE CONTEXT:\n${clinicalContext}`;

  const defaultUserPrompt =
    mode === 'labs'
      ? 'Explain my recent lab results in plain language and list questions I should ask my doctor.'
      : mode === 'medications'
        ? 'Summarize my current medication list clearly and list helpful questions to review with my doctor or pharmacist.'
        : 'Help me prepare a concise summary and question checklist for my upcoming doctor visit.';

  return [
    { role: 'system', text: systemText },
    { role: 'user', text: userPrompt.trim() || defaultUserPrompt },
  ];
}

export function formatDocumentOcrText(ocr: NimiDocumentOcr | undefined): string {
  if (!ocr || !Array.isArray(ocr.words) || ocr.words.length === 0) {
    return '';
  }

  const sorted = [...ocr.words].sort((a, b) => {
    if (a.blockIndex !== b.blockIndex) return a.blockIndex - b.blockIndex;
    if (a.lineIndex !== b.lineIndex) return a.lineIndex - b.lineIndex;
    return a.box.x1 - b.box.x1;
  });

  const lines: string[] = [];
  let currentKey = '';
  let currentTokens: string[] = [];

  for (const word of sorted) {
    const key = `${word.blockIndex}:${word.lineIndex}`;
    const token = word.text.trim();
    if (!token) continue;
    if (key !== currentKey) {
      if (currentTokens.length > 0) {
        lines.push(currentTokens.join(' '));
      }
      currentKey = key;
      currentTokens = [token];
    } else {
      currentTokens.push(token);
    }
  }
  if (currentTokens.length > 0) {
    lines.push(currentTokens.join(' '));
  }

  return lines.join('\n').trim();
}

export async function runHealthCopilotStream(options: {
  readonly mode: HealthCopilotMode;
  readonly prompt: string;
  readonly context: LiveHealthContext | null;
  readonly onDelta?: (accumulatedText: string) => void;
  readonly signal?: AbortSignal;
  readonly requireRuntime?: typeof requireNimiRuntime;
}): Promise<HealthCopilotStreamResult> {
  const requireRuntime = options.requireRuntime ?? requireNimiRuntime;
  const runtimeResult = await requireRuntime({
    feature: 'Private Health Assistant',
    action: 'ai',
    slotId: ASSISTANT_SLOT_ID,
  });

  if (isNimiConnectionRequiredResult(runtimeResult)) {
    return { status: 'connection-required', blocked: runtimeResult };
  }
  if (!runtimeResult.ok) {
    return { status: 'failed', message: 'Nimi Runtime is currently unavailable.', text: '' };
  }

  const { scope } = runtimeResult;
  if (options.signal?.aborted || scope.signal.aborted) {
    return { status: 'canceled', text: '' };
  }

  const messages = buildHealthCopilotMessages(options.mode, options.prompt, options.context);
  const stream = await scope.client.ai.text.streamTurn({
    selection: { slotId: ASSISTANT_SLOT_ID },
    messages,
    temperature: 0.25,
    maxTokens: 1400,
  });

  let accumulated = '';
  let canceled = false;

  const cancelStream = (): void => {
    if (canceled) return;
    canceled = true;
    void Promise.resolve(stream.cancel()).catch(() => undefined);
  };

  options.signal?.addEventListener('abort', cancelStream, { once: true });
  scope.signal.addEventListener('abort', cancelStream, { once: true });

  try {
    for await (const event of stream) {
      if (canceled || options.signal?.aborted || scope.signal.aborted) {
        cancelStream();
        return { status: 'canceled', text: accumulated };
      }
      if (event.type === 'delta') {
        accumulated += event.text;
        options.onDelta?.(accumulated);
      } else if (event.type === 'failed') {
        return {
          status: 'failed',
          message: event.actionHint || event.reasonCode || 'Local AI generation failed.',
          text: accumulated,
        };
      } else if (event.type === 'completed') {
        break;
      }
    }
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return { status: 'completed', text: accumulated };
  } catch (error) {
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : 'Local AI generation failed.',
      text: accumulated,
    };
  } finally {
    options.signal?.removeEventListener('abort', cancelStream);
    scope.signal.removeEventListener('abort', cancelStream);
  }
}

export async function runMedicalDocumentOcr(options: {
  readonly fileBytes: Uint8Array;
  readonly mimeType: DocumentImageMime;
  readonly signal?: AbortSignal;
  readonly requireRuntime?: typeof requireNimiRuntime;
}): Promise<DocumentOcrResult> {
  const requireRuntime = options.requireRuntime ?? requireNimiRuntime;
  const runtimeResult = await requireRuntime({
    feature: 'Lab & Prescription OCR Extractor',
    action: 'ai',
    slotId: OCR_SLOT_ID,
  });

  if (isNimiConnectionRequiredResult(runtimeResult)) {
    return { status: 'connection-required', blocked: runtimeResult };
  }
  if (!runtimeResult.ok) {
    return { status: 'failed', message: 'Nimi Runtime is currently unavailable.' };
  }

  const { scope } = runtimeResult;
  if (options.signal?.aborted || scope.signal.aborted) {
    return { status: 'canceled' };
  }

  let activeJobId: string | null = null;
  let canceled = false;

  const handleAbort = (): void => {
    canceled = true;
    if (activeJobId) {
      void scope.client.ai.scenarioJobs.cancel(activeJobId, 'user-canceled').catch(() => undefined);
    }
  };

  options.signal?.addEventListener('abort', handleAbort, { once: true });
  scope.signal.addEventListener('abort', handleAbort, { once: true });

  try {
    const uploaded = await scope.client.ai.artifacts.uploadStream({
      body: options.fileBytes,
      mimeType: options.mimeType,
      signal: options.signal,
    });

    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled' };
    }

    const submitted = await scope.client.ai.scenarioJobs.submit(
      {
        type: 'document-ocr',
        imageArtifactId: uploaded.artifactId,
        languages: ['en', 'zh'],
      },
      {
        selection: { slotId: OCR_SLOT_ID },
      },
    );
    activeJobId = submitted.job.jobId;

    const subscription = await scope.client.ai.scenarioJobs.subscribe(activeJobId);
    const cancelSubscription = (): void => {
      void Promise.resolve(subscription.cancel()).catch(() => undefined);
    };
    options.signal?.addEventListener('abort', cancelSubscription, { once: true });
    scope.signal.addEventListener('abort', cancelSubscription, { once: true });

    try {
      for await (const event of subscription) {
        if (canceled || options.signal?.aborted || scope.signal.aborted) {
          return { status: 'canceled' };
        }
        if (event.eventType === 'completed') {
          break;
        }
        if (event.eventType === 'failed' || event.eventType === 'canceled' || event.eventType === 'timeout') {
          return event.eventType === 'canceled'
            ? { status: 'canceled' }
            : { status: 'failed', message: `Local document OCR ${event.eventType}.` };
        }
      }
    } finally {
      options.signal?.removeEventListener('abort', cancelSubscription);
      scope.signal.removeEventListener('abort', cancelSubscription);
    }

    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled' };
    }

    const jobResult = await scope.client.ai.scenarioJobs.get(activeJobId);
    const extractedText = formatDocumentOcrText(jobResult.documentOcr);
    if (!extractedText) {
      return {
        status: 'failed',
        message: 'No readable text was detected in the selected lab report or prescription image.',
      };
    }

    return {
      status: 'completed',
      text: extractedText,
    };
  } catch (error) {
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled' };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : 'Local document OCR failed.',
    };
  } finally {
    options.signal?.removeEventListener('abort', handleAbort);
    scope.signal.removeEventListener('abort', handleAbort);
  }
}
