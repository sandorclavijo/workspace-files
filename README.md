# Workspace Files

![Workspace Files logo](public/file-workspace-logo.png)

Windows desktop file explorer with workspaces, shortcuts, tabs, global search, previews, and metadata.
Built with **Electron 33 + React 19 + TypeScript + Vite**.

Current version: **1.0.0**.

## Download

Download the latest Windows 11 build from [sandorclavijo.com/downloads/workspace-files](https://sandorclavijo.com/downloads/workspace-files).

## Support the Project

If Workspace Files is useful to you, you can [support the project on Ko-fi](https://ko-fi.com/sandorclavijo). Your donation helps improve and maintain the application.

## Features

- **Workspaces** with nested groups and persistent shortcuts.
- **Independent tabs** per workspace, with history, breadcrumbs, and editable paths.
- **Views** for grid, list, and details; customizable columns with right-click controls in the details header (modified date, type, size, creation date, dimensions, duration, and path), resizable column widths, and sorting by name, modified date, type, size, creation date, dimensions, duration, or path; image thumbnails with a toggle.
- **Name search** in the current folder and **global search** across the computer, with type, extension, and date filters.
- **Content search** inside text files and documents (DOCX, XLSX, PPTX, ODF, RTF, and PDF), with time, size, and file-count limits to keep the app responsive.
- **Saved searches** per workspace.
- **Tags and notes** per path, plus a recent-items list.
- **Preview pane** for images, text, and Office/PDF documents (plain extracted text).
- **File creation** with real templates for TXT, DOCX, XLSX, PPTX, PDF, RTF, CSV, HTML, Markdown, Python, and JSON.
- **File operations** including rename, copy, move, drag and drop, Recycle Bin deletion, and undo during the current session.
- **Context menus**, a command palette (`Ctrl+P`), terminal access for the current folder, “Open with,” and native Windows properties.

## Requirements

- Windows 10/11 (packaging and several integrations are Windows-specific).
- Node.js 20 or newer.

## Development

```bash
npm install
npm run dev        # builds Electron and starts Vite + Electron
```

Other commands:

```bash
npm run typecheck  # Type-checks the renderer and main process
npm run build      # Builds Electron and the renderer, then generates dist/
npm run start      # Opens the already-built app
npm run smoke      # Build + Playwright E2E test
npm run icon       # Regenerates build/icon.ico
npm run dist:win   # NSIS x64 installer in release/
```

## Structure

```
electron/            Main process (IPC, file system, window)
  main.ts            IPC registration, search, operations, and security
  document-text.ts   Text extraction from DOCX/XLSX/PPTX/ODF/RTF/PDF
  file-templates.ts  Binary templates for new files
  preload.cts        contextBridge bridge (minimal API)
shared/types.ts      Shared types and constants
src/                 React renderer
  App.tsx            Main state, tabs, dialogs, and commands
  components/        Views, panels, and dialogs
scripts/
  dev.mjs            Development startup
  smoke.mjs          Full E2E test
  make-icon.mjs      Dependency-free build/icon.ico generator
```

## Security

The project is designed so that no destructive action occurs without explicit user confirmation.

- **Deletion always goes through the Windows Recycle Bin** (`shell.trashItem`) and a confirmation dialog in the UI. The UI does not permanently delete files.
- **Protected paths**: the main process rejects attempts to delete entire drives, the installation folder, app data, the user folder, and critical system directories.
- **No overwrites** when copying, moving, or renaming: if the destination exists, the operation fails and reports the issue.
- **Verified undo**: operations that undo a creation compare a tree signature before changing anything; if the item changed, the undo is skipped.
- **Renderer isolation**: `contextIsolation`, `sandbox`, no `nodeIntegration` or `webviewTag`, blocked navigation and new windows, denied browser permissions, and a restrictive CSP.
- **Validated IPC**: every handler verifies that the sender is the app window, and the app enforces a single instance.
- **Bounded reads**: previews, thumbnails, and content search have limits on bytes, ZIP entries, time, and results. Document extraction is in-memory, read-only, and uses no parsers that resolve external entities (no XXE).
- **No network dependencies**: the app does not download content or load remote resources.

## Packaging Troubleshooting

- If `electron-builder` fails while extracting `winCodeSign` with a `Cannot create symbolic link` error, Windows is blocking symbolic links. Enable **Windows Developer Mode** or run the terminal as administrator once, then run `npm run dist:win` again.
- The installer is not digitally signed. Windows SmartScreen may display a warning until a signing certificate is configured.

## Known Limitations

- **Windows**: drive listing, “Open with,” terminal access, and the NSIS installer are Windows-specific.
- **Undo** only lives during the current session and resets when the app closes. This is intentional to avoid deferred deletions after a restart.
- **Document previews** show extracted text, not the original layout. Scanned PDFs or PDFs with non-standard fonts may not produce text.
- **Content search** has no persistent index; files are read on demand with limits. Binary and very large files are skipped.
- **Language**: the UI is currently in Spanish and its strings are embedded in the code without i18n.

See the [Spanish README](README.es.md) for documentation in Spanish.
