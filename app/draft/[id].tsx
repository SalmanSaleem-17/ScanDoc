import { useCallback, useEffect, useState } from "react";
import { Alert, BackHandler, FlatList, Image, Pressable, View, useWindowDimensions } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  Button, Card, EmptyState, Header, Icon, IconButton, Label, Loading,
  OptionSheet, Screen, type SheetOption,
} from "../../src/components/ui";
import { PhotoImportStatus } from "../../src/components/PhotoImportStatus";
import { useAds } from "../../src/features/ads/provider";
import { WATERMARK_TEXT, describeTimeLeft } from "../../src/features/ads/rewards.mjs";
import { useDocuments } from "../../src/features/documents/provider";
import { PAGE_LIMIT, withRenderedPages } from "../../src/features/pdf/operations";
import { importPhotos, type PhotoImportResult } from "../../src/features/scanner/pagePreparation";
import { Field, TaskStatus, useTask } from "../../src/features/workflows/components";
import { suggestName } from "../../src/features/workflows/logic.mjs";
import { hasEngine, engineRequirement, runEngine } from "../../src/services/engine";
import { describeDirectory } from "../../src/services/library.mjs";
import { exportDirectory, saveToDevice } from "../../src/services/saveToDevice";
import {
  discardDraft, documentSourceForPages, getDraft, listPages, pageUri, putFolder,
  removePage, reorderPages, saveText, storePdf, type Draft, type DraftPage,
} from "../../src/services/workspace";
import { useTheme } from "../../src/theme/provider";
import type { LocalDocument } from "../../src/types/document";
import { cleanName, formatBytes } from "../../src/utils/files.mjs";

function pageCount(count: number) {
  return count + (count === 1 ? " page" : " pages");
}

