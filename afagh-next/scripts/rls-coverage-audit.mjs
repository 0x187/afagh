#!/usr/bin/env node
/**
 * ════════════════════════════════════════════════════════════════════════
 *  RLS Read-Path Coverage & Static Audit — student / professor portals
 *
 *  Method (static, zero DB connection required):
 *   1. Parses `src/db/pg-hardening.sql` into:
 *        - RLS-enabled tables (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`)
 *        - Table privileges for role `afagh_app` (GRANT/REVOKE applied in order:
 *          SELECT from `GRANT SELECT ON ALL TABLES` minus REVOKEs, plus explicit
 *          INSERT / column-scoped UPDATE / DELETE grants and REVOKEs)
 *        - Policies (`CREATE POLICY ... TO afagh_app`): command (SELECT/INSERT/
 *          UPDATE/DELETE/ALL), USING / WITH CHECK expressions, whether keyed on
 *          `current_setting('app.user_id')`, and tables referenced in policy
 *          subqueries (Postgres applies RLS to those subquery tables too).
 *   2. Discovers portal entry files under:
 *        src/app/student/**​/*.tsx, src/app/student/**​/actions.ts,
 *        src/app/professor/**​/*.tsx, src/app/professor/**​/actions.ts,
 *        src/app/api/student/**​/route.ts, src/app/api/professor/**​/route.ts
 *      and traces named function imports from `@/lib/...` modules up to 2 hops
 *      (entry → 1st-hop `@/lib` functions actually imported & called → nested
 *      local helpers and 2nd-hop `@/lib` functions they call). Unlike scanning
 *      whole shared modules, function-slice tracing avoids blaming a portal for
 *      unrelated admin exports that happen to live in the same lib file.
 *   3. Lexically masks comments/strings (preserving offsets & `${...}` code) and
 *      extracts query chains (`db.select...`, `tx.select...`, `appDb.select...`,
 *      `db.query.*.findMany/findFirst`) and write calls (`tx.insert/update/delete`,
 *      `db.insert/update/delete`), resolving `.from()`/join table identifiers to
 *      physical SQL table names from `schema.ts` + `schema-*.ts`.
 *   4. For every read query classifies:
 *        pool: owner | rls | none
 *        appScope: yes | no | post-fetch-check (session-derived ownership filter)
 *      For every `withUserRls` callback also statically verifies:
 *        - `set_config('app.user_id', String(userId))` compatibility with policies
 *          (`nullif(current_setting('app.user_id', true), '')::int` — compared against
 *          `users.id` / `students.userId` / `staff.userId`, i.e. USERS.id, never
 *          `students.id`!). Flags passing a student-PK value (e.g. `me.id` from
 *          `getStudentByUser`) as the `userId` argument.
 *        - SELECT grant + SELECT policy on every RLS-enabled table read.
 *        - INSERT / UPDATE / DELETE table grants + column grants + command
 *          policies for every write performed inside the callback.
 *   5. Risk classes (per portal entry file and per query):
 *        covered-by-rls        all user-private reads run under withUserRls with
 *                              valid SELECT policy coverage (owner reads, if any,
 *                              touch only public/non-private catalog tables).
 *        app-isolated-audited  owner-pool (or non-RLS-table) reads of user-private
 *                              tables all carry session-derived ownership filters
 *                              (or verified post-fetch ownership check on PK lookup).
 *        needs-review          unscoped owner-pool read of user-private data without
 *                              documented justification, or unsafe withUserRls block.
 *
 *  CLI:
 *    node scripts/rls-coverage-audit.mjs                    # prints summary, exit 0
 *    node scripts/rls-coverage-audit.mjs --write            # writes docs/*.md + *.json
 *    node scripts/rls-coverage-audit.mjs --fail-on-unscoped # exit 1 on unjustified unscoped owner reads
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..');

// ─────────────────────────────────────────────────────────────────────────
// SQL parsing helpers
// ─────────────────────────────────────────────────────────────────────────

/** Strip `--` line comments outside single-quoted literals, preserving newlines. */
function stripSqlLineComments(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    if (sql[i] === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") j += 2;
          else { j++; break; }
        } else j++;
      }
      out += sql.slice(i, j);
      i = j;
      continue;
    }
    if (sql[i] === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      continue;
    }
    out += sql[i++];
  }
  return out;
}

/** Split SQL on top-level semicolons (outside single quotes and $$ dollar-quoted blocks). */
export function splitSqlStatements(sql) {
  const s = stripSqlLineComments(sql);
  const out = [];
  let cur = '';
  let i = 0;
  while (i < s.length) {
    if (s.startsWith('$$', i)) {
      const end = s.indexOf('$$', i + 2);
      const stop = end === -1 ? s.length : end + 2;
      cur += s.slice(i, stop);
      i = stop;
      continue;
    }
    if (s[i] === "'") {
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === "'") {
          if (s[j + 1] === "'") j += 2;
          else { j++; break; }
        } else j++;
      }
      cur += s.slice(i, j);
      i = j;
      continue;
    }
    if (s[i] === ';') { out.push(cur.trim()); cur = ''; i++; continue; }
    cur += s[i++];
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

