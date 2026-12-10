import * as Crypto from "expo-crypto";
import { File, FileMode, Paths } from "expo-file-system";
import { openDatabase, draftsDir, transaction } from "./database";
import { importFile } from "./storage";
import { matchesHeader } from "../utils/files.mjs";
import type { LocalDocument } from "../types/document";
import { validCorners } from "../features/workflows/logic.mjs";
export type Preset = "document" | "receipt" | "study" | "book";
export type Draft = {
  id: string;
  name: string;
  preset: Preset;
  updatedAt: number;
  /** Document these pages will be appended to when the draft is finished. */
  appendTo: string | null;
  exportedDocumentId: string | null;
};
export type DraftPage = {
  id: string;
  draftId: string;
  path: string;
  position: number;
  source: DraftPageSource | null;
  suggestedCorners: string | null;
  needsCropReview: 0 | 1;
  /** An advisory about the photo itself, such as "Possible blur". */
  qualityNote: string | null;
};
export const UNSUPPORTED_IMAGE = "Choose a JPEG, PNG, or WebP image.";
export type DraftPageSource = "camera" | "gallery";
export type DraftPagePreparation = {
  source: DraftPageSource;
  suggestedCorners?: number[];
  needsCropReview?: boolean;
};
export type Receipt = {
  documentId: string;
  merchant: string;
  date: string;
  currency: string;
  cents: number;
};
// One connection and one schema for the whole app; see database.ts.
export const workspaceDb = openDatabase;
export async function listDrafts() {
  return (await workspaceDb()).getAllAsync<Draft>(
    "SELECT * FROM drafts WHERE exportedDocumentId IS NULL ORDER BY updatedAt DESC",
  );
}
export async function createDraft(
  preset: Preset = "document",
  appendTo: string | null = null,
) {
  const draft: Draft = {
    id: Crypto.randomUUID(),
    name: `${appendTo ? "Added pages" : preset === "receipt" ? "Receipt" : preset === "book" ? "Book" : "Scan"}_${new Date().toISOString().slice(0, 10)}`,
    preset,
    updatedAt: Date.now(),
    appendTo,
    exportedDocumentId: null,
  };
  await (
    await workspaceDb()
  ).runAsync(
    "INSERT INTO drafts (id, name, preset, updatedAt, appendTo) VALUES (?,?,?,?,?)",
    draft.id,
    draft.name,
    draft.preset,
    draft.updatedAt,
    draft.appendTo,
  );
  return draft;
}
export async function getDraft(id: string) {
  return (await workspaceDb()).getFirstAsync<Draft>(
    "SELECT * FROM drafts WHERE id=?",
    id,
  );
}
export async function listPages(id: string) {
  return (await workspaceDb()).getAllAsync<DraftPage>(
    "SELECT * FROM draft_pages WHERE draftId=? ORDER BY position",
    id,
  );
}
export function pageUri(page: DraftPage) {
  return new File(draftsDir, page.path).uri;
}
async function imageExtension(input: File) {
  const handle = input.open(FileMode.ReadOnly);
  try {
    const header = await handle.readBytes(Math.min(12, input.size));
    const extension = ["jpg", "png", "webp"].find((ext) => matchesHeader(`page.${ext}`, header));
    if (!extension) throw new Error(UNSUPPORTED_IMAGE);
    return extension;
  } finally {
    handle.close();
  }
}

