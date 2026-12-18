import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Info,
  Loader2,
  Lock,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { SLOT_ASSISTANT, streamHealthAssistantTurn } from '@/lib/nimi-adapter';
import {
  ASSISTANT_MODE_META,
  buildAssistantMessages,
  formatMemberHealthContext,
  type AssistantMode,
} from '@/lib/nimi-prompts';
import type { FamilyMember } from '@/lib/types';

interface PrivateHealthAssistantDrawerProps {
  member: FamilyMember;
  initialMode: AssistantMode;
  abortGenerationToken: number;
  onClose: () => void;
  onSaveToVisitNotes: (
    briefText: string,
    title: string,
    targetVisitId: string | 'new',
  ) => void;
  onOpenVisitsTab: () => void;
}

export function PrivateHealthAssistantDrawer({
  member,
  initialMode,
  abortGenerationToken,
  onClose,
  onSaveToVisitNotes,
  onOpenVisitsTab,
}: PrivateHealthAssistantDrawerProps) {
  const [mode, setMode] = useState<AssistantMode>(initialMode);
  const [prompt, setPrompt] = useState('');
  const [output, setOutput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showContextPreview, setShowContextPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const upcomingVisit = useMemo(
    () =>
      member.visits
        .filter((v) => v.status === 'upcoming')
        .sort((a, b) => a.date.localeCompare(b.date))[0] ?? null,
    [member.visits],
  );

  const [targetVisitId, setTargetVisitId] = useState<string | 'new'>(
    upcomingVisit?.id ?? 'new',
  );

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  // Keep targetVisitId valid when switching active member
  useEffect(() => {
    const stillExists = member.visits.some((v) => v.id === targetVisitId);
    if (!stillExists) {
      setTargetVisitId(upcomingVisit?.id ?? 'new');
    }
  }, [member.id, member.visits, targetVisitId, upcomingVisit]);

  // On transient disconnect (abortGenerationToken increments): ONLY abort any active AI stream.
  // NEVER wipe the user's prompt, existing output draft, or medical records!
  useEffect(() => {
    if (abortGenerationToken > 0 && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setIsStreaming(false);
    }
  }, [abortGenerationToken]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const contextPreview = useMemo(
    () => formatMemberHealthContext(member),
    [member],
  );

  const meta = ASSISTANT_MODE_META[mode];

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  };

  const handleRun = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMessage(null);
    setSavedNotice(false);
    setOutput('');
    setIsStreaming(true);

    const messages = buildAssistantMessages(mode, member, prompt);

    try {
      const result = await streamHealthAssistantTurn({
        feature: meta.feature,
        messages,
        signal: controller.signal,
        onDelta: (_chunk, fullText) => {
          setOutput(fullText);
        },
      });

      if (result.status === 'connection-required') {
        // Nimi Center handles connection / local model setup quietly; show no redundant toast.
        return;
      }
      if (result.status === 'failed') {
        setErrorMessage(result.message);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setIsStreaming(false);
    }
  };

  const handleSaveNotes = () => {
    if (!output.trim()) return;
    onSaveToVisitNotes(output.trim(), meta.defaultNoteTitle, targetVisitId);
    setSavedNotice(true);
  };

  const handleCopy = async () => {
    if (!output.trim()) return;
    try {
      await navigator.clipboard.writeText(output.trim());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Private Health Assistant"
      data-testid="nimi-medikeep-ai-drawer"
    >
      <div className="flex h-full w-full max-w-xl flex-col border-l border-[var(--mk-border)] bg-[var(--mk-surface)] shadow-2xl">
        {/* Drawer Header — `<nimi-model-pill slot-id="assistant">` lives ONLY here when open */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--mk-border)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[var(--mk-primary)]" />
            <div>
              <h2 className="text-base font-bold leading-tight">
                Private Health Assistant
              </h2>
              <div className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-[var(--mk-accent)]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>On-device local model only · {member.fullName}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <nimi-model-pill slot-id={SLOT_ASSISTANT} />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Private Health Assistant"
              className="rounded-lg p-1.5 text-[var(--mk-text-muted)] hover:bg-[var(--mk-surface-subtle)]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Mode selector */}
        <div className="flex flex-wrap gap-1.5 border-b border-[var(--mk-border)] bg-[var(--mk-bg)] px-5 py-2.5">
          {(['labs', 'visit', 'checklist'] as const).map((key) => {
            const active = mode === key;
            return (
              <button
                key={key}
                type="button"
                data-testid={`nimi-medikeep-mode-${key}`}
                onClick={() => {
                  setMode(key);
                  setErrorMessage(null);
                  setSavedNotice(false);
                }}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-[var(--mk-primary)] text-white'
                    : 'text-[var(--mk-text-muted)] hover:bg-[var(--mk-surface)] hover:text-[var(--mk-text)]'
                }`}
              >
                {ASSISTANT_MODE_META[key].title}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Permanent, calm medical disclaimer + local_only guarantee */}
          <div className="flex gap-2.5 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] p-3.5 text-xs leading-relaxed text-[var(--mk-text)]">
            <Info
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--mk-primary)]"
              aria-hidden="true"
            />
            <div>
              <strong>Informational only — not medical advice or a diagnosis.</strong>{' '}
              MediKeep enforces <code className="font-mono">local_only</code> routing
              so your lab values, medications, and allergies are processed strictly by a
              local model on your own machine and never sent to cloud AI services.
            </div>
          </div>

          {/* Transparent local record preview */}
          <div className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)]">
            <button
              type="button"
              onClick={() => setShowContextPreview((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-[var(--mk-text-muted)] hover:text-[var(--mk-text)]"
            >
              <span>Inspect local health context for {member.fullName}</span>
              {showContextPreview ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>
            {showContextPreview && (
              <pre className="max-h-44 overflow-y-auto border-t border-[var(--mk-border)] px-3.5 py-2.5 font-mono text-[11px] leading-relaxed text-[var(--mk-text-muted)]">
                {contextPreview}
              </pre>
            )}
          </div>

          {/* Optional user question / focus */}
          <div>
            <label
              htmlFor="nimi-medikeep-prompt"
              className="mb-1.5 block text-xs font-semibold text-[var(--mk-text-muted)]"
            >
              Optional focus or question for {meta.title}
            </label>
            <textarea
              id="nimi-medikeep-prompt"
              data-testid="nimi-medikeep-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={meta.placeholder}
              className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] p-3 text-sm outline-none focus:border-[var(--mk-primary)]"
            />
          </div>

          {/* Action buttons (static copy — NEVER altered by Nimi connection state) */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="nimi-medikeep-run-btn"
              disabled={isStreaming}
              onClick={handleRun}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--mk-primary)] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[var(--mk-primary-hover)] disabled:opacity-50"
            >
              {isStreaming ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              <span>{meta.actionLabel}</span>
            </button>

            <button
              type="button"
              data-testid="nimi-medikeep-cancel-btn"
              disabled={!isStreaming}
              onClick={handleStop}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--mk-border)] px-3.5 py-2 text-sm font-medium text-[var(--mk-text)] transition hover:bg-[var(--mk-surface-subtle)] disabled:opacity-40"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Stop</span>
            </button>
          </div>

          {errorMessage && (
            <div className="rounded-xl border border-[var(--mk-danger)]/40 bg-[var(--mk-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--mk-danger)]">
              {errorMessage}
            </div>
          )}

          {/* Streaming output & Save to Visit Notes */}
          {(output || isStreaming) && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--mk-text-muted)]">
                  On-Device Assistant Draft
                </span>
                {output.trim() && (
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--mk-border)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--mk-surface-subtle)]"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-[var(--mk-accent)]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                )}
              </div>

              <pre
                data-testid="nimi-medikeep-output"
                className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] p-3.5 font-sans text-sm leading-relaxed"
              >
                {output || (isStreaming ? 'Analyzing local records on device...' : '')}
              </pre>

              {output.trim() && !isStreaming && (
                <div className="space-y-2.5 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface-subtle)] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="nimi-medikeep-visit-target"
                      className="text-xs font-semibold text-[var(--mk-text)]"
                    >
                      Save brief to Visit Notes
                    </label>
                    <select
                      id="nimi-medikeep-visit-target"
                      value={targetVisitId}
                      onChange={(e) => {
                        setTargetVisitId(e.target.value);
                        setSavedNotice(false);
                      }}
                      className="max-w-xs rounded-lg border border-[var(--mk-border)] bg-[var(--mk-surface)] px-2.5 py-1 text-xs"
                    >
                      {member.visits.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.date} — {v.reason}
                        </option>
                      ))}
                      <option value="new">+ Create New Visit Prep Entry</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      data-testid="nimi-medikeep-apply-btn"
                      onClick={handleSaveNotes}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--mk-accent)] px-3.5 py-2 text-xs font-semibold text-white transition hover:opacity-90"
                    >
                      <BookmarkPlus className="h-4 w-4" />
                      <span>Save to Visit Notes</span>
                    </button>

                    {savedNotice && (
                      <div className="flex items-center gap-2 text-xs font-semibold text-[var(--mk-accent)]">
                        <Check className="h-4 w-4" />
                        <span>Saved locally.</span>
                        <button
                          type="button"
                          onClick={() => {
                            onOpenVisitsTab();
                            onClose();
                          }}
                          className="underline"
                        >
                          Open Visits
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
