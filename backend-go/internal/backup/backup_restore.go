// ═══ Executable backup restore + MinIO object management ═══
//
// Port of the restore/object half of upstream backup-actions.ts
// (restoreDatabaseAction, restoreMinioObjectAction, list/downloadMinioObject,
// getBackupStats) plus the guarded DR path of scripts/restore-db-backup.mjs,
// which upstream only exposed on the CLI. Here it is executable from the
// panel, but only behind all of these guards — there is no arbitrary-SQL path:
//
//  1. HMAC signature of the whole dump verified (all valid keys) BEFORE any
//     statement runs; unsigned/legacy files are refused.
//  2. Explicit confirmation phrase + force flag when the target is non-empty
//     (a DR dump drops and recreates the public/drizzle schemas).
//  3. psql meta-commands and COPY..FROM stdin are rejected; statements are
//     split with a dollar-quote/string/comment-aware splitter and executed
//     in ONE transaction (rollback on first error — no half-restored DB).
//  4. With DATABASE_URL_BACKUP (dedicated least-privilege role) only the
//     data path runs: TRUNCATE of the dump's tables + INSERT statements,
//     session_replication_role=replica, exactly like upstream. No silent
//     fallback to the owner pool.
//  5. One restore at a time (process-wide lock); uploaded artifacts are
//     stored 0600 under the backup dir and deleted after the job.
package backup

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/minio/minio-go/v7"
)

// Restore job kinds (stored in the same in-memory registry as backup jobs).
const (
	KindRestore      Kind = "restore"
	KindFilesRestore Kind = "files-restore"
)

// RestoreConfirmPhrase is what the admin must type to execute a restore.
const RestoreConfirmPhrase = "بازیابی"

// ObjectDeleteConfirmPhrase guards single-object deletion.
const ObjectDeleteConfirmPhrase = "حذف"

var (
	ErrRestoreConfirm = errors.New("برای بازیابی، عبارت تأیید «بازیابی» را دقیق وارد کنید.")
	ErrRestoreTarget  = errors.New("دیتابیس مقصد خالی نیست؛ بازیابی DR اسکیمای مقصد را پاک می‌کند. برای ادامه، گزینهٔ «بازیابی روی دیتابیس غیرخالی» را با آگاهی کامل فعال کنید.")
	ErrRestoreBusy    = errors.New("یک بازیابی دیگر در حال اجراست؛ تا پایان آن صبر کنید.")
	ErrRestoreNoPool  = errors.New("استخر پشتیبان در دسترس نیست (DATABASE_URL_BACKUP تنظیم شده ولی متصل نشده)؛ بازیابی انجام نشد.")
	ErrObjectKey      = errors.New("کلید فایل مجاز نیست.")
	ErrObjectTooLarge = errors.New("حجم فایل از حد مجاز بیشتر است.")
	ErrNotDRBackup    = errors.New("این فایل بکاپ کامل ساختاری (dr-schema) نیست.")
	ErrMetaCommand    = errors.New("فایل شامل دستور psql است و قابل اجرا نیست.")
)

var restoreMu sync.Mutex

// RestoreOptions gates execution.
type RestoreOptions struct {
	Confirm string
	Force   bool // allow non-empty target
	DryRun  bool // verify + plan only, execute nothing
	ActorID int64
}

// RestorePlan is the dry-run / pre-flight report.
type RestorePlan struct {
	ValidSignature bool   `json:"validSignature"`
	IsDR           bool   `json:"isDr"`
	Redacted       *bool  `json:"redacted,omitempty"`
	Manifest       string `json:"manifest,omitempty"`
	TargetTables   int    `json:"targetTables"`
	Statements     int    `json:"statements"`
	InsertStmts    int    `json:"insertStatements"`
	Tables         int    `json:"tables"`
	DedicatedRole  bool   `json:"dedicatedRole"`
	Mode           string `json:"mode"` // full-dr | data-only
	Size           int64  `json:"size"`
}

func validRestoreConfirm(s string) bool {
	s = strings.TrimSpace(s)
	return s == RestoreConfirmPhrase || strings.EqualFold(s, "RESTORE")
}

// ── Signed-dump verification (streaming, gzip or plain) ────────────────────

type dumpInfo struct {
	plan       RestorePlan
	header     string
	statements []string // only filled when collect=true and size is sane
}

