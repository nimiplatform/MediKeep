# MediKeep

MediKeep is a privacy-first, local-first personal and family medical records vault for Nimi Desktop and Hosted Web. Organize family profiles, track longitudinal lab results with reference ranges and trend charts, manage active medications, allergies, immunizations, and doctor visits, print an Emergency Medical Summary Card, and prepare for appointments with an on-device **Private Health Assistant**.

## First steps

1. Open MediKeep to start immediately in **Guest Preview** with zero sign-in wall. Pre-seeded realistic family profiles (**Alex Chen** and **Maya Chen**) let you explore lab trend charts, medications, allergies, immunizations, visit notes, and the printable Emergency Card right away, or you can add your own family member profile at any time.
2. Open **Lab Results & Trends** to inspect Lipid Panel, HbA1c, Vitamin D, and TSH trends against reference ranges, or log a new lab measurement with automatic range classification.
3. Open **Medications**, **Allergies & Immunizations**, **Visits & Notes**, or **Emergency Card** to update records or print an emergency summary sheet.
4. Click **Private Health Assistant** in the workspace header to open the on-device AI drawer for **Lab Result Explainer**, **Doctor Visit Prep**, or **Medication & Checkup Checklist**, and save generated visit briefs directly to **Visit Notes** with one click.

## Models and configuration

AI routing is managed by Nimi Center on your Nimi PC. MediKeep never asks for cloud API keys and never connects to an external medical backend.

- **Private Health Assistant (`assistant`, required for AI actions, strictly on-device):** Declared with `local_only: true` (`allowed_routes: [local]`). Nimi Runtime enforces that all prompts containing your medical records and lab trends run exclusively on a local text model installed on your Nimi PC and are never transmitted to external cloud LLM providers. If no local model is configured yet, Nimi Center opens with on-device setup guidance when you click an AI action.

## Privacy, medical disclaimer, and data handling

- **Informational only — not medical advice or diagnosis:** MediKeep's reference-range flags and Private Health Assistant outputs are strictly for personal health organization, plain-language education, and preparing questions for a qualified clinician. They are **not** medical advice, clinical diagnosis, or treatment recommendations. Always consult a qualified healthcare professional regarding lab results, prescriptions, symptoms, or urgent medical concerns.
- **Strictly local persistence:** All family profiles, lab results, medications, allergies, immunizations, and visit notes are stored exclusively in your browser's local storage on this device. MediKeep makes zero external network calls and requires no remote server.
- **Portable JSON backup:** Use **Export JSON** and **Import JSON** in the workspace header at any time to back up, inspect, or transfer your family records between devices or between Nimi Desktop and Hosted Web.
- **Safe disconnect handling:** If your Nimi PC connection drops briefly, active AI streams cancel cleanly while all local medical records, edits, and drafts remain completely intact.

## Known limitations

- **Local text model required for AI assistance:** Because the `assistant` slot enforces `local_only: true` to protect sensitive health records, cloud-only models are blocked for MediKeep until a local text model is configured in Nimi Center.
- **Device-local storage:** Records live in browser `localStorage` per origin/device and are not automatically synced across devices; use **Export JSON** / **Import JSON** for manual backups and transfers.
- **Reference ranges vary by laboratory:** Built-in default reference ranges are general adult ranges for convenience; always enter the exact reference range printed on your own lab report.
- **No DICOM imaging viewer or remote server:** This local-first Nimi edition focuses on offline-capable personal health records rather than the upstream self-hosted FastAPI/PostgreSQL server or hospital DICOM imaging stack.

## Help and source

- Adapted Nimi fork: https://github.com/nimiplatform/MediKeep
- Upstream MediKeep project (Apache-2.0): https://github.com/afairgiant/MediKeep
- Issue tracker and support: https://github.com/nimiplatform/MediKeep/issues
