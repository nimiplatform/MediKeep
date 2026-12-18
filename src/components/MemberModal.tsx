import { useState } from 'react';
import { X } from 'lucide-react';
import { BLOOD_TYPE_OPTIONS, RELATIONSHIP_OPTIONS } from '@/lib/catalog';
import type { FamilyMember } from '@/lib/types';

interface MemberModalProps {
  onClose: () => void;
  onSave: (
    input: Omit<
      FamilyMember,
      'id' | 'labs' | 'medications' | 'allergies' | 'immunizations' | 'visits'
    >,
  ) => void;
}

export function MemberModal({ onClose, onSave }: MemberModalProps) {
  const [fullName, setFullName] = useState('');
  const [relationship, setRelationship] = useState<string>('Child');
  const [dateOfBirth, setDateOfBirth] = useState('2018-06-15');
  const [bloodType, setBloodType] = useState<string>('Unknown');
  const [primaryCarePhysician, setPrimaryCarePhysician] = useState('');
  const [clinicName, setClinicName] = useState('');
  const [conditionsRaw, setConditionsRaw] = useState('');
  const [emergencyName, setEmergencyName] = useState('Alex Chen');
  const [emergencyPhone, setEmergencyPhone] = useState('(415) 555-0142');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) return;
    onSave({
      fullName: fullName.trim(),
      relationship,
      dateOfBirth,
      bloodType,
      primaryCarePhysician: primaryCarePhysician.trim() || 'Primary Care Clinician',
      clinicName: clinicName.trim() || undefined,
      conditions: conditionsRaw
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
      emergencyContact: {
        name: emergencyName.trim() || 'Family Contact',
        relationship: 'Family',
        phone: emergencyPhone.trim() || 'Not listed',
      },
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Add Family Member"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-surface)] p-5 shadow-xl">
        <div className="flex items-center justify-between border-b border-[var(--mk-border)] pb-3">
          <h3 className="text-base font-bold">Add Family Member Profile</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-[var(--mk-text-muted)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                Full Name
              </label>
              <input
                data-testid="member-name-input"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Leo Chen"
                className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                Relationship
              </label>
              <select
                value={relationship}
                onChange={(e) => setRelationship(e.target.value)}
                className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
              >
                {RELATIONSHIP_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                Date of Birth
              </label>
              <input
                type="date"
                required
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                Blood Type
              </label>
              <select
                value={bloodType}
                onChange={(e) => setBloodType(e.target.value)}
                className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
              >
                {BLOOD_TYPE_OPTIONS.map((bt) => (
                  <option key={bt} value={bt}>
                    {bt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                Primary Care Clinician
              </label>
              <input
                value={primaryCarePhysician}
                onChange={(e) => setPrimaryCarePhysician(e.target.value)}
                placeholder="e.g. Dr. Hannah Kim"
                className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                Clinic Name
              </label>
              <input
                value={clinicName}
                onChange={(e) => setClinicName(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
              Known Conditions (comma-separated)
            </label>
            <input
              value={conditionsRaw}
              onChange={(e) => setConditionsRaw(e.target.value)}
              placeholder="Optional (e.g. Mild Asthma)"
              className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                Emergency Contact Name
              </label>
              <input
                value={emergencyName}
                onChange={(e) => setEmergencyName(e.target.value)}
                className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--mk-text-muted)]">
                Emergency Contact Phone
              </label>
              <input
                value={emergencyPhone}
                onChange={(e) => setEmergencyPhone(e.target.value)}
                className="w-full rounded-xl border border-[var(--mk-border)] bg-[var(--mk-bg)] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--mk-border)] px-4 py-2 text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="member-save-btn"
              className="rounded-xl bg-[var(--mk-primary)] px-4 py-2 text-sm font-semibold text-white"
            >
              Create Profile
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
