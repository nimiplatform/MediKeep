export type LabCategory =
  | 'lipids'
  | 'endocrinology'
  | 'chemistry'
  | 'hematology'
  | 'hepatology'
  | 'cardiology'
  | 'immunology'
  | 'other';

export type LabStatus = 'normal' | 'borderline' | 'low' | 'high' | 'critical';

export interface LabResult {
  id: string;
  testName: string;
  abbreviation: string;
  loincCode?: string;
  category: LabCategory;
  panelName?: string;
  value: number;
  unit: string;
  refLow: number | null;
  refHigh: number | null;
  borderlineHigh?: number | null;
  date: string; // YYYY-MM-DD
  labFacility?: string;
  notes?: string;
}

export type MedicationType = 'prescription' | 'otc' | 'supplement' | 'herbal';

export interface Medication {
  id: string;
  name: string;
  dosage: string;
  frequency: string;
  type: MedicationType;
  status: 'active' | 'stopped';
  prescriber?: string;
  purpose?: string;
  startDate: string; // YYYY-MM-DD
  endDate?: string;
  refillDueDate?: string;
  notes?: string;
}

export type AllergyCategory = 'medication' | 'food' | 'environmental' | 'other';
export type AllergySeverity = 'mild' | 'moderate' | 'severe' | 'life-threatening';

export interface Allergy {
  id: string;
  allergen: string;
  category: AllergyCategory;
  severity: AllergySeverity;
  reaction: string;
  status: 'active' | 'resolved';
  onsetDate?: string;
  notes?: string;
}

export interface Immunization {
  id: string;
  vaccineName: string;
  shortName: string;
  category: string;
  dateAdministered: string; // YYYY-MM-DD
  doseLabel?: string;
  manufacturer?: string;
  nextDueDate?: string; // YYYY-MM-DD
  location?: string;
  notes?: string;
}

export interface MedicalVisit {
  id: string;
  date: string; // YYYY-MM-DD
  provider: string;
  specialty: string;
  clinic?: string;
  reason: string;
  status: 'upcoming' | 'completed';
  notes: string;
}

export interface EmergencyContact {
  name: string;
  relationship: string;
  phone: string;
}

export interface FamilyMember {
  id: string;
  fullName: string;
  relationship: string;
  dateOfBirth: string; // YYYY-MM-DD
  bloodType: string;
  primaryCarePhysician: string;
  clinicName?: string;
  insuranceNote?: string;
  conditions: string[];
  emergencyContact: EmergencyContact;
  labs: LabResult[];
  medications: Medication[];
  allergies: Allergy[];
  immunizations: Immunization[];
  visits: MedicalVisit[];
}

export interface MediKeepVault {
  schemaVersion: 1;
  updatedAt: string;
  activeMemberId: string;
  members: FamilyMember[];
}

export interface LabPreset {
  testName: string;
  abbreviation: string;
  loincCode: string;
  category: LabCategory;
  panelName: string;
  defaultUnit: string;
  refLow: number | null;
  refHigh: number | null;
  borderlineHigh?: number | null;
}

export interface VaccinePreset {
  vaccineName: string;
  shortName: string;
  category: string;
}