export default function DraftScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const columns = width >= 680 && fontScale <= 1.3 ? 3 : 2;
  const cellWidth = (Math.min(width, 860) - 40 - 12 * (columns - 1)) / columns;
  const [draft, setDraft] = useState<Draft | null>();
  const [pages, setPages] = useState<DraftPage[]>([]);
  const [nameInput, setNameInput] = useState<string>();
  const [sizeLimit, setSizeLimit] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [pageMenu, setPageMenu] = useState<string>();
  const [importResult, setImportResult] = useState<PhotoImportResult>();
  const [saved, setSaved] = useState<LocalDocument>();
  const [saveNotice, setSaveNotice] = useState("");
  const [deviceCopy, setDeviceCopy] = useState("");
  const [deviceFolder, setDeviceFolder] = useState("");
  const { documents, refresh } = useDocuments();
  const task = useTask();
  const ads = useAds();

  const appendTarget = draft?.appendTo
    ? documents.find((item) => item.id === draft.appendTo && !item.trashedAt && item.kind === "pdf")
    : undefined;
  const name = nameInput ?? (appendTarget
    ? appendTarget.name.replace(/\.pdf$/i, "").slice(0, 77).trimEnd() + " (with added pages)"
    : draft?.name ?? "Scan");
  const selectedIndex = pages.findIndex((page) => page.id === pageMenu);
  const selectedPage = pages[selectedIndex];
  const reviewCount = pages.filter((page) => page.needsCropReview || page.qualityNote).length;

  const reload = useCallback(async () => {
    const [nextDraft, nextPages] = await Promise.all([getDraft(id), listPages(id)]);
    setDraft(nextDraft);
    setPages(nextPages);
  }, [id]);

  useFocusEffect(useCallback(() => {
    void reload().catch(() => Alert.alert("Could not open draft", "Try reopening the draft."));
    void exportDirectory().then((directory) => setDeviceFolder(describeDirectory(directory)));
  }, [reload]));

  useEffect(() => {
    if (!exportOpen || saved) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!task.busy) setExportOpen(false);
      return true;
    });
    return () => back.remove();
  }, [exportOpen, saved, task.busy]);

  function openEditor(page: DraftPage) {
    router.push({
      pathname: "/page-editor",
      params: { draftId: id, pageId: page.id, stage: page.needsCropReview ? "crop" : "enhance" },
    });
  }

  function capturePage(retakePageId?: string) {
    router.push({
      pathname: "/scanner",
      params: retakePageId ? { draftId: id, retakePageId } : { draftId: id },
    });
  }

  // `only` retries a single failed photo and leaves the others on the list.
  function addPhotos(retry = false, only?: number) {
    void task.run(async (signal, onProgress) => {
      const previous = importResult;
      const next = retry && previous?.retry
        ? await previous.retry({ signal, onProgress, only })
        : await importPhotos(async () => id, { signal, onProgress });
      if (next.pages.length || next.failures.length || (retry && previous)) {
        setImportResult(retry && previous ? { ...next, pages: [...previous.pages, ...next.pages] } : next);
      }
      await reload();
    });
  }

  async function createPdf(signal: AbortSignal, progress: (text: string) => void) {
    if (!hasEngine) {
      Alert.alert("ScanDoc build required", engineRequirement);
      return;
    }
    if (!draft || !pages.length || (draft.appendTo && !appendTarget)) return;
    let title: string;
    try {
      title = cleanName(name.trim().replace(/\.pdf$/i, "")).slice(0, 96);
    } catch {
      Alert.alert("Enter a PDF name", "Use a name with letters, numbers or ordinary punctuation.");
      return;
    }
    const limit = sizeLimit.trim();
    const megabytes = limit ? Number(limit.replace(",", ".")) : 0;
    if (limit && (!Number.isFinite(megabytes) || megabytes < 0.1 || megabytes > 500)) {
      Alert.alert("Check the size limit", "Enter a size from 0.1 to 500 MB, or clear the field.");
      return;
    }

    const scannedPages = pages.map(pageUri);
    let recognizedText = "";
    if (!appendTarget && (draft.preset === "receipt" || draft.preset === "study")) {
      const lines: string[] = [];
      for (const [index, uri] of scannedPages.entries()) {
        progress("Reading page " + (index + 1) + " of " + scannedPages.length + "…");
        const ocr = await runEngine("ocr", { uri }, { signal });
        try { lines.push(ocr.text || ""); } finally { ocr.clean(); }
      }
      recognizedText = lines.join("\n\n").trim();
      if (draft.preset === "receipt" && recognizedText && nameInput === undefined)
        title = suggestName(recognizedText).slice(0, 96);
    }

    async function savePages(uris: string[]) {
      if (uris.length > PAGE_LIMIT) {
        Alert.alert("Too many pages", "Create a PDF with up to " + PAGE_LIMIT + " pages at a time.");
        return;
      }
      progress("Creating PDF…");
      const output = await runEngine("pdf", {
        uris,
        targetBytes: Math.floor(megabytes * 1024 * 1024),
        watermark: ads.pdfWatermark,
      }, { signal, progress });
      try {
        if (signal.aborted) return;
        const source = appendTarget?.source === "camera" || appendTarget?.source === "scan"
          ? appendTarget.source
          : documentSourceForPages(pages);
        const document = await storePdf(output.uri!, title, uris.length, source, id);
        setSaved(document);
        const notices: string[] = [];
        if (output.targetMet === false)
          notices.push("The PDF is above your size limit. Check readability before sharing.");
        try {
          if (recognizedText) await saveText(document.id, recognizedText);
          if (!appendTarget && (draft?.preset === "receipt" || draft?.preset === "study"))
            await putFolder(document.id, draft.preset === "receipt" ? "Receipts" : "Study");
        } catch {
          notices.push("The PDF was saved. Some extracted text or folder details could not be saved.");
        }
        try { await discardDraft(id); } catch {}
        await refresh().catch(() => {});
        setSaveNotice(notices.join("\n"));
      } finally {
        output.clean();
      }
    }

    if (appendTarget) {
      await withRenderedPages([{ document: appendTarget }], signal, progress, async (existing) => {
        await savePages([...existing, ...scannedPages]);
      });
    } else {
      await savePages(scannedPages);
    }
  }

  const published = saved ?? documents.find((item) => item.id === draft?.exportedDocumentId);
  if (published) {
    return (
      <Screen>
        <Header title="PDF saved" subtitle="ScanDoc library" action={
          <IconButton name="close-outline" label="Close" onPress={() => router.back()} />
        } />
        <Card style={{ gap: 10 }}>
          <Icon name="checkmark-circle-outline" size={32} color={colors.success} />
          <Label accessibilityLiveRegion="polite" style={{ fontSize: 18, fontWeight: "700" }}>{published.name}</Label>
          <Label style={{ color: colors.secondary }}>
            {pageCount(published.pageCount ?? pages.length) + " · " + formatBytes(published.size)}
          </Label>
          {!!saveNotice && <Label>{saveNotice}</Label>}
          {!!deviceCopy && <Label accessibilityLiveRegion="polite">{deviceCopy}</Label>}
        </Card>
        <TaskStatus task={task} />
        <Button title="Open PDF" icon="document-text-outline" disabled={task.busy} onPress={() =>
          router.replace({ pathname: "/document/[id]", params: { id: published.id } })
        } />
        <Button title="Save to device" icon="download-outline" secondary disabled={task.busy} onPress={() =>
          void task.run(async (_signal, progress) => {
            progress("Saving a copy…");
            const result = await saveToDevice(published);
            if (result.status === "saved") {
              const directory = describeDirectory(await exportDirectory());
              setDeviceCopy(result.name + " saved to " + (directory || "your chosen folder") + ".");
            }
          })
        } />
      </Screen>
    );
  }

  if (draft === undefined) return <Screen><Loading text="Opening draft…" /></Screen>;
  if (!draft || draft.exportedDocumentId) {
    return (
      <Screen>
        <Header title="Review pages" action={<IconButton name="close-outline" label="Back" onPress={() => router.back()} />} />
        <EmptyState title="Draft unavailable" description="Open Scan workspace to find your saved drafts."
          action={<Button title="Scan workspace" onPress={() => router.replace("/workspace")} />} />
      </Screen>
    );
  }

  if (exportOpen) {
    return (
      <Screen>
        <Header title={appendTarget ? "Save a combined PDF copy" : "Create PDF"}
          subtitle={pageCount(pages.length) + (appendTarget ? " to add" : " ready to save")} action={
            <IconButton name="arrow-back-outline" label="Back to pages" disabled={task.busy} onPress={() => setExportOpen(false)} />
          }
        />
        <Card style={{ gap: 14 }}>
          <Field label="PDF filename" value={name} onChangeText={setNameInput} />
          <View>
            <Label style={{ fontWeight: "700" }}>Destination</Label>
            <Label>ScanDoc library</Label>
            <Label style={{ color: colors.secondary }}>
              {"After saving, you can save a device copy to " + (deviceFolder || "a folder you choose") + "."}
            </Label>
          </View>
          <Field label="Size limit in MB (optional)" value={sizeLimit} onChangeText={setSizeLimit} numeric />
          <Label style={{ color: colors.secondary }}>A size limit can reduce image detail. Check small text in the saved PDF.</Label>
        </Card>
        {appendTarget && (
          <Card style={{ gap: 6 }}>
            <Label style={{ fontWeight: "700" }}>Original PDF kept in your library</Label>
            <Label style={{ color: colors.secondary }}>
              The combined copy uses page images. Selectable text, links, forms and digital signatures from the original PDF are omitted from the copy.
            </Label>
          </Card>
        )}
        <Card style={{ gap: 8 }}>
          <Label style={{ fontWeight: "700" }}>{ads.pdfWatermark ? "Watermark included" : "No watermark"}</Label>
          {ads.pdfWatermark ? (
            <Label style={{ color: colors.secondary }}>{'Each page will show "' + WATERMARK_TEXT + '".'}</Label>
          ) : ads.watermarkFree ? (
            <Label style={{ color: colors.secondary }}>
              {"Watermark-free exports available for " + describeTimeLeft(ads.rewards.watermarkFreeUntil) + "."}
            </Label>
          ) : null}
          {!!ads.pdfWatermark && ads.canRequestAds && (
            <Button title="Remove watermark" secondary disabled={task.busy} onPress={() =>
              void ads.watchRewarded("watermark").then((outcome) => {
                if (outcome === "unavailable") Alert.alert("No video available", "You can still save your PDF.");
              })
            } />
          )}
        </Card>
        {reviewCount > 0 && (
          <Card style={{ gap: 8 }}>
            <Label>{pageCount(reviewCount) + " could use a crop check."}</Label>
            <Button title="Review pages" secondary disabled={task.busy} onPress={() => setExportOpen(false)} />
          </Card>
        )}
        <TaskStatus task={task} />
        <Button title={appendTarget ? "Save PDF copy" : "Create PDF"} icon="document-text-outline"
          disabled={task.busy || !name.trim()} onPress={() => void task.run(createPdf)} />
      </Screen>
    );
  }

  const pageActions: SheetOption[] = [];
  if (selectedPage) {
    const move = (direction: number) => void task.run(async () => {
      await reorderPages(pages, selectedIndex, direction);
      await reload();
    });
    pageActions.push({ key: "edit", title: "Crop or enhance", icon: "crop-outline", onPress: () => openEditor(selectedPage) });
    if (selectedIndex > 0)
      pageActions.push({ key: "earlier", title: "Move earlier", icon: "arrow-up-outline", onPress: () => move(-1) });
    if (selectedIndex < pages.length - 1)
      pageActions.push({ key: "later", title: "Move later", icon: "arrow-down-outline", onPress: () => move(1) });
    pageActions.push(
      { key: "retake", title: "Retake with camera", icon: "camera-outline", onPress: () => capturePage(selectedPage.id) },
      {
        key: "remove", title: "Remove page", icon: "trash-outline", destructive: true,
        onPress: () => Alert.alert("Remove page " + (selectedIndex + 1) + "?", "This deletes the page and its edits from the draft.", [
          { text: "Keep page", style: "cancel" },
          { text: "Remove", style: "destructive", onPress: () => void task.run(async () => {
            await removePage(selectedPage);
            await reload();
          }) },
        ]),
      },
    );
  }

  return (
    <Screen scroll={false}>
      <Header title="Review pages" subtitle={appendTarget ? appendTarget.name : draft.name} action={
        <IconButton name="close-outline" label="Back" disabled={task.busy} onPress={() => router.back()} />
      } />
      <FlatList
        key={columns}
        data={pages}
        keyExtractor={(page) => page.id}
        numColumns={columns}
        columnWrapperStyle={{ gap: 12 }}
        initialNumToRender={6}
        windowSize={5}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={{ gap: 10, paddingBottom: 12 }}>
            <TaskStatus task={task} />
            {importResult && (
              <PhotoImportStatus result={importResult} busy={task.busy}
                onRetry={importResult.retry ? (only) => addPhotos(true, only) : undefined} />
            )}
            {draft.appendTo && !appendTarget && (
              <Label accessibilityLiveRegion="polite" style={{ color: colors.danger }}>
                The original PDF is unavailable. Open the original document to add pages.
              </Label>
            )}
            {pages.length > 0 && (
              <Label style={{ color: colors.secondary }}>
                {pageCount(pages.length) + (reviewCount ? " · " + reviewCount + " to check" : "")}
              </Label>
            )}
          </View>
        }
        ListEmptyComponent={task.busy ? undefined : (
          <EmptyState title="No pages yet" description="Take a document photo or choose one from your device." />
        )}
        renderItem={({ item: page, index }) => (
          <View style={{ width: cellWidth, marginBottom: 14 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={"Edit page " + (index + 1) + (page.needsCropReview ? ", check crop" : "") + (page.qualityNote ? ", " + page.qualityNote.toLowerCase() : "")}
              disabled={task.busy}
              onPress={() => openEditor(page)}
              onLongPress={() => setPageMenu(page.id)}
              style={({ pressed }) => ({
                height: Math.round(cellWidth * 1.1), borderRadius: 14, overflow: "hidden",
                backgroundColor: colors.surface, borderWidth: 1,
                borderColor: page.needsCropReview ? colors.blue : colors.border,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <Image source={{ uri: pageUri(page) }} resizeMethod="resize" resizeMode="contain" style={{ width: "100%", height: "100%" }} />
            </Pressable>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Label style={{ flex: 1, fontWeight: "700" }}>{"Page " + (index + 1)}</Label>
              <IconButton name="ellipsis-horizontal" label={"Options for page " + (index + 1)} plain
                disabled={task.busy} onPress={() => setPageMenu(page.id)} />
            </View>
            {!!page.needsCropReview && (
              <View style={{ flexDirection: "row", gap: 5, alignItems: "center" }}>
                <Icon name="scan-outline" size={16} />
                <Label style={{ flex: 1, color: colors.secondary }}>Check crop</Label>
              </View>
            )}
            {!!page.qualityNote && (
              <View style={{ flexDirection: "row", gap: 5, alignItems: "center" }}>
                <Icon name="alert-circle-outline" size={16} />
                <Label style={{ flex: 1, color: colors.secondary }}>{page.qualityNote + " · retake if text is soft"}</Label>
              </View>
            )}
          </View>
        )}
      />
      <View style={{ paddingTop: 10, gap: 8 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <View style={{ flexGrow: 1 }}><Button title="Scan with camera" icon="camera-outline" secondary disabled={task.busy} onPress={() => capturePage()} /></View>
          <View style={{ flexGrow: 1 }}><Button title="Import photos" icon="images-outline" secondary disabled={task.busy} onPress={() => addPhotos()} /></View>
        </View>
        <Button title={draft.appendTo ? "Review PDF copy" : "Create PDF"} icon="document-text-outline"
          disabled={!pages.length || task.busy || (!!draft.appendTo && !appendTarget)} onPress={() => setExportOpen(true)} />
      </View>
      <OptionSheet visible={!!selectedPage} title={selectedPage ? "Page " + (selectedIndex + 1) : undefined}
        options={pageActions} onClose={() => setPageMenu(undefined)} />
    </Screen>
  );
}
