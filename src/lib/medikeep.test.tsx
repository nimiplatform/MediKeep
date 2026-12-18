import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  NimiRequireRuntimeResult,
  NimiShellElement,
} from '@nimiplatform/app-shell';

const mocks = vi.hoisted(() => ({
  requireNimiRuntime: vi.fn<(...args: unknown[]) => Promise<NimiRequireRuntimeResult>>(),
  getNimiShell: vi.fn<() => NimiShellElement | null>(),
  waitForNimiShell: vi.fn<() => Promise<NimiShellElement>>(),
  isNimiSlotReady: vi.fn(() => true),
}));

vi.mock('@nimiplatform/app-shell', () => ({
  NIMI_CONNECTION_REQUIRED_REASON_CODE: 'NIMI_CONNECTION_REQUIRED',
  isNimiConnectionRequiredResult: (value: unknown) =>
    Boolean(
      value &&
        typeof value === 'object' &&
        (value as { ok?: unknown }).ok === false &&
        (value as { reasonCode?: unknown }).reasonCode === 'NIMI_CONNECTION_REQUIRED',
    ),
  isNimiSlotReady: mocks.isNimiSlotReady,
  requireNimiRuntime: mocks.requireNimiRuntime,
  getNimiShell: mocks.getNimiShell,
  waitForNimiShell: mocks.waitForNimiShell,
}));

import { App } from '@/App';
import {
  buildLabTrends,
  classifyLabValue,
  evaluateImmunizationReminders,
  getFlaggedLabTrends,
} from '@/lib/lab-classifier';
import {
  attachPassiveNimiLifecycle,
  isLocalAssistantSlotReady,
  SLOT_ASSISTANT,
  streamHealthAssistantTurn,
} from '@/lib/nimi-adapter';
import { buildAssistantMessages, formatMemberHealthContext } from '@/lib/nimi-prompts';
import { createStarterVault } from '@/lib/seed-data';
import {
  addAllergy,
  addFamilyMember,
  addImmunization,
  addLabResult,
  addMedication,
  exportVaultJson,
  importVaultJson,
  loadVaultFromStorage,
  saveAssistantBriefToVisitNotes,
  saveVaultToStorage,
  STORAGE_KEY,
  toggleMedicationStatus,
} from '@/lib/store';

function createMockShellElement(): NimiShellElement {
  return document.createElement('nimi-shell') as unknown as NimiShellElement;
}

describe('MediKeep clinical reference-range classification & trend analytics', () => {
  it('classifies normal, borderline, high, low, and critical lab values accurately', () => {
    // Upper-bound-only lipid marker with borderline band (LDL < 100, borderline 101-129)
    expect(classifyLabValue(92, 0, 100, 129, 'mg/dL').status).toBe('normal');
    expect(classifyLabValue(118, 0, 100, 129, 'mg/dL').status).toBe('borderline');
    expect(classifyLabValue(142, 0, 100, 129, 'mg/dL').status).toBe('high');
    expect(classifyLabValue(230, 0, 100, 129, 'mg/dL').status).toBe('critical');

    // HbA1c two-sided range with prediabetes borderline zone (4.0-5.6%, borderline 5.7-6.4%)
    expect(classifyLabValue(5.4, 4.0, 5.6, 6.4, '%').status).toBe('normal');
    expect(classifyLabValue(5.7, 4.0, 5.6, 6.4, '%').status).toBe('borderline');
    expect(classifyLabValue(6.9, 4.0, 5.6, 6.4, '%').status).toBe('high');

    // Two-sided range low & critical low (Vitamin D 30-100 ng/mL)
    expect(classifyLabValue(36, 30, 100, null, 'ng/mL').status).toBe('normal');
    expect(classifyLabValue(22, 30, 100, null, 'ng/mL').status).toBe('low');
    expect(classifyLabValue(11, 30, 100, null, 'ng/mL').status).toBe('critical');
  });

  it('computes chronological lab trends and flags out-of-range markers first', () => {
    const vault = createStarterVault();
    const alex = vault.members[0];
    const trends = buildLabTrends(alex.labs);
    const flagged = getFlaggedLabTrends(alex.labs);

    expect(trends.length).toBe(6);
    expect(flagged.map((f) => f.abbreviation)).toEqual(
      expect.arrayContaining(['LDL-C', 'HbA1c']),
    );

    const ldl = trends.find((t) => t.abbreviation === 'LDL-C')!;
    expect(ldl.points.map((p) => p.value)).toEqual([142, 134, 126, 118]);
    expect(ldl.delta).toBe(-8);
    expect(ldl.direction).toBe('down');
    expect(ldl.latestClassification.status).toBe('borderline');

    const vitD = trends.find((t) => t.abbreviation === 'Vit D')!;
    expect(vitD.latest.value).toBe(36);
    expect(vitD.latestClassification.status).toBe('normal');
  });

  it('classifies immunization booster reminders into overdue, due-soon, upcoming, and complete', () => {
    const vault = createStarterVault();
    const reminders = evaluateImmunizationReminders(
      vault.members[0].immunizations,
      '2026-12-18',
    );
    const byShort = Object.fromEntries(
      reminders.map((r) => [r.immunization.shortName, r.status]),
    );
    expect(byShort['Flu']).toBe('overdue');
    expect(byShort['COVID-19']).toBe('due-soon');
    expect(byShort['Tdap']).toBe('upcoming');
    expect(byShort['HepB']).toBe('complete');
  });
});

