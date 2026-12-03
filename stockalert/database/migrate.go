// Package database exposes the SQL migration runner. The generated query layer
// lives in the ./generated package (package db).
package database

import (
	"context"
	"embed"
	"fmt"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed sql/migrations/*.sql
var migrationFS embed.FS

const migrationDir = "sql/migrations"

// migrationLockID namespaces the advisory lock that serialises migration runs.
// Every service runs migrations at startup and they start concurrently, so
// without this two of them could apply the same file at once.
const migrationLockID int64 = 8_675_309_001

// RunMigrations applies any files in database/sql/migrations that this database
// has not recorded yet, in filename order, each in its own transaction.
//
// Applied versions are tracked in schema_migrations. Migrations are also
// expected to be individually idempotent (CREATE ... IF NOT EXISTS, ADD COLUMN
// IF NOT EXISTS, guarded DO blocks): the files predate this runner and were
// applied by hand on existing databases, so the first run against those will
// replay everything.
//
// Safe to call from every service on startup — the advisory lock serialises
// concurrent callers and already-applied files are skipped.
func RunMigrations(ctx context.Context, pool *pgxpool.Pool) (applied []string, err error) {
	names, err := migrationFilenames()
	if err != nil {
		return nil, err
	}
	if len(names) == 0 {
		return nil, nil
	}

	// A session-level advisory lock must be taken and released on the same
	// connection, so hold one for the whole run rather than using the pool.
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return nil, fmt.Errorf("acquire connection: %w", err)
	}
	defer conn.Release()

	if _, err := conn.Exec(ctx, "SELECT pg_advisory_lock($1)", migrationLockID); err != nil {
		return nil, fmt.Errorf("acquire migration lock: %w", err)
	}
	defer func() {
		// Deliberately not ctx: on shutdown the caller's context may already be
		// cancelled, and leaving the lock held would block every other service.
		if _, unlockErr := conn.Exec(context.WithoutCancel(ctx),
			"SELECT pg_advisory_unlock($1)", migrationLockID); unlockErr != nil && err == nil {
			err = fmt.Errorf("release migration lock: %w", unlockErr)
		}
	}()

	if _, err := conn.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version    TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		)`); err != nil {
		return nil, fmt.Errorf("create schema_migrations: %w", err)
	}

	rows, err := conn.Query(ctx, "SELECT version FROM schema_migrations")
	if err != nil {
		return nil, fmt.Errorf("read schema_migrations: %w", err)
	}
	done := map[string]bool{}
	for rows.Next() {
		var v string
		if err := rows.Scan(&v); err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan schema_migrations: %w", err)
		}
		done[v] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read schema_migrations: %w", err)
	}

	for _, name := range names {
		if done[name] {
			continue
		}
		body, readErr := migrationFS.ReadFile(migrationDir + "/" + name)
		if readErr != nil {
			return applied, fmt.Errorf("read migration %s: %w", name, readErr)
		}

		tx, txErr := conn.Begin(ctx)
		if txErr != nil {
			return applied, fmt.Errorf("begin %s: %w", name, txErr)
		}
		if _, execErr := tx.Exec(ctx, string(body)); execErr != nil {
			_ = tx.Rollback(ctx)
			return applied, fmt.Errorf("apply %s: %w", name, execErr)
		}
		if _, insErr := tx.Exec(ctx,
			"INSERT INTO schema_migrations (version) VALUES ($1)", name); insErr != nil {
			_ = tx.Rollback(ctx)
			return applied, fmt.Errorf("record %s: %w", name, insErr)
		}
		if commitErr := tx.Commit(ctx); commitErr != nil {
			return applied, fmt.Errorf("commit %s: %w", name, commitErr)
		}
		applied = append(applied, name)
	}

	return applied, nil
}

// migrationFilenames returns the .sql files in lexical order, which is why the
// files are numbered.
func migrationFilenames() ([]string, error) {
	entries, err := migrationFS.ReadDir(migrationDir)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", migrationDir, err)
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".sql") {
			continue
		}
		names = append(names, e.Name())
	}
	sort.Strings(names)
	return names, nil
}
