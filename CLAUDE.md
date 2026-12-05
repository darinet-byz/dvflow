# CLAUDE.md — Bridge ke Universal `AGENTS.md`

> Seluruh aturan main, binding invariants, 3-Hop Lookup (Serena-first), dan playbook eksekusi `dvflow` dipusatkan di **`AGENTS.md`** agar konsisten lintas semua coding agent (Claude Code, OpenCode, Codex, Antigravity, dll.).

@AGENTS.md

## Catatan Tambahan Khusus Claude Code
- Gunakan MCP `serena` (dikonfigurasi di `.mcp.json`) untuk `get_symbols_overview`, `find_symbol`, `find_referencing_symbols`, dan `replace_symbol_body` pada file TS/TSX >200 baris.
- Rujukan peta dokumen lengkap: `docs/INDEX.md` | Daftar isi fitur: `docs/APP-MAP.md` | Schema SQL terkini: `docs/SCHEMA-CURRENT-INDEX.md`.