export async function addPage(
  draftId: string,
  uri: string,
  options: { source?: DraftPageSource } = {},
) {
  const id = Crypto.randomUUID();
  const source = new File(uri);
  const extension = await imageExtension(source);
  const path = `${id}.${extension}`;
  const output = new File(draftsDir, path);
  try {
    if (Paths.availableDiskSpace < source.size + 10 * 1024 * 1024)
      throw new Error("Not enough storage.");
    // copy() is asynchronous on the native side. Without the await the row
    // was inserted, the caller returned and the camera's temporary file was
    // deleted while the copy was still running, which failed the capture on
    // slower devices. The file must exist before anything refers to it.
    await source.copy(output);
    await transaction(async (tx) => {
      if (
        !(await tx.getFirstAsync("SELECT id FROM drafts WHERE id=? AND exportedDocumentId IS NULL", draftId))
      )
        throw new Error("Draft no longer exists.");
      const count = await tx.getFirstAsync<{ count: number }>("SELECT COUNT(*) as count FROM draft_pages WHERE draftId=?",draftId);
      if (count!.count >= 300) throw new Error("A draft supports up to 300 pages.");
      const row = await tx.getFirstAsync<{ position: number }>(
        "SELECT COALESCE(MAX(position),-1)+1 AS position FROM draft_pages WHERE draftId=?",
        draftId,
      );
      await tx.runAsync(
        "INSERT INTO draft_pages (id, draftId, path, position, source, needsCropReview) VALUES (?,?,?,?,?,?)",
        id,
        draftId,
        path,
        row!.position,
        options.source ?? null,
        options.source ? 1 : 0,
      );
      if (options.source)
        await tx.runAsync("INSERT INTO draft_page_sources (pageId, path) VALUES (?,?)", id, path);
      await tx.runAsync(
        "UPDATE drafts SET updatedAt=? WHERE id=?",
        Date.now(),
        draftId,
      );
    });
    return id;
  } catch (error) {
    if (output.exists) output.delete();
    throw error;
  }
}
export async function getPagePreparation(pageId: string): Promise<DraftPagePreparation | null> {
  const page = await (await workspaceDb()).getFirstAsync<DraftPage>(
    "SELECT * FROM draft_pages WHERE id=?", pageId,
  );
  if (!page?.source) return null;
  let suggestedCorners: number[] | undefined;
  try {
    const corners = JSON.parse(page.suggestedCorners ?? "null");
    if (Array.isArray(corners) && validCorners(corners)) suggestedCorners = corners;
  } catch {}
  return { source: page.source, suggestedCorners, needsCropReview: !!page.needsCropReview };
}

export async function setPagePreparation(pageId: string, preparation: DraftPagePreparation) {
  const corners = preparation.suggestedCorners;
  await transaction(async (tx) => {
    await tx.runAsync(
      "UPDATE draft_pages SET source=?, suggestedCorners=?, needsCropReview=? WHERE id=?",
      preparation.source,
      corners && validCorners(corners) ? JSON.stringify(corners) : null,
      preparation.needsCropReview ? 1 : 0,
      pageId,
    );
  });
}

export async function setPageQualityNote(pageId: string, note: string | null) {
  await transaction(async (tx) => {
    await tx.runAsync("UPDATE draft_pages SET qualityNote=? WHERE id=?", note, pageId);
  });
}

export function documentSourceForPages(pages: DraftPage[]): LocalDocument["source"] {
  if (pages.some((page) => page.source === "camera")) return "camera";
  if (pages.some((page) => page.source === "gallery")) return "scan";
  return "import";
}

export async function preservePageOriginal(page: DraftPage) {
  await transaction(async (tx) => {
    await tx.runAsync(
      "INSERT OR IGNORE INTO draft_page_sources SELECT id,path FROM draft_pages WHERE id=? AND path=?",
      page.id, page.path,
    );
  });
}
export async function originalPageUri(page: DraftPage) {
  const source = await (await workspaceDb()).getFirstAsync<{path: string}>("SELECT path FROM draft_page_sources WHERE pageId=?", page.id);
  return source ? new File(draftsDir, source.path).uri : undefined;
}
type PageFiles = {
  id: string;
  draftId: string;
  position: number;
  path: string;
  sourcePath: string | null;
  basePath: string | null;
};
const pageFilesSql = `SELECT p.id, p.draftId, p.position, p.path, s.path AS sourcePath, e.basePath
  FROM draft_pages p
  LEFT JOIN draft_page_sources s ON s.pageId=p.id
  LEFT JOIN draft_page_edits e ON e.pageId=p.id`;

function deleteDraftFiles(paths: Iterable<string | null>) {
  for (const path of new Set(paths)) {
    if (!path) continue;
    try {
      const file = new File(draftsDir, path);
      if (file.exists) file.delete();
    } catch {}
  }
}

type PageReplacementOptions = {
  edit?: { basePath: string; recipe: string };
  keepPreparation?: boolean;
  preparation?: DraftPagePreparation;
};
type PageReplacement = { page: DraftPage; uri: string; options?: PageReplacementOptions };

