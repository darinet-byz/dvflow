# CLAUDE.md — Bridge ke Universal `AGENTS.md`

> Seluruh aturan main, binding invariants, 3-Hop Lookup (Serena Hybrid), dan playbook eksekusi `dvflow` dipusatkan di **`AGENTS.md`** agar konsisten lintas semua coding agent (Claude Code, OpenCode, Codex, Antigravity, dll.).

@AGENTS.md

## Catatan Tambahan Khusus Claude Code
- Gunakan MCP `serena` (dikonfigurasi di `.mcp.json`) secara **hybrid**: `get_symbols_overview` & `find_symbol` untuk file TS/TSX **>200 baris**, dan `find_referencing_symbols` untuk Impact Check (HOP 2.5). Untuk file pendek (≤200 baris), file non-TS, dan ubahan kecil, langsung gunakan `read_file` / minimal diff (`edit_file`).
- Rujukan peta dokumen lengkap: `docs/INDEX.md` | Daftar isi fitur: `docs/APP-MAP.md` | Schema SQL terkini: `docs/SCHEMA-CURRENT-INDEX.md`.
