# Python Local Label Tool Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace external barcode/QR services with local Python generation while preserving the current page layout and label rendering logic, and support one-click export of all generated labels.

**Architecture:** Serve the existing single-page UI from a local Python web server. Keep all canvas drawing coordinates and payload assembly in the frontend unchanged. Add local endpoints for Code128 barcode and QR PNG generation. Add ZIP export endpoint that packages already-rendered label PNG data from the browser.

**Tech Stack:** Python 3.11+, Flask, Pillow, python-barcode, qrcode, pywebview (optional), PyInstaller.

### Task 1: App Skeleton and Entry Points

**Files:**
- Create: `app/main.py`
- Create: `run.py`
- Create: `requirements.txt`

**Steps:**
1. Create Flask app with `/` route serving migrated HTML template.
2. Add startup helper to select an available localhost port and open default browser automatically.
3. Add optional GUI mode switch (pywebview), defaulting to browser mode.

### Task 2: Local Barcode/QR APIs

**Files:**
- Create: `app/label_services.py`
- Modify: `app/main.py`

**Steps:**
1. Implement Code128 barcode generator (PNG bytes) with configurable query params.
2. Implement QR PNG generator with configurable pixel size.
3. Expose `/api/barcode` and `/api/qrcode` endpoints and return image/png.

### Task 3: Frontend Migration and Export ZIP

**Files:**
- Create: `app/templates/index.html`

**Steps:**
1. Migrate existing HTML/CSS/JS unchanged in structure and canvas coordinate logic.
2. Replace remote barcode/QR image URLs with local API URLs.
3. Add export button and client-side payload collection of rendered PNGs.
4. POST exported labels to backend endpoint and trigger ZIP download.

### Task 4: Packaging and Double-Click Workflow

**Files:**
- Create: `build/build_windows.bat`
- Create: `build/build_macos.sh`

**Steps:**
1. Add PyInstaller one-file command for Windows exe.
2. Add PyInstaller windowed app command for macOS app bundle.
3. Add dmg creation command flow for macOS (`hdiutil`) and script comments.

### Task 5: Verification

**Files:**
- Modify: `README` (if present) or include usage summary in final handoff.

**Steps:**
1. Run local smoke test for startup and endpoint health.
2. Validate one sample row end-to-end render.
3. Validate export ZIP includes all generated labels.
