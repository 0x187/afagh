// Command afagh-migrator replaces the afagh-next migrator image.
//
// Usage:
//
//	afagh-migrator                 full pipeline: backup → migrations → patches
//	                               → seed → saham → hardening → verify-backup
//	afagh-migrator migrate [--baseline]
//	afagh-migrator apply-patches | seed-base | seed-saham | hardening
//	afagh-migrator seed-permissions [--reset-defaults]
//	afagh-migrator backup
//	afagh-migrator verify-backup [file] [--restore-url URL] [--restore-db NAME]
//	afagh-migrator create-admin [--show] [--reset] [--national-code N]
//	                            [--name NAME] [--role ROLE] [--password P]
//	                            [--no-force-change] [--allow-weak]
//	afagh-migrator check-env       production secret gate (make check-env)
//	afagh-migrator gen-secret      print a fresh 32-char secret
package main

import (
	"context"
	"fmt"
	"os"

	"backend-go/internal/migrator"
)

func main() {
	ctx := context.Background()
	args := os.Args[1:]
	cmd := "all"
	if len(args) > 0 {
		cmd = args[0]
		args = args[1:]
	}
	has := func(flag string) bool {
		for _, a := range args {
			if a == flag {
				return true
			}
		}
		return false
	}
	opt := func(flag string) string {
		for i, a := range args {
			if a == flag && i+1 < len(args) {
				return args[i+1]
			}
		}
		return ""
	}

	var err error
	switch cmd {
	case "all":
		err = migrator.RunAll(ctx)
	case "migrate":
		err = migrator.Migrate(ctx, has("--baseline"))
	case "apply-patches":
		err = migrator.ApplyPatches(ctx)
	case "seed-base":
		err = migrator.SeedBase(ctx)
	case "seed-saham":
		err = migrator.SeedSaham(ctx)
	case "seed-permissions":
		err = migrator.SeedPermissionsCmd(ctx, has("--reset-defaults"))
	case "hardening":
		err = migrator.Hardening(ctx)
	case "backup":
		err = migrator.Backup(ctx)
	case "verify-backup":
		file := ""
		for _, a := range args {
			if len(a) > 0 && a[0] != '-' {
				file = a
				break
			}
		}
		err = migrator.VerifyBackup(ctx, migrator.VerifyOptions{
			File: file, RestoreURL: opt("--restore-url"), RestoreDB: opt("--restore-db"),
		})
	case "create-admin":
		err = migrator.CreateAdmin(ctx, migrator.AdminOptions{
			NationalCode:  opt("--national-code"),
			Name:          opt("--name"),
			Role:          opt("--role"),
			Password:      opt("--password"),
			Show:          has("--show"),
			Reset:         has("--reset"),
			NoForceChange: has("--no-force-change"),
			AllowWeak:     has("--allow-weak"),
			CredFile:      opt("--credential-file"),
		})
	case "check-env":
		err = migrator.CheckEnvCmd()
	case "gen-secret":
		fmt.Println(migrator.GenerateSecret(0))
	default:
		fmt.Fprintf(os.Stderr, "زیرفرمان ناشناخته: %s\n", cmd)
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "❌ %s\n", err)
		os.Exit(1)
	}
}
