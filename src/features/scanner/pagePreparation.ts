import * as ImagePicker from "expo-image-picker";
import { Image } from "react-native";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { hasEngine, runEngine } from "../../services/engine";
import {
  UNSUPPORTED_IMAGE,
  addPage,
  listPages,
  pageUri,
  setPagePreparation,
  setPageQualityNote,
} from "../../services/workspace";
import { commitPageEdit, defaultPageEdit } from "../../services/pageEdits";
import { beginSystemFlow } from "../ads/systemFlow";
import { validCorners } from "../workflows/logic.mjs";

export type PageSource = "camera" | "gallery";

type PreparedPage = {
  pageId: string;
  suggestedCorners?: number[];
  needsCropReview: boolean;
  /** Set when the photo itself looks soft, whatever the crop. */
  qualityNote?: string;
};

type FailedPhoto = { name: string; uri: string; reason: string };

export type PhotoImportResult = {
  draftId?: string;
  canceled: boolean;
  pages: PreparedPage[];
  failures: { name: string; reason: string }[];
  /** Tries the failed photos again: all of them, or only `failures[only]`. */
  retry?: (options?: PhotoImportProgress & { only?: number }) => Promise<PhotoImportResult>;
};

type PhotoImportProgress = { onProgress?: (message: string) => void; signal?: AbortSignal };

const BLUR_NOTE = "Possible blur";

// Named by what the person picked, so the message says which photo format is
// the problem instead of listing the ones that would have worked.
function unreadablePhoto(name: string) {
  const extension = name.toLowerCase().split(/[?#]/)[0].split(".").pop() ?? "";
  const format =
    extension === "heic" || extension === "heif" ? "HEIC"
      : extension === "avif" ? "AVIF"
        : extension === "gif" ? "GIF"
          : extension === "bmp" ? "BMP"
            : extension === "tif" || extension === "tiff" ? "TIFF"
              : extension === "svg" ? "SVG"
                : ["dng", "raw", "cr2", "nef", "arw"].includes(extension) ? "RAW"
                  : "";
  return format
    ? `${format} photos cannot be opened on this device. Save a JPEG or PNG copy and import that.`
    : "This photo could not be read. Choose a JPEG, PNG or WebP image.";
}

// Stores the photo's own bytes when they are JPEG, PNG or WebP. Anything else
// the device can decode (HEIC from a newer phone camera, for one) is converted
// to JPEG first; what it cannot decode fails with the format named.
async function addReadablePage(draftId: string, uri: string, source: PageSource, name: string) {
  try {
    return await addPage(draftId, uri, { source });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== UNSUPPORTED_IMAGE) throw error;
  }
  let converted: string;
  try {
    const image = await ImageManipulator.manipulate(uri).renderAsync();
    converted = (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 })).uri;
  } catch {
    throw new Error(unreadablePhoto(name));
  }
  try {
    return await addPage(draftId, converted, { source });
  } finally {
    try { new File(converted).delete(); } catch {}
  }
}

