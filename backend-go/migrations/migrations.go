// Package migrations embeds the versioned SQL migrations and the schema
// assets the Go migrator applies. These files moved here from afagh-next
// (drizzle/*.sql + meta/_journal.json, src/db/patches.sql,
// src/db/pg-hardening.sql, src/lib/permissions-catalog.json) when Next was
// removed from the repository; file names, order and journal timestamps are
// unchanged so existing databases upgrade without re-running anything.
//
// New schema changes: add the next numbered SQL file here and append its
// journal entry (idx, when=epoch-ms greater than the previous entry, tag).
// Upstream Next migrations are ported by hand into this folder — there is
// no direct merge from upstream anymore.
package migrations

import "embed"

// FS holds every embedded migration asset.
//
//go:embed *.sql meta/_journal.json permissions-catalog.json
var FS embed.FS
