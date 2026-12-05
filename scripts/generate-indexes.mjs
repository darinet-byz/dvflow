/**
 * Generator indeks cepat untuk efisiensi token coding agent (`npm run docs:index`).
 *
 * Menghasilkan dua berkas turunan (read-only reference, tidak mengubah sumber kontrak):
 *  1. `docs/SCHEMA-CURRENT-INDEX.md` — peta tabel & fungsi/RPC terkini dari seluruh
 *     migrasi di `supabase/migrations/` (file migrasi TERAKHIR + exact line range + signature).
 *  2. `docs/AMENDMENTS-INDEX.md` — daftar isi `docs/AMENDMENTS.md` dengan exact line range
 *     per amendemen (`A1`–`Axxx`, `VA-1`, dll.) agar agent tidak perlu membaca 200 KB utuh.
 *
 * Zero external dependencies. Jalankan ulang setiap kali menambah migrasi SQL atau amendemen.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const MIGRATIONS_DIR = 'supabase/migrations'
const AMENDMENTS_PATH = 'docs/AMENDMENTS.md'
const SCHEMA_INDEX_OUT = 'docs/SCHEMA-CURRENT-INDEX.md'
const AMENDMENTS_INDEX_OUT = 'docs/AMENDMENTS-INDEX.md'
const CHECK_MODE = process.argv.includes('--check')

/** @type {string[]} */
const staleFiles = []

function normalizeEol(str) {
  return str.replace(/\r\n/g, '\n')
}

function writeOrCheck(filePath, content) {
  if (CHECK_MODE) {
    if (!existsSync(filePath)) {
      staleFiles.push(`${filePath} (belum ada)`)
      return
    }
    const existing = readFileSync(filePath, 'utf8')
    if (normalizeEol(existing) !== normalizeEol(content)) {
      staleFiles.push(filePath)
    }
    return
  }
  writeFileSync(filePath, content, 'utf8')
}

