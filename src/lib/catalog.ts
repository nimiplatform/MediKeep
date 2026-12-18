import type {
  AllergyCategory,
  AllergySeverity,
  LabCategory,
  LabPreset,
  LabStatus,
  MedicationType,
  VaccinePreset,
} from './types';

/**
 * Lab category metadata derived from upstream MediKeep's labCategories.ts.
 */
export const LAB_CATEGORY_LABELS: Record<LabCategory, string> = {
  lipids: 'Cholesterol & Lipids',
  endocrinology: 'Hormones & Diabetes',
  chemistry: 'Blood Chemistry & Vitamins',
  hematology: 'Blood Counts & Iron',
  hepatology: 'Liver Enzymes & Function',
  cardiology: 'Heart & Cardiac Markers',
  immunology: 'Immune System & Antibodies',
  other: 'Other Tests',
};

export const LAB_STATUS_LABELS: Record<LabStatus, string> = {
  normal: 'In Range',
  borderline: 'Borderline',
  low: 'Low',
  high: 'High',
  critical: 'Critical',
};

export const LAB_STATUS_COLORS: Record<LabStatus, string> = {
  normal: '#2f855a',
  borderline: '#b45309',
  low: '#c2410c',
  high: '#c2410c',
  critical: '#c53030',
};

/**
 * Medication type vocabulary derived from upstream MediKeep's medicationTypes.js.
 */
export const MEDICATION_TYPE_LABELS: Record<MedicationType, string> = {
  prescription: 'Prescription',
  otc: 'Over-the-Counter',
  supplement: 'Supplement / Vitamin',
  herbal: 'Herbal / Natural',
};

export const ALLERGY_CATEGORY_LABELS: Record<AllergyCategory, string> = {
  medication: 'Medication',
  food: 'Food',
  environmental: 'Environmental',
  other: 'Other',
};

export const ALLERGY_SEVERITY_LABELS: Record<AllergySeverity, string> = {
  mild: 'Mild',
  moderate: 'Moderate',
  severe: 'Severe',
  'life-threatening': 'Life-Threatening',
};

export const BLOOD_TYPE_OPTIONS = [
  'O+',
  'O-',
  'A+',
  'A-',
  'B+',
  'B-',
  'AB+',
  'AB-',
  'Unknown',
] as const;

export const RELATIONSHIP_OPTIONS = [
  'Self',
  'Spouse / Partner',
  'Child',
  'Parent',
  'Sibling',
  'Other',
] as const;

/**
 * Curated common clinical tests aligned with upstream MediKeep's shared/data/test_library.json.
 */
export const LAB_TEST_PRESETS: readonly LabPreset[] = [
  {
    testName: 'LDL Cholesterol',
    abbreviation: 'LDL-C',
    loincCode: '2089-1',
    category: 'lipids',
    panelName: 'Lipid Panel',
    defaultUnit: 'mg/dL',
    refLow: 0,
    refHigh: 100,
    borderlineHigh: 129,
  },
  {
    testName: 'HDL Cholesterol',
    abbreviation: 'HDL-C',
    loincCode: '2085-9',
    category: 'lipids',
    panelName: 'Lipid Panel',
    defaultUnit: 'mg/dL',
    refLow: 40,
    refHigh: 100,
  },
  {
    testName: 'Triglycerides',
    abbreviation: 'TRIG',
    loincCode: '2571-8',
    category: 'lipids',
    panelName: 'Lipid Panel',
    defaultUnit: 'mg/dL',
    refLow: 0,
    refHigh: 150,
    borderlineHigh: 199,
  },
  {
    testName: 'Total Cholesterol',
    abbreviation: 'CHOL',
    loincCode: '2093-3',
    category: 'lipids',
    panelName: 'Lipid Panel',
    defaultUnit: 'mg/dL',
    refLow: 100,
    refHigh: 200,
    borderlineHigh: 239,
  },
  {
    testName: 'Hemoglobin A1c',
    abbreviation: 'HbA1c',
    loincCode: '4548-4',
    category: 'endocrinology',
    panelName: 'Glycemic Panel',
    defaultUnit: '%',
    refLow: 4.0,
    refHigh: 5.6,
    borderlineHigh: 6.4,
  },
  {
    testName: 'Vitamin D, 25-Hydroxy',
    abbreviation: 'Vit D',
    loincCode: '1989-3',
    category: 'chemistry',
    panelName: 'Micronutrients',
    defaultUnit: 'ng/mL',
    refLow: 30,
    refHigh: 100,
  },
  {
    testName: 'Thyroid Stimulating Hormone',
    abbreviation: 'TSH',
    loincCode: '3016-3',
    category: 'endocrinology',
    panelName: 'Thyroid Function Panel',
    defaultUnit: 'mIU/L',
    refLow: 0.4,
    refHigh: 4.5,
  },
  {
    testName: 'Ferritin',
    abbreviation: 'FERR',
    loincCode: '2276-4',
    category: 'hematology',
    panelName: 'Iron Studies Panel',
    defaultUnit: 'ng/mL',
    refLow: 15,
    refHigh: 150,
  },
  {
    testName: 'Fasting Glucose',
    abbreviation: 'GLU',
    loincCode: '1558-6',
    category: 'chemistry',
    panelName: 'Comprehensive Metabolic Panel',
    defaultUnit: 'mg/dL',
    refLow: 70,
    refHigh: 99,
    borderlineHigh: 125,
  },
  {
    testName: 'Alanine Aminotransferase',
    abbreviation: 'ALT',
    loincCode: '1742-6',
    category: 'hepatology',
    panelName: 'Hepatic Function Panel',
    defaultUnit: 'U/L',
    refLow: 7,
    refHigh: 56,
  },
  {
    testName: 'Hemoglobin',
    abbreviation: 'HGB',
    loincCode: '718-7',
    category: 'hematology',
    panelName: 'Complete Blood Count',
    defaultUnit: 'g/dL',
    refLow: 12.0,
    refHigh: 17.5,
  },
];

/**
 * Curated vaccine list aligned with upstream MediKeep's shared/data/vaccine_library.json.
 */
export const VACCINE_PRESETS: readonly VaccinePreset[] = [
  { vaccineName: 'Influenza (Quadrivalent)', shortName: 'Flu', category: 'Viral' },
  { vaccineName: 'COVID-19 (mRNA)', shortName: 'COVID-19', category: 'Viral' },
  { vaccineName: 'Tdap (Tetanus, Diphtheria, Pertussis)', shortName: 'Tdap', category: 'Combined' },
  { vaccineName: 'Hepatitis B', shortName: 'HepB', category: 'Viral' },
  { vaccineName: 'MMR (Measles, Mumps, Rubella)', shortName: 'MMR', category: 'Combined' },
  { vaccineName: 'Shingles (Recombinant Zoster)', shortName: 'Shingrix', category: 'Viral' },
  { vaccineName: 'Pneumococcal Conjugate', shortName: 'PCV20', category: 'Bacterial' },
  { vaccineName: 'HPV (9-Valent)', shortName: 'HPV', category: 'Viral' },
];