// verifySignedFile streams the file once: HMAC over the body, header capture,
// statement counting. It never executes anything.
func verifySignedFile(filePath string) (*dumpInfo, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return nil, fmt.Errorf("فایل پشتیبان یافت نشد: %w", err)
	}
	defer f.Close()
	info, _ := f.Stat()
	var size int64
	if info != nil {
		size = info.Size()
	}
	keys := SigningKeys()
	if len(keys) == 0 {
		return nil, ErrNoSigningKey
	}
	// Sniff gzip magic.
	head := make([]byte, 2)
	n, _ := io.ReadFull(f, head)
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	var src io.Reader = f
	if n == 2 && head[0] == 0x1f && head[1] == 0x8b {
		gz, err := gzip.NewReader(f)
		if err != nil {
			return nil, fmt.Errorf("باز کردن فایل فشرده ناموفق بود: %w", err)
		}
		defer gz.Close()
		src = gz
	}
	macs := make([]hash.Hash, len(keys))
	for i, k := range keys {
		macs[i] = hmac.New(sha256.New, k)
	}
	var tail []byte
	var headerBuf bytes.Buffer
	splitter := newSQLSplitter(func(string) {})
	buf := make([]byte, 64*1024)
	for {
		nr, rerr := src.Read(buf)
		if nr > 0 {
			chunk := buf[:nr]
			if headerBuf.Len() < 16384 {
				headerBuf.Write(chunk)
			}
			_, _ = splitter.Write(chunk)
			tail = append(tail, chunk...)
			if len(tail) > tailKeep {
				feed := tail[:len(tail)-tailKeep]
				for _, m := range macs {
					_, _ = m.Write(feed)
				}
				tail = append([]byte(nil), tail[len(tail)-tailKeep:]...)
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return nil, fmt.Errorf("خواندن فایل ناموفق بود: %w", rerr)
		}
	}
	splitter.Flush()
	m := signatureTailRe.FindSubmatch(tail)
	if m == nil {
		return nil, ErrMissingSignature
	}
	body := tail[:len(tail)-len(m[0])]
	for _, mac := range macs {
		_, _ = mac.Write(body)
	}
	supplied, _ := hex.DecodeString(string(m[1]))
	valid := false
	for _, mac := range macs {
		if hmac.Equal(mac.Sum(nil), supplied) {
			valid = true
			break
		}
	}
	if !valid {
		return nil, ErrBadSignature
	}
	header := headerBuf.String()
	plan := RestorePlan{
		ValidSignature: true,
		IsDR:           strings.Contains(header, DrModeMarker),
		Statements:     splitter.count,
		InsertStmts:    splitter.inserts,
		Tables:         len(splitter.tables),
		Size:           size,
	}
	if mm := regexp.MustCompile(`-- AFAGH_BACKUP_MANIFEST=(\{[^\n]*\})`).FindStringSubmatch(header); mm != nil {
		plan.Manifest = mm[1]
		var manifest struct {
			Redacted *bool `json:"redacted"`
		}
		if json.Unmarshal([]byte(mm[1]), &manifest) == nil {
			plan.Redacted = manifest.Redacted
		}
	}
	if strings.Contains(header, "-- AFAGH_BACKUP_REDACTED=true") {
		t := true
		plan.Redacted = &t
	} else if strings.Contains(header, "-- AFAGH_BACKUP_REDACTED=false") {
		fv := false
		plan.Redacted = &fv
	}
	return &dumpInfo{plan: plan, header: header}, nil
}

// ── SQL statement splitter ──────────────────────────────────────────────────
//
// Handles: '...' ('' escape), E'...' (backslash), "...", -- line comments,
// /* */ nested block comments, $tag$...$tag$ dollar quoting. A semicolon
// only terminates a statement at top level. This is what makes streaming
// execution of a signed dump safe without psql.

type sqlSplitter struct {
	emit    func(string)
	buf     strings.Builder
	state   int
	dollar  string // active dollar-quote tag incl. $...$
	pending []byte // partial UTF-8 / lookahead carry
	count   int
	inserts int
	tables  map[string]bool
	metaErr bool
}

const (
	sqlNormal = iota
	sqlSingle
	sqlSingleEsc // E'...'
	sqlDouble
	sqlLineComment
	sqlBlockComment
	sqlDollar
)

func newSQLSplitter(emit func(string)) *sqlSplitter {
	return &sqlSplitter{emit: emit, tables: map[string]bool{}}
}

var (
	createTableRe = regexp.MustCompile(`(?i)CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"([^"]+)"\.)?"?([A-Za-z_][A-Za-z0-9_]*)"?`)
	insertRe      = regexp.MustCompile(`(?i)^\s*(?:--[^\n]*\n\s*)*INSERT\s+INTO\s`)
)