function normalizeIdent(raw) {
  return raw.trim().replace(/^public\./i, '').replace(/"/g, '').toLowerCase()
}

function compactWhitespace(str) {
  return str.replace(/\s+/g, ' ').trim()
}

function buildSchemaIndex() {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()

  /** @type {Map<string, { createdIn: string, createdLine: number, alteredIn: Array<{file: string, line: number}>, droppedIn: string | null }>} */
  const tables = new Map()
  /** @type {Map<string, { name: string, latestFile: string, startLine: number, endLine: number, signature: string, defCount: number, droppedIn: string | null }>} */
  const functions = new Map()

  let maxSchemaVersion = 0
  let maxSchemaVersionFile = ''

  for (const file of files) {
    const raw = readFileSync(join(MIGRATIONS_DIR, file), 'utf8')
    const lines = raw.split(/\r?\n/)

    // Track schema_version()
    for (const m of raw.matchAll(/function\s+public\.schema_version\(\)[\s\S]*?select\s+(\d+)\s*\$\$/gi)) {
      const v = Number(m[1])
      if (v >= maxSchemaVersion) {
        maxSchemaVersion = v
        maxSchemaVersionFile = file
      }
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const lineNum = i + 1

      // Skip SQL single-line comments
      if (/^\s*--/.test(line)) continue

      // CREATE TABLE
      const ct = line.match(/^\s*create\s+table\s+(?:if\s+not\s+exists\s+)?([a-zA-Z0-9_."]+)/i)
      if (ct) {
        const name = normalizeIdent(ct[1])
        const prev = tables.get(name)
        tables.set(name, {
          createdIn: file,
          createdLine: lineNum,
          alteredIn: prev ? prev.alteredIn : [],
          droppedIn: null,
        })
        continue
      }

      // ALTER TABLE
      const at = line.match(/^\s*alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([a-zA-Z0-9_."]+)/i)
      if (at) {
        const name = normalizeIdent(at[1])
        const entry = tables.get(name)
        if (entry) {
          if (!entry.alteredIn.some((x) => x.file === file)) {
            entry.alteredIn.push({ file, line: lineNum })
          }
        }
        continue
      }

      // DROP TABLE
      const dt = line.match(/^\s*drop\s+table\s+(?:if\s+exists\s+)?([a-zA-Z0-9_."]+)/i)
      if (dt) {
        const name = normalizeIdent(dt[1])
        const entry = tables.get(name)
        if (entry) entry.droppedIn = file
        continue
      }

      // DROP FUNCTION
      const df = line.match(/^\s*drop\s+function\s+(?:if\s+exists\s+)?([a-zA-Z0-9_."]+)/i)
      if (df) {
        const name = normalizeIdent(df[1])
        const entry = functions.get(name)
        if (entry) entry.droppedIn = file
        continue
      }

      // CREATE [OR REPLACE] FUNCTION
      const cf = line.match(/^\s*create\s+(?:or\s+replace\s+)?function\s+([a-zA-Z0-9_."]+)\s*\(/i)
      if (cf) {
        const name = normalizeIdent(cf[1])
        // Collect signature lines until closing ')' of parameter list (balanced parens)
        let sigBuf = ''
        let depth = 0
        let started = false
        let j = i
        for (; j < lines.length && j < i + 60; j++) {
          const l = lines[j]
          for (const ch of l) {
            if (ch === '(') {
              depth++
              started = true
            }
            if (started) sigBuf += ch
            if (ch === ')' && started) {
              depth--
              if (depth === 0) break
            }
          }
          if (started && depth === 0) break
          if (started) sigBuf += ' '
        }

        // Find end of function definition (track dollar-quote tag like $$ or $fn$ or $body$)
        let endLine = Math.min(lines.length, i + 1)
        let dollarTag = null
        let openedBody = false
        for (let k = i; k < lines.length; k++) {
          const l = lines[k]
          if (!openedBody) {
            const dm = l.match(/(\$[a-zA-Z0-9_]*\$)/)
            if (dm) {
              dollarTag = dm[1]
              openedBody = true
              // Check if closing tag is on the same line after opening tag
              const firstIdx = l.indexOf(dollarTag)
              const secondIdx = l.indexOf(dollarTag, firstIdx + dollarTag.length)
              if (secondIdx !== -1) {
                endLine = k + 1
                break
              }
            }
          } else if (dollarTag && l.includes(dollarTag)) {
            endLine = k + 1
            // Include trailing `language ...;` if on next 1-2 lines
            for (let t = k + 1; t < Math.min(lines.length, k + 4); t++) {
              if (/;\s*$/.test(lines[t])) {
                endLine = t + 1
                break
              }
              if (/^\s*(create|alter|drop|grant|revoke|comment)\b/i.test(lines[t])) break
            }
            break
          }
        }

        const cleanSig = compactWhitespace(sigBuf)
          .replace(/\s*,\s*/g, ', ')
          .replace(/\(\s+/g, '(')
          .replace(/\s+\)/g, ')')
        const truncatedSig = cleanSig.length > 90 ? cleanSig.slice(0, 87) + '...)' : cleanSig

        const prev = functions.get(name)
        functions.set(name, {
          name,
          latestFile: file,
          startLine: lineNum,
          endLine,
          signature: truncatedSig || '()',
          defCount: (prev ? prev.defCount : 0) + 1,
          droppedIn: null,
        })
      }
    }
  }

  const activeTables = [...tables.entries()]
    .filter(([, v]) => !v.droppedIn)
    .sort(([a], [b]) => a.localeCompare(b))
  const droppedTables = [...tables.entries()]
    .filter(([, v]) => v.droppedIn)
    .sort(([a], [b]) => a.localeCompare(b))

  const activeFns = [...functions.entries()]
    .filter(([, v]) => !v.droppedIn)
    .sort(([a], [b]) => a.localeCompare(b))
  const droppedFns = [...functions.entries()]
    .filter(([, v]) => v.droppedIn)
    .sort(([a], [b]) => a.localeCompare(b))

  const out = []
  out.push('# SCHEMA-CURRENT-INDEX — Peta Schema & RPC Terkini (`dvflow`)')
  out.push('')
  out.push('> **Auto-generated** oleh `npm run docs:index` (`scripts/generate-indexes.mjs`). Jangan edit manual.')
  out.push('> **Cara pakai:** Saat butuh cek definisi tabel/RPC, lihat file migrasi **TERAKHIR** + nomor baris exact di tabel ini — **DILARANG** memindai seluruh 96+ file migrasi.')
  out.push('')
  out.push(`- **Total file migrasi:** ${files.length} (\`${files[0]}\` .. \`${files[files.length - 1]}\`)`)
  out.push(`- **\`public.schema_version()\` tertinggi:** **${maxSchemaVersion}** (\`${maxSchemaVersionFile}\`)`)
  out.push(`- **Tabel aktif:** ${activeTables.length} | **Fungsi/RPC aktif:** ${activeFns.length}`)
  out.push('')
  out.push('---')
  out.push('')
  out.push('## 1. Tabel Aktif')
  out.push('')
  out.push('| Tabel | Dibuat di | Alter Terakhir (jumlah) |')
  out.push('|---|---|---|')
  for (const [name, info] of activeTables) {
    const alters = info.alteredIn
    const alterStr =
      alters.length === 0
        ? '-'
        : `\`${alters[alters.length - 1].file}\`#L${alters[alters.length - 1].line} (${alters.length}x)`
    out.push(`| \`${name}\` | \`${info.createdIn}\`#L${info.createdLine} | ${alterStr} |`)
  }
  if (droppedTables.length > 0) {
    out.push('')
    out.push(`*Tabel dihapus:* ${droppedTables.map(([n, v]) => `\`${n}\` (\`${v.droppedIn}\`)`).join(', ')}`)
  }

  out.push('')
  out.push('---')
  out.push('')
  out.push('## 2. Fungsi & RPC Aktif (Versi Terakhir)')
  out.push('')
  out.push('| Fungsi / RPC | File Migrasi Terakhir | Baris | Rev | Signature Ringkas |')
  out.push('|---|---|---|---:|---|')
  for (const [name, info] of activeFns) {
    const safeSig = info.signature.replace(/\|/g, '\\|')
    out.push(`| \`${name}\` | \`${info.latestFile}\` | L${info.startLine}-L${info.endLine} | ${info.defCount}x | \`${safeSig}\` |`)
  }
  if (droppedFns.length > 0) {
    out.push('')
    out.push(`*Fungsi dihapus:* ${droppedFns.map(([n, v]) => `\`${n}\` (\`${v.droppedIn}\`)`).join(', ')}`)
  }
  out.push('')

  writeOrCheck(SCHEMA_INDEX_OUT, out.join('\n'))
  return {
    migrations: files.length,
    maxSchemaVersion,
    activeTables: activeTables.length,
    activeFns: activeFns.length,
  }
}

function buildAmendmentsIndex() {
  if (!existsSync(AMENDMENTS_PATH)) return { count: 0 }
  const lines = readFileSync(AMENDMENTS_PATH, 'utf8').split(/\r?\n/)

  /** @type {Array<{ heading: string, id: string, title: string, start: number, end: number }>} */
  const entries = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^##\s+(.+)$/)
    if (m) {
      const heading = m[1].trim()
      const parts = heading.split(/\s+[—–-]\s+/)
      const id = parts[0].trim()
      const title = parts.slice(1).join(' — ').trim() || heading
      entries.push({ heading, id, title, start: i + 1, end: lines.length })
    }
  }
  for (let i = 0; i < entries.length - 1; i++) {
    entries[i].end = entries[i + 1].start - 1
  }

  const out = []
  out.push('# AMENDMENTS-INDEX — Daftar Isi Cepat `docs/AMENDMENTS.md`')
  out.push('')
  out.push('> **Auto-generated** oleh `npm run docs:index` (`scripts/generate-indexes.mjs`). Jangan edit manual.')
  out.push('> **Cara pakai:** Cari ID/topik amendemen di tabel ini, lalu baca **HANYA rentang barisnya** di `docs/AMENDMENTS.md` (jangan baca seluruh 200 KB file).')
  out.push('')
  out.push(`- **Total entri:** ${entries.length} (dari \`${entries[0]?.id ?? '-'}\` sampai \`${entries[entries.length - 1]?.id ?? '-'}\`, total ${lines.length} baris di \`docs/AMENDMENTS.md\`)`)
  out.push('')
  out.push('| ID | Ringkasan | Baris di `docs/AMENDMENTS.md` |')
  out.push('|---|---|---|')
  for (const e of entries) {
    const safeTitle = e.title.replace(/\|/g, '\\|')
    out.push(`| **${e.id}** | ${safeTitle} | L${e.start}-L${e.end} |`)
  }
  out.push('')

  writeOrCheck(AMENDMENTS_INDEX_OUT, out.join('\n'))
  return { count: entries.length, lastId: entries[entries.length - 1]?.id ?? '-' }
}

const schemaStats = buildSchemaIndex()
const amendStats = buildAmendmentsIndex()
if (CHECK_MODE) {
  if (staleFiles.length > 0) {
    console.error(
      `docs:index:check FAIL -> file indeks basi: ${staleFiles.join(', ')}. Jalankan: npm run docs:index`,
    )
    process.exit(1)
  }
  console.log(
    `docs:index:check OK -> ${SCHEMA_INDEX_OUT} (schema_version=${schemaStats.maxSchemaVersion}) & ${AMENDMENTS_INDEX_OUT} (${amendStats.count} entries) sinkron`,
  )
} else {
  console.log(
    `docs:index OK -> ${SCHEMA_INDEX_OUT} (${schemaStats.migrations} migrations, schema_version=${schemaStats.maxSchemaVersion}, ${schemaStats.activeTables} tables, ${schemaStats.activeFns} functions) & ${AMENDMENTS_INDEX_OUT} (${amendStats.count} entries, latest=${amendStats.lastId})`,
  )
}
