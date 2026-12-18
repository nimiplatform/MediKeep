import { createStarterVault } from './seed-data';
import type {
  Allergy,
  FamilyMember,
  Immunization,
  LabResult,
  MedicalVisit,
  Medication,
  MediKeepVault,
} from './types';

export const STORAGE_KEY = 'medikeep:vault:v1';

export function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidMember(candidate: unknown): candidate is FamilyMember {
  if (!candidate || typeof candidate !== 'object') return false;
  const m = candidate as Partial<FamilyMember>;
  return (
    isNonEmptyString(m.id) &&
    isNonEmptyString(m.fullName) &&
    Array.isArray(m.labs) &&
    Array.isArray(m.medications) &&
    Array.isArray(m.allergies) &&
    Array.isArray(m.immunizations) &&
    Array.isArray(m.visits)
  );
}

export function validateVault(candidate: unknown): MediKeepVault | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const raw = candidate as Partial<MediKeepVault>;
  if (!Array.isArray(raw.members) || raw.members.length === 0) return null;
  if (!raw.members.every(isValidMember)) return null;

  const activeExists = raw.members.some((m) => m.id === raw.activeMemberId);
  return {
    schemaVersion: 1,
    updatedAt: isNonEmptyString(raw.updatedAt) ? raw.updatedAt : new Date().toISOString(),
    activeMemberId: activeExists ? raw.activeMemberId! : raw.members[0].id,
    members: raw.members,
  };
}

export function loadVaultFromStorage(): MediKeepVault {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createStarterVault();
    }
    const parsed = JSON.parse(raw) as unknown;
    const valid = validateVault(parsed);
    return valid ?? createStarterVault();
  } catch {
    return createStarterVault();
  }
}

export function saveVaultToStorage(vault: MediKeepVault): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(vault));
  } catch {
    // Ignore storage quota or restricted-mode errors.
  }
}

export function exportVaultJson(vault: MediKeepVault): string {
  const payload = {
    app: 'MediKeep',
    exportedAt: new Date().toISOString(),
    ...vault,
  };
  return JSON.stringify(payload, null, 2);
}

export function importVaultJson(jsonText: string): { ok: true; vault: MediKeepVault } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    const valid = validateVault(parsed);
    if (!valid) {
      return {
        ok: false,
        error: 'Invalid MediKeep JSON file. Expected a vault containing at least one family member record.',
      };
    }
    return {
      ok: true,
      vault: {
        ...valid,
        updatedAt: new Date().toISOString(),
      },
    };
  } catch {
    return {
      ok: false,
      error: 'Could not parse JSON file. Please select a valid MediKeep .json export.',
    };
  }
}

function updateMember(
  vault: MediKeepVault,
  memberId: string,
  updater: (member: FamilyMember) => FamilyMember,
): MediKeepVault {
  return {
    ...vault,
    updatedAt: new Date().toISOString(),
    members: vault.members.map((m) => (m.id === memberId ? updater(m) : m)),
  };
}

export function addFamilyMember(
  vault: MediKeepVault,
  input: Omit<FamilyMember, 'id' | 'labs' | 'medications' | 'allergies' | 'immunizations' | 'visits'>,
): MediKeepVault {
  const newMember: FamilyMember = {
    ...input,
    id: createId('member'),
    labs: [],
    medications: [],
    allergies: [],
    immunizations: [],
    visits: [],
  };
  return {
    ...vault,
    updatedAt: new Date().toISOString(),
    activeMemberId: newMember.id,
    members: [...vault.members, newMember],
  };
}

export function addLabResult(
  vault: MediKeepVault,
  memberId: string,
  input: Omit<LabResult, 'id'>,
): MediKeepVault {
  return updateMember(vault, memberId, (member) => ({
    ...member,
    labs: [...member.labs, { ...input, id: createId('lab') }],
  }));
}

export function deleteLabResult(
  vault: MediKeepVault,
  memberId: string,
  labId: string,
): MediKeepVault {
  return updateMember(vault, memberId, (member) => ({
    ...member,
    labs: member.labs.filter((lab) => lab.id !== labId),
  }));
}

export function addMedication(
  vault: MediKeepVault,
  memberId: string,
  input: Omit<Medication, 'id'>,
): MediKeepVault {
  return updateMember(vault, memberId, (member) => ({
    ...member,
    medications: [{ ...input, id: createId('med') }, ...member.medications],
  }));
}

