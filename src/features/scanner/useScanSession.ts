import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, BackHandler } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import {
  createDraft,
  getDraft,
  getPagePreparation,
  listPages,
  removePage,
  replaceDraftPageWith,
  type DraftPage,
} from "../../services/workspace";
import { describePhotoImportFailures, importPhotos, savePreparedPage, type PhotoImportResult } from "./pagePreparation";

type Capture = () => Promise<{ uri: string; corners?: number[] }>;

export function useScanSession({ draftId, appendTo, retakePageId }: {
  draftId?: string;
  appendTo?: string;
  retakePageId?: string;
}) {
  const draft = useRef(draftId);
  const working = useRef(false);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [operation, setOperation] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pages, setPages] = useState<DraftPage[]>([]);
  const [lastShotId, setLastShotId] = useState<string>();
  const [canUndoShot, setCanUndoShot] = useState(false);
  const [retakeId, setRetakeId] = useState(retakePageId);
  const [needsCropReview, setNeedsCropReview] = useState(false);
  const [retryFailedPhotos, setRetryFailedPhotos] = useState<PhotoImportResult["retry"]>();

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refresh = useCallback(async () => {
    const id = draft.current;
    if (!id) return;
    const next = await listPages(id);
    if (mounted.current) {
      setPages(next);
      setLastShotId((previous) => next.some((page) => page.id === previous) ? previous : undefined);
      setRetakeId((previous) => next.some((page) => page.id === previous) ? previous : undefined);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void refresh().catch(() => {});
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => working.current);
    return () => subscription.remove();
  }, [refresh]));

  async function ensureDraft() {
    if (!draft.current || !(await getDraft(draft.current))) {
      draft.current = (await createDraft("document", appendTo ?? null)).id;
    }
    return draft.current;
  }

  function start(message: string) {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    setOperation(message);
    return true;
  }

  function finish() {
    working.current = false;
    if (mounted.current) setBusy(false);
  }

  async function capture(takePhoto: Capture, automatic: boolean) {
    if (!start("Taking photo…")) return;
    let temporary: string | undefined;
    let saved = false;
    try {
      const photo = await takePhoto();
      temporary = photo.uri;
      if (mounted.current) setOperation("Saving and checking page edges…");
      const id = await ensureDraft();
      const prepared = await savePreparedPage(id, photo.uri, {
        source: "camera",
        suggestedCorners: photo.corners,
      });
      saved = true;
      let replaced = false;
      // One line under the shutter: what happened, then the most useful check.
      const check = prepared.qualityNote
        ? ` · ${prepared.qualityNote.toLowerCase()}, retake if text is soft`
        : prepared.needsCropReview ? ". Review the crop." : "";
      let message = `Page added${check}`;
      if (retakeId) {
        try {
          await replaceDraftPageWith(retakeId, prepared.pageId);
          replaced = true;
          message = `Page retaken${check}`;
        } catch {
          message = "New photo saved. Review both pages.";
        }
      }
      if (mounted.current) {
        setRetakeId(undefined);
        setLastShotId(prepared.pageId);
        setCanUndoShot(!replaced);
        setNeedsCropReview(prepared.needsCropReview);
        setConfirmation(message);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      await refresh();
    } catch (error) {
      if (!mounted.current) return;
      if (automatic && typeof error === "object" && error && "code" in error && error.code === "NOT_READY") return;
      setConfirmation(saved ? "Page saved. Open review to check it." : "Could not take the photo. Tap the shutter to retry.");
    } finally {
      if (temporary) {
        try { new File(temporary).delete(); } catch {}
      }
      finish();
    }
  }

  async function gallery(reviewAfterImport = false, retry?: PhotoImportResult["retry"]) {
    if (!start(retry ? "Retrying photos…" : "Choose photos…")) return;
    let reviewAfterSave = false;
    try {
      const progress = {
        onProgress: (message) => { if (mounted.current) setOperation(message); },
      } satisfies Parameters<typeof importPhotos>[1];
      const result = retry ? await retry(progress) : await importPhotos(ensureDraft, progress);
      if (!mounted.current) return;
      if (!result.canceled) setRetryFailedPhotos(() => result.retry);
      if (result.pages.length) {
        const latest = result.pages[result.pages.length - 1];
        setLastShotId(undefined);
        setNeedsCropReview(latest.needsCropReview);
        const saved = `${result.pages.length} ${result.pages.length === 1 ? "photo added" : "photos added"}`;
        setConfirmation(result.failures.length ? `${saved} · ${result.failures.length} failed` : saved);
        await refresh();
        reviewAfterSave = reviewAfterImport;
      }
      if (result.failures.length) {
        if (!result.pages.length) setConfirmation("Photos could not be added");
        Alert.alert("Some photos could not be added", describePhotoImportFailures(result), reviewAfterSave ? [
          { text: "Review pages", onPress: review },
          { text: "Retry photos", onPress: () => void gallery(true, result.retry) },
        ] : [{ text: "OK" }]);
        reviewAfterSave = false;
      }
    } catch {
      if (mounted.current) {
        setConfirmation("Could not open or save photos. Try again.");
        await refresh().catch(() => {});
      }
    } finally {
      finish();
    }
    if (reviewAfterSave && mounted.current) review();
  }

  const lastShot = pages.find((page) => page.id === lastShotId);
  const latestPage = lastShot ?? pages[pages.length - 1];

  useEffect(() => {
    if (!latestPage) return;
    let current = true;
    void getPagePreparation(latestPage.id).then((prep) => {
      if (current) setNeedsCropReview(prep?.needsCropReview ?? false);
    }).catch(() => {});
    return () => { current = false; };
  }, [latestPage]);

  function review() {
    if (!working.current && draft.current) {
      router.dismissTo({ pathname: "/draft/[id]", params: { id: draft.current } });
    }
  }

  function editLatest() {
    if (working.current || !draft.current || !latestPage) return;
    router.push({ pathname: "/page-editor", params: {
      draftId: draft.current,
      pageId: latestPage.id,
    } });
  }

  async function undo() {
    if (!lastShot || !canUndoShot || !start("Removing page…")) return;
    try {
      await removePage(lastShot);
      await refresh();
      if (mounted.current) {
        setConfirmation("Page removed");
        setLastShotId(undefined);
        setNeedsCropReview(false);
      }
    } catch {
      if (mounted.current) setConfirmation("Could not remove the page. Try again.");
    } finally {
      finish();
    }
  }

  function retake() {
    if (working.current || !lastShot) return;
    setRetakeId(lastShot.id);
    setConfirmation("");
  }

  return {
    capture, gallery, review, editLatest, undo, retake,
    retryPhotos: (reviewAfterImport = false) => retryFailedPhotos
      ? gallery(reviewAfterImport, retryFailedPhotos)
      : Promise.resolve(),
    cancelRetake: () => setRetakeId(undefined),
    busy, operation, confirmation, pages, latestPage, lastShot,
    canUndo: !!lastShot && canUndoShot, canRetryPhotos: !!retryFailedPhotos,
    isRetaking: !!retakeId, needsCropReview,
  };
}

export type ScanSession = ReturnType<typeof useScanSession>;
