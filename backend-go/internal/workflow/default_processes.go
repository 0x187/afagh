// ═══ ensureDefaultProcesses — port of workflow-engine.ts ═══
//
// Idempotent seeding/sync of the builtin process_definitions (+ steps when
// a process has none), so student access/requests work on an unseeded DB.
// Next triggers it from the admin workflows page, student access page,
// student requests page/actions and submitStudentRequest; the Go call
// sites mirror those. Errors are logged and swallowed, exactly like Next
// (a seeding failure must not break the page that triggered it).
package workflow

import (
	"context"
	"encoding/json"
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"

	"backend-go/internal/logger"
)

// builtinStep mirrors ProcessTemplate['steps'][number].
type builtinStep struct {
	StepOrder             int     `json:"stepOrder"`
	Title                 string  `json:"title"`
	StepType              string  `json:"stepType"`
	RoleCode              string  `json:"roleCode"`
	SLAHours              int     `json:"slaHours"`
	TimeoutAction         string  `json:"timeoutAction"`
	TimeoutEscalateToRole *string `json:"timeoutEscalateToRole"`
}

// builtinProcess mirrors ProcessTemplate; FormSchema is the exact
// JSON.stringify form Next stores in process_definitions.formSchema.
type builtinProcess struct {
	Code           string        `json:"code"`
	Title          string        `json:"title"`
	Category       string        `json:"category"`
	Description    string        `json:"description"`
	OutputTemplate string        `json:"outputTemplate"`
	FeeAmount      int64         `json:"feeAmount"`
	FormSchema     string        `json:"formSchema"`
	Steps          []builtinStep `json:"steps"`
}

var (
	builtinOnce      sync.Once
	builtinProcesses []builtinProcess
)

// BuiltinProcesses returns the parsed builtin templates (BUILTIN_PROCESSES).
func BuiltinProcesses() []builtinProcess {
	builtinOnce.Do(func() {
		_ = json.Unmarshal([]byte(builtinProcessesJSON), &builtinProcesses)
	})
	return builtinProcesses
}

// existingDef is the sync-relevant slice of a process_definitions row.
type existingDef struct {
	ID         int64
	Title      string
	FeeAmount  *float64
	FormSchema *string
}

// needsSync mirrors the needWrite check: any builtin missing, or its
// title/fee/formSchema drifted from the template.
func needsSync(existing map[string]existingDef) bool {
	if len(existing) == 0 {
		return true
	}
	for _, p := range BuiltinProcesses() {
		d, ok := existing[p.Code]
		if !ok {
			return true
		}
		fee := 0.0
		if d.FeeAmount != nil {
			fee = *d.FeeAmount
		}
		schema := ""
		if d.FormSchema != nil {
			schema = *d.FormSchema
		}
		if d.Title != p.Title || fee != float64(p.FeeAmount) || schema != p.FormSchema {
			return true
		}
	}
	return false
}

// EnsureDefaultProcesses syncs builtin processes into the DB in one
// transaction. Safe to call on every trigger (one small SELECT when
// already in sync, no cache — multi-instance safe like Next).
func EnsureDefaultProcesses(ctx context.Context, pool *pgxpool.Pool) {
	if pool == nil {
		return
	}
	if err := ensureDefaultProcesses(ctx, pool); err != nil {
		logger.For("workflow").Error("ensure_default_processes_failed",
			logger.Fields{"error": err.Error()})
	}
}

func ensureDefaultProcesses(ctx context.Context, pool *pgxpool.Pool) error {
	rows, err := pool.Query(ctx, `
		select id, code, title, "feeAmount"::float8, "formSchema"
		  from process_definitions`)
	if err != nil {
		return err
	}
	existing := map[string]existingDef{}
	for rows.Next() {
		var d existingDef
		var code string
		if err := rows.Scan(&d.ID, &code, &d.Title, &d.FeeAmount, &d.FormSchema); err != nil {
			rows.Close()
			return err
		}
		existing[code] = d
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	if !needsSync(existing) {
		return nil
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	for _, p := range BuiltinProcesses() {
		var processID int64
		if d, ok := existing[p.Code]; ok {
			processID = d.ID
			if _, err := tx.Exec(ctx, `
				update process_definitions
				   set title = $2, category = $3, description = $4,
				       "outputTemplate" = $5, "feeAmount" = $6,
				       "formSchema" = $7, "isActive" = 1
				 where id = $1`,
				processID, p.Title, p.Category, p.Description,
				p.OutputTemplate, p.FeeAmount, p.FormSchema); err != nil {
				return err
			}
		} else {
			// onConflictDoNothing + re-read, like Next (concurrent seeders).
			err := tx.QueryRow(ctx, `
				insert into process_definitions
					(code, title, category, description, "outputTemplate",
					 "feeAmount", "formSchema", "isActive")
				values ($1,$2,$3,$4,$5,$6,$7,1)
				on conflict (code) do nothing
				returning id`,
				p.Code, p.Title, p.Category, p.Description,
				p.OutputTemplate, p.FeeAmount, p.FormSchema).Scan(&processID)
			if err != nil {
				if err := tx.QueryRow(ctx,
					`select id from process_definitions where code = $1 limit 1`,
					p.Code).Scan(&processID); err != nil {
					continue
				}
			}
		}
		if processID == 0 {
			continue
		}

		var stepsCount int
		if err := tx.QueryRow(ctx,
			`select count(*) from process_steps where "processId" = $1`,
			processID).Scan(&stepsCount); err != nil {
			return err
		}
		if stepsCount > 0 {
			continue // existing steps are never rewritten (admin edits win)
		}
		for _, s := range p.Steps {
			if _, err := tx.Exec(ctx, `
				insert into process_steps
					("processId","stepOrder",title,"stepType","roleCode",
					 "slaHours","timeoutAction","timeoutEscalateToRole")
				values ($1,$2,$3,$4,$5,$6,$7,$8)`,
				processID, s.StepOrder, s.Title, s.StepType, s.RoleCode,
				s.SLAHours, s.TimeoutAction, s.TimeoutEscalateToRole); err != nil {
				return err
			}
		}
	}
	return tx.Commit(ctx)
}
