package backup

import (
	"archive/tar"
	"compress/gzip"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSplitSQLStatements(t *testing.T) {
	sql := `-- header; comment
CREATE TABLE "public"."users" (id bigint);
INSERT INTO "public"."users" VALUES (1, 'a;b''c'), (2, E'x\';y');
DO $afagh_roles$
BEGIN
  RAISE NOTICE 'hi;there';
END
$afagh_roles$;
/* block ; comment */ INSERT INTO t VALUES ('$$not dollar$$');
`
	stmts := SplitSQLStatements(sql)
	if len(stmts) != 4 {
		t.Fatalf("statements=%d: %q", len(stmts), stmts)
	}
	if !strings.Contains(stmts[2], "$afagh_roles$") {
		t.Errorf("dollar-quoted statement mangled: %q", stmts[2])
	}
}

func TestSplitSQLMetaCommandFlagged(t *testing.T) {
	sp := newSQLSplitter(func(string) {})
	sp.process("\\connect otherdb\nSELECT 1;")
	sp.Flush()
	if !sp.metaErr {
		t.Error("psql meta-command not flagged")
	}
}

func TestValidateObjectKey(t *testing.T) {
	good := []string{"archive/12/12-1700000000000-0123456789abcdef.pdf", "photos/3/1-abc.jpg", "afagh-backup/db.sql.gz"}
	for _, k := range good {
		if err := ValidateObjectKey(k); err != nil {
			t.Errorf("good key %q rejected: %v", k, err)
		}
	}
	bad := []string{"", "/etc/passwd", "../secret", "a/../b", `a\b`, "a//b", "a/", "a b", strings.Repeat("a", 513)}
	for _, k := range bad {
		if err := ValidateObjectKey(k); err == nil {
			t.Errorf("bad key %q accepted", k)
		}
	}
	if !IsArchiveObjectKey("archive/12/12-1700000000000-0123456789abcdef.pdf") {
		t.Error("archive key pattern mismatch")
	}
	if IsArchiveObjectKey("archive/12/evil.sh") {
		t.Error("non-archive key matched archive pattern")
	}
}

func signedDump(t *testing.T, body string) string {
	t.Helper()
	key := []byte("test-signing-key-0123456789abcdef")
	t.Setenv("AFAGH_BACKUP_SIGNING_KEY", string(key))
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(body))
	signed := body + "\n-- AFAGH_BACKUP_SIGNATURE=" + hex.EncodeToString(mac.Sum(nil)) + "\n"
	dir := t.TempDir()
	path := filepath.Join(dir, "dump.sql.gz")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	gz := gzip.NewWriter(f)
	if _, err := gz.Write([]byte(signed)); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestVerifySignedFile(t *testing.T) {
	body := "-- AFAGH_BACKUP_FORMAT=dr-schema-v1\n-- AFAGH_BACKUP_REDACTED=true\n" +
		"CREATE TABLE \"public\".\"users\" (id bigint);\nINSERT INTO \"public\".\"users\" VALUES (1);\n"
	// DrModeMarker must appear for IsDR; include whatever it is.
	body = strings.Replace(body, "dr-schema-v1", DrModeMarker, 1)
	path := signedDump(t, body)
	info, err := verifySignedFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !info.plan.ValidSignature || !info.plan.IsDR {
		t.Errorf("plan: %+v", info.plan)
	}
	if info.plan.InsertStmts != 1 || info.plan.Tables != 1 {
		t.Errorf("counts: %+v", info.plan)
	}
	if info.plan.Redacted == nil || !*info.plan.Redacted {
		t.Errorf("redacted flag lost: %+v", info.plan)
	}
}

func TestVerifySignedFileRejectsTampered(t *testing.T) {
	path := signedDump(t, "SELECT 1;\n")
	// Tamper: rewrite with different body but same signature line shape.
	data, _ := os.ReadFile(path)
	_ = data
	bad := signedDump(t, "SELECT 2;\n")
	// Corrupt the gzip payload tail so signature check must fail (or read fail).
	raw, err := os.ReadFile(bad)
	if err != nil {
		t.Fatal(err)
	}
	raw[len(raw)-20] ^= 0xff
	if err := os.WriteFile(bad, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := verifySignedFile(bad); err == nil {
		t.Error("tampered dump verified")
	}
	// Unsigned plain SQL is refused.
	unsigned := filepath.Join(t.TempDir(), "x.sql")
	if err := os.WriteFile(unsigned, []byte("DROP TABLE users;\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("AFAGH_BACKUP_SIGNING_KEY", "test-signing-key-0123456789abcdef")
	if _, err := verifySignedFile(unsigned); err == nil {
		t.Error("unsigned SQL verified")
	}
}

func TestRestoreConfirmPhrase(t *testing.T) {
	if !validRestoreConfirm("بازیابی") || !validRestoreConfirm(" RESTORE ") {
		t.Error("valid confirm rejected")
	}
	if validRestoreConfirm("") || validRestoreConfirm("yes") {
		t.Error("invalid confirm accepted")
	}
	svc := &Service{Dir: t.TempDir()}
	if _, err := svc.StartRestoreJob("/nonexistent", RestoreOptions{Confirm: "yes"}, false); err == nil {
		t.Error("restore without confirm started")
	}
	if err := svc.DeleteObject(t.Context(), "a/b.jpg", "yes"); err == nil {
		t.Error("delete without confirm accepted")
	}
}

func TestRestoreBundleTarGz(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "files.tar.gz")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	files := map[string]string{"MANIFEST.json": "{}", "archive/1/a.pdf": "pdf-bytes", "photos/2/b.jpg": "jpg"}
	for name, body := range files {
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o600, Size: int64(len(body))}); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	_ = tw.Close()
	_ = gz.Close()
	_ = f.Close()

	got := map[string]string{}
	count, _, err := restoreBundle(path, func(key string, r io.Reader, size int64) error {
		if key == "MANIFEST.json" {
			return nil // runFilesRestore skips it; mirror here
		}
		b, _ := io.ReadAll(r)
		got[key] = string(b)
		return nil
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if count != 3 || got["archive/1/a.pdf"] != "pdf-bytes" || got["photos/2/b.jpg"] != "jpg" {
		t.Errorf("count=%d got=%v", count, got)
	}
}

func TestRestoreBundleRejectsTraversalKey(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "evil.tar.gz")
	f, _ := os.Create(path)
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	_ = tw.WriteHeader(&tar.Header{Name: "../evil.txt", Mode: 0o600, Size: 3})
	_, _ = tw.Write([]byte("bad"))
	_ = tw.Close()
	_ = gz.Close()
	_ = f.Close()
	_, _, err := restoreBundle(path, func(key string, r io.Reader, size int64) error {
		return ValidateObjectKey(key)
	}, nil)
	if err == nil {
		t.Error("traversal key in bundle accepted")
	}
}
