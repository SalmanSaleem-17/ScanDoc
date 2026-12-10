import { Directory, File, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import type { DraftPage } from "./workspace";
import { transaction } from "./database";
export async function splitPage(page: DraftPage, uris: string[]) {
  if (uris.length !== 2) throw new Error("Expected two pages");
  const dir = new Directory(Paths.document, "ScanDoc", "Drafts");
  const replacements = uris.map(() => ({
    id: Crypto.randomUUID(),
    path: `${Crypto.randomUUID()}.jpg`,
  }));
  try {
    // copy() is asynchronous natively; both halves must exist before the
    // rows below point at them, so this is a sequential loop, not a forEach.
    for (let i = 0; i < uris.length; i++)
      await new File(uris[i]).copy(new File(dir, replacements[i].path));
    const obsolete = await transaction(async (tx) => {
      const current = await tx.getFirstAsync<DraftPage & { sourcePath: string | null; basePath: string | null }>(
        `SELECT p.*, s.path AS sourcePath, e.basePath FROM draft_pages p
          LEFT JOIN draft_page_sources s ON s.pageId=p.id
          LEFT JOIN draft_page_edits e ON e.pageId=p.id WHERE p.id=?`,
        page.id,
      );
      if (!current || current.path !== page.path) throw new Error("The page changed. Reopen it and try again.");
      await tx.runAsync(
        "UPDATE draft_pages SET position=position+1 WHERE draftId=? AND position>?",
        page.draftId,
        current.position,
      );
      await tx.runAsync("DELETE FROM draft_page_edits WHERE pageId=?", page.id);
      await tx.runAsync("DELETE FROM draft_page_sources WHERE pageId=?", page.id);
      await tx.runAsync("DELETE FROM draft_pages WHERE id=?", page.id);
      for (let i = 0; i < 2; i++)
        await tx.runAsync(
          "INSERT INTO draft_pages (id, draftId, path, position, source) VALUES(?,?,?,?,?)",
          replacements[i].id,
          page.draftId,
          replacements[i].path,
          current.position + i,
          current.source,
        );
      await tx.runAsync("UPDATE drafts SET updatedAt=? WHERE id=?", Date.now(), current.draftId);
      return new Set([current.path, current.sourcePath, current.basePath]);
    });
    for (const path of obsolete) {
      if (path) {
        try { new File(dir, path).delete(); } catch {}
      }
    }
  } catch (error) {
    for (const next of replacements) {
      const file = new File(dir, next.path);
      if (file.exists) file.delete();
    }
    throw error;
  }
}
