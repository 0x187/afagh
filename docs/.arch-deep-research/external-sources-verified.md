# External Official Sources — Verified via WebFetch (2026-12-24)

Only URLs below were successfully fetched and their content verified verbatim. Do NOT cite unverified URLs or invent references. The first four entries were verified in the earlier session when additional fetches failed due to sandbox network restrictions (`WebFetch local fallback disabled`, direct `curl` exit 35 SSL connect error). A second verification pass on **2026-12-24** (audit item F-P2-4) restored network access and verified 25 additional official sources; see sections 2–4 below. Keep the existing qualifier «منابع بیرونی نیازمند تأیید جداگانه» only for items NOT in this verified list.

**Retrieval-status convention:** `WebFetch` does not expose numeric HTTP status codes; every entry marked «بازیابی موفق / fetched» returned the actual document content (not an error/404 page) with the page title quoted verbatim. Entries that returned `404 Not Found` or truncated content are explicitly marked as such. No URL, title, or claim has been fabricated (قاعدهٔ صداقت).

1. **Clickjacking Defense Cheat Sheet — OWASP Cheat Sheet Series**
   - URL: https://cheatsheetseries.owasp.org/cheatsheets/Clickjacking_Defense_Cheat_Sheet.html
   - Verified facts:
     - Prefer CSP `frame-ancestors` over X-Frame-Options; `frame-ancestors 'self'` allows framing only by same origin; `'none'` blocks all framing. Always use single quotes around `'self'`/`'none'`.
     - X-Frame-Options: `DENY` or `SAMEORIGIN`; `ALLOW-FROM` is obsolete and fails open. Never use wildcard `*` framing policy.
     - Both must be HTTP response headers (never `<meta http-equiv>`). `frame-ancestors` cannot be delivered via `<meta>`.
     - Apply across all HTML responses at a central layer and verify proxies/edge do not strip or set conflicting headers.

2. **Next.js Configuration: `headers` — Next.js Docs**
   - URL: https://nextjs.org/docs/app/api-reference/config/next-config-js/headers
   - Verified facts:
     - Custom response headers set via `async headers()` entries `{ source, headers: [{ key, value }] }`.
     - Official doc shows `{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }` and notes `X-Frame-Options` is superseded by CSP `frame-ancestors` (modern browsers favor `frame-ancestors`).
     - Links to Next.js CSP guide: https://nextjs.org/docs/app/guides/content-security-policy (listed as linked reference in the first pass; **fully verified in the second pass as entry #5 below**).