export async function savePreparedPage(
  draftId: string,
  uri: string,
  options: { source: PageSource; suggestedCorners?: number[]; name?: string },
): Promise<PreparedPage> {
  const name = options.name ?? uri;
  if (options.source === "gallery") {
    if (new File(uri).size === 0) throw new Error("This photo is empty (0 bytes).");
    await new Promise<void>((resolve, reject) => {
      Image.getSize(uri, (width, height) => {
        if (width > 0 && height > 0) resolve();
        else reject(new Error(unreadablePhoto(name)));
      }, () => reject(new Error(unreadablePhoto(name))));
    });
  }

  // Keep the original bytes. The native detector reads EXIF orientation before
  // returning normalized corners, and the editor uses that same orientation.
  const pageId = await addReadablePage(draftId, uri, options.source, name);
  let suggestedCorners = options.suggestedCorners && validCorners(options.suggestedCorners)
    ? options.suggestedCorners
    : undefined;
  let needsCropReview = true;
  let qualityNote: string | undefined;
  const page = hasEngine
    ? await listPages(draftId).then((all) => all.find((item) => item.id === pageId)).catch(() => undefined)
    : undefined;
  if (page) {
    try {
      const result = await runEngine("detect", { uri: pageUri(page) });
      try {
        if (result.corners && validCorners(result.corners)) {
          suggestedCorners = result.corners;
          needsCropReview = (result.confidence ?? 0) < 0.8;
        }
      } finally {
        result.clean();
      }
    } catch {
      // Detection can fail independently of saving a readable original.
    }
    try {
      const quality = await runEngine("quality", { uri: pageUri(page) });
      try {
        if (quality.issues?.some((issue) => issue.startsWith(BLUR_NOTE))) qualityNote = BLUR_NOTE;
      } finally {
        quality.clean();
      }
    } catch {
      // Advisory only.
    }
  }

  try {
    await setPagePreparation(pageId, { source: options.source, suggestedCorners, needsCropReview });
    if (qualityNote) await setPageQualityNote(pageId, qualityNote);
  } catch {
    // The original and its source are already in the draft.
    return { pageId, needsCropReview: true, qualityNote };
  }

  // Edges found with confidence are applied straight away, so the page grid and
  // the PDF show the straightened page. The photo and the crop are both kept,
  // and the crop can be changed or removed from the editor at any time.
  if (page && suggestedCorners && !needsCropReview) {
    try {
      await commitPageEdit(page, defaultPageEdit(suggestedCorners));
    } catch {
      needsCropReview = true;
      await setPagePreparation(pageId, { source: options.source, suggestedCorners, needsCropReview }).catch(() => {});
    }
  }
  return { pageId, suggestedCorners, needsCropReview, qualityNote };
}

export async function importPhotos(
  ensureDraft: () => Promise<string>,
  options: PhotoImportProgress & { single?: boolean } = {},
): Promise<PhotoImportResult> {
  const { signal, single } = options;
  const canceled: PhotoImportResult = { canceled: true, pages: [], failures: [] };
  if (signal?.aborted) return canceled;
  beginSystemFlow();
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: !single,
    orderedSelection: !single,
    selectionLimit: single ? 1 : 50,
    quality: 1,
  });
  if (picked.canceled || signal?.aborted || !picked.assets.length) return canceled;
  const draftId = await ensureDraft();
  const assets = picked.assets.map((photo, index) => ({
    name: photo.fileName || `Photo ${index + 1}`,
    uri: photo.uri,
    reason: "",
  }));
  return savePhotos(draftId, assets, options);
}

async function savePhotos(
  draftId: string,
  assets: FailedPhoto[],
  { onProgress, signal, only }: PhotoImportProgress & { only?: number },
): Promise<PhotoImportResult> {
  const result: PhotoImportResult = { draftId, canceled: false, pages: [], failures: [] };
  const failed: FailedPhoto[] = [];
  const total = only === undefined ? assets.length : 1;
  let started = 0;
  for (const [index, photo] of assets.entries()) {
    // Photos left out of a single retry, or not reached before a cancel, stay
    // on the list so they can still be retried.
    if ((only !== undefined && index !== only) || signal?.aborted) {
      failed.push({ ...photo, reason: photo.reason || "Not imported: the import was stopped." });
      continue;
    }
    started++;
    onProgress?.(`Preparing photo ${started} of ${total}…`);
    try {
      result.pages.push(await savePreparedPage(draftId, photo.uri, { source: "gallery", name: photo.name }));
    } catch (error) {
      failed.push({
        ...photo,
        reason: error instanceof Error ? error.message : "Could not save this photo.",
      });
    }
  }
  result.failures = failed.map(({ name, reason }) => ({ name, reason }));
  if (failed.length) result.retry = (options = {}) => savePhotos(draftId, failed, options);
  result.canceled = !!signal?.aborted;
  return result;
}

export function describePhotoImportFailures(result: PhotoImportResult) {
  const lines = result.failures.slice(0, 3).map(({ name, reason }) => `${name} · ${reason}`);
  if (result.failures.length > 3) lines.push(`${result.failures.length - 3} more could not be saved.`);
  return lines.join("\n");
}