func (sp *sqlSplitter) flushStmt() {
	stmt := strings.TrimSpace(sp.buf.String())
	sp.buf.Reset()
	if stmt == "" {
		return
	}
	// Strip leading comments for classification / meta-command detection.
	probe := stmt
	for strings.HasPrefix(probe, "--") {
		if i := strings.IndexByte(probe, '\n'); i >= 0 {
			probe = strings.TrimSpace(probe[i+1:])
		} else {
			probe = ""
			break
		}
	}
	if probe == "" {
		return
	}
	if strings.HasPrefix(probe, `\`) {
		sp.metaErr = true
		return
	}
	sp.count++
	if insertRe.MatchString(stmt) {
		sp.inserts++
	}
	if m := createTableRe.FindStringSubmatch(stmt); m != nil {
		sp.tables[m[2]] = true
	}
	if sp.emit != nil {
		sp.emit(stmt)
	}
}

func (sp *sqlSplitter) Flush() {
	if sp.buf.Len() > 0 {
		sp.flushStmt()
	}
}

// Write feeds bytes; partial multi-byte runes at chunk edges are carried.
func (sp *sqlSplitter) Write(p []byte) (int, error) {
	data := append(sp.pending, p...)
	sp.pending = nil
	// Keep a small tail for lookahead (dollar tags, comment starts).
	const keep = 64
	if len(data) > keep {
		sp.process(string(data[:len(data)-keep]))
		sp.pending = append([]byte(nil), data[len(data)-keep:]...)
	} else {
		sp.pending = data
	}
	return len(p), nil
}

func (sp *sqlSplitter) process(s string) {
	i := 0
	for i < len(s) {
		c := s[i]
		switch sp.state {
		case sqlNormal:
			switch {
			case c == '-' && i+1 < len(s) && s[i+1] == '-':
				sp.state = sqlLineComment
				sp.buf.WriteString("--")
				i += 2
			case c == '/' && i+1 < len(s) && s[i+1] == '*':
				sp.state = sqlBlockComment
				sp.buf.WriteString("/*")
				i += 2
			case c == '\'':
				// E'...' ?
				prev := sp.buf.String()
				if len(prev) > 0 && (prev[len(prev)-1] == 'E' || prev[len(prev)-1] == 'e') &&
					(len(prev) < 2 || !isIdentByte(prev[len(prev)-2])) {
					sp.state = sqlSingleEsc
				} else {
					sp.state = sqlSingle
				}
				sp.buf.WriteByte(c)
				i++
			case c == '"':
				sp.state = sqlDouble
				sp.buf.WriteByte(c)
				i++
			case c == '$':
				if tag, ok := scanDollarTag(s[i:]); ok {
					sp.state = sqlDollar
					sp.dollar = tag
					sp.buf.WriteString(tag)
					i += len(tag)
				} else {
					sp.buf.WriteByte(c)
					i++
				}
			case c == ';':
				sp.buf.WriteByte(c)
				sp.flushStmt()
				i++
			default:
				sp.buf.WriteByte(c)
				i++
			}
		case sqlSingle, sqlSingleEsc:
			sp.buf.WriteByte(c)
			if sp.state == sqlSingleEsc && c == '\\' && i+1 < len(s) {
				sp.buf.WriteByte(s[i+1])
				i += 2
				continue
			}
			if c == '\'' {
				if i+1 < len(s) && s[i+1] == '\'' {
					sp.buf.WriteByte('\'')
					i += 2
					continue
				}
				sp.state = sqlNormal
			}
			i++
		case sqlDouble:
			sp.buf.WriteByte(c)
			if c == '"' {
				if i+1 < len(s) && s[i+1] == '"' {
					sp.buf.WriteByte('"')
					i += 2
					continue
				}
				sp.state = sqlNormal
			}
			i++
		case sqlLineComment:
			sp.buf.WriteByte(c)
			if c == '\n' {
				sp.state = sqlNormal
			}
			i++
		case sqlBlockComment:
			if c == '*' && i+1 < len(s) && s[i+1] == '/' {
				sp.buf.WriteString("*/")
				sp.state = sqlNormal
				i += 2
			} else {
				sp.buf.WriteByte(c)
				i++
			}
		case sqlDollar:
			if strings.HasPrefix(s[i:], sp.dollar) {
				sp.buf.WriteString(sp.dollar)
				i += len(sp.dollar)
				sp.dollar = ""
				sp.state = sqlNormal
			} else {
				sp.buf.WriteByte(c)
				i++
			}
		}
	}
}

func isIdentByte(c byte) bool {
	return c == '_' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
}

func scanDollarTag(s string) (string, bool) {
	// $tag$ where tag is empty or [A-Za-z_][A-Za-z0-9_]*
	if len(s) < 2 || s[0] != '$' {
		return "", false
	}
	j := 1
	for j < len(s) && (isIdentByte(s[j])) {
		j++
	}
	if j < len(s) && s[j] == '$' {
		tag := s[1:j]
		if tag == "" || !(tag[0] >= '0' && tag[0] <= '9') {
			return s[:j+1], true
		}
	}
	return "", false
}

// SplitSQLStatements is exported for tests / reuse.
func SplitSQLStatements(sql string) []string {
	var out []string
	sp := newSQLSplitter(func(stmt string) { out = append(out, stmt) })
	sp.process(sql)
	sp.Flush()
	return out
}

// ── Restore execution ───────────────────────────────────────────────────────

// PlanRestore verifies the artifact and reports what execution would do.
func (s *Service) PlanRestore(ctx context.Context, filePath string) (*RestorePlan, error) {
	info, err := verifySignedFile(filePath)
	if err != nil {
		return nil, err
	}
	plan := info.plan
	if _, err := AttachBackupPoolFromEnv(ctx); err != nil {
		return nil, ErrRestoreNoPool
	}
	pool := s.BackupPool()
	if pool == nil {
		return nil, ErrRestoreNoPool
	}
	plan.DedicatedRole = UsesDedicatedBackupRole()
	if plan.DedicatedRole {
		plan.Mode = "data-only"
	} else {
		plan.Mode = "full-dr"
	}
	var n int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM pg_tables WHERE schemaname IN ('public','drizzle')`).Scan(&n); err == nil {
		plan.TargetTables = n
	}
	return &plan, nil
}

