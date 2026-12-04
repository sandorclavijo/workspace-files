# Changelog

All notable changes to Workspace Files are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Planned

- Complete English and Spanish interface translations.
- Additional configurable keyboard shortcuts.
- Further performance improvements for large folders.

## [1.0.0] - 2026-12-04

### Added

- Windows desktop file manager built with Electron, React, TypeScript, and Vite.
- Persistent workspaces with nested groups and shortcuts.
- Independent tabs with navigation history, breadcrumbs, and editable paths.
- Grid, list, and details views with customizable columns and sorting.
- Global search with filters for file type, extension, and date.
- Content search for text files and supported DOCX, XLSX, PPTX, ODF, RTF, and PDF documents.
- Saved searches, recent items, path tags, and notes.
- Preview support for images, text files, Office documents, and PDFs.
- Creation of TXT, DOCX, XLSX, PPTX, PDF, RTF, CSV, HTML, Markdown, Python, and JSON files from templates.
- Safe file operations including copy, move, rename, drag and drop, Recycle Bin deletion, and session undo.
- Context menus, command palette, terminal access, “Open with,” and native Windows properties.
- On-demand folder size calculation with temporary caching and recalculation confirmation.
- Automatic light/dark mode detection based on Windows preferences, with a persistent manual override.
- Settings panel with application name customization, language selection, and shortcut preferences.
- About panel with creator information, Bolivia attribution, project purpose, and GitHub link.
- Workspace Files logo, transparent application assets, favicon, and Windows application icon.
- Single-instance application behavior to prevent multiple windows from opening.
- English and Spanish README documentation.

### Security

- Destructive actions require explicit confirmation.
- File deletion uses the Windows Recycle Bin instead of permanent deletion.
- Protected system and application paths are rejected.
- Copy, move, and rename operations do not overwrite existing destinations.
- Renderer isolation, sandboxing, restrictive CSP, validated IPC, and blocked unauthorized navigation.

### Packaging

- Windows 10/11 support.
- NSIS x64 installer configuration.
- Application version set to `1.0.0`.

<!-- Add new releases above this line. Use categories such as Added, Changed, Fixed, Removed, Security, and Packaging. -->

[Unreleased]: https://github.com/sandorclavijo/workspace-files/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/sandorclavijo/workspace-files/releases/tag/v1.0.0
