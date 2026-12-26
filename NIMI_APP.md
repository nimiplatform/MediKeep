# MediKeep

MediKeep is a privacy-first, local personal and family medical records manager for Nimi Desktop powered by real upstream MediKeep (Python FastAPI, SQLite with Alembic schema versioning, React/Mantine UI, and CornerstoneJS DICOM imaging viewer). Manage patient profiles, lab results and reference ranges, medications, conditions, allergies, immunizations, vitals, encounters, medical documents, and DICOM imaging studies locally on your PC, with an on-demand, strictly on-device **Health Records Copilot** (`Alt+H`).

## First steps

1. Launch MediKeep from Nimi Home. No Nimi cloud sign-in is required (`guest-preview`) — the local MediKeep FastAPI + SQLite engine starts automatically in your Nimi host profile directory.
2. Sign in to your local vault (fresh installations create a default `admin` account with password `admin123` and prompt you to change it, or click **Create Account** to register your own local MediKeep vault account).
3. Add or switch patient profiles, record lab results, medications, conditions, allergies, immunizations, vitals, doctor visits, uploaded PDFs, or DICOM imaging studies using MediKeep's native workspace.
4. Click the floating **Health Copilot** button (or press `Alt+H`) whenever you want strictly on-device AI assistance: **Lab Result Explainer**, **Medication List Overview**, or **Doctor Visit Prep**, or scan a local lab report or prescription image with optional on-device OCR.

## Models and configuration

Choose models in Nimi Center. Your medical records are stored on this PC. Both the health assistant and image recognition require local models and will stop if one is unavailable.

- **Health assistant** uses your question and, when a patient record is open, a summary that can include the patient's name, birth date, gender, blood type, medications, conditions, allergies, test results, vital signs and recent visits. Check the selected patient before asking a question.
- **Lab and prescription OCR** reads the image you select on this PC. Review the extracted text before using it.
- **Cross-App Read-Only Integration (`io.github.nimiplatform.medikeep.records.v1`):** Exposes privacy-safe, read-only summary operations (`records.get_summary` and `records.list_medications`) backed by your live local SQLite database. Each operation requires explicit approval in Nimi Home and never exposes credentials, session tokens, passwords, or secrets.

## Privacy, medical disclaimer, and data handling

- **Informational only — not medical advice or diagnosis:** MediKeep and the on-device Health Records Copilot are strictly for personal health record organization, plain-language education, and preparing questions for a qualified clinician. They are **not** medical advice, clinical diagnosis, or treatment recommendations. Always consult a qualified healthcare professional regarding lab results, prescriptions, symptoms, or urgent medical concerns.
- **Local OS storage inside your Nimi host profile:** All SQLite records (`medikeep-data/medikeep.db`), your persistent local JWT/encryption key (`medikeep-data/.secret_key`), uploaded medical PDFs and CornerstoneJS DICOM imaging studies (`medikeep-data/uploads/`), local backups (`medikeep-data/backups/`), and rotated logs (`medikeep-data/logs/`) remain stored exclusively on your PC inside Electron `userData`.
- **Zero publisher external network calls:** MediKeep binds its managed FastAPI server strictly to loopback (`127.0.0.1`) with a per-launch host key and blocks background external release checks.
- **Safe disconnect handling:** If your Nimi PC connection drops briefly, active AI streams and OCR jobs cancel cleanly while your local MediKeep SQLite vault continues operating normally.

## Known limitations

- **Local model required for AI and OCR:** Because both `assistant` and `ocr` enforce `local_only: true` to protect sensitive health records, cloud-only models are blocked until a local model is configured in Nimi Center.
- **Single-PC local SQLite vault:** Data is stored locally in SQLite inside your Nimi host profile rather than a remote multi-host PostgreSQL server. Use MediKeep's built-in export and backup features to archive copies of your records.
- **Vault authentication inside MediKeep:** The in-app Health Records Copilot only reads live SQLite clinical context after you sign in to your local MediKeep vault session.

## Help and source

- Adapted Nimi fork: https://github.com/nimiplatform/MediKeep
- Upstream MediKeep project (Apache-2.0): https://github.com/afairgiant/MediKeep
- Issue tracker and support: [Nimi Issues](https://github.com/nimiplatform/nimi/issues)