// StartRestoreJob launches an async restore of an on-disk signed dump.
// The file is deleted afterwards when deleteAfter is true (uploads).
func (s *Service) StartRestoreJob(filePath string, opts RestoreOptions, deleteAfter bool) (string, error) {
	if !opts.DryRun && !validRestoreConfirm(opts.Confirm) {
		return "", ErrRestoreConfirm
	}
	job, err := s.newJob(KindRestore, false)
	if err != nil {
		return "", err
	}
	go s.runRestore(job, filePath, opts, deleteAfter)
	return job.ID, nil
}

// StartRestoreFromJob restores a finished database-backup job artifact.
func (s *Service) StartRestoreFromJob(jobID string, opts RestoreOptions) (string, error) {
	job, err := s.JobStatus(jobID)
	if err != nil {
		return "", err
	}
	if job.Kind != KindDatabase {
		return "", errors.New("فقط پشتیبان دیتابیس قابل بازیابی است.")
	}
	if job.Status != StatusDone || job.File == "" {
		return "", ErrNotReady
	}
	if err := s.VerifyDump(jobID); err != nil {
		return "", err
	}
	return s.StartRestoreJob(job.File, opts, false)
}

// SaveRestoreUpload stores an uploaded dump 0600 in the backup dir.
func (s *Service) SaveRestoreUpload(r io.Reader, maxBytes int64) (string, int64, error) {
	if err := os.MkdirAll(s.Dir, 0o700); err != nil {
		return "", 0, err
	}
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return "", 0, err
	}
	name := "restore-" + hex.EncodeToString(buf) + ".sql.gz"
	full := filepath.Join(s.Dir, name)
	f, err := os.OpenFile(full, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return "", 0, err
	}
	n, err := io.Copy(f, io.LimitReader(r, maxBytes+1))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(full)
		return "", 0, err
	}
	if n > maxBytes {
		_ = os.Remove(full)
		return "", 0, ErrObjectTooLarge
	}
	if n == 0 {
		_ = os.Remove(full)
		return "", 0, errors.New("فایل پشتیبان خالی است.")
	}
	return full, n, nil
}

func (s *Service) runRestore(job *Job, filePath string, opts RestoreOptions, deleteAfter bool) {
	defer func() {
		if deleteAfter {
			_ = os.Remove(filePath)
		}
		if r := recover(); r != nil {
			s.fail(job, fmt.Errorf("بازیابی ناموفق بود: %v", r))
		}
	}()
	if !restoreMu.TryLock() {
		s.fail(job, ErrRestoreBusy)
		return
	}
	defer restoreMu.Unlock()
	ctx := context.WithoutCancel(context.Background())

	plan, err := s.PlanRestore(ctx, filePath)
	if err != nil {
		s.fail(job, err)
		return
	}
	s.mu.Lock()
	job.Tables = plan.Statements
	s.mu.Unlock()
	if opts.DryRun {
		s.finish(job, "", plan.Size, "", "")
		return
	}
	if plan.TargetTables > 0 && !opts.Force {
		s.fail(job, ErrRestoreTarget)
		return
	}
	if _, err := AttachBackupPoolFromEnv(ctx); err != nil {
		s.fail(job, ErrRestoreNoPool)
		return
	}
	pool := s.BackupPool()
	if pool == nil {
		s.fail(job, ErrRestoreNoPool)
		return
	}
	executed, err := s.executeRestore(ctx, pool, filePath, plan, func(done int) {
		s.mu.Lock()
		job.TablesDone = done
		s.mu.Unlock()
	})
	if err != nil {
		s.fail(job, err)
		return
	}
	s.mu.Lock()
	job.TablesDone = executed
	job.Tables = executed
	s.mu.Unlock()
	s.auditRestore(ctx, opts.ActorID, executed, plan.Mode)
	s.finish(job, "", plan.Size, "", "")
}

func (s *Service) auditRestore(ctx context.Context, actorID int64, statements int, mode string) {
	pool := s.BackupPool()
	if pool == nil {
		pool = s.Pool
	}
	if pool == nil {
		return
	}
	var prev string
	_ = pool.QueryRow(ctx, `select coalesce(hash,'') from audit_logs order by id desc limit 1`).Scan(&prev)
	now := time.Now().UTC()
	action := "BACKUP_RESTORED"
	sum := sha256.Sum256([]byte(prev + "|" + action + "|" + now.Format(time.RFC3339Nano)))
	details, _ := json.Marshal(map[string]any{"statements": statements, "mode": mode, "format": Format})
	var actor any
	if actorID > 0 {
		actor = actorID
	}
	_, _ = pool.Exec(ctx,
		`insert into audit_logs ("actorUserId", action, "entityType", "entityId", details, "prevHash", hash)
		 values ($1,$2,'database',null,$3,$4,$5)`,
		actor, action, string(details), prev, hex.EncodeToString(sum[:]))
}

