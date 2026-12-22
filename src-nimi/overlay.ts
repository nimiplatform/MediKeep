import type { NimiShellElement } from '@nimiplatform/app-shell';
import {
  fetchLiveHealthContext,
  runHealthCopilotStream,
  runMedicalDocumentOcr,
  type DocumentImageMime,
  type HealthCopilotMode,
  type LiveHealthContext,
} from './health-copilot.js';
import {
  attachCopilotPhiShellLifecycle,
  createCopilotPhiSessionController,
  installAuthFetchObserver,
  SIGNED_OUT_SUMMARY,
} from './phi-session.js';
import { initNimiShellForMediKeep } from './shell-bootstrap.js';

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function normalizeImageMime(rawType: string): DocumentImageMime | null {
  const lowered = rawType.trim().toLowerCase();
  if (
    lowered === 'image/png'
    || lowered === 'image/jpeg'
    || lowered === 'image/webp'
    || lowered === 'image/gif'
  ) {
    return lowered;
  }
  if (lowered === 'image/jpg') {
    return 'image/jpeg';
  }
  return null;
}

function mountHealthCopilotDrawer(shell: NimiShellElement | null): void {
  if (document.getElementById('medikeep-nimi-copilot-root')) {
    return;
  }

  const root = createEl('div');
  root.id = 'medikeep-nimi-copilot-root';

  // On-demand floating trigger — leaves MediKeep's native Mantine chrome untouched.
  const fab = createEl('button', 'mk-nimi-fab', 'Health Copilot');
  fab.type = 'button';
  fab.setAttribute('aria-label', 'Open Health Records Copilot');
  fab.title = 'Health Records Copilot (Alt+H)';

  const backdrop = createEl('div', 'mk-nimi-backdrop');
  backdrop.hidden = true;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'mk-nimi-dialog-title');

  const panel = createEl('div', 'mk-nimi-panel');

  const header = createEl('div', 'mk-nimi-header');
  const titleWrap = createEl('div');
  const title = createEl('h2', 'mk-nimi-title', 'Health Records Copilot');
  title.id = 'mk-nimi-dialog-title';
  const subtitle = createEl(
    'p',
    'mk-nimi-subtitle',
    'Strictly on-device lab explainer, medication overview, and doctor-visit prep.',
  );
  titleWrap.append(title, subtitle);

  const closeBtn = createEl('button', 'mk-nimi-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close Health Records Copilot');
  header.append(titleWrap, closeBtn);

  const body = createEl('div', 'mk-nimi-body');

  // Essential non-medical-advice & strictly local privacy notice — always visible without hover or color alone.
  const disclaimer = createEl(
    'div',
    'mk-nimi-disclaimer',
    'Informational only — not medical advice, diagnosis, or treatment. Runs strictly on local on-device Nimi AI models (never sent to cloud LLMs). Confirm all medical questions with a qualified clinician.',
  );
  disclaimer.setAttribute('role', 'note');

  const contextBar = createEl('div', 'mk-nimi-context-bar');
  const patientSelect = createEl('select', 'mk-nimi-select');
  patientSelect.setAttribute('aria-label', 'Select MediKeep patient profile');
  patientSelect.hidden = true;
  const refreshBtn = createEl('button', 'mk-nimi-btn mk-nimi-btn-small', 'Refresh SQLite Context');
  refreshBtn.type = 'button';
  contextBar.append(patientSelect, refreshBtn);

  const summaryBox = createEl('div', 'mk-nimi-summary', 'Checking MediKeep local vault session...');

  const tabsRow = createEl('div', 'mk-nimi-tabs');
  tabsRow.setAttribute('role', 'tablist');
  const tabDefs: ReadonlyArray<{ readonly id: HealthCopilotMode; readonly label: string }> = [
    { id: 'labs', label: 'Lab Explainer' },
    { id: 'medications', label: 'Medications' },
    { id: 'visit-prep', label: 'Doctor Visit Prep' },
  ];
  const tabButtons = new Map<HealthCopilotMode, HTMLButtonElement>();
  for (const def of tabDefs) {
    const btn = createEl('button', 'mk-nimi-tab', def.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', def.id === 'labs' ? 'true' : 'false');
    tabsRow.append(btn);
    tabButtons.set(def.id, btn);
  }

  const presetsRow = createEl('div', 'mk-nimi-presets');

  const promptInput = createEl('textarea', 'mk-nimi-input');
  promptInput.rows = 4;
  promptInput.setAttribute('aria-label', 'Health Records Copilot question or pasted report');

  const ocrFileInput = createEl('input');
  ocrFileInput.type = 'file';
  ocrFileInput.accept = 'image/png,image/jpeg,image/webp,image/gif';
  ocrFileInput.hidden = true;

  const actionsRow = createEl('div', 'mk-nimi-actions');
  const runBtn = createEl('button', 'mk-nimi-btn mk-nimi-btn-primary', 'Explain Lab Results');
  runBtn.type = 'button';
  const ocrBtn = createEl('button', 'mk-nimi-btn mk-nimi-btn-secondary', 'Scan Lab / Rx Image');
  ocrBtn.type = 'button';
  const copyBtn = createEl('button', 'mk-nimi-btn mk-nimi-btn-secondary', 'Copy Summary');
  copyBtn.type = 'button';
  copyBtn.hidden = true;
  const cancelBtn = createEl('button', 'mk-nimi-btn mk-nimi-btn-secondary', 'Stop');
  cancelBtn.type = 'button';
  cancelBtn.hidden = true;
  actionsRow.append(runBtn, ocrBtn, copyBtn, cancelBtn);

  const noticeBox = createEl('div', 'mk-nimi-notice');
  noticeBox.hidden = true;

  const outputBox = createEl('pre', 'mk-nimi-output');
  outputBox.hidden = true;

  body.append(
    disclaimer,
    contextBar,
    summaryBox,
    tabsRow,
    presetsRow,
    promptInput,
    ocrFileInput,
    actionsRow,
    noticeBox,
    outputBox,
  );
  panel.append(header, body);
  backdrop.append(panel);
  root.append(fab, backdrop);
  document.body.append(root);

  let mode: HealthCopilotMode = 'labs';
  let activeAbort: AbortController | null = null;
  let contextRequestSeq = 0;

  const setNotice = (message: string | null, isError = false) => {
    if (!message) {
      noticeBox.hidden = true;
      noticeBox.textContent = '';
      noticeBox.classList.remove('mk-nimi-notice-error');
      return;
    }
    noticeBox.hidden = false;
    noticeBox.textContent = message;
    noticeBox.classList.toggle('mk-nimi-notice-error', isError);
  };

  const renderContextSummary = (ctx: LiveHealthContext) => {
    patientSelect.replaceChildren();
    if (!ctx.authenticated) {
      patientSelect.hidden = true;
      summaryBox.textContent = SIGNED_OUT_SUMMARY;
      return;
    }

    if (ctx.patients.length > 0) {
      patientSelect.hidden = false;
      for (const p of ctx.patients) {
        const opt = createEl('option', undefined, p.display_name);
        opt.value = String(p.id);
        if (p.id === ctx.active_patient_id) {
          opt.selected = true;
        }
        patientSelect.append(opt);
      }
    } else {
      patientSelect.hidden = true;
    }

    if (!ctx.snapshot) {
      summaryBox.textContent = 'Signed in to MediKeep — create a patient profile to ground AI assistance in live SQLite records.';
      return;
    }

    const { patient, counts } = ctx.snapshot;
    summaryBox.textContent =
      `${patient.display_name} · ${counts.active_medications} active meds (${counts.medications} total) · ${counts.active_conditions} active conditions · ${counts.allergies} allergies · ${counts.lab_results} lab results · ${counts.vitals} vitals`;
  };

  const closeDrawer = () => {
    activeAbort?.abort();
    activeAbort = null;
    runBtn.disabled = false;
    ocrBtn.disabled = false;
    cancelBtn.hidden = true;
    backdrop.hidden = true;
  };

  const phiController = createCopilotPhiSessionController({
    abortActive: () => {
      activeAbort?.abort();
      activeAbort = null;
      runBtn.disabled = false;
      ocrBtn.disabled = false;
      cancelBtn.hidden = true;
    },
    clearOutput: () => {
      outputBox.textContent = '';
      outputBox.hidden = true;
      copyBtn.hidden = true;
    },
    clearPrompt: () => {
      promptInput.value = '';
      ocrFileInput.value = '';
    },
    clearPatients: () => {
      patientSelect.replaceChildren();
      patientSelect.hidden = true;
    },
    setSummary: (text: string) => {
      summaryBox.textContent = text;
    },
    setNotice,
    closeDrawer,
    renderContext: renderContextSummary,
  });

  attachCopilotPhiShellLifecycle(shell, phiController);

  installAuthFetchObserver(window, (kind) => {
    phiController.handleMediKeepAuthTransition(kind);
  });

  window.addEventListener('storage', (event) => {
    if (event.key === null || (event.key === 'medapp_sessionTimeoutMinutes' && !event.newValue)) {
      phiController.handleMediKeepAuthTransition('logout');
    }
  });
  window.addEventListener('medikeep:auth-changed', () => {
    phiController.handleMediKeepAuthTransition('account-switch');
  });

  const renderPresets = () => {
    presetsRow.replaceChildren();
    const list =
      mode === 'labs'
        ? [
            { label: 'Explain recent labs', prompt: 'Explain my recorded lab results in plain language and note any values outside reference ranges.' },
            { label: 'Questions for doctor', prompt: 'Based on my recent labs, what 5 clarifying questions should I ask my doctor?' },
            { label: 'Interpret pasted panel', prompt: 'Explain the lab values I pasted or scanned above in plain everyday language.' },
          ]
        : mode === 'medications'
          ? [
              { label: 'Active medication list', prompt: 'Create a clear overview of my active medications, dosages, frequencies, and stated indications.' },
              { label: 'Pharmacist review', prompt: 'List practical questions to review with my pharmacist about my recorded medications and timing.' },
              { label: 'Check missing details', prompt: 'Highlight any medications missing dosage, schedule, or indication details in my vault.' },
            ]
          : [
              { label: 'Upcoming visit brief', prompt: 'Prepare a concise doctor-visit summary covering my active conditions, allergies, medications, and recent labs.' },
              { label: 'Top 5 questions', prompt: 'Draft 5 prioritized questions for my next clinic appointment based on my health records.' },
              { label: 'Follow-up checklist', prompt: 'Organize a follow-up checklist from my recent visits, labs, and vitals.' },
            ];

    for (const item of list) {
      const chip = createEl('button', 'mk-nimi-chip', item.label);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        promptInput.value = item.prompt;
        promptInput.focus();
      });
      presetsRow.append(chip);
    }
  };

  const applyMode = (nextMode: HealthCopilotMode) => {
    mode = nextMode;
    for (const [id, btn] of tabButtons.entries()) {
      const active = id === mode;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.classList.toggle('mk-nimi-tab-active', active);
    }
    runBtn.textContent =
      mode === 'labs'
        ? 'Explain Lab Results'
        : mode === 'medications'
          ? 'Summarize Medications'
          : 'Build Visit Prep';
    promptInput.placeholder =
      mode === 'labs'
        ? 'Ask about recorded lab results, paste lab values, or scan a local lab report image...'
        : mode === 'medications'
          ? 'Ask for an organized medication overview, schedule summary, or pharmacist questions...'
          : 'Mention the reason for your upcoming appointment to tailor your doctor-visit brief...';
    renderPresets();
  };

  for (const [id, btn] of tabButtons.entries()) {
    btn.addEventListener('click', () => applyMode(id));
  }

  const loadContext = async (patientId?: number | null): Promise<boolean> => {
    const requestEpoch = phiController.getAccountEpoch();
    const seq = ++contextRequestSeq;
    summaryBox.textContent = 'Reading live MediKeep SQLite context...';
    try {
      const ctx = await fetchLiveHealthContext(patientId);
      if (seq !== contextRequestSeq || !phiController.isCurrentEpoch(requestEpoch)) {
        return false;
      }
      return phiController.applyLoadedContext(ctx, requestEpoch);
    } catch (error) {
      if (seq !== contextRequestSeq || !phiController.isCurrentEpoch(requestEpoch)) {
        return false;
      }
      phiController.handleContextError(error, requestEpoch);
      return false;
    }
  };

  patientSelect.addEventListener('change', () => {
    const parsed = Number.parseInt(patientSelect.value, 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      phiController.setSelectedPatientId(parsed);
      void loadContext(parsed);
    }
  });

  refreshBtn.addEventListener('click', () => {
    void loadContext(phiController.getSelectedPatientId());
  });

  ocrBtn.addEventListener('click', () => {
    ocrFileInput.value = '';
    ocrFileInput.click();
  });

  ocrFileInput.addEventListener('change', async () => {
    const file = ocrFileInput.files?.[0];
    if (!file) return;
    const mimeType = normalizeImageMime(file.type);
    if (!mimeType) {
      setNotice('Select a PNG, JPEG, WebP, or GIF image of a lab report or prescription.', true);
      return;
    }
    const ocrEpoch = phiController.getAccountEpoch();
    activeAbort?.abort();
    setNotice('Extracting text strictly on-device via optional Nimi OCR slot...');
    ocrBtn.disabled = true;
    const ocrAbort = new AbortController();
    activeAbort = ocrAbort;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (ocrAbort.signal.aborted || !phiController.isCurrentEpoch(ocrEpoch)) {
        return;
      }
      const result = await runMedicalDocumentOcr({
        fileBytes: bytes,
        mimeType,
        signal: ocrAbort.signal,
      });
      if (ocrAbort.signal.aborted || !phiController.isCurrentEpoch(ocrEpoch)) {
        return;
      }
      if (result.status === 'completed') {
        const prefix = promptInput.value.trim() ? `${promptInput.value.trim()}\n\n` : '';
        promptInput.value = `${prefix}Extracted document text (review for accuracy):\n${result.text}`;
        setNotice('Document text extracted locally. Review for accuracy, then run the Health Copilot.');
      } else if (result.status === 'connection-required') {
        setNotice('Configure a local document OCR model for the optional "ocr" slot in Nimi Center.');
      } else if (result.status === 'canceled') {
        setNotice('Document OCR canceled.');
      } else {
        setNotice(result.message, true);
      }
    } catch (error) {
      if (!ocrAbort.signal.aborted && phiController.isCurrentEpoch(ocrEpoch)) {
        setNotice(error instanceof Error ? error.message : 'Local document OCR failed.', true);
      }
    } finally {
      if (activeAbort === ocrAbort) {
        activeAbort = null;
        ocrBtn.disabled = false;
      }
    }
  });

  copyBtn.addEventListener('click', async () => {
    const text = outputBox.textContent?.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Copied response to clipboard.');
    } catch {
      setNotice('Select and copy the text directly from the output box.', true);
    }
  });

  runBtn.addEventListener('click', async () => {
    if (activeAbort) return;
    const runEpoch = phiController.getAccountEpoch();
    setNotice(null);

    // Always re-verify live MediKeep session context before sending any clinical prompt
    // so logged-out or switched accounts can never ground AI output on stale PHI.
    await loadContext(phiController.getSelectedPatientId());
    if (!phiController.isCurrentEpoch(runEpoch) || backdrop.hidden) {
      return;
    }

    const controller = new AbortController();
    activeAbort = controller;
    runBtn.disabled = true;
    cancelBtn.hidden = false;
    copyBtn.hidden = true;
    outputBox.hidden = false;
    outputBox.textContent = 'Running strictly on-device Private Health Assistant via Nimi Runtime...';

    try {
      const result = await runHealthCopilotStream({
        mode,
        prompt: promptInput.value,
        context: phiController.getLatestContext(),
        signal: controller.signal,
        onDelta: (text) => {
          if (!controller.signal.aborted && phiController.isCurrentEpoch(runEpoch)) {
            outputBox.textContent = text;
          }
        },
      });

      if (controller.signal.aborted || !phiController.isCurrentEpoch(runEpoch)) {
        return;
      }

      if (result.status === 'completed') {
        outputBox.textContent = result.text;
        copyBtn.hidden = !result.text.trim();
      } else if (result.status === 'connection-required') {
        outputBox.hidden = true;
        setNotice(
          'Configure a local text model for Private Health Assistant in Nimi Center (cloud-only models are blocked to protect your health records).',
        );
      } else if (result.status === 'canceled') {
        setNotice('Generation canceled.');
      } else {
        setNotice(result.message, true);
      }
    } catch (error) {
      if (!controller.signal.aborted && phiController.isCurrentEpoch(runEpoch)) {
        setNotice(error instanceof Error ? error.message : 'Local AI request failed.', true);
      }
    } finally {
      if (activeAbort === controller) {
        activeAbort = null;
        runBtn.disabled = false;
        cancelBtn.hidden = true;
      }
    }
  });

  cancelBtn.addEventListener('click', () => {
    activeAbort?.abort();
  });

  const openDrawer = () => {
    backdrop.hidden = false;
    setNotice(null);
    applyMode(mode);
    void loadContext(phiController.getSelectedPatientId());
    promptInput.focus();
  };

  fab.addEventListener('click', openDrawer);
  closeBtn.addEventListener('click', closeDrawer);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      closeDrawer();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.altKey && (event.key === 'h' || event.key === 'H')) {
      event.preventDefault();
      if (backdrop.hidden) openDrawer();
      else closeDrawer();
    } else if (event.key === 'Escape' && !backdrop.hidden) {
      closeDrawer();
    }
  });

  applyMode('labs');
}

function boot(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || window.self !== window.top) {
    return;
  }
  const shell = initNimiShellForMediKeep();
  mountHealthCopilotDrawer(shell);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
}
