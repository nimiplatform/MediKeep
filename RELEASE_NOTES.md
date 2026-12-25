# Release Notes — MediKeep 0.76.3

- Packaged upstream **MediKeep** (Python FastAPI, SQLite/Alembic, React/Mantine, and CornerstoneJS DICOM viewer, Apache-2.0) as a Nimi native desktop app (`windows-x86_64` and `macos-aarch64`) with a self-contained, zero-`.pyc` portable Python 3.12 runtime, loopback-only host-keyed backend, and local SQLite vault inside the Nimi host profile (`medikeep-data/`).
- Added the strictly on-device **Health Records Copilot** (`Alt+H`) enforcing `local_only: true` (`allowed_routes: [local]`) for both the **Private Health Assistant** (`assistant`) and optional **Lab & Prescription OCR Extractor** (`ocr`), plus privacy-safe read-only cross-app integration (`io.github.nimiplatform.medikeep.records.v1`).
- Adopted Nimi App Shell 0.28.0, SDK 0.27.1, and App Tools 0.18.1 with canonical `snapshot.revoked` handling, stable `snapshot.view.viewKey` isolation, immediate PHI clearance on logout/revocation/account switch, and monotonic account-epoch write-back guards while preserving local SQLite health vaults.
- Versioned as `0.76.2` (`v0.76.2`) to publish cleanly without modifying the existing upstream `v0.76.1` tag.
- Release 0.76.3: configured dedicated Apple Silicon macOS build workflow and upgraded `@nimiplatform/app-tools` to `0.18.4` for dual-platform desktop packaging.
