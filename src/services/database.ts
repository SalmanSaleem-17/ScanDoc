import * as SQLite from "expo-sqlite";
import { Directory, Paths } from "expo-file-system";
import { pendingMigrations } from "./library.mjs";

// One database, opened once, with one versioned schema. Previously storage.ts
// and workspace.ts each opened scandoc.db with half the tables and storage.ts
// re-asserted "PRAGMA user_version = 1" on every launch, which would have
// silently undone any later migration. Everything that needs the database goes
// through openDatabase() so a schema change is a single new entry below.
export const root = new Directory(Paths.document, "ScanDoc");
export const draftsDir = new Directory(root, "Drafts");
// Previews are regenerable, so they live in the cache and may be dropped by the OS.
export const thumbsDir = new Directory(Paths.cache, "ScanDocThumbs");
const folders = ["Scans", "PDF", "Images", "Compressed", "OCR", "Exports"];

// Rules: entries are appended, never edited once shipped; each runs inside its
// own transaction; version 1 is the baseline that every existing install
// already has, expressed with IF NOT EXISTS so it is safe to re-run on a
// database created before versioning existed.
export const migrations = [
  {
    version: 1,
    statements: `
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL, pageCount INTEGER, source TEXT NOT NULL, trashedAt INTEGER
      );
      CREATE INDEX IF NOT EXISTS document_updated ON documents(updatedAt DESC);
      CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY, name TEXT NOT NULL, preset TEXT NOT NULL, updatedAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS draft_pages (id TEXT PRIMARY KEY, draftId TEXT NOT NULL, path TEXT NOT NULL, position INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS draft_page_sources (pageId TEXT PRIMARY KEY, path TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS draft_page_order ON draft_pages(draftId,position);
      CREATE TABLE IF NOT EXISTS document_text (documentId TEXT PRIMARY KEY, text TEXT NOT NULL, updatedAt INTEGER NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS document_search USING fts5(documentId UNINDEXED,text, tokenize='unicode61');
      CREATE TABLE IF NOT EXISTS document_folders (documentId TEXT PRIMARY KEY, folder TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts (documentId TEXT PRIMARY KEY, merchant TEXT NOT NULL, date TEXT NOT NULL, currency TEXT NOT NULL, cents INTEGER NOT NULL);`,
  },
  {
    // A draft started from an existing document ("Add pages") remembers which
    // one, so finishing it appends to that PDF instead of creating a new file.
    version: 2,
    statements: `ALTER TABLE drafts ADD COLUMN appendTo TEXT;`,
  },
  {
    // Folders become rows of their own so they can be nested ("Study/Math"),
    // exist while empty, and carry a lock. Existing labels are seeded as
    // top-level folders so nothing already filed moves.
    version: 3,
    statements: `
      CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY NOT NULL, locked INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL);
      INSERT OR IGNORE INTO folders (path, locked, createdAt)
        SELECT DISTINCT folder, 0, strftime('%s','now') * 1000 FROM document_folders WHERE folder <> '';`,
  },
  {
    version: 4,
    statements: `
      ALTER TABLE drafts ADD COLUMN exportedDocumentId TEXT;
      ALTER TABLE draft_pages ADD COLUMN source TEXT;
      ALTER TABLE draft_pages ADD COLUMN suggestedCorners TEXT;
      ALTER TABLE draft_pages ADD COLUMN needsCropReview INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE draft_page_edits (
        pageId TEXT PRIMARY KEY, basePath TEXT NOT NULL, recipe TEXT NOT NULL
      );`,
  },
  {
    version: 5,
    statements: `ALTER TABLE draft_pages ADD COLUMN qualityNote TEXT;`,
  },
];

let opening: Promise<SQLite.SQLiteDatabase> | undefined;
export function openDatabase() {
  if (!opening)
    opening = (async () => {
      root.create({ idempotent: true, intermediates: true });
      for (const folder of folders)
        new Directory(root, folder).create({ idempotent: true });
      draftsDir.create({ idempotent: true });
      const db = await SQLite.openDatabaseAsync("scandoc.db");
      // WAL cannot be changed inside a transaction, so it is set first.
      await db.execAsync("PRAGMA journal_mode = WAL;");
      const row = await db.getFirstAsync<{ user_version: number }>(
        "PRAGMA user_version",
      );
      // Installs from before versioning report 0 but already hold the
      // baseline tables; the baseline is idempotent, so running it again is
      // the cheapest correct way to bring them onto the versioned track.
      const current = row?.user_version ?? 0;
      for (const migration of pendingMigrations(current, migrations))
        await db.withTransactionAsync(async () => {
          await db.execAsync(migration.statements);
          await db.execAsync(`PRAGMA user_version = ${migration.version}`);
        });
      return db;
    })().catch((error) => {
      opening = undefined;
      throw error;
    });
  return opening;
}

// Every write that must be atomic goes through here, on the app's one
// connection, one transaction at a time.
//
// It deliberately does not use expo-sqlite's withExclusiveTransactionAsync.
// That API opens a second native connection to the same file for each call
// and closes it afterwards, and on Android (expo-sqlite 57.0.3) that close
// path is unsafe: with the page memory churn of OCR the app crashed inside
// sqlite3_close / sqlite3_finalize of the per-transaction connection, first
// as "Scudo ERROR: invalid chunk state when deallocating" and, under libc's
// malloc-debug with freed memory poisoned, as a SIGSEGV at a non-canonical
// address, which is a use-after-free of that connection. The stacks are in
// docs/VERIFICATION.md. A single connection has no such lifecycle.
//
// Calls are serialised through a promise chain so two transactions can never
// nest (SQLite refuses BEGIN inside BEGIN); a failure in one does not block
// the next. Nothing here needs cross-transaction concurrency.
let chain: Promise<unknown> = Promise.resolve();
export function transaction<T>(
  work: (tx: SQLite.SQLiteDatabase) => Promise<T>,
): Promise<T> {
  const run = chain.then(async () => {
    const db = await openDatabase();
    let result!: T;
    await db.withTransactionAsync(async () => {
      result = await work(db);
    });
    return result;
  });
  chain = run.catch(() => {});
  return run;
}