// executeRestore streams statements into ONE transaction on one connection.
// Full-DR mode executes every statement of the signed dump; data-only mode
// (dedicated backup role) truncates the dump's tables and replays INSERTs.
func (s *Service) executeRestore(ctx context.Context, pool *pgxpool.Pool, filePath string, plan *RestorePlan, progress func(int)) (int, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	head := make([]byte, 2)
	n, _ := io.ReadFull(f, head)
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return 0, err
	}
	var src io.Reader = f
	if n == 2 && head[0] == 0x1f && head[1] == 0x8b {
		gz, err := gzip.NewReader(f)
		if err != nil {
			return 0, err
		}
		defer gz.Close()
		src = gz
	}
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return 0, err
	}
	defer conn.Release()
	pg := conn.Conn().PgConn()

	exec := func(sql string) error {
		results, err := pg.Exec(ctx, sql).ReadAll()
		if err != nil {
			return err
		}
		for _, r := range results {
			if r.Err != nil {
				return r.Err
			}
		}
		return nil
	}
	if err := exec("BEGIN"); err != nil {
		return 0, err
	}
	rollback := func(err error) (int, error) {
		_ = exec("ROLLBACK")
		return 0, fmt.Errorf("بازیابی انجام نشد و همهٔ تغییرات برگشت (rollback): %w", err)
	}
	if err := exec("SET LOCAL lock_timeout = '30s'"); err != nil {
		return rollback(err)
	}
	if err := exec("SET LOCAL statement_timeout = 0"); err != nil {
		return rollback(err)
	}
	dataOnly := plan.Mode == "data-only"
	if dataOnly {
		if err := exec("SET LOCAL session_replication_role = replica"); err != nil {
			return rollback(err)
		}
	}

	// First pass already verified the signature; here we collect the table
	// list (data-only truncate) while streaming statements in order. For
	// data-only we need tables BEFORE inserts, so collect statements first
	// in that mode (INSERT payloads are the bulk; the dedicated-role path is
	// the upstream one and dumps there are panel-sized).
	executed := 0
	var execErr error
	run := func(stmt string) {
		if execErr != nil {
			return
		}
		probe := strings.TrimSpace(stmt)
		for strings.HasPrefix(probe, "--") {
			if i := strings.IndexByte(probe, '\n'); i >= 0 {
				probe = strings.TrimSpace(probe[i+1:])
			} else {
				return
			}
		}
		if probe == "" {
			return
		}
		if strings.HasPrefix(probe, `\`) {
			execErr = ErrMetaCommand
			return
		}
		upper := strings.ToUpper(probe)
		if strings.HasPrefix(upper, "COPY ") && strings.Contains(upper, "FROM STDIN") {
			execErr = ErrMetaCommand
			return
		}
		if dataOnly && !insertRe.MatchString(stmt) {
			return
		}
		if err := exec(stmt); err != nil {
			execErr = err
			return
		}
		executed++
		if progress != nil && executed%200 == 0 {
			progress(executed)
		}
	}

	if dataOnly {
		var stmts []string
		sp := newSQLSplitter(func(stmt string) { stmts = append(stmts, stmt) })
		if _, err := io.Copy(sp, src); err != nil {
			return rollback(err)
		}
		sp.process(string(sp.pending))
		sp.pending = nil
		sp.Flush()
		if sp.metaErr {
			return rollback(ErrMetaCommand)
		}
		tables := make([]string, 0, len(sp.tables))
		for t := range sp.tables {
			if regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`).MatchString(t) {
				tables = append(tables, qi(t))
			}
		}
		sort.Strings(tables)
		if len(tables) > 0 {
			if err := exec("TRUNCATE TABLE " + strings.Join(tables, ", ") + " CASCADE"); err != nil {
				return rollback(err)
			}
		}
		for _, stmt := range stmts {
			run(stmt)
			if execErr != nil {
				return rollback(execErr)
			}
		}
	} else {
		sp := newSQLSplitter(run)
		if _, err := io.Copy(sp, src); err != nil {
			return rollback(err)
		}
		sp.process(string(sp.pending))
		sp.pending = nil
		sp.Flush()
		if sp.metaErr {
			return rollback(ErrMetaCommand)
		}
		if execErr != nil {
			return rollback(execErr)
		}
	}
	if progress != nil {
		progress(executed)
	}
	if err := exec("COMMIT"); err != nil {
		return rollback(err)
	}
	return executed, nil
}

