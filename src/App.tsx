import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Calendar,
  Download,
  HeartPulse,
  LayoutDashboard,
  Pill,
  ShieldAlert,
  Sparkles,
  Syringe,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { AllergiesImmunizationsTab } from '@/components/AllergiesImmunizationsTab';
import { EmergencyCardTab } from '@/components/EmergencyCardTab';
import { LabsTab } from '@/components/LabsTab';
import { MedicationsTab } from '@/components/MedicationsTab';
import { MemberModal } from '@/components/MemberModal';
import { OverviewTab, type NavTab } from '@/components/OverviewTab';
import { PrivateHealthAssistantDrawer } from '@/components/PrivateHealthAssistantDrawer';
import { VisitsTab } from '@/components/VisitsTab';
import { attachPassiveNimiLifecycle } from '@/lib/nimi-adapter';
import type { AssistantMode } from '@/lib/nimi-prompts';
import {
  addAllergy,
  addFamilyMember,
  addImmunization,
  addLabResult,
  addMedication,
  addVisit,
  deleteAllergy,
  deleteImmunization,
  deleteLabResult,
  deleteMedication,
  deleteVisit,
  exportVaultJson,
  importVaultJson,
  loadVaultFromStorage,
  saveAssistantBriefToVisitNotes,
  saveVaultToStorage,
  toggleMedicationStatus,
  updateVisitNotes,
} from '@/lib/store';
import type { MediKeepVault } from '@/lib/types';

const NAV_ITEMS: ReadonlyArray<{
  id: NavTab;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'labs', label: 'Lab Results & Trends', icon: Activity },
  { id: 'medications', label: 'Medications', icon: Pill },
  { id: 'allergies', label: 'Allergies & Vaccines', icon: Syringe },
  { id: 'visits', label: 'Visits & Notes', icon: Calendar },
  { id: 'emergency', label: 'Emergency Card', icon: ShieldAlert },
];