export async function replacePages(replacements: PageReplacement[], signal?: AbortSignal): Promise<DraftPage[]> {
  if (!replacements.length) return [];
  const copies: (PageReplacement & { path: string })[] = [];
  const obsolete = new Set<string>();
  let updatedPages: DraftPage[];
  try {
    for (const replacement of replacements) {
      if (signal?.aborted) throw new Error("Operation cancelled.");
      const input = new File(replacement.uri);
      const extension = await imageExtension(input);
      const path = `${Crypto.randomUUID()}.${extension}`;
      copies.push({ ...replacement, path });
      await input.copy(new File(draftsDir, path));
    }
    updatedPages = await transaction(async (tx) => {
      const drafts = new Set<string>();
      const updatedPages: DraftPage[] = [];
      for (const { page, path, options } of copies) {
        if (signal?.aborted) throw new Error("Operation cancelled.");
        const current = await tx.getFirstAsync<PageFiles>(`${pageFilesSql} WHERE p.id=?`, page.id);
        if (!current || current.path !== page.path)
          throw new Error("This page changed. Reopen it and try again.");
        const edit = options?.edit;
        let original = current.sourcePath;
        if (edit) {
          if (![current.path, original, current.basePath].includes(edit.basePath))
            throw new Error("This page's edit source changed. Reopen it and try again.");
          if (!original) {
            original = current.path;
            await tx.runAsync("INSERT INTO draft_page_sources VALUES(?,?)", page.id, original);
          }
          await tx.runAsync(
            "INSERT OR REPLACE INTO draft_page_edits (pageId, basePath, recipe) VALUES (?,?,?)",
            page.id, edit.basePath, edit.recipe,
          );
        } else {
          await tx.runAsync("DELETE FROM draft_page_edits WHERE pageId=?", page.id);
        }
        const keepPreparation = !!options?.keepPreparation;
        const preparation = options?.preparation;
        await tx.runAsync("UPDATE draft_pages SET path=? WHERE id=?", path, page.id);
        if (preparation) {
          const corners = preparation.suggestedCorners;
          await tx.runAsync(
            "UPDATE draft_pages SET source=?, suggestedCorners=?, needsCropReview=? WHERE id=?",
            preparation.source,
            corners && validCorners(corners) ? JSON.stringify(corners) : null,
            preparation.needsCropReview ? 1 : 0,
            page.id,
          );
        } else if (!keepPreparation) {
          await tx.runAsync(
            "UPDATE draft_pages SET needsCropReview=0, suggestedCorners=CASE WHEN ? THEN suggestedCorners ELSE NULL END WHERE id=?",
            edit ? 1 : 0, page.id,
          );
        }
        const updatedPage = await tx.getFirstAsync<DraftPage>("SELECT * FROM draft_pages WHERE id=?", page.id);
        updatedPages.push(updatedPage!);
        for (const oldPath of [current.path, current.basePath])
          if (oldPath && oldPath !== original && oldPath !== edit?.basePath)
            obsolete.add(oldPath);
        drafts.add(current.draftId);
      }
      if (signal?.aborted) throw new Error("Operation cancelled.");
      for (const draftId of drafts)
        await tx.runAsync("UPDATE drafts SET updatedAt=? WHERE id=?", Date.now(), draftId);
      return updatedPages;
    });
  } catch (error) {
    deleteDraftFiles(copies.map(({ path }) => path));
    throw error;
  }
  deleteDraftFiles(obsolete);
  return updatedPages;
}

export async function replacePage(page: DraftPage, uri: string, options?: PageReplacementOptions) {
  await replacePages([{ page, uri, options }]);
}

export async function removePage(page: DraftPage) {
  const current = await transaction(async (tx) => {
    const current = await tx.getFirstAsync<PageFiles>(`${pageFilesSql} WHERE p.id=?`, page.id);
    if (!current) return null;
    await tx.runAsync("DELETE FROM draft_page_edits WHERE pageId=?", page.id);
    await tx.runAsync("DELETE FROM draft_page_sources WHERE pageId=?", page.id);
    await tx.runAsync("DELETE FROM draft_pages WHERE id=?", page.id);
    await tx.runAsync("UPDATE drafts SET updatedAt=? WHERE id=?", Date.now(), current.draftId);
    return current;
  });
  if (current) deleteDraftFiles([current.path, current.sourcePath, current.basePath]);
}