describe('MediKeep local store CRUD & portable JSON export/import', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('supports family member, lab, medication, allergy, immunization, and visit note CRUD', () => {
    let vault = createStarterVault();
    const alexId = vault.members[0].id;

    vault = addLabResult(vault, alexId, {
      testName: 'Fasting Glucose',
      abbreviation: 'GLU',
      category: 'chemistry',
      value: 94,
      unit: 'mg/dL',
      refLow: 70,
      refHigh: 99,
      date: '2026-12-10',
    });
    expect(
      vault.members[0].labs.some((l) => l.testName === 'Fasting Glucose' && l.value === 94),
    ).toBe(true);

    vault = addMedication(vault, alexId, {
      name: 'Omega-3 EPA/DHA',
      dosage: '1000 mg',
      frequency: 'Once daily',
      type: 'supplement',
      status: 'active',
      startDate: '2026-12-01',
    });
    const newMed = vault.members[0].medications[0];
    expect(newMed.name).toBe('Omega-3 EPA/DHA');

    vault = toggleMedicationStatus(vault, alexId, newMed.id);
    expect(vault.members[0].medications[0].status).toBe('stopped');

    vault = addAllergy(vault, alexId, {
      allergen: 'Dust Mites',
      category: 'environmental',
      severity: 'mild',
      reaction: 'Morning nasal congestion',
      status: 'active',
    });
    expect(vault.members[0].allergies[0].allergen).toBe('Dust Mites');

    vault = addImmunization(vault, alexId, {
      vaccineName: 'Shingles (Recombinant Zoster)',
      shortName: 'Shingrix',
      category: 'Viral',
      dateAdministered: '2026-11-15',
    });
    expect(vault.members[0].immunizations[0].shortName).toBe('Shingrix');

    const visitId = vault.members[0].visits[0].id;
    const saved = saveAssistantBriefToVisitNotes(
      vault,
      alexId,
      '1. Ask about repeat LDL target.\n2. Confirm flu shot timing.',
      'Doctor Visit Prep Brief',
      visitId,
    );
    vault = saved.vault;
    expect(vault.members[0].visits[0].notes).toContain('Ask about repeat LDL target.');

    vault = addFamilyMember(vault, {
      fullName: 'Leo Chen',
      relationship: 'Child',
      dateOfBirth: '2020-07-02',
      bloodType: 'O+',
      primaryCarePhysician: 'Dr. Hannah Kim, MD',
      conditions: [],
      emergencyContact: { name: 'Alex Chen', relationship: 'Parent', phone: '(415) 555-0142' },
    });
    expect(vault.members).toHaveLength(3);
    expect(vault.activeMemberId).toBe(vault.members[2].id);
  });

  it('round-trips vault JSON cleanly and fails closed on invalid JSON imports', () => {
    const original = createStarterVault();
    saveVaultToStorage(original);
    expect(window.localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    expect(loadVaultFromStorage().members).toHaveLength(2);

    const exported = exportVaultJson(original);
    const imported = importVaultJson(exported);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.vault.members).toHaveLength(2);
      expect(imported.vault.members[0].fullName).toBe('Alex Chen');
      expect(imported.vault.members[1].fullName).toBe('Maya Chen');
    }

    const badJson = importVaultJson('{not-json');
    expect(badJson.ok).toBe(false);

    const emptyMembers = importVaultJson(JSON.stringify({ schemaVersion: 1, members: [] }));
    expect(emptyMembers.ok).toBe(false);
  });
});