export function App() {
  const [vault, setVault] = useState<MediKeepVault>(() => loadVaultFromStorage());
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantMode, setAssistantMode] = useState<AssistantMode>('visit');
  const [showMemberModal, setShowMemberModal] = useState(false);
  const [abortGenerationToken, setAbortGenerationToken] = useState(0);
  const [importNotice, setImportNotice] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);

  // Persist local medical vault to browser localStorage on every update.
  useEffect(() => {
    saveVaultToStorage(vault);
  }, [vault]);

  // Passive Nimi lifecycle listener: NEVER calls requireNimiRuntime on mount,
  // NEVER clears medical records or AI drafts on transient disconnect;
  // ONLY aborts active AI streams when scope drops.
  useEffect(() => {
    return attachPassiveNimiLifecycle({
      onAbortInFlightWork: () => {
        setAbortGenerationToken((n) => n + 1);
      },
    });
  }, []);

  const activeMember = useMemo(
    () =>
      vault.members.find((m) => m.id === vault.activeMemberId) ??
      vault.members[0],
    [vault],
  );

  const handleOpenAssistant = (mode: AssistantMode = 'visit') => {
    setAssistantMode(mode);
    setAssistantOpen(true);
  };

  const handleExportJson = () => {
    const json = exportVaultJson(vault);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `medikeep-vault-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const result = importVaultJson(text);
      if (!result.ok) {
        setImportNotice({ type: 'error', text: result.error });
        return;
      }
      setVault(result.vault);
      setImportNotice({
        type: 'ok',
        text: `Imported ${result.vault.members.length} family profile(s) from ${file.name}.`,
      });
    } catch {
      setImportNotice({
        type: 'error',
        text: 'Could not read the selected file.',
      });
    }
  };

  const activeNavMeta =
    NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

  return (
    <div className="flex min-h-screen flex-col bg-[var(--mk-bg)] text-[var(--mk-text)] lg:flex-row">
      {/* Left Navigation Sidebar */}
      <aside className="no-print flex w-full flex-col border-b border-[var(--mk-border)] bg-[var(--mk-surface)] lg:w-64 lg:shrink-0 lg:border-r lg:border-b-0">
        {/* Brand mark */}
        <div className="flex items-center gap-2.5 border-b border-[var(--mk-border)] px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--mk-primary)] text-white shadow-xs">
            <HeartPulse className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <div className="text-base font-extrabold tracking-tight leading-none">
              MediKeep
            </div>
            <div className="mt-0.5 text-[11px] font-medium text-[var(--mk-text-muted)]">
              Local Health Vault
            </div>
          </div>
        </div>

        {/* Family Profile Switcher */}
        <div className="border-b border-[var(--mk-border)] px-4 py-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--mk-text-muted)]">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Family Profiles</span>
            </span>
            <button
              type="button"
              data-testid="add-member-btn"
              onClick={() => setShowMemberModal(true)}
              aria-label="Add family member"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-semibold text-[var(--mk-primary)] hover:bg-[var(--mk-primary-soft)]"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>Add</span>
            </button>
          </div>
          <div className="flex flex-row gap-1.5 overflow-x-auto lg:flex-col">
            {vault.members.map((member) => {
              const selected = member.id === activeMember.id;
              return (
                <button
                  key={member.id}
                  type="button"
                  data-testid={`member-switch-${member.id}`}
                  onClick={() =>
                    setVault((prev) => ({
                      ...prev,
                      activeMemberId: member.id,
                    }))
                  }
                  className={`flex shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition ${
                    selected
                      ? 'bg-[var(--mk-primary-soft)] font-semibold text-[var(--mk-primary)]'
                      : 'text-[var(--mk-text)] hover:bg-[var(--mk-surface-subtle)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate leading-tight">{member.fullName}</div>
                    <div className="text-[11px] font-normal text-[var(--mk-text-muted)]">
                      {member.relationship} · {member.bloodType}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Navigation Links */}
        <nav
          aria-label="MediKeep sections"
          className="flex flex-row gap-1 overflow-x-auto px-3 py-2.5 lg:flex-1 lg:flex-col lg:py-3"
        >
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`tab-${id}`}
                onClick={() => setActiveTab(id)}
                className={`inline-flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-[var(--mk-primary)] text-white shadow-xs'
                    : 'text-[var(--mk-text-muted)] hover:bg-[var(--mk-surface-subtle)] hover:text-[var(--mk-text)]'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Subtle local backup info footer (no Nimi chrome!) */}
        <div className="hidden border-t border-[var(--mk-border)] px-4 py-3 text-[11px] leading-relaxed text-[var(--mk-text-muted)] lg:block">
          Records stay on this device in local storage. Export JSON anytime for
          offline backup.
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Workspace Header (ZERO Nimi status banners or badges) */}
        <header className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-[var(--mk-border)] bg-[var(--mk-surface)] px-5 py-3.5">
          <div>
            <h1 className="text-lg font-bold tracking-tight">
              {activeNavMeta.label}
            </h1>
            <p className="text-xs text-[var(--mk-text-muted)]">
              Active record: <strong className="text-[var(--mk-text)]">{activeMember.fullName}</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="export-json-btn"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface)] px-3 py-2 text-xs font-semibold text-[var(--mk-text)] transition hover:bg-[var(--mk-surface-subtle)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              data-testid="import-json-btn"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-surface)] px-3 py-2 text-xs font-semibold text-[var(--mk-text)] transition hover:bg-[var(--mk-surface-subtle)]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import JSON</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFile}
              className="hidden"
            />

            <button
              type="button"
              data-testid="nimi-medikeep-ai-btn"
              onClick={() => handleOpenAssistant(activeTab === 'labs' ? 'labs' : activeTab === 'medications' ? 'checklist' : 'visit')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--mk-primary)] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-[var(--mk-primary-hover)]"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>Private Health Assistant</span>
            </button>
          </div>
        </header>

        {/* Transient import notice */}
        {importNotice && (
          <div
            className={`no-print mx-5 mt-4 flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs font-medium ${
              importNotice.type === 'ok'
                ? 'border-emerald-600/35 bg-[var(--mk-accent-soft)] text-[var(--mk-accent)]'
                : 'border-red-600/35 bg-[var(--mk-danger-soft)] text-[var(--mk-danger)]'
            }`}
          >
            <span>{importNotice.text}</span>
            <button
              type="button"
              onClick={() => setImportNotice(null)}
              className="ml-3 underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active Tab Workspace */}
        <main className="mx-auto w-full max-w-6xl flex-1 p-5">
          {activeTab === 'overview' && (
            <OverviewTab
              member={activeMember}
              onNavigate={setActiveTab}
              onOpenAssistant={handleOpenAssistant}
            />
          )}

          {activeTab === 'labs' && (
            <LabsTab
              labs={activeMember.labs}
              onAddLab={(input) =>
                setVault((prev) => addLabResult(prev, activeMember.id, input))
              }
              onDeleteLab={(labId) =>
                setVault((prev) => deleteLabResult(prev, activeMember.id, labId))
              }
            />
          )}

          {activeTab === 'medications' && (
            <MedicationsTab
              medications={activeMember.medications}
              onAddMedication={(input) =>
                setVault((prev) => addMedication(prev, activeMember.id, input))
              }
              onToggleStatus={(medId) =>
                setVault((prev) =>
                  toggleMedicationStatus(prev, activeMember.id, medId),
                )
              }
              onDeleteMedication={(medId) =>
                setVault((prev) =>
                  deleteMedication(prev, activeMember.id, medId),
                )
              }
            />
          )}

          {activeTab === 'allergies' && (
            <AllergiesImmunizationsTab
              allergies={activeMember.allergies}
              immunizations={activeMember.immunizations}
              onAddAllergy={(input) =>
                setVault((prev) => addAllergy(prev, activeMember.id, input))
              }
              onDeleteAllergy={(id) =>
                setVault((prev) => deleteAllergy(prev, activeMember.id, id))
              }
              onAddImmunization={(input) =>
                setVault((prev) => addImmunization(prev, activeMember.id, input))
              }
              onDeleteImmunization={(id) =>
                setVault((prev) =>
                  deleteImmunization(prev, activeMember.id, id),
                )
              }
            />
          )}

          {activeTab === 'visits' && (
            <VisitsTab
              visits={activeMember.visits}
              defaultProvider={activeMember.primaryCarePhysician}
              defaultClinic={activeMember.clinicName}
              onAddVisit={(input) =>
                setVault((prev) => addVisit(prev, activeMember.id, input))
              }
              onUpdateNotes={(visitId, notes) =>
                setVault((prev) =>
                  updateVisitNotes(prev, activeMember.id, visitId, notes),
                )
              }
              onDeleteVisit={(visitId) =>
                setVault((prev) => deleteVisit(prev, activeMember.id, visitId))
              }
              onOpenVisitPrep={() => handleOpenAssistant('visit')}
            />
          )}

          {activeTab === 'emergency' && (
            <EmergencyCardTab member={activeMember} />
          )}
        </main>
      </div>

      {/* Private Health Assistant Drawer (strictly on-demand, local_only: true) */}
      {assistantOpen && (
        <PrivateHealthAssistantDrawer
          member={activeMember}
          initialMode={assistantMode}
          abortGenerationToken={abortGenerationToken}
          onClose={() => setAssistantOpen(false)}
          onSaveToVisitNotes={(briefText, title, targetVisitId) => {
            setVault((prev) =>
              saveAssistantBriefToVisitNotes(
                prev,
                activeMember.id,
                briefText,
                title,
                targetVisitId,
              ).vault,
            );
          }}
          onOpenVisitsTab={() => setActiveTab('visits')}
        />
      )}

      {/* Add Family Member Modal */}
      {showMemberModal && (
        <MemberModal
          onClose={() => setShowMemberModal(false)}
          onSave={(input) =>
            setVault((prev) => addFamilyMember(prev, input))
          }
        />
      )}
    </div>
  );
}