// ── MinIO object management ─────────────────────────────────────────────────

// ObjectInfo is one stored object.
type ObjectInfo struct {
	Key          string    `json:"key"`
	Size         int64     `json:"size"`
	ContentType  string    `json:"contentType,omitempty"`
	LastModified time.Time `json:"lastModified"`
}

// BackupStats mirrors getBackupStatsAction.
type BackupStats struct {
	Tables        int    `json:"tables"`
	TotalRows     int64  `json:"totalRows"`
	RowsEstimate  bool   `json:"rowsEstimate"`
	DBSizeBytes   int64  `json:"dbSizeBytes"`
	DBSize        string `json:"dbSize"`
	Objects       int    `json:"objects"`
	ObjectsSize   int64  `json:"objectsSize"`
	ObjectsCapped bool   `json:"objectsCapped"`
	Bucket        string `json:"bucket,omitempty"`
	MinioReady    bool   `json:"minioReady"`
	DedicatedRole bool   `json:"dedicatedRole"`
}

var objectKeyRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._\-/]*$`)

// ValidateObjectKey guards every object operation: no traversal, no absolute
// paths, no backslashes/NUL, bounded length, conservative charset.
func ValidateObjectKey(key string) error {
	if key == "" || len(key) > 512 {
		return ErrObjectKey
	}
	if strings.Contains(key, "..") || strings.Contains(key, "\\") ||
		strings.ContainsRune(key, 0) || strings.HasPrefix(key, "/") ||
		strings.HasSuffix(key, "/") || strings.Contains(key, "//") {
		return ErrObjectKey
	}
	if path.Clean(key) != key {
		return ErrObjectKey
	}
	if !objectKeyRe.MatchString(key) {
		return ErrObjectKey
	}
	return nil
}

var archiveObjectRe = regexp.MustCompile(`^archive/[^/]+/[^/]+-\d{10,}-[0-9a-f]{16}\.(pdf|png|jpg|jpeg|webp|gif|bmp)$`)

// IsArchiveObjectKey matches keys the archive module generates (upstream
// restoreMinioObjectAction pattern, timestamp digits relaxed).
func IsArchiveObjectKey(key string) bool { return archiveObjectRe.MatchString(key) }

// objectClient builds the MinIO client from struct fields, falling back to
// the standard S3_* environment so object management works even when the
// service was constructed with only pool+dir.
func (s *Service) objectClient() (*minio.Client, string, error) {
	endpoint := firstEnv(s.S3Endpoint, "S3_ENDPOINT", "MINIO_ENDPOINT")
	if endpoint != "" && !strings.Contains(endpoint, "://") && !strings.Contains(endpoint, ":") {
		if port := strings.TrimSpace(os.Getenv("S3_PORT")); port != "" {
			endpoint += ":" + port
		}
	}
	bucket := firstEnv(s.S3Bucket, "S3_BUCKET", "MINIO_BUCKET")
	access := firstEnv(s.S3AccessKey, "S3_ACCESS_KEY", "MINIO_ACCESS_KEY", "MINIO_ROOT_USER")
	secret := firstEnv(s.S3SecretKey, "S3_SECRET_KEY", "MINIO_SECRET_KEY", "MINIO_ROOT_PASSWORD")
	if endpoint == "" || bucket == "" || access == "" || secret == "" {
		return nil, "", errors.New("آرشیو (MinIO) پیکربندی نشده است.")
	}
	clone := &Service{S3Endpoint: endpoint, S3Bucket: bucket, S3AccessKey: access, S3SecretKey: secret}
	client, _, err := clone.minioClient()
	return client, bucket, err
}

func firstEnv(current string, names ...string) string {
	if strings.TrimSpace(current) != "" {
		return current
	}
	for _, n := range names {
		if v := strings.TrimSpace(os.Getenv(n)); v != "" {
			return v
		}
	}
	return ""
}

// ListObjects returns up to limit objects under prefix (recursive).
func (s *Service) ListObjects(ctx context.Context, prefix string, limit int) ([]ObjectInfo, bool, error) {
	if prefix != "" {
		if err := ValidateObjectKey(strings.TrimSuffix(prefix, "/")); err != nil {
			return nil, false, err
		}
	}
	if limit <= 0 || limit > 1000 {
		limit = 1000
	}
	client, bucket, err := s.objectClient()
	if err != nil {
		return nil, false, err
	}
	var out []ObjectInfo
	truncated := false
	for obj := range client.ListObjects(ctx, bucket, minio.ListObjectsOptions{Prefix: prefix, Recursive: true}) {
		if obj.Err != nil {
			return nil, false, obj.Err
		}
		if len(out) >= limit {
			truncated = true
			break
		}
		out = append(out, ObjectInfo{Key: obj.Key, Size: obj.Size, ContentType: obj.ContentType, LastModified: obj.LastModified})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	return out, truncated, nil
}

// DownloadObject streams one object (size-capped by caller via Stat).
func (s *Service) DownloadObject(ctx context.Context, key string, maxBytes int64) (io.ReadCloser, ObjectInfo, error) {
	if err := ValidateObjectKey(key); err != nil {
		return nil, ObjectInfo{}, err
	}
	client, bucket, err := s.objectClient()
	if err != nil {
		return nil, ObjectInfo{}, err
	}
	st, err := client.StatObject(ctx, bucket, key, minio.StatObjectOptions{})
	if err != nil {
		return nil, ObjectInfo{}, err
	}
	if maxBytes > 0 && st.Size > maxBytes {
		return nil, ObjectInfo{}, ErrObjectTooLarge
	}
	obj, err := client.GetObject(ctx, bucket, key, minio.GetObjectOptions{})
	if err != nil {
		return nil, ObjectInfo{}, err
	}
	return obj, ObjectInfo{Key: st.Key, Size: st.Size, ContentType: st.ContentType, LastModified: st.LastModified}, nil
}

// UploadObject stores one object under a validated key (restore/upload path).
func (s *Service) UploadObject(ctx context.Context, key string, r io.Reader, size, maxBytes int64) (ObjectInfo, error) {
	if err := ValidateObjectKey(key); err != nil {
		return ObjectInfo{}, err
	}
	if maxBytes > 0 && size > maxBytes {
		return ObjectInfo{}, ErrObjectTooLarge
	}
	// Sniff content type from the first bytes; never trust the client.
	head := make([]byte, 512)
	n, _ := io.ReadFull(r, head)
	contentType := http.DetectContentType(head[:n])
	body := io.MultiReader(bytes.NewReader(head[:n]), r)
	client, bucket, err := s.objectClient()
	if err != nil {
		return ObjectInfo{}, err
	}
	putSize := size
	if putSize <= 0 {
		putSize = -1
	}
	info, err := client.PutObject(ctx, bucket, key, body, putSize, minio.PutObjectOptions{ContentType: contentType})
	if err != nil {
		return ObjectInfo{}, err
	}
	return ObjectInfo{Key: info.Key, Size: info.Size, ContentType: contentType, LastModified: time.Now().UTC()}, nil
}

// DeleteObject removes one object; confirm phrase required.
func (s *Service) DeleteObject(ctx context.Context, key, confirm string) error {
	if strings.TrimSpace(confirm) != ObjectDeleteConfirmPhrase && !strings.EqualFold(strings.TrimSpace(confirm), "DELETE") {
		return errors.New("برای حذف، عبارت تأیید «حذف» را دقیق وارد کنید.")
	}
	if err := ValidateObjectKey(key); err != nil {
		return err
	}
	client, bucket, err := s.objectClient()
	if err != nil {
		return err
	}
	return client.RemoveObject(ctx, bucket, key, minio.RemoveObjectOptions{})
}

// Stats reports DB + MinIO totals (row count is a planner estimate).
func (s *Service) Stats(ctx context.Context) (*BackupStats, error) {
	st := &BackupStats{DedicatedRole: UsesDedicatedBackupRole()}
	pool := s.Pool
	if pool != nil {
		_ = pool.QueryRow(ctx, `SELECT count(*) FROM pg_tables WHERE schemaname IN ('public','drizzle')`).Scan(&st.Tables)
		var rows float64
		_ = pool.QueryRow(ctx, `SELECT coalesce(sum(reltuples),0) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
			WHERE c.relkind='r' AND n.nspname IN ('public','drizzle') AND c.reltuples > 0`).Scan(&rows)
		st.TotalRows = int64(rows)
		st.RowsEstimate = true
		_ = pool.QueryRow(ctx, `SELECT pg_database_size(current_database())`).Scan(&st.DBSizeBytes)
		st.DBSize = humanBytes(st.DBSizeBytes)
	}
	if client, bucket, err := s.objectClient(); err == nil {
		st.Bucket = bucket
		st.MinioReady = true
		const cap = 20000
		for obj := range client.ListObjects(ctx, bucket, minio.ListObjectsOptions{Recursive: true}) {
			if obj.Err != nil {
				break
			}
			st.Objects++
			st.ObjectsSize += obj.Size
			if st.Objects >= cap {
				st.ObjectsCapped = true
				break
			}
		}
	}
	return st, nil
}

func humanBytes(n int64) string {
	units := []string{"B", "KB", "MB", "GB", "TB"}
	f := float64(n)
	i := 0
	for f >= 1024 && i < len(units)-1 {
		f /= 1024
		i++
	}
	return fmt.Sprintf("%.1f %s", f, units[i])
}

// ── Files bundle restore (.tar.gz from runFiles, .zip from upstream) ───────

const (
	maxBundleEntries = 50000
	maxBundleBytes   = 10 << 30 // 10 GiB total uncompressed
	maxBundleObject  = 512 << 20
)

// StartFilesRestoreJob restores a files bundle into MinIO.
func (s *Service) StartFilesRestoreJob(filePath string, opts RestoreOptions, deleteAfter bool) (string, error) {
	if !validRestoreConfirm(opts.Confirm) {
		return "", ErrRestoreConfirm
	}
	job, err := s.newJob(KindFilesRestore, false)
	if err != nil {
		return "", err
	}
	go s.runFilesRestore(job, filePath, deleteAfter)
	return job.ID, nil
}

// StartFilesRestoreFromJob restores a finished files-backup job artifact.
func (s *Service) StartFilesRestoreFromJob(jobID string, opts RestoreOptions) (string, error) {
	job, err := s.JobStatus(jobID)
	if err != nil {
		return "", err
	}
	if job.Kind != KindFiles {
		return "", errors.New("این پشتیبان، باندل فایل‌ها نیست.")
	}
	if job.Status != StatusDone || job.File == "" {
		return "", ErrNotReady
	}
	return s.StartFilesRestoreJob(job.File, opts, false)
}

func (s *Service) runFilesRestore(job *Job, filePath string, deleteAfter bool) {
	defer func() {
		if deleteAfter {
			_ = os.Remove(filePath)
		}
		if r := recover(); r != nil {
			s.fail(job, fmt.Errorf("بازیابی فایل‌ها ناموفق بود: %v", r))
		}
	}()
	if !restoreMu.TryLock() {
		s.fail(job, ErrRestoreBusy)
		return
	}
	defer restoreMu.Unlock()
	ctx := context.WithoutCancel(context.Background())
	client, bucket, err := s.objectClient()
	if err != nil {
		s.fail(job, err)
		return
	}
	put := func(key string, r io.Reader, size int64) error {
		if key == "MANIFEST.json" || strings.HasSuffix(key, "/MANIFEST.json") {
			return nil
		}
		if err := ValidateObjectKey(key); err != nil {
			return fmt.Errorf("کلید نامعتبر در باندل: %s", key)
		}
		if size > maxBundleObject {
			return ErrObjectTooLarge
		}
		_, err := client.PutObject(ctx, bucket, key, r, size, minio.PutObjectOptions{})
		return err
	}
	count, total, err := restoreBundle(filePath, put, func(done int) {
		s.mu.Lock()
		job.ObjectsDone = done
		s.mu.Unlock()
	})
	if err != nil {
		s.fail(job, err)
		return
	}
	s.mu.Lock()
	job.Objects = count
	job.ObjectsDone = count
	s.mu.Unlock()
	s.finish(job, "", total, "", "")
}

// restoreBundle dispatches tar.gz vs zip by magic bytes. Exported via tests.
func restoreBundle(filePath string, put func(key string, r io.Reader, size int64) error, progress func(int)) (int, int64, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return 0, 0, err
	}
	defer f.Close()
	head := make([]byte, 4)
	n, _ := io.ReadFull(f, head)
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return 0, 0, err
	}
	count := 0
	var total int64
	guard := func(size int64) error {
		count++
		if count > maxBundleEntries {
			return errors.New("تعداد فایل‌های باندل بیش از حد مجاز است.")
		}
		total += size
		if total > maxBundleBytes {
			return ErrObjectTooLarge
		}
		return nil
	}
	if n >= 2 && head[0] == 0x1f && head[1] == 0x8b {
		gz, err := gzip.NewReader(f)
		if err != nil {
			return 0, 0, err
		}
		defer gz.Close()
		tr := tar.NewReader(gz)
		for {
			hdr, err := tr.Next()
			if err == io.EOF {
				break
			}
			if err != nil {
				return count, total, err
			}
			if hdr.Typeflag != tar.TypeReg && hdr.Typeflag != 0 {
				continue // never create links/devices from a bundle
			}
			if err := guard(hdr.Size); err != nil {
				return count, total, err
			}
			if err := put(hdr.Name, io.LimitReader(tr, hdr.Size), hdr.Size); err != nil {
				return count, total, err
			}
			if progress != nil {
				progress(count)
			}
		}
		return count, total, nil
	}
	if n >= 4 && head[0] == 'P' && head[1] == 'K' {
		st, err := f.Stat()
		if err != nil {
			return 0, 0, err
		}
		zr, err := zip.NewReader(f, st.Size())
		if err != nil {
			return 0, 0, err
		}
		for _, entry := range zr.File {
			if entry.FileInfo().IsDir() {
				continue
			}
			if entry.UncompressedSize64 > maxBundleObject {
				return count, total, ErrObjectTooLarge
			}
			if err := guard(int64(entry.UncompressedSize64)); err != nil {
				return count, total, err
			}
			rc, err := entry.Open()
			if err != nil {
				return count, total, err
			}
			err = put(entry.Name, rc, int64(entry.UncompressedSize64))
			_ = rc.Close()
			if err != nil {
				return count, total, err
			}
			if progress != nil {
				progress(count)
			}
		}
		return count, total, nil
	}
	return 0, 0, errors.New("قالب باندل فایل‌ها شناخته نشد (tar.gz یا zip لازم است).")
}