3. **Understanding Success Criterion 2.4.11: Focus Not Obscured (Minimum) — W3C WAI WCAG 2.2**
   - URL: https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html
   - Verified facts:
     - Level AA criterion: when a UI component receives keyboard focus, the component is **not entirely hidden due to author-created content**.
     - Sticky headers/footers are explicitly named as a risk: they can cover focused components during Tab navigation; **Failure F110** = sticky header/footer completely hiding focused elements.
     - Sufficient technique **C43**: CSS `scroll-padding` so focused content scrolls into view without being covered (in the first pass the C43 page https://www.w3.org/WAI/WCAG22/Techniques/css/C43.html returned a fetch error and the technique number was cited via this Understanding page; **the C43 page itself was successfully verified in the second pass as entry #6 below**).

4. **5.10. Row Security Policies — PostgreSQL Documentation (current)**
   - URL: https://www.postgresql.org/docs/current/ddl-rowsecurity.html
   - Verified facts:
     - Once `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` is set, all ordinary reads/modifications must be allowed by a policy; **default-deny: if no policy applies, no rows are visible or modifiable**.
     - Superusers and roles with `BYPASSRLS` always bypass RLS; **table owners normally bypass RLS unless `ALTER TABLE ... FORCE ROW LEVEL SECURITY` is set** (directly supports our `appDb` `afagh_app` NOSUPERUSER NOBYPASSRLS non-owner pool design and explains why owner `DATABASE_URL` pool bypasses RLS).
     - Permissive policies combine with `OR`; restrictive policies (`AS RESTRICTIVE`) combine with `AND`.

---

## 2) Second-pass verified sources (retrieved 2026-12-24; WebFetch, content + title verified)

5. **How to set a Content Security Policy (CSP) for your Next.js application — Next.js Docs**
   - URL: https://nextjs.org/docs/app/guides/content-security-policy
   - Status: fetched (title verbatim; numeric HTTP status not exposed by WebFetch). Fixes the first-pass «linked reference only» note in entry #2.
   - Verified facts:
     - CSP guards Next.js apps against XSS, clickjacking and code injection; every example includes `frame-ancestors 'none';`, `object-src 'none';`, `base-uri 'self';`.
     - Nonce-based CSP requires **dynamic rendering** (nonces applied during SSR; static/ISR/PPR incompatible with nonce CSP); Proxy generates a fresh nonce and sets `x-nonce` + `Content-Security-Policy` on request and response headers.
     - Without nonces, CSP can be set directly in `next.config.js` via `async headers()` with `source: '/(.*)'`; `'unsafe-eval'` is required in development only, not in production.
     - Proxy `matcher` should ignore `next/link` prefetches and static assets; experimental SRI (hash-based CSP) exists for static generation (App Router only).

6. **Technique C43: Using CSS `scroll-padding` to un-obscure content — W3C WAI WCAG 2.2**
   - URL: https://www.w3.org/WAI/WCAG22/Techniques/css/C43.html
   - Status: fetched (title verbatim). Fixes the first-pass fetch-error note in entry #3.
   - Verified facts:
     - Listed as **Sufficient** for both SC 2.4.11 (AA) and SC 2.4.12 (AAA); applies to all technologies supporting CSS.
     - Objective: ensure UI components initially completely obscured by a fixed-position component remain accessible; achieved with CSS `padding` and `scroll-padding` so focused links scroll into view.
     - Test procedure: check the component is not entirely hidden when focused (for 2.4.12 AAA, no part hidden).

7. **Renaming Middleware to Proxy — Next.js Docs**
   - URL: https://nextjs.org/docs/messages/middleware-to-proxy
   - Status: fetched (title verbatim). Verifies the explicit external URL cited in `docs/.arch-deep-research/phase1-scouting.md:112`.
   - Verified facts:
     - The `middleware` file convention is **deprecated and renamed to `proxy`**; codemod `npx @next/codemod@canary middleware-to-proxy .` renames file and function (`middleware` → `proxy`).
     - Proxy always runs on the Node.js runtime; setting `runtime` in a Proxy file causes `next build` to fail even when `'nodejs'`.
     - Renaming rationale: "middleware" was confused with Express.js middleware; "proxy" clarifies the network boundary in front of the app.

8. **proxy.js — Next.js App Router File Conventions**
   - URL: https://nextjs.org/docs/app/api-reference/file-conventions/proxy
   - Status: fetched (title `proxy.js` verbatim).
   - Verified facts:
     - `proxy.ts` (or `proxy.js`) runs code on the server before a request is completed; executes before routes are rendered, useful for authentication, logging and redirects. Version history: `v16.0.0` Middleware deprecated and renamed to Proxy; Proxy defaults to Node.js runtime.
     - Without a `matcher`, Proxy runs on **every request**, including `_next/static`, `_next/image` and `public/`; static files can be unintentionally blocked — use negative match patterns. `matcher` values must be build-time constants.
     - Execution order: `headers`/`redirects` from `next.config.js` → Proxy → `beforeFiles` → filesystem routes → `afterFiles` → dynamic routes → `fallback`.

9. **Password Storage — OWASP Cheat Sheet Series**
   - URL: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
   - Status: fetched (title verbatim).
   - Verified facts:
     - "If Argon2id is not available, use scrypt with a minimum CPU/memory cost parameter of (2^17), a minimum block size of 8 (1024 bytes), and a parallelization parameter of 1." Equivalent minimum configs listed: `N=2^17, r=8, p=1`; `N=2^16, r=8, p=2`; `N=2^15, r=8, p=3`; `N=2^14, r=8, p=5`; `N=2^13, r=8, p=10`.
     - Argon2id minimum 19 MiB, t=2, p=1; unique salt per password; "Fast hashing algorithms such as SHA‑256 are not suitable for password storage."
     - **No constant-time comparison statement on this page** — see entry #10 for constant-time comparison guidance.
     - **Citation caveat:** `afagh-next/src/lib/auth.ts:32-40` uses `SCRYPT_OPTS = { N: 16384 (=2^14), r: 8, p: 1 }`, so the qualitative "memory-hard KDF" claim holds, but `N≥16384` with `p=1` is below OWASP's current minimum for `p=1` (OWASP pairs `N=2^14` with `p=5`). Report this as a hardening gap, NOT as full OWASP alignment.

10. **Session Management — OWASP Cheat Sheet Series**
    - URL: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
    - Status: fetched (title verbatim).
    - Verified facts:
      - "`__Host-` — the cookie must be set with `Secure`, must not have a `Domain` attribute, and must use `Path=/`. Prevents subdomain forgery and HTTPS downgrade attacks. **Recommended for session IDs.**"
      - Session verifier storage: "store a one-way verifier" (SHA-256 hash of the verifier); "hash the supplied verifier, and compare it with the stored hash using a constant-time comparison"; "A fast hash is sufficient for these random verifiers; password hashing algorithms are unnecessary."
      - Generate token/verifier with CSPRNG ≥128 bits (prefer ≥160); mandatory idle and absolute timeouts enforced server-side; document timeout values (ASVS 5.0 V7.1); NIST AAL2 reauthentication ≤24h / inactivity ≤1h.

11. **Input Validation — OWASP Cheat Sheet Series**
    - URL: https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html
    - Status: fetched (title verbatim).
    - Verified facts:
      - "Validate both syntax (the expected type and format) and semantics"; "Validate on the server even when the browser checks the same fields"; "Validate data from internal APIs, partner feeds, queues, and stored records when it crosses a trust boundary."
      - "Use your framework's validators or a schema validator to enforce field rules"; "For JSON, explicitly configure required and additional properties; listing a property alone neither requires it nor rejects unknown fields"; "Reject invalid requests with a clear error; do not continue with partially validated data."
      - "Apply request size limits before buffering or parsing input"; "Check authorization separately: a valid account identifier does not mean the caller may access that account." Directly supports B-P1-3 (zod schema validation at Route Handler boundary).

12. **Cross-Site Request Forgery Prevention — OWASP Cheat Sheet Series**
    - URL: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
    - Status: fetched (title verbatim).
    - Verified facts:
      - Origin/Referer verification: "Determine the origin that the request is coming from... verify if both of them match"; "If the Origin header is present, verify that its value matches the target origin. HTTPS alone does not guarantee that the header is present; the Fetch Standard conditions its inclusion on the request context and method."
      - "**If neither header establishes a trusted source origin, reject the protected state-changing request unless another configured CSRF defense succeeds. Missing headers and `Origin: null` are not evidence of a same-origin request.**" Directly corroborates the backend report's `assertSameOrigin` cron concern (B-P2-3 / 2-3): machine-to-machine cron without an `Origin` header must be rejected unless a separate defense is configured.
      - Stateful software should use the synchronizer token pattern; stateless software should use the Signed Double-Submit Cookie (HMAC bound to session), not the naive pattern.

13. **Cryptographic Storage — OWASP Cheat Sheet Series**
    - URL: https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html
    - Status: fetched (title `Cryptographic Storage - OWASP Cheat Sheet Series` verbatim).
    - Verified facts:
      - "Where available, authenticated modes should always be used. These provide guarantees of the integrity and authenticity of the data... The most commonly used authenticated modes are GCM and CCM"; if unavailable, use "separate authentication... such as using the Encrypt-then-MAC technique." (Supports authenticated backup signing over plain checksums; page does not mention HMAC-SHA256 verbatim.)
      - Key rotation triggers: compromise, cryptoperiod elapsed, usage limits, algorithm weakness; "old keys should generally be stored for a certain period after they have been retired, in case old backups... need to be decrypted" (supports `AFAGH_PII_KEY_PREVIOUS`); "Where multiple keys are used... they should be fully independent from each other" and stored separately from encrypted data.

14. **PostgreSQL: Documentation: 19: 13.3. Explicit Locking — PostgreSQL Docs**
    - URL: https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS
    - Status: fetched (title verbatim).
    - Verified facts:
      - "PostgreSQL provides a means for creating locks that have application-defined meanings. These are called *advisory locks*, because the system does not enforce their use — it is up to the application to use them correctly"; two levels: session-level and transaction-level; transaction-level locks "are automatically released at the end of the transaction, and there is no explicit unlock operation" (matches `pg_advisory_xact_lock`, though the function name itself is not spelled out on this anchor page).
      - "`FOR UPDATE` causes the rows retrieved by the `SELECT` statement to be locked as though for update. This prevents them from being locked, modified or deleted by other transactions until the current transaction ends." Row-level locks "do not affect data querying; they block only *writers and lockers* to the same row."
      - Caveat on advisory locks + `LIMIT`: "the second form is dangerous because the `LIMIT` is not guaranteed to be applied before the locking function is executed" — relevant to `voucherNo` advisory-lock analysis.

15. **Drizzle ORM - drizzle.config.ts — Drizzle ORM Docs**
    - URL: https://orm.drizzle.team/docs/drizzle-config-file
    - Status: fetched (title verbatim).
    - Verified facts:
      - `schema` is a "glob based path to drizzle schema file(s) or folder(s) contaning schema files", type `string | string[]`, commands `generate`, `push`, `export`, `studio`; array example `schema: ["./src/user/schema.ts", "./src/posts/schema.ts"]` and glob `"./src/**/schema.ts"`. Directly confirms B-P1-1's fix (`schema: ['./src/db/schema.ts', './src/db/schema-*.ts']`) is supported by Drizzle Kit.
      - `out` defines output folder for SQL migration files, JSON snapshots and `schema.ts`; `generate` vs `push` documented as distinct commands.

16. **Intro | Zod — Zod Docs**
    - URL: https://zod.dev/
    - Status: fetched (title `Intro | Zod` verbatim; note `/docs/introduction` returned 404 — see section 4).
    - Verified facts:
      - "TypeScript-first schema validation with static type inference"; "Zod is a TypeScript-first validation library. Using Zod, you can define *schemas* you can use to validate data, from a simple `string` to a complex nested object"; example `User.parse(input)` on "some untrusted data" yields "validated and type safe" output.
      - "Zod 4 is stable." (matches pinned `zod 4.6.7`).

17. **Access Control with Policy Management — MinIO AIStor Documentation**
    - URL: https://min.io/docs/minio/linux/administration/identity-access-management/policy-based-access-control.html
    - Status: fetched (title verbatim; page now branded MinIO AIStor).
    - Verified facts:
      - "MinIO AIStor uses Policy-Based Access Control (PBAC) to define the authorized actions and resources to which an authenticated user has access", AWS IAM-compatible syntax; "For the `Statement.Resource` key, specify the bucket or bucket prefix to which to restrict the policy."
      - "Each user can access only the resources and operations which are explicitly assigned to the built-in role. MinIO AIStor denies access to any other resource or action." (default-deny) and "The `*` wildcard may result in unintended application of a policy to multiple buckets or prefixes" — supports D5/S14 service account + separate backup bucket design.

18. **header (Caddyfile directive) — Caddy Documentation**
    - URL: https://caddyserver.com/docs/caddyfile/directives/header
    - Status: fetched (title verbatim).
    - Verified facts:
      - "Manipulates HTTP response header fields. It can set, add, and delete header values, or perform replacements using regular expressions"; `+` add, `-` delete, `?` default, `>` deferred set.
      - Official example sets `Strict-Transport-Security max-age=31536000;`, `X-Content-Type-Options nosniff`, `X-Frame-Options DENY` in one `header` block; `defer` is needed to override headers written by an upstream (`reverse_proxy`). Directly relevant to B-P0-2 (`caddy/Caddyfile:8,22`).

19. **Workload specification — Docker Docs**
    - URL: https://docs.docker.com/reference/compose-file/workload-spec/
    - Status: fetched (title verbatim).
    - Verified facts:
      - "The `healthcheck` attribute declares a check that's run to determine whether or not the service containers are 'healthy'. It works in the same way, and has the same default values, as the HEALTHCHECK Dockerfile instruction set by the service's Docker image. Your Compose file can override the values set in the Dockerfile."
      - `test` (`NONE`/`CMD`/`CMD-SHELL`), `interval`, `timeout`, `retries`, `start_period`, `start_interval`, `disable: true`; `depends_on: condition: service_healthy` "guarantees dependency services marked with `service_healthy` are 'healthy' before starting a dependent service."

20. **Web Vitals | Articles | web.dev — Google**
    - URL: https://web.dev/articles/vitals
    - Status: fetched (title verbatim).
    - Verified facts:
      - Core Web Vitals: LCP ≤ **2.5 s**, INP ≤ **200 ms**, CLS ≤ **0.1**; "a good threshold to measure is the **75th percentile** of page loads, segmented across mobile and desktop devices"; "Tools that assess Core Web Vitals compliance should consider a page passing if it meets the recommended targets at the 75th percentile for all three of the Core Web Vitals metrics." Directly supports B-P2-1 (`ci-perf-gate.mjs`) p75 thresholds.

21. **Understanding SC 2.4.12: Focus Not Obscured (Enhanced) (Level AAA) — W3C WAI WCAG 2.2**
    - URL: https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-enhanced.html
    - Status: fetched (title verbatim).
    - Verified facts:
      - "When a user interface component receives keyboard focus, no part of the component is hidden by author-created content" (**Level AAA**; contrast with SC 2.4.11 Level AA in entry #3).
      - "Typical types of content that can overlap focused items are sticky footers, sticky headers, and non-modal dialogs"; sufficient technique **C43** (scroll padding); failure example: sticky footer partially obscures a focused item.

22. **Understanding SC 2.5.8: Target Size (Minimum) (Level AA) — W3C WAI WCAG 2.2**
    - URL: https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
    - Status: fetched (title verbatim).
    - Verified facts:
      - "The size of the target for pointer inputs is at least 24 by 24 CSS pixels" with five exceptions (notably 24px-diameter circle spacing for undersized targets); "2.5.5 Target Size (Enhanced) uses the larger 44 by 44 CSS pixel measure." Directly supports F-P0-7 (13×13 → 24×24 checkbox).

23. **Understanding SC 1.4.3: Contrast (Minimum) (Level AA) — W3C WAI WCAG 2.2**
    - URL: https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
    - Status: fetched (title verbatim).
    - Verified facts:
      - "The visual presentation of text and images of text has a contrast ratio of at least 4.5:1", except large-scale text (≥18pt or ≥14pt bold ≈ 24px / 18.5px) at **3:1**; "The 3:1 and 4.5:1 contrast ratios... are intended to be treated as threshold values... should not be rounded" (e.g. 4.499:1 fails). Directly supports F-P0-1..F-P0-3 contrast remediation.

24. **Understanding SC 2.4.13: Focus Appearance (Level AAA) — W3C WAI WCAG 2.2**
    - URL: https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html
    - Status: fetched (title verbatim).
    - Verified facts:
      - Focus indicator area "is at least as large as the area of a 2 CSS pixel thick perimeter of the unfocused component or sub-component" AND "has a contrast ratio of at least 3:1 between the same pixels in the focused and unfocused states" (**Level AAA**; change-of-contrast, distinct from adjacent contrast in 1.4.11).

25. **Understanding SC 2.4.7: Focus Visible (Level AA) — W3C WAI WCAG 2.2**
    - URL: https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html
    - Status: fetched (title verbatim).
    - Verified facts:
      - "Any keyboard operable user interface has a mode of operation where the keyboard focus indicator is visible"; "The focus indicator must not be time limited"; sufficient technique **C45** (`:focus-visible`); failure **F78** (styling outlines/borders to render focus invisible).

26. **Understanding SC 1.4.10: Reflow (Level AA) — W3C WAI WCAG 2.2**
    - URL: https://www.w3.org/WAI/WCAG22/Understanding/reflow.html
    - Status: fetched (title verbatim).
    - Verified facts:
      - Content presentable "without requiring scrolling in two dimensions" at **320 CSS px** width (vertical content) / 256 CSS px height (horizontal content), equivalent to 400% zoom on 1280×1024; **data tables are explicitly excepted** as two-dimensional layout, "but... each cell within a table, would still need to meet this success criterion."

27. **Set-Cookie header — MDN Web Docs**
    - URL: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie
    - Status: fetched (title verbatim).
    - Verified facts:
      - "`__Host-`: Cookies with names starting with `__Host-` must be set with the `Secure` attribute by a secure page (HTTPS). In addition, they must not have a `Domain` attribute specified, and the `Path` attribute must be set to `/`... as close as can be to treating the origin as a security boundary."
      - `HttpOnly` forbids `Document.cookie` access (XSS mitigation); `SameSite=Strict|Lax|None` controls cross-site sending (`None` requires `Secure`). Supports B-P0-1 cookie hardening.

28. **Structural markup and right-to-left text in HTML — W3C Internationalization**
    - URL: https://www.w3.org/International/questions/qa-html-dir
    - Status: fetched (title verbatim).
    - Verified facts:
      - "If the overall document direction is right-to-left, add `dir="rtl"` to the `html` tag"; "Never use CSS to apply the base direction" and "don't forget to also declare the *language* of the document using the lang attribute" (supports `lang="fa" dir="rtl"`).
      - "Set the `dir` attribute to `auto` on forms and inserted text in order to automatically detect the direction of content supplied at run-time" (supports 67 `dir="auto"` in frontend).

29. **Sortable Table Example | APG | WAI | W3C — W3C WAI-ARIA Authoring Practices Guide**
    - URL: https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/
    - Status: fetched (title verbatim).
    - Verified facts:
      - "The `aria-sort` attribute is set on the column header of the currently sorted column, and the header text of sortable columns is wrapped in a `button` element"; `aria-sort` values `ascending` / `descending` (removed from other columns when sorted column changes). Supports F-P1-3 (`DataTable.tsx:114-115,255-256`).

---

## 3) Partially verified (reachable, but claim not fully confirmed from retrieved text)

- **Dockerfile reference — Docker Docs** — https://docs.docker.com/reference/dockerfile/#healthcheck
  - Status: fetched; title `Dockerfile reference | Docker Docs` confirmed, but the page was truncated before the `HEALTHCHECK` detail section. Only the overview-table line `HEALTHCHECK — Check a container's health on startup.` was retrieved verbatim. Detailed `HEALTHCHECK NONE`, exit-code 0/1 and `starting|healthy|unhealthy` states were **NOT** verified from this page; the Compose-side `healthcheck` semantics are verified in entry #19 above. Do not cite the Dockerfile `HEALTHCHECK` details as verified.

---

## 4) Attempted URLs that failed (do NOT cite)

| URL | Result (2026-12-24) | Replacement |
|---|---|---|
| `https://min.io/docs/minio/linux/operations/access-control.html` | `404 Page Not Found` (moved under MinIO AIStor docs) | Entry #17 (PBAC) |
| `https://min.io/docs/minio/linux/reference/minio-mc/mc-admin-user-add.html` | `404 Page Not Found` | Entry #17 (PBAC); `mc admin user add` command syntax itself remains unverified |
| `https://zod.dev/docs/introduction` | `404 Page not found \| Zod` | Entry #16 (`https://zod.dev/`) |
| `https://docs.docker.com/compose/compose-file/05-services/#healthcheck` | Reachable, but `healthcheck` details moved to Workload specification | Entry #19 |

---

## 5) Citation corrections / caveats for the main reports (for team-lead; no main-report edits by this agent)

1. **No broken URLs inside the two main reports:** `docs/afagh-backend-architecture-research-report.md` and `docs/afagh-frontend-architecture-research-report.md` intentionally contain **no external URLs** (they state «منابع بیرونی نیازمند تأیید جداگانه» and «هیچ نشانی اینترنتی بیرونی یا ساختگی در گزارش نیامده است»). The only explicit external URL in the research artifacts — `https://nextjs.org/docs/messages/middleware-to-proxy` at `docs/.arch-deep-research/phase1-scouting.md:112` — is now verified (entry #7).
2. **OWASP scrypt baseline nuance:** `afagh-next/src/lib/auth.ts:32-40` uses `N=2^14 (16384), r=8, p=1`; OWASP Password Storage (entry #9) pairs `N=2^14` with `p=5` (or `N=2^17` with `p=1`). The qualitative claim «KDF حافظه‌سخت» is supported; a claim of full OWASP parameter alignment is **not**. Worth flagging as a future hardening item, not a false "verified" claim.
3. **OWASP CSRF + cron:** Entry #12 explicitly says missing `Origin`/`Referer` must be rejected unless another CSRF defense succeeds — this **validates** the reports' `assertSameOrigin` concern for machine-to-machine cron (B-P2-3 §2-3), so no correction to the code-level risk statement is needed.
4. **WCAG levels:** SC 2.4.11 (entry #3) and 1.4.3 / 1.4.10 / 2.4.7 / 2.5.8 are Level **AA**; SC 2.4.12 and 2.4.13 are Level **AAA** (entries #21, #24). Any text labeling 2.4.12 or 2.4.13 as AA would need correction (none found in the status doc).
5. **Status doc update suggestion:** `docs/architecture/2026-12-24-audit-remediation-status.md:5` («تنها ۴ منبع رسمی…») and `:48` (F-P2-4 «منابع بیرونیِ بازیابی‌نشده تأیید نشده‌اند») can now be updated by team-lead to reflect 29 verified sources (4 original + 25 new), 1 partial (Dockerfile HEALTHCHECK), and 3 corrected 404 URLs. Persian summary for the status doc: «بازیابی دوبارهٔ منابع بیرونی در ۲۰۲۶-۱۲-۲۴: ۲۵ منبع رسمی تازه (Next.js، OWASP، W3C/WCAG، MDN، PostgreSQL، Drizzle، Zod، MinIO، Caddy، Docker Compose، web.dev) با موفقیت بازیابی و ادعاهای مربوطه راستی‌آزمایی شد؛ مجموع منابع تأییدشده به ۲۹ رسید. سه نشانی منسوخ (MinIO ×۲، Zod ×۱) تصحیح و یک منبع (Dockerfile HEALTHCHECK) تنها جزئی تأیید شد؛ قاعدهٔ صداقت حفظ گردید و هیچ منبعِ بازیابی‌نشده‌ای به‌عنوان تأییدشده ثبت نشد.»