describe('MediKeep local_only Nimi AI adapter, prompts, and cancellation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('grounds prompts in member health records with explicit non-diagnostic disclaimer instructions', () => {
    const alex = createStarterVault().members[0];
    const context = formatMemberHealthContext(alex);
    expect(context).toContain('Alex Chen');
    expect(context).toContain('LDL Cholesterol');
    expect(context).toContain('Atorvastatin 10 mg');
    expect(context).toContain('Sulfamethoxazole');

    const messages = buildAssistantMessages('visit', alex, 'Focus on statin tolerance');
    expect(messages[0].role).toBe('system');
    expect(messages[0].text).toContain('local_only: true');
    expect(messages[0].text).toContain('NOT a doctor');
    expect(messages[1].text).toContain('Focus on statin tolerance');
  });

  it('recognizes local-configured slot posture accurately', () => {
    mocks.isNimiSlotReady.mockReturnValueOnce(false);
    expect(
      isLocalAssistantSlotReady({
        slotId: SLOT_ASSISTANT,
        posture: 'local-configured',
        ready: false,
      } as never),
    ).toBe(true);

    mocks.isNimiSlotReady.mockReturnValueOnce(false);
    expect(
      isLocalAssistantSlotReady({
        slotId: SLOT_ASSISTANT,
        posture: 'not-configured',
        ready: false,
      } as never),
    ).toBe(false);
  });

  it('returns connection-required quietly without throwing when disconnected', async () => {
    mocks.requireNimiRuntime.mockResolvedValue({
      ok: false,
      reason: 'disconnected',
      reasonCode: 'NIMI_CONNECTION_REQUIRED',
      prompted: true,
      slotId: SLOT_ASSISTANT,
    });

    const onDelta = vi.fn();
    const res = await streamHealthAssistantTurn({
      feature: 'Doctor Visit Prep',
      messages: [{ role: 'user', text: 'Prepare visit brief' }],
      onDelta,
    });

    expect(res).toEqual({ status: 'connection-required' });
    expect(onDelta).not.toHaveBeenCalled();
  });

  it('streams local AI deltas and calls stream.cancel() when scope.signal aborts', async () => {
    const scopeAbort = new AbortController();
    const cancelFn = vi.fn().mockResolvedValue(undefined);
    let releaseNext!: () => void;
    const waitNext = new Promise<void>((resolve) => {
      releaseNext = resolve;
    });

    const fakeStream = {
      cancel: cancelFn,
      async *[Symbol.asyncIterator]() {
        yield {
          type: 'delta',
          sequence: '1',
          traceId: 't1',
          itemIndex: 0,
          text: 'Informational summary: ',
        };
        await waitNext;
        yield {
          type: 'delta',
          sequence: '2',
          traceId: 't1',
          itemIndex: 0,
          text: 'LDL improved to 118 mg/dL.',
        };
        yield { type: 'completed', sequence: '3', traceId: 't1', finishReason: 'stop' };
      },
    };

    const streamTurnMock = vi.fn().mockResolvedValue(fakeStream);
    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: scopeAbort.signal,
        features: {} as never,
        client: {
          ai: { text: { streamTurn: streamTurnMock } },
        } as never,
      },
    });

    const received: string[] = [];
    const result = await streamHealthAssistantTurn({
      feature: 'Lab Result Explainer',
      messages: [{ role: 'user', text: 'Explain labs' }],
      onDelta: (chunk) => {
        received.push(chunk);
        scopeAbort.abort();
        releaseNext();
      },
    });

    expect(result.status).toBe('canceled');
    expect(received).toEqual(['Informational summary: ']);
    expect(cancelFn).toHaveBeenCalledTimes(1);
    expect(streamTurnMock).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { slotId: SLOT_ASSISTANT },
      }),
    );
  });
});