/** Find index of matching close paren given open paren index in a string with quotes. */
function matchParen(text, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'") {
      i++;
      while (i < text.length && text[i] !== "'") i++;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function unquoteIdent(s) {
  return s.trim().replace(/^"|"$/g, '').trim();
}

function splitTopLevelList(s, sep = ',') {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === "'" ) {
      cur += ch;
      i++;
      while (i < s.length) {
        cur += s[i];
        if (s[i] === "'") {
          if (s[i + 1] === "'") { cur += "'"; i++; }
          else break;
        }
        i++;
      }
      continue;
    }
    if (ch === sep && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function extractClause(stmt, keyword) {
  const re = new RegExp(`\\b${keyword.replace(' ', '\\s+')}\\s*\\(`, 'i');
  const m = re.exec(stmt);
  if (!m) return null;
  const open = m.index + m[0].lastIndexOf('(');
  const close = matchParen(stmt, open);
  if (close === -1) return null;
  return stmt.slice(open + 1, close);
}

const quoteListTables = (raw) =>
  splitTopLevelList(raw).map(unquoteIdent).filter(t => /^[A-Za-z_][\w$]*$/.test(t));

/**
 * Parse pg-hardening.sql into RLS, grants and policies for afagh_app.
 */
export function parseHardeningSql(sqlText) {
  const stmts = splitSqlStatements(sqlText);
  const rlsTables = new Set();
  let selectAllTables = false;
  const selectOverrides = new Map(); // table -> boolean (ordered overrides after ALL TABLES grant)
  const insertGrants = new Set();
  const updateGrants = new Map(); // table -> true | Set(col names)
  const deleteGrants = new Set();
  const policies = new Map(); // table -> Policy[]

  const applyWrite = (mapOrSet, table, cols, grantBool) => {
    if (grantBool === false) {
      if (mapOrSet instanceof Map) mapOrSet.delete(table);
      else mapOrSet.delete(table);
      return;
    }
    if (mapOrSet instanceof Set) { mapOrSet.add(table); return; }
    if (cols === null) mapOrSet.set(table, true);
    else {
      const prev = mapOrSet.get(table);
      const next = new Set(prev && prev !== true ? prev : []);
      for (const c of cols) next.add(c);
      mapOrSet.set(table, next);
    }
  };

  for (const stmt of stmts) {
    // ENABLE RLS (direct; dynamic loop for enr_extra_backup_% noted separately)
    const rlsM = stmt.match(/^ALTER TABLE\s+(?:IF EXISTS\s+)?("?\w+"?)\s+ENABLE ROW LEVEL SECURITY/i);
    if (rlsM) rlsTables.add(unquoteIdent(rlsM[1]));

    // GRANT / REVOKE table privileges to/from afagh_app
    const gr = stmt.match(/^(GRANT|REVOKE)\s+([\s\S]+?)\s+ON\s+(?:TABLE\s+)?(ALL TABLES IN SCHEMA\s+\w+|[^ ]+(?:\s*,\s*[^ ]+)*?)\s+(TO|FROM)\s+([\s\S]+)$/i);
    // Groups: 1=GRANT|REVOKE, 2=privileges, 3=target, 4=TO|FROM, 5=roles
    if (gr && gr[5].toLowerCase().includes('afagh_app')) {
      const isGrant = gr[1].toUpperCase() === 'GRANT';
      const privBlob = gr[2].replace(/\s+/g, ' ').trim();
      const targetBlob = gr[3].trim();
      // Parse comma-separated privilege items (respecting column lists in UPDATE (...))
      const privItems = splitTopLevelList(privBlob);
      const allTablesTarget = /^ALL TABLES IN SCHEMA/i.test(targetBlob);
      const tables = allTablesTarget ? [] : quoteListTables(targetBlob);

      for (const item of privItems) {
        const pm = item.match(/^(\w+)(?:\s*\(([^)]+)\))?/i);
        if (!pm) continue;
        const priv = pm[1].toUpperCase();
        const cols = pm[2] ? pm[2].split(',').map(s => unquoteIdent(s)) : null;
        if (priv === 'SELECT' || priv === 'ALL') {
          if (priv === 'ALL' && !isGrant) {
            selectOverrides.clear();
            for (const t of tables) selectOverrides.set(t, false);
          } else if (allTablesTarget && isGrant) {
            selectAllTables = true;
            selectOverrides.clear();
          } else {
            for (const t of tables) selectOverrides.set(t, isGrant);
          }
        }
        if (priv === 'INSERT' || priv === 'ALL') {
          if (!isGrant) { for (const t of tables) applyWrite(insertGrants, t, null, false); }
          else for (const t of tables) applyWrite(insertGrants, t, null, true);
        }
        if (priv === 'UPDATE' || priv === 'ALL') {
          if (!isGrant) { for (const t of tables) applyWrite(updateGrants, t, null, false); }
          else for (const t of tables) applyWrite(updateGrants, t, cols, true);
        }
        if (priv === 'DELETE' || priv === 'ALL') {
          if (!isGrant) { for (const t of tables) applyWrite(deleteGrants, t, null, false); }
          else for (const t of tables) applyWrite(deleteGrants, t, null, true);
        }
      }
      continue;
    }

    // CREATE POLICY
    const pm = stmt.match(/^CREATE POLICY\s+(\S+)\s+ON\s+(?:ONLY\s+)?("?\w+"?)([\s\S]*)$/i);
    if (pm) {
      const name = unquoteIdent(pm[1]);
      const table = unquoteIdent(pm[2]);
      const rest = pm[3];
      const cmdM = rest.match(/\bFOR\s+(SELECT|INSERT|UPDATE|DELETE|ALL)\b/i);
      const cmd = cmdM ? cmdM[1].toUpperCase() : 'ALL';
      const toM = rest.match(/\bTO\s+(.+?)(?=\s+USING|\s+WITH\s+CHECK|$)/i);
      const roles = toM ? toM[1].split(',').map(s => unquoteIdent(s)) : ['PUBLIC'];
      const using = extractClause(rest, 'USING');
      const withCheck = extractClause(rest, 'WITH CHECK');
      const bodyForAnalysis = `${using || ''} ${withCheck || ''}`;
      const subqueryTables = new Set();
      for (const sm of bodyForAnalysis.matchAll(/\b(?:FROM|JOIN)\s+(?:ONLY\s+)?("?\w+"?)/gi)) {
        const st = unquoteIdent(sm[1]);
        if (st.toLowerCase() !== 'select') subqueryTables.add(st);
      }
      // Role codes referenced via r."code" IN ('ADMIN', ...)
      const roleCodes = new Set();
      for (const cm of bodyForAnalysis.matchAll(/\."?code"?\s+IN\s*\(([^)]+)\)/gi)) {
        for (const lit of cm[1].matchAll(/'([^']+)'/g)) roleCodes.add(lit[1]);
      }
      const pol = {
        name,
        table,
        cmd,
        roles,
        forAfaghApp: roles.some(r => r === 'afagh_app' || r.toLowerCase() === 'public'),
        using,
        withCheck,
        usesAppUserId: /current_setting\(\s*'app\.user_id'/i.test(bodyForAnalysis),
        selfKeyedOnly: false, // computed below
        subqueryTables: [...subqueryTables],
        roleCodes: [...roleCodes],
      };
      // Self-scoped: policy restricts to app.user_id and has no admin/role bypass branch.
      pol.selfKeyedOnly = pol.usesAppUserId && pol.roleCodes.length === 0 && !/\bOR\b/i.test((pol.using || '').replace(/\bOR\s*\(\s*"?\w+"?\s*\)?/gi, 'ORX'));
      if (!policies.has(table)) policies.set(table, []);
      policies.get(table).push(pol);
    }
  }

  const allKnownTables = new Set([
    ...rlsTables,
    ...policies.keys(),
    ...selectOverrides.keys(),
    ...insertGrants,
    ...updateGrants.keys(),
    ...deleteGrants,
  ]);

  const hasSelectGrant = (t) =>
    selectOverrides.has(t) ? selectOverrides.get(t) : selectAllTables;

  const selectPolicyTables = new Set();
  for (const [t, list] of policies) {
    if (list.some(p => p.forAfaghApp && (p.cmd === 'SELECT' || p.cmd === 'ALL'))) {
      selectPolicyTables.add(t);
    }
  }

  const summaryGrants = {
    selectAllTables,
    selectRevokedTables: [...selectOverrides.entries()].filter(([, v]) => !v).map(([k]) => k).sort(),
    insert: [...insertGrants].sort(),
    update: Object.fromEntries([...updateGrants.entries()].sort().map(([k, v]) => [k, v === true ? true : [...v].sort()])),
    delete: [...deleteGrants].sort(),
  };

  void allKnownTables;
  return {
    rlsTables,
    hasSelectGrant,
    canInsert: (t) => insertGrants.has(t),
    canDelete: (t) => deleteGrants.has(t),
    canUpdate: (t, cols) => {
      const g = updateGrants.get(t);
      if (!g) return false;
      if (g === true || !cols) return true;
      return cols.every(c => g.has(c));
    },
    policies,
    selectPolicyTables,
    summaryGrants,
  };
}

// ─────────────────────────────────────────────────────────────────────────
// JS/TS lexical masking (preserves byte offsets, keeps ${...} expressions)
// ─────────────────────────────────────────────────────────────────────────

export function maskCode(src) {
  const out = src.split('');
  const blank = (a, b) => {
    for (let k = a; k < b; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
  };
  let i = 0;
  const stack = []; // 'template' frames
  while (i < src.length) {
    const ch = src[i];
    // template literal text segment
    if (stack.length && stack[stack.length - 1].type === 'templateText') {
      if (ch === '\\') { blank(i, i + 2); i += 2; continue; }
      if (ch === '`') { stack.pop(); i++; continue; }
      if (ch === '$' && src[i + 1] === '{') {
        // `${` stays masked-open marker; switch into code frame until matching }
        stack[stack.length - 1] = { type: 'templateExpr', braceDepth: 1 };
        blank(i, i + 2); // hide `${` itself from paren matching? No: keep `{}` as regular code
        out[i] = '$'; out[i + 1] = '{'; // keep braces for matching balance
        i += 2;
        continue;
      }
      blank(i, i + 1);
      i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? src.length : end;
      blank(i, stop); i = stop; continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? src.length : end + 2;
      blank(i, stop); i = stop; continue;
    }
    if (ch === "'" || ch === '"') {
      blank(i, i + 1);
      i++;
      while (i < src.length) {
        if (src[i] === '\\') { blank(i, i + 2); i += 2; continue; }
        blank(i, i + 1);
        if (src[i] === ch) { i++; break; }
        i++;
      }
      continue;
    }
    if (ch === '`') { stack.push({ type: 'templateText' }); i++; continue; }
    if (ch === '{') {
      if (stack.length && stack[stack.length - 1].type === 'templateExpr') {
        stack[stack.length - 1].braceDepth++;
      }
      i++; continue;
    }
    if (ch === '}') {
      if (stack.length && stack[stack.length - 1].type === 'templateExpr') {
        stack[stack.length - 1].braceDepth--;
        if (stack[stack.length - 1].braceDepth === 0) {
          // restore `${` opening so `{` `}` balance is symmetric
          stack.pop();
          // find preceding `${` in out — we kept it unmasked, so braces already balance
          i++; continue;
        }
      }
      i++; continue;
    }
    i++;
  }
  return out.join('');
}

/** Given masked source and index of an opening bracket, return matching close index. */
function matchBracket(masked, openIdx) {
  const open = masked[openIdx];
  const close = open === '(' ? ')' : open === '{' ? '}' : ']';
  let depth = 0;
  for (let i = openIdx; i < masked.length; i++) {
    if (masked[i] === open) depth++;
    else if (masked[i] === close) { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function skipWs(masked, i) {
  while (i < masked.length && /\s/.test(masked[i])) i++;
  return i;
}

// ─────────────────────────────────────────────────────────────────────────
// Schema registry: export identifier <-> SQL table name + columns
// ─────────────────────────────────────────────────────────────────────────

export function loadSchemaRegistry(root) {
  const dbDir = path.join(root, 'src/db');
  const files = ['schema.ts', ...fs.readdirSync(dbDir).filter(f => /^schema-[^.]+\.ts$/.test(f)).sort()];
  const identToTable = new Map();
  const tableToColumns = new Map();
  const identToFile = new Map();
  for (const f of files) {
    const src = fs.readFileSync(path.join(dbDir, f), 'utf8');
    for (const m of src.matchAll(/export const (\w+)\s*=\s*pgTable\(\s*'([^']+)'\s*,\s*\{/g)) {
      const ident = m[1];
      const table = m[2];
      const openBrace = src.indexOf('{', m.index + m[0].length - 1);
      const closeBrace = matchBracket(src, openBrace);
      const body = closeBrace > openBrace ? src.slice(openBrace + 1, closeBrace) : '';
      const cols = new Set();
      for (const cm of body.matchAll(/^\s*(\w+)\s*:/gm)) cols.add(cm[1]);
      identToTable.set(ident, table);
      tableToColumns.set(table, cols);
      identToFile.set(ident, f);
    }
  }
  return { files, identToTable, tableToColumns, identToFile };
}

// ─────────────────────────────────────────────────────────────────────────
// Function extraction & call-graph slicing for @/lib modules
// ─────────────────────────────────────────────────────────────────────────

function parseImports(src) {
  const masked = maskCode(src);
  const imports = []; // { localName, importedName, source, kind: 'named'|'default'|'namespace' }
  // Parse from the ORIGINAL source: maskCode() blanks string literals *including
  // their quotes*, so a regex requiring `['"]` against `masked` never matched
  // (import tracking was silently empty) and backtracked quadratically over the
  // whole file. The clause character class is bounded, and `masked` is used only
  // to reject `import ... from '...'` text that lives inside comments/strings.
  const re = /\bimport\s+([\w$*{}\s,]+?)\s+from\s+(['"])([^'"]+)\2/g;
  let m;
  while ((m = re.exec(src))) {
    if (masked.slice(m.index, m.index + m[0].length).trim().length === 0) continue;
    const clause = m[1].trim();
    const source = m[3];
    const braceIdx = clause.indexOf('{');
    if (braceIdx > -1) {
      const before = clause.slice(0, braceIdx).replace(/,\s*$/, '').trim();
      if (before && !before.startsWith('type ')) imports.push({ localName: before, importedName: 'default', source, kind: 'default' });
      else if (before && before.startsWith('type ')) { /* type-only default */ }
      const closeBrace = clause.indexOf('}');
      const inner = clause.slice(braceIdx + 1, closeBrace);
      for (const part of inner.split(',')) {
        const p = part.trim().replace(/^type\s+/, '');
        if (!p) continue;
        const asM = p.match(/^(\w+)\s+as\s+(\w+)$/);
        if (asM) imports.push({ localName: asM[2], importedName: asM[1], source, kind: 'named' });
        else imports.push({ localName: p, importedName: p, source, kind: 'named' });
      }
    } else if (clause.startsWith('* as ')) {
      imports.push({ localName: clause.slice(5).trim(), importedName: '*', source, kind: 'namespace' });
    } else if (clause && !clause.startsWith('type ')) {
      imports.push({ localName: clause, importedName: 'default', source, kind: 'default' });
    }
  }
  return imports;
}

/** Extract function definitions in a module: Map<name, { name, paramsText, bodyText, start, end, exported }> */
function extractFunctionDefs(src) {
  const masked = maskCode(src);
  const defs = new Map();
  const patterns = [
    /export\s+(?:async\s+)?function\s+(\w+)\s*\(/g,
    /(?:^|\n)\s*(?:async\s+)?function\s+(\w+)\s*\(/g,
    /export\s+const\s+(\w+)\s*=\s*(?:async\s*)?\(/g,
    /export\s+const\s+(\w+)\s*=\s*async\s*\w+\s*=>/g,
    /(?:^|\n)\s*const\s+(\w+)\s*=\s*(?:async\s*)?\(/g,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(masked))) {
      const name = m[1];
      if (defs.has(name)) continue;
      const openParen = masked.indexOf('(', m.index + m[0].indexOf('('));
      if (openParen < 0) continue;
      const closeParen = matchBracket(masked, openParen);
      if (closeParen < 0) continue;
      const paramsText = src.slice(openParen + 1, closeParen);
      const afterParen = skipWs(masked, closeParen + 1);
      // skip TS return type annotation between ) and { or =>
      let arrowOrBrace = afterParen;
      if (masked[arrowOrBrace] !== '{' && !masked.startsWith('=>', arrowOrBrace)) {
        // find `=>` or `{` ahead within return type annotation
        const arrowPos = masked.indexOf('=>', closeParen);
        const bracePos = masked.indexOf('{', closeParen);
        if (arrowPos > 0 && (bracePos < 0 || arrowPos < bracePos)) {
          arrowOrBrace = arrowPos;
        } else if (bracePos > 0) {
          arrowOrBrace = bracePos;
        } else continue;
      }
      let endIdx;
      let bodyStart;
      if (masked.startsWith('=>', arrowOrBrace)) {
        const afterArrow = skipWs(masked, arrowOrBrace + 2);
        if (masked[afterArrow] === '{') {
          endIdx = matchBracket(masked, afterArrow);
          bodyStart = afterArrow + 1;
        } else {
          // expression body — ends at next `;` at depth 0 or newline outside parens
          let p = 0;
          let j = afterArrow;
          for (; j < masked.length; j++) {
            if (masked[j] === '(' || masked[j] === '[' || masked[j] === '{') p++;
            else if (masked[j] === ')' || masked[j] === ']' || masked[j] === '}') p--;
            if (p <= 0 && (masked[j] === ';' || masked[j] === '\n')) break;
          }
          endIdx = j;
          bodyStart = afterArrow;
        }
      } else if (masked[arrowOrBrace] === '{') {
        endIdx = matchBracket(masked, arrowOrBrace);
        bodyStart = arrowOrBrace + 1;
      } else continue;
      if (endIdx < 0) continue;
      const isExport = /^export\s/.test(m[0]);
      defs.set(name, {
        name,
        paramsText,
        bodyText: src.slice(bodyStart, endIdx),
        start: m.index,
        end: endIdx + 1,
        exported: isExport,
      });
    }
  }
  // Also handle `export { foo } from './x'` re-exports separately by caller.
  return defs;
}

function resolveModulePath(root, fromRelFile, spec) {
  let base;
  if (spec.startsWith('@/')) base = path.join(root, 'src', spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(root, path.dirname(fromRelFile), spec);
  else return null;
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) {
      return path.relative(root, c).replace(/\\/g, '/');
    }
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────
// Query & RLS-block extraction from a code slice
// ─────────────────────────────────────────────────────────────────────────

/** Parse `.method(...)` chain starting at `db.select` start index in original src. */
function extractChain(src, masked, startIdx) {
  // find first `(` of db.select(
  const open = masked.indexOf('(', startIdx);
  if (open < 0) return null;
  let end = matchBracket(masked, open);
  if (end < 0) return null;
  const calls = [{ name: src.slice(startIdx, open).split('.').pop().trim(), argsStart: open + 1, argsEnd: end }];
  while (true) {
    let p = skipWs(masked, end + 1);
    if (masked[p] !== '.') break;
    // must be `.identifier(` and not `.` of something else
    const idM = masked.slice(p).match(/^\.\s*(\w+)\s*(?:<[^>]*>)?\s*\(/);
    if (!idM) break;
    const mName = idM[1];
    if (mName === 'then' || mName === 'catch' || mName === 'finally') break;
    const mOpen = masked.indexOf('(', p);
    const mClose = matchBracket(masked, mOpen);
    if (mClose < 0) break;
    calls.push({ name: mName, argsStart: mOpen + 1, argsEnd: mClose });
    end = mClose;
  }
  const argsFor = (name) => calls.filter(c => c.name === name).map(c => src.slice(c.argsStart, c.argsEnd));
  return {
    startIdx,
    endIdx: end + 1,
    text: src.slice(startIdx, end + 1),
    fromTables: argsFor('from').map(a => a.trim()).filter(Boolean),
    joinTables: ['innerJoin', 'leftJoin', 'rightJoin', 'fullJoin', 'crossJoin'].flatMap(k => argsFor(k).map(a => splitTopLevelList(a)[0]?.trim() || '')),
    whereClauses: argsFor('where'),
    setClauses: argsFor('set'),
    orderLimitCount: calls.length,
  };
}

function resolveTableIdent(expr, ctx, namespaceLocals) {
  // strip `schema.students` or `schemaMod.table` to local tail
  const clean = expr.replace(/[^\w.$]/g, '').trim();
  const parts = clean.split('.').filter(Boolean);
  let local = null;
  if (parts.length === 1) local = parts[0];
  else if (parts.length === 2 && namespaceLocals.has(parts[0])) local = parts[1];
  if (!local) return null;
  if (ctx.tableAliasToSql.has(local)) return ctx.tableAliasToSql.get(local);
  if (ctx.identToTable.has(local)) return ctx.identToTable.get(local);
  return null;
}

const OWNERSHIP_COLS = new Set([
  'userId', 'studentId', 'personUserId', 'studentUserId', 'staffId', 'professorId',
  'professorStaffId', 'teacherId', 'supervisorStaffId', 'staffUserId', 'ownerUserId', 'senderId', 'recipientId',
  'actorUserId', 'requesterUserId', 'handlerUserId', 'personId',
]);

// Global config/secret tables that are deny-all to afagh_app (REVOKE SELECT +
// RLS with no policy) and hold no per-user rows. They are intentionally read
// through the owner pool and do not represent cross-tenant exposure.
const GLOBAL_OWNER_ONLY_TABLES = new Set(['system_settings', 'integrations_config']);

function isUserPrivateTable(table, rlsTables, tableToColumns) {
  if (GLOBAL_OWNER_ONLY_TABLES.has(table)) return false;
  if (rlsTables.has(table)) return true;
  const cols = tableToColumns.get(table);
  if (!cols) return false;
  for (const c of cols) if (OWNERSHIP_COLS.has(c)) return true;
  return false;
}

/**
 * Extract the root variable name of an expression (e.g. `user.id` -> `user`).
 */
function rootIdent(expr) {
  const m = expr.trim().match(/^(\w+)\b/);
  return m ? m[1] : null;
}

/**
 * Compute local taint context in a function body:
 *  - session user vars (assigned from requireRole / getSessionUser / ...)
 *  - student-record vars (assigned from getStudentByUser(<session>.id))
 *  - staff-record vars (assigned from getStaffByUser(<session>.id))
 *  - tainted id vars (derived from tainted params or tainted exprs)
 */
export function computeLocalTaint(bodyText, initialTaintedParams = new Set(), importedAliases = new Map()) {
  const masked = maskCode(bodyText);
  const sessionUserVars = new Set(['user']); // conventional default; refined below
  const explicitSession = new Set();
  for (const m of masked.matchAll(/\b(?:const|let)\s+(\w+)\s*(?::[^=]+)?=\s*await\s+([\w.]+)\s*\(/g)) {
    const fnName = m[2].split('.').pop();
    if (['getSessionUser', 'requireRole', 'requireStudent', 'requireProfessor', 'requireStaff', 'requireAuth'].includes(fnName)) {
      explicitSession.add(m[1]);
    }
  }
  for (const v of explicitSession) sessionUserVars.add(v);

  const studentRecordVars = new Set();
  const staffRecordVars = new Set();
  const taintedVars = new Set(initialTaintedParams);
  // Destructured declarations, e.g. `const [me, demo] = await Promise.all([getStaffByUser(user.id), ...])`
  // or `const { id } = await getSessionUser()`.
  const destrRe = /\b(?:const|let)\s*([\[{])([^\]}]+)([\]}])\s*(?::[^=]+)?=\s*([^;\n]+)/g;
  for (const m of masked.matchAll(destrRe)) {
    const [, open, inner, close, rhs] = m;
    const names = inner.split(',').map(s => s.trim().split(/[:=]/)[0].trim()).filter(s => /^\w+$/.test(s));
    if (!names.length) continue;
    const sessionArgs = /\b(user|sessionUser)\b|userId/.test(rhs);
    const isPromiseAll = /\bPromise\.all\s*\(/.test(rhs); // handled index-by-index below
    let target = null;
    if (!isPromiseAll && /\bgetStudentByUser\s*\(/.test(rhs) && sessionArgs) target = studentRecordVars;
    else if (!isPromiseAll && /\bgetStaffByUser\s*\(/.test(rhs) && sessionArgs) target = staffRecordVars;
    else if (/\b(?:getSessionUser|requireRole|requireStudent|requireProfessor|requireStaff|requireAuth)\s*\(/.test(rhs)) target = taintedVars;
    if (!target) continue;
    for (const name of names) {
      if (target !== taintedVars) target.add(name);
      taintedVars.add(name);
    }
  }
  // Destructured from `Promise.all([...])`, e.g.
  // `const [me, demo] = await Promise.all([getStaffByUser(user.id), isDemoProfessorUser(user.id)])`
  const pallRe = /\b(?:const|let)\s*\[([^\]]+)\]\s*(?::[^=]+)?=\s*await\s+Promise\.all\s*\(\s*\[([\s\S]*?)\]\s*\)/g;
  for (const m of masked.matchAll(pallRe)) {
    const names = m[1].split(',').map(s => s.trim()).filter(s => /^\w+$/.test(s));
    const parts = splitTopLevelList(m[2]);
    names.forEach((name, idx) => {
      const rhs = parts[idx] || '';
      const sessionArgs = /\b(user|sessionUser)\b|userId/.test(rhs);
      if (!sessionArgs) return;
      if (/\bgetStudentByUser\s*\(/.test(rhs)) {
        studentRecordVars.add(name);
        taintedVars.add(name);
      } else if (/\bgetStaffByUser\s*\(/.test(rhs)) {
        staffRecordVars.add(name);
        taintedVars.add(name);
      }
    });
  }
  // Taint variables assigned from session-derived expressions (iterate to fixed point)
  const declRe = /\b(?:const|let)\s+(\w+)\s*(?::[^=]+)?=\s*([^;\n]+)/g;
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const m of masked.matchAll(declRe)) {
      const varName = m[1];
      const rhs = m[2].trim();
      if (/\b(?:getStudentByUser)\s*\(/.test(rhs)) {
        const args = rhs.slice(rhs.indexOf('getStudentByUser') + 'getStudentByUser'.length);
        if (/\b(user|sessionUser)\b|userId/.test(args)) {
          if (!studentRecordVars.has(varName)) { studentRecordVars.add(varName); changed = true; }
          if (!taintedVars.has(varName)) { taintedVars.add(varName); changed = true; }
        }
      }
      if (/\bgetStaffByUser\s*\(/.test(rhs)) {
        const args = rhs.slice(rhs.indexOf('getStaffByUser') + 'getStaffByUser'.length);
        if (/\b(user|sessionUser)\b|userId/.test(args)) {
          if (!staffRecordVars.has(varName)) { staffRecordVars.add(varName); changed = true; }
          if (!taintedVars.has(varName)) { taintedVars.add(varName); changed = true; }
        }
      }
      if (/\b(?:getSessionUser|requireRole)\s*\(/.test(rhs)) {
        if (!sessionUserVars.has(varName)) { sessionUserVars.add(varName); changed = true; }
        if (!taintedVars.has(varName)) { taintedVars.add(varName); changed = true; }
      }
      // Direct alias of tainted var or `.id` of tainted object var
      if (!taintedVars.has(varName) && isExprTainted(rhs, taintedVars, sessionUserVars, studentRecordVars, staffRecordVars)) {
        taintedVars.add(varName);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const isSessionDerivedIdExpr = (expr) =>
    isExprTainted(expr, taintedVars, sessionUserVars, studentRecordVars, staffRecordVars);

  return { sessionUserVars, studentRecordVars, staffRecordVars, taintedVars, isSessionDerivedIdExpr };
}

function isExprTainted(expr, taintedVars, sessionUserVars, studentRecordVars, staffRecordVars) {
  const e = expr.trim();
  // `user.id`, `<studentVar>.id`, `<staffVar>.id`, `<taintedParam>`, `<taintedParam>.id`
  for (const m of e.matchAll(/\b(\w+)(?:\.(\w+))?\b/g)) {
    const [, root, prop] = m;
    if (prop === 'id') {
      if (sessionUserVars.has(root) || studentRecordVars.has(root) || staffRecordVars.has(root) || taintedVars.has(root)) return true;
    }
    if (prop === 'userId') {
      if (studentRecordVars.has(root) || staffRecordVars.has(root)) return true;
    }
    if (!prop) {
      // bare identifier (param or local id var) — exclude obvious non-id names
      if (taintedVars.has(root) && /id$|Id$|userId|studentId|staffId/i.test(root)) return true;
      if (taintedVars.has(root) && !/universityId|termId|courseId|offeringId|processId|majorId|degreeLevelId/.test(root)) return true;
    }
  }
  return false;
}

/** Check where clauses for session-scoped ownership predicate on given private tables. */
function hasSessionScopePredicate(chain, privateTables, ctx, taint) {
  if (!chain.whereClauses.length) return { scoped: false, matchedCols: [] };
  const whereText = chain.whereClauses.join(' AND ');
  const matchedCols = new Set();
  // Look for comparisons eq(col, rhs) / inArray(col, [rhs]) / ne(col, rhs) / sql`...` with tainted rhs
  const eqRe = /\b(eq|ne|inArray|gt|gte|lt|lte)\s*\(\s*([A-Za-z_$][\w$]*(?:\s*\.\s*\w+)?)\s*,\s*([\s\S]+?)\s*\)/g;
  // Parse more carefully with balanced parens on masked where text:
  const maskedW = maskCode(whereText);
  for (const fn of ['eq', 'ne', 'inArray', 'gt', 'gte', 'lt', 'lte']) {
    const re = new RegExp(`\\b${fn}\\s*\\(`, 'g');
    let m;
    while ((m = re.exec(maskedW))) {
      const open = m.index + m[0].lastIndexOf('(');
      const close = matchBracket(maskedW, open);
      if (close < 0) continue;
      const inner = whereText.slice(open + 1, close);
      const parts = splitTopLevelList(inner);
      if (parts.length < 2) continue;
      const colExpr = parts[0].trim();
      const rhsExpr = parts.slice(1).join(',').trim();
      const colM = colExpr.match(/^(?:\w+\.)*([A-Za-z_$][\w$]*)\.(\w+)$/);
      if (!colM) continue;
      const prop = colM[2];
      const isPkOfPrivateTable = prop === 'id' && (
        (privateTables.includes('students') && rhsExprMatchesTaint(rhsExpr, taint)) ||
        (privateTables.includes('users') && rhsExprMatchesTaint(rhsExpr, taint)) ||
        (privateTables.includes('staff') && rhsExprMatchesTaint(rhsExpr, taint))
      );
      const isOwnerCol = OWNERSHIP_COLS.has(prop);
      if ((isOwnerCol || isPkOfPrivateTable) && rhsExprMatchesTaint(rhsExpr, taint)) {
        matchedCols.add(`${prop}~${rhsExpr.slice(0, 40)}`);
      }
    }
  }
  return { scoped: matchedCols.size > 0, matchedCols: [...matchedCols] };
}

function rhsExprMatchesTaint(rhs, taint) {
  // Reject expressions combining raw searchParams/request values directly without ownership verification
  return taint.isSessionDerivedIdExpr(rhs);
}

/** Detect post-fetch ownership check right after an unscoped PK query inside the same function body. */
function hasPostFetchOwnershipCheck(fnBodyText, queryEndInBody, tableAliasToPropHint) {
  const after = fnBodyText.slice(queryEndInBody, queryEndInBody + 900);
  // patterns: `doc.staffId !== me.id`, `row.studentId !== me.id`, `x.userId !== user.id`
  const checkRe = /\w+\.(?:staffId|studentId|userId|personUserId|studentUserId|professorId)\s*(?:!==|!=|===)\s*\w+\.(?:id|userId)/;
  const guardRe = /\b(?:notFound|redirect)\s*\(|\breturn\s+(?:null|false|new Response)|\bthrow\s+new\b/;
  return checkRe.test(after) && guardRe.test(after.slice(0, after.search(checkRe) + 300));
}

/**
 * Analyze one code unit (function body or whole module body):
 * returns read queries and RLS callbacks / write violations.
 */
function analyzeCodeUnit(label, codeText, ctx, scopePrefix = '') {
  const masked = maskCode(codeText);
  const taint = computeLocalTaint(codeText, ctx.initialTaintedParams || new Set());

  // 1. withUserRls intervals
  const rlsBlocks = [];
  const rlsRe = /\bwithUserRls\s*\(/g;
  let m;
  while ((m = rlsRe.exec(masked))) {
    const openParen = m.index + m[0].lastIndexOf('(');
    const closeParen = matchBracket(masked, openParen);
    if (closeParen < 0) continue;
    const inner = codeText.slice(openParen + 1, closeParen);
    const innerMasked = masked.slice(openParen + 1, closeParen);
    // find top-level comma separating userId arg from fn arg
    const args = splitTopLevelList(inner);
    const userIdArg = (args[0] || '').trim();
    // Find callback param name
    const paramM = inner.match(/,\s*(?:async\s*)?(?:\(\s*(\w+)[^)]*\)\s*=>|(\w+)\s*=>)/);
    const txVar = paramM ? (paramM[1] || paramM[2]) : 'tx';

    // Taint inside callback inherits outer taint + tainted params
    const cbMasked = innerMasked;
    const writes = [];
    const reads = [];
    const directOwnerBypasses = [];

    // reads via tx.select or tx.query
    const selRe = new RegExp(`\\b${txVar}\\s*\\.\\s*(?:select|selectDistinct)\\s*\\(`, 'g');
    let sm;
    while ((sm = selRe.exec(cbMasked))) {
      const ch = extractChain(inner, cbMasked, sm.index);
      if (ch) { reads.push(ch); selRe.lastIndex = ch.endIdx; }
    }
    // writes via tx.insert/update/delete
    for (const op of ['insert', 'update', 'delete']) {
      const wRe = new RegExp(`\\b${txVar}\\s*\\.\\s*${op}\\s*\\(`, 'g');
      while ((wRe.exec(cbMasked))) {
        const openW = wRe.lastIndex - 1;
        const closeW = matchBracket(cbMasked, openW);
        const tableExpr = inner.slice(openW + 1, closeW);
        const sqlTable = resolveTableIdent(tableExpr, ctx, ctx.namespaceLocals);
        // If update, grab chained .set({ ... }) keys
        let setCols = null;
        if (op === 'update') {
          const chain = extractChain(inner, cbMasked, wRe.index);
          const setText = chain ? chain.setClauses.join(',') : '';
          if (setText) {
            setCols = [];
            for (const cm of setText.matchAll(/(\w+)\s*:/g)) setCols.push(cm[1]);
          }
        }
        writes.push({ op, table: sqlTable || tableExpr.trim(), columns: setCols, rawTableExpr: tableExpr.trim() });
      }
    }
    // Any raw `db.` calls inside callback (owner pool bypass inside RLS block!)
    for (const dm of cbMasked.matchAll(/\bdb\.(?:select|insert|update|delete|query|execute)\b/g)) {
      directOwnerBypasses.push(dm[0]);
    }
    // Any tx.execute raw SQL
    const rawSql = [];
    for (const em of cbMasked.matchAll(new RegExp(`\\b${txVar}\\.execute\\s*\\(`, 'g'))) {
      const openE = em.index + em[0].lastIndexOf('(');
      const closeE = matchBracket(cbMasked, openE);
      rawSql.push(inner.slice(openE + 1, closeE));
    }

    // userId arg classification: is it a student-PK (students.id) instead of users.id?
    const argRoot = rootIdent(userIdArg);
    const passesStudentPkAsUserId = argRoot !== null && taint.studentRecordVars.has(argRoot) && /\.id\b/.test(userIdArg);

    rlsBlocks.push({
      label: `${label} (withUserRls ${userIdArg})`,
      userIdArg,
      passesStudentPkAsUserId,
      startIdx: m.index,
      endIdx: closeParen + 1,
      bodyText: inner,
      reads,
      writes,
      rawSql,
      directOwnerBypasses,
      taint,
    });
    rlsRe.lastIndex = closeParen + 1;
  }

  const isInsideRls = (idx) => rlsBlocks.some(b => idx > b.startIdx && idx < b.endIdx);

  // 2. Reads outside withUserRls: db.select, appDb.select, db.query.*, appDb.query.*
  const ownerReads = [];
  const rlsPoolReads = []; // appDb without withUserRls wrapper (or inside)
  const ownerWrites = [];

  for (const poolName of ['db', 'appDb']) {
    const re = new RegExp(`(?<![\\w.])${poolName}\\s*\\.\\s*(?:select|selectDistinct)\\s*\\(`, 'g');
    let m2;
    while ((m2 = re.exec(masked))) {
      // Skip if preceded by `tx.`? regex lookbehind prevents `.db` and identifier prefix
      const insideRls = isInsideRls(m2.index);
      const ch = extractChain(codeText, masked, m2.index);
      if (!ch) continue;
      re.lastIndex = ch.endIdx;
      if (poolName === 'db') {
        if (!insideRls) ownerReads.push({ ...ch, pool: 'owner' });
        else rlsPoolReads.push({ ...ch, pool: 'owner-nested-in-rls-callback', note: 'uses owner db inside withUserRls callback (bypasses RLS)' });
      } else {
        rlsPoolReads.push({ ...ch, pool: 'rls', note: insideRls ? '' : 'appDb query outside withUserRls — app.user_id may be unset' });
      }
    }
    const qRe = new RegExp(`(?<![\\w.])${poolName}\\.query\\.([\\w$]+)\\.(findMany|findFirst)\\s*\\(`, 'g');
    while ((m2 = qRe.exec(masked))) {
      const insideRls = isInsideRls(m2.index);
      const openQ = m2.index + m2[0].lastIndexOf('(');
      const closeQ = matchBracket(masked, openQ);
      const argsText = codeText.slice(openQ + 1, closeQ);
      const sqlTable = ctx.identToTable.get(m2[1]) || m2[1];
      const q = { text: codeText.slice(m2.index, closeQ + 1), fromTables: [m2[1]], joinTables: [], whereClauses: [argsText], endIdx: closeQ + 1, pool: poolName === 'db' ? 'owner' : 'rls', relationalTable: sqlTable };
      if (poolName === 'db' && !insideRls) ownerReads.push(q);
      else rlsPoolReads.push(q);
    }
    for (const op of ['insert', 'update', 'delete']) {
      const wRe = new RegExp(`(?<![\\w.])${poolName}\\s*\\.\\s*${op}\\s*\\(`, 'g');
      while ((wRe.exec(masked))) {
        if (isInsideRls(wRe.index)) continue;
        const openW = wRe.lastIndex - 1;
        const closeW = matchBracket(masked, openW);
        const tableExpr = codeText.slice(openW + 1, closeW).trim();
        ownerWrites.push({ pool: poolName, op, rawTableExpr: tableExpr });
      }
    }
  }

  // Also check `tx.select` handled in rlsBlocks — build RLS read list from rlsBlocks
  const rlsReads = [];
  for (const b of rlsBlocks) {
    for (const r of b.reads) {
      rlsReads.push({ ...r, pool: 'rls', rlsUserIdArg: b.userIdArg, passesStudentPkAsUserId: b.passesStudentPkAsUserId, blockLabel: b.label });
    }
  }

  // Enrich queries with tables and scope info
  const enrich = (q) => {
    const resolveExpr = (ex) => {
      if (q.relationalTable && ex === q.fromTables[0]) return q.relationalTable;
      // skip subquery expressions like `db.select(...)` inside from
      if (ex.includes('(')) return null;
      return resolveTableIdent(ex, ctx, ctx.namespaceLocals);
    };
    const tables = new Set();
    const unresolvedTableExprs = [];
    for (const ex of [...q.fromTables, ...q.joinTables]) {
      if (!ex) continue;
      const t = resolveExpr(ex);
      if (t) tables.add(t);
      else if (/^\w+$/.test(ex)) unresolvedTableExprs.push(ex);
    }
    const tableList = [...tables];
    const privateTables = tableList.filter(t => isUserPrivateTable(t, ctx.rlsTables, ctx.tableToColumns));
    const scope = hasSessionScopePredicate(q, privateTables, ctx, taint);
    // Find slice of enclosing code after query for post-fetch check
    const postFetch = privateTables.length > 0 && !scope.scoped && q.endIdx != null
      ? hasPostFetchOwnershipCheck(codeText, q.endIdx, null)
      : false;
    return {
      ...q,
      tables: tableList,
      privateTables,
      unresolvedTableExprs,
      appScoped: scope.scoped,
      matchedScopeCols: scope.matchedCols,
      postFetchCheck: postFetch,
    };
  };

  return {
    label,
    ownerReads: ownerReads.map(enrich),
    rlsReads: rlsReads.map(enrich).concat(rlsPoolReads.filter(r => r.pool === 'rls').map(enrich)),
    unguardedAppDbReads: rlsPoolReads.filter(r => r.note && r.note.includes('outside')),
    nestedOwnerReadsInRls: rlsPoolReads.filter(r => r.pool !== 'rls').map(enrich),
    rlsBlocks: rlsBlocks.map(b => ({ ...b, reads: b.reads.map(enrich) })),
    ownerWrites,
  };
}

// ─────────────────────────────────────────────────────────────────────────
// Reachable module function graph (entry + 1/2-hop @/lib function slices)
// ─────────────────────────────────────────────────────────────────────────

function paramNamesFromText(paramsText) {
  // first param or destructured param keys
  const parts = splitTopLevelList(paramsText);
  const first = (parts[0] || '').trim();
  if (!first) return [];
  if (first.startsWith('{')) {
    const names = [];
    for (const item of first.slice(1, -1).split(',')) {
      const p = item.trim().replace(/^\.\.\./, '');
      if (!p) continue;
      const colon = p.indexOf(':');
      const local = colon > -1 ? p.slice(colon + 1).trim() : p.split('=')[0].trim();
      const orig = colon > -1 ? p.slice(0, colon).trim() : p.split('=')[0].trim();
      if (/^\w+$/.test(local)) names.push(local);
      if (/^\w+$/.test(orig)) names.push(orig);
    }
    return names;
  }
  const name = first.split(':')[0].split('=')[0].trim();
  return /^\w+$/.test(name) ? [name] : [];
}

const libFunctionCache = new Map();
const functionDefsCache = new Map();

function cachedFunctionDefs(root, relModule) {
  const k = `${root}:${relModule}`;
  if (!functionDefsCache.has(k)) {
    functionDefsCache.set(k, extractFunctionDefs(entrySrcForModule(root, relModule)));
  }
  return functionDefsCache.get(k);
}

function resolveLibFunction(root, relModule, exportName, visitedExports = new Set()) {
  const cacheKey = `${root}|${relModule}|${exportName}`;
  if (visitedExports.size === 0 && libFunctionCache.has(cacheKey)) return libFunctionCache.get(cacheKey);
  const result = resolveLibFunctionUncached(root, relModule, exportName, visitedExports);
  if (visitedExports.size === 0) libFunctionCache.set(cacheKey, result);
  return result;
}

function resolveLibFunctionUncached(root, relModule, exportName, visitedExports = new Set()) {
  const key = `${relModule}::${exportName}`;
  if (visitedExports.has(key)) return null;
  visitedExports.add(key);
  const abs = path.join(root, relModule);
  if (!fs.existsSync(abs)) return null;
  const src = fs.readFileSync(abs, 'utf8');
  const defs = extractFunctionDefs(src);
  if (defs.has(exportName)) return { relModule, fnName: exportName, def: defs.get(exportName), src, defs };

  // Check `export { orig as exportName } from './other'` or `export { x }`
  const masked = maskCode(src);
  const expListRe = /export\s*\{([^}]+)\}(?:\s*from\s*['"]([^'"]+)['"])?/g;
  for (const m of masked.matchAll(expListRe)) {
    for (const item of m[1].split(',')) {
      const p = item.trim().replace(/^type\s+/, '');
      if (!p) continue;
      const asM = p.match(/^(\w+)\s+as\s+(\w+)$/);
      const origName = asM ? asM[1] : p;
      const exportedAs = asM ? asM[2] : p;
      if (exportedAs !== exportName) continue;
      if (m[2]) {
        const target = resolveModulePath(root, relModule, m[2]);
        if (target) return resolveLibFunction(root, target, origName, visitedExports);
      }
      if (defs.has(origName)) return { relModule, fnName: origName, def: defs.get(origName), src, defs };
    }
  }
  return null;
}

/**
 * Build the set of code units (function slices) reachable from one entry file.
 * Includes the entry module's own server functions and 1/2-hop @/lib functions
 * actually called from reachable slices.
 */
function collectReachableUnits(root, entryRel, schemaReg, rlsTables) {
  const visitedFns = new Map(); // key -> unit record
  const taintedParamsByFn = new Map(); // key -> Set of tainted param names
  const queue = [];

  const addUnit = (relModule, fnKey, paramsText, bodyText, taintedParams, via) => {
    const key = `${relModule}#${fnKey}`;
    if (visitedFns.has(key)) {
      // merge tainted params and re-queue if new ones appear
      const rec = taintedParamsByFn.get(key);
      let changed = false;
      for (const p of taintedParams) if (!rec.has(p)) { rec.add(p); changed = true; }
      if (changed) queue.push(key);
      return;
    }
    const src = fs.readFileSync(path.join(root, relModule), 'utf8');
    const imports = parseImports(src);
    const namespaceLocals = new Set(imports.filter(i => i.kind === 'namespace' && (i.source === '@/db/schema' || i.source.startsWith('@/db/schema'))).map(i => i.localName));
    const tableAliasToSql = new Map();
    for (const imp of imports) {
      if (imp.source === '@/db/schema' || imp.source.startsWith('@/db/schema-')) {
        if (schemaReg.identToTable.has(imp.importedName)) tableAliasToSql.set(imp.localName, schemaReg.identToTable.get(imp.importedName));
      }
    }
    const localImportMap = new Map(); // localName -> { source, importedName }
    for (const imp of imports) {
      if (imp.kind === 'named' || imp.kind === 'default') localImportMap.set(imp.localName, imp);
    }
    visitedFns.set(key, { key, relModule, fnKey, paramsText, bodyText, taintedParams, via, localImportMap, tableAliasToSql, namespaceLocals, imports });
    taintedParamsByFn.set(key, new Set(taintedParams));
    queue.push(key);
  };

  // Entry module: analyze whole module server portion (entry pages/actions/routes)
  const entrySrc = fs.readFileSync(path.join(root, entryRel), 'utf8');
  const entryParams = [];
  addUnit(entryRel, '<module>', '', entrySrc, entryParams, 'entry');

  // Also decompose entry into exported/default functions so param taint from session is local to each function.
  const entryDefs = extractFunctionDefs(entrySrc);
  for (const [name, def] of entryDefs) {
    addUnit(entryRel, name, def.paramsText, def.bodyText, [], 'entry-function');
  }

  let hopsBudgetKeys = new Set();
  while (queue.length) {
    const key = queue.shift();
    const unit = visitedFns.get(key);
    const taintedSet = taintedParamsByFn.get(key);
    unit.taintedParams = new Set(taintedSet);
    const paramList = unit.paramsText ? paramNamesFromText(unit.paramsText) : [];
    // If taintedSet non-empty, keep only names corresponding to known params or object-destructured keys
    unit.effectiveTaintedParams = new Set([...taintedSet].filter(p => paramList.includes(p) || paramList.length === 0));

    // Discover local helper defs and imported calls in body
    const localDefs = cachedFunctionDefs(root, unit.relModule);
    const callRe = /\b([A-Za-z_$][\w$]*)\s*\(/g;
    let cm;
    const maskedBody = maskCode(unit.bodyText);
    // Hoist taint analysis out of the per-call loop: it depends only on the
    // unit body and effective tainted params, so recomputing it for every
    // call expression made large modules quadratic (20s+ per 35KB page).
    const callerTaint = computeLocalTaint(unit.bodyText, unit.effectiveTaintedParams);
    while ((cm = callRe.exec(maskedBody))) {
      const callee = cm[1];
      if (['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'typeof', 'await', 'Promise'].includes(callee)) continue;
      const openC = cm.index + cm[0].lastIndexOf('(');
      const closeC = matchBracket(maskedBody, openC);
      if (closeC < 0) continue;
      const argText = unit.bodyText.slice(openC + 1, closeC);
      const args = splitTopLevelList(argText);
      // Evaluate argument taint against the unit-level caller taint computed above.
      const argIsTainted = args.map(a => a.trim()).map(a => {
        if (!a) return false;
        // expression like me.id / user.id / params.studentId (if params tainted) / studentId
        if (callerTaint.isSessionDerivedIdExpr(a)) return true;
        // also expressions embedding tainted value directly
        return false;
      });

      // Local helper function in same module?
      if (localDefs.has(callee) && localDefs.get(callee).start !== unit.startIdx) {
        const def = localDefs.get(callee);
        const targetKey = `${unit.relModule}#${callee}`;
        // For non-entry local helpers, track tainted params by param position
        const paramNames = def.paramsText.split(',').map(s => s.trim().split(/[:\s=]/)[0]).filter(Boolean);
        const tp = [];
        paramNames.forEach((pn, idx) => { if (argIsTainted[idx]) tp.push(pn); });
        const isEntryMod = unit.relModule === entryRel;
        const defRel = isEntryMod ? unit.relModule : unit.relModule;
        // Only add local helpers of entry via addUnit if not same unit; addUnit handles entry-local helpers by key relModule#name
        addUnit(defRel, callee, def.paramsText, def.bodyText, tp, `${unit.fnKey} local call`);
        // Ensure tainted params recorded for entry module functions too (already via addUnit)
        hopsBudgetKeys.add(targetKey);
        continue;
      }

      // Imported @/lib function (1st or 2nd hop — count distinct lib module depth)
      const imp = unit.localImportMap.get(callee);
      if (imp && (imp.source === '@/lib' || imp.source.startsWith('@/lib/')) && !imp.source.startsWith('@/lib/auth')) {
        // Compute hop depth: track chain via unit.via? Use module-hop map on unit
        const hopDepth = unit.hopDepth != null ? unit.hopDepth + 1 : 1;
        if (hopDepth > 2) continue;
        const targetRel = resolveModulePath(root, unit.relModule, imp.source);
        if (!targetRel || targetRel.startsWith('src/db/')) continue;
        const resolved = resolveLibFunction(root, targetRel, imp.importedName);
        if (!resolved) continue;
        // Avoid infinite loops on huge utility trees: only include functions that touch DB or call local helpers with DB
        const def = resolved.def;
        const targetKey = `${resolved.relModule}#${resolved.fnName}`;
        // Only trace into DB-touching functions or functions that call DB-touching local helpers
        if (!/\b(?:db|appDb|withUserRls)\s*(?:\.|\s)/.test(maskCode(def.bodyText)) && !/\bpool\.query\b/.test(def.bodyText)) {
          // check if calls a local helper in same module that touches db — cheap check: function contains any known db-helper call
          const localNames = [...cachedFunctionDefs(root, resolved.relModule).keys()].filter(n => n !== resolved.fnName);
          const callsHelper = localNames.some(n => new RegExp(`\\b${n}\\s*\\(`).test(maskCode(def.bodyText)));
          if (!callsHelper) continue;
        }
        const paramNames = def.paramsText.startsWith('{')
          ? paramNamesFromText(def.paramsText)
          : splitTopLevelList(def.paramsText).map(s => s.split(/[:\s=]/)[0].trim()).filter(n => /^\w+$/.test(n));
        const tp = [];
        paramNames.forEach((pn, idx) => { if (argIsTainted[idx]) tp.push(pn); });
        addUnit(resolved.relModule, resolved.fnName, def.paramsText, def.bodyText, tp, `${unit.relModule}#${unit.fnKey} -> ${callee} (hop ${hopDepth})`);
        const u2 = visitedFns.get(targetKey);
        if (u2) u2.hopDepth = hopDepth;
      }
      // Also trace `@/lib/auth` getStudentByUser/getStaffByUser? Their scope is `userId` column — already handled by taint rules; skip to avoid pulling auth.ts self-heal writes.
    }
  }

  return [...visitedFns.values()].map(u => {
    // Merge effective tainted params on unit before analysis
    u.initialTaintedParams = u.effectiveTaintedParams || u.taintedParams;
    return u;
  });
}

const moduleSrcCache = new Map();
function entrySrcForModule(root, rel) {
  const k = `${root}:${rel}`;
  if (!moduleSrcCache.has(k)) moduleSrcCache.set(k, fs.readFileSync(path.join(root, rel), 'utf8'));
  return moduleSrcCache.get(k);
}

// ─────────────────────────────────────────────────────────────────────────
// Documented justifications for unscoped owner reads (reviewed manually)
// ─────────────────────────────────────────────────────────────────────────

/**
 * Explicit, audited justifications for owner-pool reads of user-private tables
 * that do not filter directly by a session user/staff id column.
 * Key format: `<entryRelFile>::<table>`. Keep minimal and review regularly.
 */
export const DOCUMENTED_UNSCOPED_JUSTIFICATIONS = {
  // Filled only for genuine non-leak shared/aggregate reads after manual review.
  // Key format: `<entryRelFile>::<table>`; no blanket wildcards.
  'src/app/student/online-exams/[id]/check/page.tsx::course_offerings':
    'Public course-offering metadata (universityId / courseId via join) used only for the university-mismatch boundary check; student authorization is enforced by the subsequent enrollments query scoped to eq(enrollments.studentId, me.id) before any exam details are returned.',

  'src/app/student/online-exams/[id]/check/page.tsx::online_exam_defs':
    'Exam check-in metadata only (title/status/duration/lockdown/webcam interval) read by id; the page then queries enrollments scoped to eq(enrollments.studentId, me.id) via online_exam_offerings and returns notFound when the student is not enrolled, so no exam details are shown to non-enrolled students. No question/answer content is selected; the table now has staff-only RLS for afagh_app.',

  // ── Shared catalog / public directory lookups (course_offerings, staff+users professor names) ──
  'src/app/api/student/document-requests/upload/route.ts::audit_logs':
    'Reads only the latest append-only chain hash (audit_logs.hash) to link the new audit row; no user-private fields are selected. Actor is the session user from getSessionUser().',
  'src/app/api/student/offline-snapshot/route.ts::staff':
    'University-wide professor directory (staff.id) restricted to professorIds from the session student\'s own schedule; no private staff data returned.',
  'src/app/api/student/offline-snapshot/route.ts::users':
    'Professor display-name directory (users.firstName/lastName) joined for professorIds from the session student\'s own schedule.',
  'src/app/api/student/offline-snapshot/route.ts::course_offerings':
    'Public course-offering catalog metadata for the session student\'s own schedule offerings.',
  'src/app/professor/attendance/actions.ts::course_offerings':
    'Course-offering metadata (professorId / termId) used to verify the session professor owns the class session before attendance actions; ownership checked in the action body.',
  'src/app/professor/attendance/page.tsx::course_offerings':
    'Course-offering catalog joined for the session professor\'s own offerings (filtered by professorId/me.id).',
  'src/app/professor/availability/actions.ts::course_offerings':
    'Public offering→schedule lookup for the session professor\'s availability window.',
  'src/app/professor/broadcast/actions.ts::course_offerings':
    'Offering catalog metadata for the session professor\'s own courses (filtered by session staffId).',
  'src/app/professor/lesson-plan/actions.ts::course_offerings':
    'Offering metadata (professorId) fetched to verify session professor ownership before lesson-plan edit.',
  'src/app/professor/virtual-classes/actions.ts::course_offerings':
    'Offering catalog metadata for the session professor\'s own virtual classes (filtered by session staffId).',
  'src/app/student/enroll/actions.ts::course_offerings':
    'Public offering catalog (courseId, capacity, universityId, target degree/major) for the session student\'s university and term, before enrollment checks.',
  'src/app/student/enroll/actions.ts::schedules':
    'Class/exam schedule metadata (times/rooms only) for offerings already scoped to the session student\'s university (universityId = myUni) and visibility-filtered (offeringVisible); consumed in-memory by offeringId, no other-university offering schedule is exposed to the client.',
  'src/app/student/enroll/actions.ts::staff':
    'Professor display-name directory (staff.id, users.firstName/lastName) joined to public offering rows for the student\'s course cart.',
  'src/app/student/enroll/actions.ts::users':
    'Professor display-name directory (users.firstName/lastName) joined to public offering rows for the student\'s course cart.',
  'src/app/student/enroll/page.tsx::course_offerings':
    'Public offering catalog for the session student\'s university/term selection screen.',
  'src/app/student/enroll/page.tsx::staff':
    'Professor display-name directory joined to public offering rows on the enrollment catalog page.',
  'src/app/student/enroll/page.tsx::users':
    'Professor display-name directory (users.firstName/lastName) joined on the enrollment catalog page.',
  'src/app/student/exam-card/actions.ts::course_offerings':
    'Public offering metadata (termId/universityId) for an enrollment already verified as belonging to the session student (eq(enrollments.studentId, stu.id)).',
  'src/app/student/schedule/page.tsx::course_offerings':
    'Public offering catalog metadata for the session student\'s own weekly schedule.',
  'src/app/student/schedule/page.tsx::staff':
    'Professor display-name directory (staff.id) restricted to professorIds from the session student\'s own schedule.',
  'src/app/student/schedule/page.tsx::users':
    'Professor display-name directory (users.firstName/lastName) joined for professorIds from the session student\'s own schedule.',

  // ── Session-ownership enforced via helper params or post-fetch checks (not tracked across units by static taint) ──
  'src/app/professor/contract/actions.ts::users':
    'identityOf(userId) is called only with session user.id from requireRole([\'PROFESSOR\']) to read the professor\'s own nationalCode.',
  'src/app/professor/contract/actions.ts::electronic_documents':
    'Looks up documentHash for res.documentId returned by signContract(me.id, ...) which verifies the session professor owns the document.',
  'src/app/professor/grades/actions.ts::course_offerings':
    'Offering metadata/lock flags used for professor ownership validation (memberOwnershipOk / off.professorId !== me.id / assertGradeDeadline) before any grade read or write.',
  'src/app/professor/grades/actions.ts::offering_professors':
    'Co-teaching membership rows used exclusively by memberOwnershipOk(staffId, targets) / serverCoTeach(offeringId, me.id) to verify session professor ownership.',
  'src/app/professor/grades/actions.ts::enrollments':
    'Enrollment grade rows read only for offering/targets whose session professor ownership was already validated by memberOwnershipOk / assertGradeDeadline.',
  'src/app/professor/grades/page.tsx::course_offerings':
    'Offering catalog and grade-entry deadlines for offerings derived from the session professor\'s own classes.',
  'src/app/professor/grades/page.tsx::enrollments':
    'Student grade components read only for offeringIds belonging to the session professor (inArray(enrollments.offeringId, offeringIds)).',
  'src/app/professor/thesis/actions.ts::thesis_progress':
    'Reads supervisorId for the requested auditId and immediately rejects unless tp.supervisorId === me.id (session getStaffByUser(user.id)) before any write.',
  'src/app/student/actions.ts::students':
    'Status/university check on eq(students.id, opts.studentId) where opts.studentId is the session student id passed from the requireRole([\'STUDENT\']) caller.',
  'src/app/student/enroll/actions.ts::cart_items':
    'loadCartSnapshot(me.id, ...) restricts cart rows with eq(cart_items.studentId, studentId) where studentId is the session student id.',
  'src/app/student/exam-card/actions.ts::enrollments':
    'Enrollment lookup carries both eq(enrollments.id, enrollmentId) and eq(enrollments.studentId, stu.id) where stu comes from getStudentByUser(user.id).',
  'src/app/student/graduation/actions.ts::graduation_audits':
    'ownAudit(studentId, auditId) verifies the requested audit row equals the session student\'s audit (a.id !== own.id guard) before returning.',
  'src/app/student/thesis-proposal/actions.ts::student_documents':
    'ownDocument(userId, docId, ...) requires both eq(student_documents.id, docId) and eq(student_documents.personUserId, userId) with userId from ownAudit() → requireRole([\'STUDENT\']).',
};

// ─────────────────────────────────────────────────────────────────────────
// Documented justifications for shared helper units whose owner-pool reads are
// scoped by the caller's session (or operate on catalog/aggregate/demo data).
// Key format: `<moduleRel>#<fnKey>` — applied to any entry that reaches the unit.
// ─────────────────────────────────────────────────────────────────────────

export const DOCUMENTED_UNIT_JUSTIFICATIONS = {
  'src/lib/regulations-engine.ts#evaluateStudentRegulationStatus':
    'Reads students by id and enrollments/course_offerings where enrollments.studentId = studentId; student portal callers pass the session student id (getStudentByUser(user.id)) and admin callers pass an admin-authorized target student.',
  'src/lib/curriculum-apply.ts#resolveStudentCurriculum':
    'Reads the students row by eq(students.id, studentId) and that student\'s major curriculum versions; student portal callers pass the session student id, admin callers pass an admin-authorized target.',
  'src/lib/polls.ts#hydrate':
    'Poll aggregate query returns only grouped counts per poll/option (no individual voter rows); the per-user vote query filters eq(poll_votes.userId, viewer.userId) with the session viewer id.',
  'src/lib/thesis/research-areas.ts#listResearchAreas':
    'Research-area catalog rows filtered by the supervisor\'s own universityId + supervisorStaffId; catalog metadata, not another user\'s private record.',
  'src/lib/thesis/research-areas.ts#listActiveAreasForQuota':
    'Active research-area catalog rows for a quota (isActive = 1), intentionally readable by students per RLS policy thesis_area_student_read.',
  'src/lib/demo-grades-seed.ts#ensureGradePersistence':
    'Demo-only self-healing seed helper gated by isDemoMode() (never executed in production); reads synthetic demo users/students by synthetic nationalCode/studentCode.',
  'src/lib/demo-grades-seed.ts#resolveStudentRow':
    'Demo-only self-healing seed helper gated by isDemoMode(); resolves synthetic demo student rows for grade seeding.',
};

// ─────────────────────────────────────────────────────────────────────────
// Main audit runner
// ─────────────────────────────────────────────────────────────────────────

function walkFiles(dir, pred, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(full, pred, out);
    else if (ent.isFile() && pred(full)) out.push(full);
  }
  return out;
}

export function runRlsCoverageAudit(options = {}) {
  const root = options.root || DEFAULT_ROOT;
  const hardeningSql = fs.readFileSync(path.join(root, 'src/db/pg-hardening.sql'), 'utf8');
  const h = parseHardeningSql(hardeningSql);
  const schemaReg = loadSchemaRegistry(root);

  const entryRels = [
    ...walkFiles(path.join(root, 'src/app/student'), f => /\.(tsx)$/.test(f) || /[\\/]actions\.ts$/.test(f)),
    ...walkFiles(path.join(root, 'src/app/professor'), f => /\.(tsx)$/.test(f) || /[\\/]actions\.ts$/.test(f)),
    ...walkFiles(path.join(root, 'src/app/api/student'), f => /[\\/]route\.ts$/.test(f)),
    ...walkFiles(path.join(root, 'src/app/api/professor'), f => /[\\/]route\.ts$/.test(f)),
  ].map(f => path.relative(root, f).replace(/\\/g, '/')).sort();
  const uniqueEntryRels = [...new Set(entryRels)];

  const portalReadPaths = [];
  let scannedWithDb = 0;
  let scannedWithoutDbReads = 0;

  for (const entryRel of uniqueEntryRels) {
    if (process.env.AUDIT_PROGRESS) console.error(`[audit] ${uniqueEntryRels.indexOf(entryRel) + 1}/${uniqueEntryRels.length} ${entryRel}`);
    const fullSrc = fs.readFileSync(path.join(root, entryRel), 'utf8');
    // Skip pure client components — they are not server DB read paths
    if (/^\s*['"]use client['"]/m.test(fullSrc.slice(0, 400))) {
      scannedWithoutDbReads++;
      continue;
    }

    // Entry-level table alias map (includes all imports of entry module)
    const entryImports = parseImports(fullSrc);
    const entryNamespaceLocals = new Set(entryImports.filter(i => i.kind === 'namespace' && i.source.startsWith('@/db/schema')).map(i => i.localName));
    const entryTableAliasToSql = new Map();
    for (const imp of entryImports) {
      if (imp.source === '@/db/schema' || imp.source.startsWith('@/db/schema-')) {
        if (schemaReg.identToTable.has(imp.importedName)) entryTableAliasToSql.set(imp.localName, schemaReg.identToTable.get(imp.importedName));
      }
    }

    const units = collectReachableUnits(root, entryRel, schemaReg, h.rlsTables);
    // Also handle entry default-exported page functions not caught by `export function NAME` regex
    // (e.g. `export default async function Page()`) — whole-module unit covers them.

    const allOwnerReads = new Map();
    const allRlsReads = new Map();
    const rlsBlocksAll = [];
    const allOwnerWrites = [];
    const unitSummaries = [];

    for (const u of units) {
      const baseTableAlias = u.relModule === entryRel ? entryTableAliasToSql : u.tableAliasToSql;
      const ctx = {
        identToTable: schemaReg.identToTable,
        tableToColumns: schemaReg.tableToColumns,
        rlsTables: h.rlsTables,
        tableAliasToSql: baseTableAlias,
        namespaceLocals: u.namespaceLocals || entryNamespaceLocals,
        initialTaintedParams: u.initialTaintedParams || new Set(),
      };
      const res = analyzeCodeUnit(`${entryRel} -> ${u.relModule}#${u.fnKey}`, u.bodyText, ctx);
      for (const q of res.ownerReads) {
        const k = `${u.relModule}:${q.startIdx}:${q.text.length}`;
        if (!allOwnerReads.has(k)) allOwnerReads.set(k, { ...q, sourceUnit: u.relModule, fnKey: u.fnKey, via: u.via });
      }
      for (const q of res.rlsReads) {
        const k = `${u.relModule}:${q.startIdx}:${q.text.length}`;
        if (!allRlsReads.has(k)) allRlsReads.set(k, { ...q, sourceUnit: u.relModule, fnKey: u.fnKey, via: u.via });
      }
      for (const b of res.rlsBlocks) {
        const k = `${u.relModule}:${b.startIdx}`;
        if (!rlsBlocksAll.some(x => x._k === k)) rlsBlocksAll.push({ ...b, _k: k, sourceUnit: u.relModule, fnKey: u.fnKey });
      }
      for (const w of res.ownerWrites) allOwnerWrites.push({ ...w, sourceUnit: u.relModule });
      unitSummaries.push({ relModule: u.relModule, fnKey: u.fnKey, ownerReads: res.ownerReads.length, rlsReads: res.rlsReads.length });
    }

    const ownerReads = [...allOwnerReads.values()];
    const rlsReads = [...allRlsReads.values()];
    if (!ownerReads.length && !rlsReads.length && !rlsBlocksAll.length) {
      scannedWithoutDbReads++;
      continue;
    }
    scannedWithDb++;

    const touchedTables = [...new Set([...ownerReads, ...rlsReads].flatMap(q => q.tables))].sort();
    const touchedPrivateTables = [...new Set([...ownerReads, ...rlsReads].flatMap(q => q.privateTables))].sort();

    // RLS policy coverage across touched private tables
    const coveredPrivate = touchedPrivateTables.filter(t =>
      h.rlsTables.has(t) && h.hasSelectGrant(t) && h.selectPolicyTables.has(t)
    );
    const nonRlsPrivate = touchedPrivateTables.filter(t => !h.rlsTables.has(t));
    let rlsPolicyCoverage = 'n/a';
    if (touchedPrivateTables.length > 0) {
      if (coveredPrivate.length === touchedPrivateTables.length) rlsPolicyCoverage = 'yes';
      else if (coveredPrivate.length === 0) rlsPolicyCoverage = 'no';
      else rlsPolicyCoverage = 'partial';
    }

    // Check withUserRls safety: write grants/policies + SELECT policy + user key
    const rlsSafetyIssues = [];
    for (const b of rlsBlocksAll) {
      if (b.passesStudentPkAsUserId) {
        rlsSafetyIssues.push({ kind: 'wrong-user-key', detail: `withUserRls(${b.userIdArg}) in ${b.sourceUnit}#${b.fnKey} passes students.id, not users.id` });
      }
      for (const r of b.reads) {
        for (const t of r.tables) {
          if (!h.hasSelectGrant(t)) rlsSafetyIssues.push({ kind: 'rls-select-not-granted', detail: `Table ${t} lacks SELECT grant for afagh_app (${b.sourceUnit})` });
          if (h.rlsTables.has(t) && !h.selectPolicyTables.has(t)) {
            rlsSafetyIssues.push({ kind: 'rls-select-policy-missing', detail: `Table ${t} has RLS enabled but no SELECT policy for afagh_app (${b.sourceUnit})` });
          }
        }
      }
      for (const w of b.writes) {
        const t = w.table;
        if (!h.rlsTables.has(t) || !h.hasSelectGrant(t)) {
          // even without RLS, table grant still required
        }
        let grantOk = false;
        if (w.op === 'insert') grantOk = h.canInsert(t);
        else if (w.op === 'delete') grantOk = h.canDelete(t);
        else if (w.op === 'update') grantOk = h.canUpdate(t, w.columns);
        const policiesForTable = h.policies.get(t) || [];
        const hasCmdPolicy = policiesForTable.some(p => p.forAfaghApp && (p.cmd === w.op.toUpperCase() || p.cmd === 'ALL'));
        const policyNeeded = h.rlsTables.has(t);
        if (!grantOk || (policyNeeded && !hasCmdPolicy)) {
          rlsSafetyIssues.push({
            kind: 'rls-write-grant-missing',
            detail: `${b.sourceUnit}#${b.fnKey}: withUserRls performs ${w.op.toUpperCase()} on "${t}" — grantOk=${grantOk}, rlsPolicyOk=${policyNeeded ? hasCmdPolicy : true}`,
          });
        }
      }
    }

    // Unscoped owner reads (and non-RLS-table private reads under withUserRls lacking app scope)
    const unscopedOwnerFindings = [];
    const scopedOwnerPrivateTables = new Set();
    const justifiedFindings = [];
    for (const q of ownerReads) {
      if (!q.privateTables.length) continue;
      if (q.appScoped || q.postFetchCheck) {
        for (const t of q.privateTables) scopedOwnerPrivateTables.add(t);
        continue;
      }
      const unscopedTables = q.privateTables.filter(t => !scopedOwnerPrivateTables.has(t) || true);
      for (const t of q.privateTables) {
        const key = `${entryRel}::${t}`;
        const unitKey = `${q.sourceUnit}#${q.fnKey}`;
        if (DOCUMENTED_UNSCOPED_JUSTIFICATIONS[key]) {
          justifiedFindings.push({ table: t, query: q.text.slice(0, 200), justification: DOCUMENTED_UNSCOPED_JUSTIFICATIONS[key] });
        } else if (DOCUMENTED_UNIT_JUSTIFICATIONS[unitKey]) {
          justifiedFindings.push({ table: t, query: q.text.slice(0, 200), justification: DOCUMENTED_UNIT_JUSTIFICATIONS[unitKey] });
        } else {
          unscopedOwnerFindings.push({
            table: t,
            sourceUnit: q.sourceUnit,
            fnKey: q.fnKey,
            via: q.via,
            reason: 'owner-pool read of user-private table without session-scoped ownership predicate',
            querySnippet: q.text.replace(/\s+/g, ' ').slice(0, 260),
          });
        }
      }
      void unscopedTables;
    }

    // Non-RLS private tables read under withUserRls: DB policy does NOT protect them — app filter must
    const nonRlsPrivateReads = rlsReads.filter(q => q.privateTables.some(t => !h.rlsTables.has(t)));

    let risk;
    if (rlsSafetyIssues.length > 0 || unscopedOwnerFindings.length > 0 || ownerReads.some(q => q.pool === 'owner' && q.note)) {
      risk = 'needs-review';
    } else if (nonRlsPrivateReads.length > 0) {
      // Non-RLS private tables rely on app filter even inside withUserRls
      const allScoped = nonRlsPrivateReads.every(q => q.appScoped || q.postFetchCheck);
      risk = allScoped ? 'app-isolated-audited' : 'needs-review';
    } else if (ownerReads.some(q => q.privateTables.length > 0)) {
      risk = 'app-isolated-audited';
    } else {
      risk = 'covered-by-rls';
    }

    // Pool label
    let poolLabel;
    const hasRlsRead = rlsReads.length > 0 || rlsBlocksAll.length > 0;
    const hasOwnerRead = ownerReads.length > 0;
    if (hasRlsRead && hasOwnerRead) poolLabel = 'mixed';
    else if (hasRlsRead) poolLabel = 'rls';
    else poolLabel = 'owner';

    // App-level scope for private owner reads
    const ownerPrivateReads = ownerReads.filter(q => q.privateTables.length > 0);
    let appScopeLabel;
    if (!ownerPrivateReads.length && !touchedPrivateTables.length) appScopeLabel = 'n/a';
    else if (ownerPrivateReads.length === 0) appScopeLabel = 'yes'; // enforced by RLS + session userId
    else if (ownerPrivateReads.every(q => q.appScoped || q.postFetchCheck)) appScopeLabel = 'yes';
    else if (ownerPrivateReads.some(q => q.appScoped || q.postFetchCheck)) appScopeLabel = 'partial';
    else appScopeLabel = 'no';

    // Inline calls to tx writes / RLS checks
    const reasons = [];
    if (risk === 'covered-by-rls') reasons.push('All user-private reads run inside withUserRls with SELECT grants and self-keyed SELECT policies; remaining owner reads (if any) touch only non-private reference/catalog tables.');
    for (const t of [...new Set(ownerPrivateReads.filter(q => q.appScoped || q.postFetchCheck).map(q => q.privateTables).flat())]) {
      reasons.push(`Owner-pool read of ${t} carries session-scoped ownership predicate/post-fetch check.`);
    }
    for (const j of justifiedFindings) reasons.push(`Documented exception for ${j.table}: ${j.justification}`);
    if (nonRlsPrivate.length) reasons.push(`Note: ${nonRlsPrivate.join(', ')} lack RLS (enabled=false); isolation on those tables relies on app-level filters and SELECT grants.`);

    portalReadPaths.push({
      file: entryRel,
      pool: poolLabel,
      tables: touchedTables,
      privateTables: touchedPrivateTables,
      appScope: appScopeLabel,
      rlsPolicyCoverage,
      risk,
      reasons,
      rlsUserIds: [...new Set(rlsBlocksAll.map(b => b.userIdArg))],
      rlsReadCount: rlsReads.length,
      ownerReadCount: ownerReads.length,
      rlsSafetyIssues,
      unscopedOwnerFindings,
      justifiedFindings: justifiedFindings.map(j => ({ table: j.table, justification: j.justification })),
      detail: {
        ownerReads: ownerReads.map(q => ({
          sourceUnit: q.sourceUnit, fnKey: q.fnKey, via: q.via, tables: q.tables, privateTables: q.privateTables,
          appScoped: q.appScoped, postFetchCheck: q.postFetchCheck, snippet: q.text.replace(/\s+/g, ' ').slice(0, 320),
        })),
        rlsReads: rlsReads.map(q => ({
          sourceUnit: q.sourceUnit, fnKey: q.fnKey, tables: q.tables, privateTables: q.privateTables,
          appScoped: q.appScoped, rlsUserIdArg: q.rlsUserIdArg, snippet: q.text.replace(/\s+/g, ' ').slice(0, 320),
        })),
      },
    });
  }

  const riskCounts = { 'covered-by-rls': 0, 'app-isolated-audited': 0, 'needs-review': 0 };
  for (const p of portalReadPaths) riskCounts[p.risk] = (riskCounts[p.risk] || 0) + 1;

  const unmitigatedUnscoped = portalReadPaths.flatMap(p => p.unscopedOwnerFindings.map(u => ({ file: p.file, ...u })));

  return {
    generatedAt: new Date().toISOString(),
    method: 'Static analysis of pg-hardening.sql (ordered GRANT/REVOKE + CREATE POLICY + ENABLE RLS) and portal entry files under src/app/{student,professor}/** (tsx, actions.ts) + src/app/api/{student,professor}/**/route.ts. DB usage is traced in the entry file plus 1–2 hop @/lib imports (function-slice reachability: only named exports imported by reachable callers and their transitive local helpers, not unrelated admin exports in the same module). Comments/strings masked lexically; query chains parsed with balanced brackets. Scope = explicit session-derived ownership predicate on studentId/userId/personUserId/studentUserId/staffId (or ownership-verified post-fetch check on PK lookup). Tables = resolved via pgTable export mapping from schema.ts + schema-*.ts. app.user_id convention verified: policies compare nullif(current_setting(\'app.user_id\', true), \'\')::int against users.id / students.userId / staff.userId (so withUserRls receives session users.id and set_config string format is compatible).',
    hardening: {
      rlsEnabledCount: h.rlsTables.size,
      rlsEnabledTables: [...h.rlsTables].sort(),
      tablesWithAfaghAppSelectPolicy: h.selectPolicyTables.size,
      policyCount: [...h.policies.values()].reduce((n, arr) => n + arr.length, 0),
      grants: h.summaryGrants,
    },
    summary: {
      entryFilesScanned: uniqueEntryRels.length,
      dbReadPathsAudited: portalReadPaths.length,
      filesWithoutDbReads: scannedWithoutDbReads,
      riskCounts,
      unmitigatedUnscopedCount: unmitigatedUnscoped.length,
      rlsSafetyIssueCount: portalReadPaths.reduce((n, p) => n + p.rlsSafetyIssues.length, 0),
    },
    unmitigatedUnscoped,
    paths: portalReadPaths,
  };
}

export function formatMarkdownReport(report) {
  const lines = [];
  lines.push('# RLS Read-Path Coverage Audit — Student & Professor Portals');
  lines.push('');
  lines.push(`Generated by \`scripts/rls-coverage-audit.mjs\` (deterministic static analysis; no DB connection required). Regenerate with \`node scripts/rls-coverage-audit.mjs --write\`.`);
  lines.push('');
  lines.push('## Methodology');
  lines.push('');
  lines.push(report.method);
  lines.push('');
  lines.push('### `afagh_app` privilege & policy model extracted from `pg-hardening.sql`');
  lines.push('');
  lines.push(`- Tables with \`ENABLE ROW LEVEL SECURITY\`: **${report.hardening.rlsEnabledCount}** (plus dynamic \`enr_extra_backup_%\` loop).`);
  lines.push(`- Tables with at least one \`SELECT\`/\`ALL\` policy for \`afagh_app\`: **${report.hardening.tablesWithAfaghAppSelectPolicy}**. Total \`CREATE POLICY\` statements: **${report.hardening.policyCount}**.`);
  lines.push(`- SELECT privilege: granted on ALL TABLES except explicit \`REVOKE SELECT\` on **${report.hardening.grants.selectRevokedTables.length}** deny-all secret/archive tables (${report.hardening.grants.selectRevokedTables.join(', ')}).`);
  lines.push(`- INSERT grants: ${report.hardening.grants.insert.join(', ')}`);
  lines.push(`- UPDATE grants: ${Object.entries(report.hardening.grants.update).map(([k, v]) => `${k} (${v === true ? 'all cols' : v.join(', ')})`).join(', ')}`);
  lines.push(`- DELETE grants: ${report.hardening.grants.delete.join(', ')}`);
  lines.push('- **app.user_id convention**: every self policy uses `nullif(current_setting(\'app.user_id\', true), \'\')::int` and compares it to `users.id`, `students.userId`, or `staff.userId`. `withUserRls(userId, ...)` sets `set_config(\'app.user_id\', String(userId), true)` inside a transaction on `appPool` (`afagh_app`, `NOSUPERUSER NOBYPASSRLS`). The setting value format (decimal string cast to int) matches all policies, and the value passed MUST be **session `users.id`** — never `students.id`.');
  lines.push('- **Fail-closed**: in production `withUserRls` rethrows security/infra errors (42501 permission denied, 25006 read-only, 28P01 auth, etc.) and NEVER falls back to owner `db`. In dev it logs `rls_dev_fallback_enabled` and runs on owner `db` — which is why writes inside `withUserRls` without `afagh_app` grants silently pass in dev and fail in prod.');
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push(`- Portal entry files scanned: **${report.summary.entryFilesScanned}**`);
  lines.push(`- DB read paths audited (files with at least one server DB read): **${report.summary.dbReadPathsAudited}**`);
  lines.push(`- Entry files without DB reads (or pure client components): **${report.summary.filesWithoutDbReads}**`);
  lines.push(`- \`covered-by-rls\`: **${report.summary.riskCounts['covered-by-rls'] || 0}**`);
  lines.push(`- \`app-isolated-audited\`: **${report.summary.riskCounts['app-isolated-audited'] || 0}**`);
  lines.push(`- \`needs-review\`: **${report.summary.riskCounts['needs-review'] || 0}**`);
  lines.push(`- Unmitigated unscoped owner-pool reads lacking documented justification: **${report.summary.unmitigatedUnscopedCount}**`);
  lines.push(`- \`withUserRls\` safety issues (write-grant / policy / wrong user key): **${report.summary.rlsSafetyIssueCount}**`);
  lines.push('');

  if (report.unmitigatedUnscoped.length) {
    lines.push('## Unmitigated unscoped owner-pool reads');
    lines.push('');
    for (const u of report.unmitigatedUnscoped) {
      lines.push(`- \`${u.file}\` → table \`${u.table}\` (${u.sourceUnit}#${u.fnKey}): ${u.reason} — \`${u.querySnippet}\``);
    }
    lines.push('');
  }

  lines.push('## Per-path inventory');
  lines.push('');
  for (const p of report.paths) {
    lines.push(`### \`${p.file}\``);
    lines.push('');
    lines.push(`- Pool used: \`${p.pool}\` (owner reads: ${p.ownerReadCount}, RLS reads: ${p.rlsReadCount}${p.rlsUserIds.length ? `, withUserRls args: ${p.rlsUserIds.join(', ')}` : ''})`);
    lines.push(`- Tables touched: ${p.tables.map(t => `\`${t}\``).join(', ') || '(none resolved)'}`);
    lines.push(`- User-private tables touched: ${p.privateTables.map(t => `\`${t}\``).join(', ') || 'none'}`);
    lines.push(`- App-level scope present (on user-private reads): **${p.appScope}**`);
    lines.push(`- RLS policy coverage (of user-private tables): **${p.rlsPolicyCoverage}**`);
    lines.push(`- Risk classification: **${p.risk}**`);
    if (p.reasons.length) {
      for (const r of p.reasons) lines.push(`  - ${r}`);
    }
    if (p.rlsSafetyIssues.length) {
      for (const s of p.rlsSafetyIssues) lines.push(`  - ⚠ RLS safety issue: ${s.detail}`);
    }
    for (const u of p.unscopedOwnerFindings) {
      lines.push(`  - ❌ Unscoped owner read: \`${u.table}\` via \`${u.sourceUnit}#${u.fnKey}\` — \`${u.querySnippet}\``);
    }
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

const isMain = (() => {
  try {
    return process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch { return false; }
})();

if (isMain) {
  const args = process.argv.slice(2);
  const report = runRlsCoverageAudit();
  if (args.includes('--write')) {
    const docsDir = path.join(DEFAULT_ROOT, 'docs');
    fs.mkdirSync(docsDir, { recursive: true });
    fs.writeFileSync(path.join(docsDir, 'rls-read-coverage-audit.json'), JSON.stringify(report, null, 2) + '\n');
    fs.writeFileSync(path.join(docsDir, 'rls-read-coverage-audit.md'), formatMarkdownReport(report));
    console.log('Wrote docs/rls-read-coverage-audit.md and docs/rls-read-coverage-audit.json');
  }
  console.log(JSON.stringify(report.summary, null, 2));
  if (report.unmitigatedUnscoped.length) {
    console.log('\nUnmitigated unscoped owner reads:');
    for (const u of report.unmitigatedUnscoped) {
      console.log(`  - ${u.file} -> ${u.table} (${u.sourceUnit}#${u.fnKey}): ${u.querySnippet}`);
    }
  }
  if (args.includes('--fail-on-unscoped') && report.unmitigatedUnscoped.length > 0) {
    console.error(`\nFAILED: ${report.unmitigatedUnscoped.length} unjustified unscoped owner-pool read(s).`);
    process.exit(1);
  }
}