export async function replaceDraftPageWith(previousPageId: string, nextPageId: string) {
  if (previousPageId === nextPageId) return;
  const previous = await transaction(async (tx) => {
    const previous = await tx.getFirstAsync<PageFiles>(`${pageFilesSql} WHERE p.id=?`, previousPageId);
    const next = await tx.getFirstAsync<DraftPage>("SELECT * FROM draft_pages WHERE id=?", nextPageId);
    if (!previous || !next || previous.draftId !== next.draftId)
      throw new Error("Both pages must be in the same draft.");
    await tx.runAsync("DELETE FROM draft_page_edits WHERE pageId=?", previous.id);
    await tx.runAsync("DELETE FROM draft_page_sources WHERE pageId=?", previous.id);
    await tx.runAsync("DELETE FROM draft_pages WHERE id=?", previous.id);
    await tx.runAsync("UPDATE draft_pages SET position=? WHERE id=?", previous.position, next.id);
    await tx.runAsync("UPDATE drafts SET updatedAt=? WHERE id=?", Date.now(), previous.draftId);
    return previous;
  });
  deleteDraftFiles([previous.path, previous.sourcePath, previous.basePath]);
}
export async function reorderPages(
  pages: DraftPage[],
  index: number,
  direction: number,
) {
  const next = [...pages];
  const target = index + direction;
  if (target < 0 || target >= next.length) return;
  [next[index], next[target]] = [next[target], next[index]];
  await transaction(async (tx) => {
    for (let i = 0; i < next.length; i++)
      await tx.runAsync(
        "UPDATE draft_pages SET position=? WHERE id=?",
        i,
        next[i].id,
      );
  });
}
export async function discardDraft(id: string) {
  const pages = await transaction(async (tx) => {
    const pages = await tx.getAllAsync<PageFiles>(`${pageFilesSql} WHERE p.draftId=?`, id);
    await tx.runAsync("DELETE FROM draft_page_edits WHERE pageId IN (SELECT id FROM draft_pages WHERE draftId=?)", id);
    await tx.runAsync("DELETE FROM draft_page_sources WHERE pageId IN (SELECT id FROM draft_pages WHERE draftId=?)", id);
    await tx.runAsync("DELETE FROM draft_pages WHERE draftId=?", id);
    await tx.runAsync("DELETE FROM drafts WHERE id=?", id);
    return pages;
  });
  deleteDraftFiles(pages.flatMap(({ path, sourcePath, basePath }) => [path, sourcePath, basePath]));
}
export async function saveText(documentId: string, text: string) {
  await transaction(async (tx) => {
    await tx.runAsync(
      "INSERT OR REPLACE INTO document_text VALUES (?,?,?)",
      documentId,
      text,
      Date.now(),
    );
    await tx.runAsync(
      "DELETE FROM document_search WHERE documentId=?",
      documentId,
    );
    if (text.trim())
      await tx.runAsync(
        "INSERT INTO document_search VALUES (?,?)",
        documentId,
        text,
      );
  });
}
export async function getText(id: string) {
  return (
    (
      await (
        await workspaceDb()
      ).getFirstAsync<{ text: string }>(
        "SELECT text FROM document_text WHERE documentId=?",
        id,
      )
    )?.text || ""
  );
}
export async function searchText(query: string) {
  const terms = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 12)
    .map((term) => `"${term.replace(/"/g, '""')}"*`)
    .join(" AND ");
  if (!terms) return [];
  return (await workspaceDb()).getAllAsync<{
    documentId: string;
    excerpt: string;
  }>(
    "SELECT documentId, snippet(document_search,1,'〔','〕','…',16) AS excerpt FROM document_search WHERE document_search MATCH ? LIMIT 200",
    terms,
  );
}
export async function putFolder(id: string, folder: string) {
  // Folders are rows of their own now (services/folders.ts); this stays as
  // the presets' entry point and makes sure the folder exists.
  const { assignFolder } = await import("./folders");
  await assignFolder(id, folder);
}
export async function folders() {
  return (await workspaceDb()).getAllAsync<{
    documentId: string;
    folder: string;
  }>("SELECT * FROM document_folders");
}
export async function putReceipt(receipt: Receipt) {
  await (
    await workspaceDb()
  ).runAsync(
    "INSERT OR REPLACE INTO receipts VALUES (?,?,?,?,?)",
    receipt.documentId,
    receipt.merchant,
    receipt.date,
    receipt.currency,
    receipt.cents,
  );
}
export async function getReceipt(id: string) {
  return (await workspaceDb()).getFirstAsync<Receipt>(
    "SELECT * FROM receipts WHERE documentId=?",
    id,
  );
}
export async function listReceipts() {
  return (await workspaceDb()).getAllAsync<Receipt>(
    "SELECT r.* FROM receipts r INNER JOIN documents d ON d.id=r.documentId WHERE d.trashedAt IS NULL ORDER BY date DESC",
  );
}
export async function storePdf(
  uri: string, name: string, count: number, source: LocalDocument["source"] = "import",
  draftId?: string,
) {
  return importFile(
    uri,
    /\.pdf$/i.test(name) ? name : `${name}.pdf`,
    source,
    { pdfPageCount: count, draftId },
  );
}