describe('MediKeep App UI: passive startup, AI visit prep apply, and transient disconnect preservation', () => {
  let shellEl: NimiShellElement;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    shellEl = createMockShellElement();
    document.body.appendChild(shellEl);
    mocks.getNimiShell.mockReturnValue(shellEl);
    mocks.waitForNimiShell.mockResolvedValue(shellEl);
  });

  afterEach(() => {
    shellEl.remove();
  });

  it('boots passively in guest-preview with zero requireNimiRuntime calls and zero model-pill chrome until drawer opens', () => {
    const { container } = render(<App />);

    // Immediately renders Alex Chen with zero login wall
    expect(screen.getByTestId('active-member-name')).toHaveTextContent('Alex Chen');
    expect(mocks.requireNimiRuntime).not.toHaveBeenCalled();

    // No <nimi-model-pill> outside the drawer
    expect(container.querySelector('nimi-model-pill')).toBeNull();

    // Switch family profile to Maya Chen and verify Emergency Card
    fireEvent.click(screen.getByTestId('member-switch-member_maya_chen'));
    expect(screen.getByTestId('active-member-name')).toHaveTextContent('Maya Chen');

    fireEvent.click(screen.getByTestId('tab-emergency'));
    expect(screen.getByTestId('emergency-medical-card')).toHaveTextContent('Shellfish');
    expect(screen.getByTestId('emergency-medical-card')).toHaveTextContent('Levothyroxine');
  });

  it('streams local Private Health Assistant brief, preserves draft on transient disconnect, and saves to Visit Notes', async () => {
    const visitBrief = [
      'Informational only — not medical advice.',
      '• Discuss LDL trend (142 -> 118 mg/dL) and borderline HbA1c (5.7%).',
      '• Confirm Atorvastatin 10 mg tolerance and seasonal Flu booster.',
    ].join('\n');

    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: new AbortController().signal,
        features: {} as never,
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockResolvedValue({
                cancel: vi.fn().mockResolvedValue(undefined),
                async *[Symbol.asyncIterator]() {
                  yield {
                    type: 'delta',
                    sequence: '1',
                    traceId: 't1',
                    itemIndex: 0,
                    text: visitBrief,
                  };
                  yield {
                    type: 'completed',
                    sequence: '2',
                    traceId: 't1',
                    finishReason: 'stop',
                  };
                },
              }),
            },
          },
        } as never,
      },
    });

    const { container } = render(<App />);

    // Log a new local lab reading first so we confirm local records survive disconnect
    fireEvent.click(screen.getByTestId('tab-labs'));
    fireEvent.click(screen.getByTestId('add-lab-btn'));
    fireEvent.change(screen.getByTestId('lab-value-input'), {
      target: { value: '98' },
    });
    fireEvent.click(screen.getByTestId('lab-save-btn'));
    expect(screen.getAllByText(/98 mg\/dL/).length).toBeGreaterThan(0);

    // Open Private Health Assistant drawer -> <nimi-model-pill slot-id="assistant"> mounts inside drawer ONLY
    fireEvent.click(screen.getByTestId('nimi-medikeep-ai-btn'));
    expect(screen.getByTestId('nimi-medikeep-ai-drawer')).toBeInTheDocument();
    const pill = container.querySelector('nimi-model-pill');
    expect(pill).not.toBeNull();
    expect(pill?.getAttribute('slot-id')).toBe(SLOT_ASSISTANT);

    // Run Doctor Visit Prep
    fireEvent.click(screen.getByTestId('nimi-medikeep-mode-visit'));
    fireEvent.change(screen.getByTestId('nimi-medikeep-prompt'), {
      target: { value: 'Include fasting lipid recheck question' },
    });
    fireEvent.click(screen.getByTestId('nimi-medikeep-run-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('nimi-medikeep-output')).toHaveTextContent(
        'Discuss LDL trend (142 -> 118 mg/dL)',
      );
    });

    // Simulate transient disconnect (nimi:scope-change with scope: null, retained: true)
    const onAbort = vi.fn();
    const detach = attachPassiveNimiLifecycle({ onAbortInFlightWork: onAbort });
    shellEl.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: null,
          viewKey: 'v1',
          retained: true,
          reason: 'transient-disconnect',
        },
      }),
    );

    // Must abort active stream signal ONLY — must NOT clear AI draft OR local medical records!
    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('nimi-medikeep-output')).toHaveTextContent(
      'Discuss LDL trend (142 -> 118 mg/dL)',
    );
    expect(screen.getAllByText(/98 mg\/dL/).length).toBeGreaterThan(0);
    detach();

    // Save generated brief to Visit Notes with one click
    fireEvent.click(screen.getByTestId('nimi-medikeep-apply-btn'));

    // Open Visits tab and verify brief is persisted into Visit Notes & localStorage
    fireEvent.click(screen.getByText('Open Visits'));
    await waitFor(() => {
      const notes = screen.getAllByTestId('visit-notes-body');
      expect(notes[0]).toHaveTextContent('Discuss LDL trend (142 -> 118 mg/dL)');
    });
    const persisted = loadVaultFromStorage();
    expect(persisted.members[0].visits[0].notes).toContain(
      'Discuss LDL trend (142 -> 118 mg/dL)',
    );
  });
});