export function toggleMedicationStatus(
  vault: MediKeepVault,
  memberId: string,
  medId: string,
): MediKeepVault {
  const today = new Date().toISOString().slice(0, 10);
  return updateMember(vault, memberId, (member) => ({
    ...member,
    medications: member.medications.map((med) =>
      med.id === medId
        ? {
            ...med,
            status: med.status === 'active' ? 'stopped' : 'active',
            endDate: med.status === 'active' ? today : undefined,
          }
        : med,
    ),
  }));
}

export function deleteMedication(
  vault: MediKeepVault,
  memberId: string,
  medId: string,
): MediKeepVault {
  return updateMember(vault, memberId, (member) => ({
    ...member,
    medications: member.medications.filter((med) => med.id !== medId),
  }));
}

export function addAllergy(
  vault: MediKeepVault,
  memberId: string,
  input: Omit<Allergy, 'id'>,
): MediKeepVault {
  return updateMember(vault, memberId, (member) => ({
    ...member,
    allergies: [{ ...input, id: createId('alg') }, ...member.allergies],
  }));
}

export function deleteAllergy(
  vault: MediKeepVault,
  memberId: string,
  allergyId: string,
): MediKeepVault {
  return updateMember(vault, memberId, (member) => ({
    ...member,
    allergies: member.allergies.filter((a) => a.id !== allergyId),
  }));
}

export function addImmunization(
  vault: MediKeepVault,
  memberId: string,
  input: Omit<Immunization, 'id'>,
): MediKeepVault {
  return updateMember(vault, memberId, (member) => ({
    ...member,
    immunizations: [{ ...input, id: createId('imm') }, ...member.immunizations],
  }));
}

export function deleteImmunization(
  vault: MediKeepVault,
  memberId: string,
  immunizationId: string,
): MediKeepVault {
  return updateMember(vault, memberId, (member) => ({
    ...member,
    immunizations: member.immunizations.filter((i) => i.id !== immunizationId),
  }));
}

export function addVisit(
  vault: MediKeepVault,
  memberId: string,
  input: Omit<MedicalVisit, 'id'>,
): MediKeepVault {
  return updateMember(vault, memberId, (member) => ({
    ...member,
    visits: [{ ...input, id: createId('visit') }, ...member.visits],
  }));
}

export function updateVisitNotes(
  vault: MediKeepVault,
  memberId: string,
  visitId: string,
  notes: string,
): MediKeepVault {
  return updateMember(vault, memberId, (member) => ({
    ...member,
    visits: member.visits.map((v) => (v.id === visitId ? { ...v, notes } : v)),
  }));
}

export function deleteVisit(
  vault: MediKeepVault,
  memberId: string,
  visitId: string,
): MediKeepVault {
  return updateMember(vault, memberId, (member) => ({
    ...member,
    visits: member.visits.filter((v) => v.id !== visitId),
  }));
}

/**
 * Appends an AI-generated brief into an existing visit (by visitId) OR creates
 * a new upcoming Visit Prep entry when targetVisitId is 'new' or no visit matches.
 */
export function saveAssistantBriefToVisitNotes(
  vault: MediKeepVault,
  memberId: string,
  briefText: string,
  title: string,
  targetVisitId: string | 'new',
): { vault: MediKeepVault; savedVisitId: string } {
  const stampedBlock = `[${title} — ${new Date().toISOString().slice(0, 10)}]\n${briefText.trim()}`;
  const member = vault.members.find((m) => m.id === memberId);

  if (member && targetVisitId !== 'new') {
    const existing = member.visits.find((v) => v.id === targetVisitId);
    if (existing) {
      const mergedNotes = existing.notes.trim()
        ? `${existing.notes.trim()}\n\n${stampedBlock}`
        : stampedBlock;
      return {
        vault: updateVisitNotes(vault, memberId, existing.id, mergedNotes),
        savedVisitId: existing.id,
      };
    }
  }

  const newVisitId = createId('visit');
  const today = new Date().toISOString().slice(0, 10);
  const newVisit: MedicalVisit = {
    id: newVisitId,
    date: today,
    provider: member?.primaryCarePhysician || 'Primary Care Clinician',
    specialty: 'Visit Preparation',
    clinic: member?.clinicName,
    reason: title,
    status: 'upcoming',
    notes: stampedBlock,
  };

  return {
    vault: updateMember(vault, memberId, (m) => ({
      ...m,
      visits: [newVisit, ...m.visits],
    })),
    savedVisitId: newVisitId,
  };
}
