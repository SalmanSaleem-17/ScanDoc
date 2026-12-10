import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, BackHandler, Image, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Button, Card, Icon, Label, type IconName } from "../src/components/ui";
import { CropEditor } from "../src/features/crop/CropEditor";
import { EnhanceEditor, useRotatedPage } from "../src/features/crop/EnhanceEditor";
import {
  defaultCorners,
  isValidQuad,
  moveCorner,
  orderCorners,
} from "../src/features/crop/geometry.mjs";
import {
  WorkspaceScreen,
  Field,
  TaskStatus,
  useTask,
} from "../src/features/workflows/components";
import {
  getDraft,
  getPagePreparation,
  listPages,
  pageUri,
  replacePage,
  originalPageUri,
  preservePageOriginal,
  type DraftPage,
} from "../src/services/workspace";
import {
  defaultPageEdit,
  getPageEdit,
  rotatePageEdit,
  samePageEdit,
  savePageEdits,
  undoPageEdits,
  type PageEditRecipe,
  type PageEditUndo,
} from "../src/services/pageEdits";
import { splitPage } from "../src/services/splitPage";
import {
  hasEngine,
  runEngine,
  engineRequirement,
} from "../src/services/engine";
import { importFile } from "../src/services/storage";
import { useDocuments } from "../src/features/documents/provider";
import { validCorners } from "../src/features/workflows/logic.mjs";
type Box = [number, number, number, number];
// One nudge of the fine-adjust controls, as a fraction of the image.
const STEP = 0.004;
const stageBackground = "#061A40";
const stageMuted = "#C9D8EE";
// Compact control for the dark crop stage, where themed buttons would not read.
function StageAction({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 56,
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
      })}
    >
      <Icon name={icon} color="#FFFFFF" size={22} />
      <Label
        numberOfLines={1}
        style={{ color: "#FFFFFF", fontSize: 11, lineHeight: 15 }}
      >
        {label}
      </Label>
    </Pressable>
  );
}
export default function PageEditor() {
  const { draftId, pageId, detectedCorners, stage } = useLocalSearchParams<{
    draftId: string;
    pageId: string;
    detectedCorners?: string;
    stage?: "crop" | "enhance";
  }>();
  const [page, setPage] = useState<DraftPage>();
  const [pages, setPages] = useState<DraftPage[]>([]);
  const [basePath, setBasePath] = useState("");
  const [original, setOriginal] = useState<string>();
  const [size, setSize] = useState<{ uri: string; ratio?: number }>();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [width, setWidth] = useState(300);
  const [mode, setMode] = useState<"crop" | "enhance" | "tools" | "redact" | "book">("crop");
  const [recipe, setRecipe] = useState(defaultPageEdit);
  const [initialRecipe, setInitialRecipe] = useState(defaultPageEdit);
  const [corner, setCorner] = useState(0);
  const [fine, setFine] = useState(false);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [start, setStart] = useState<number[]>();
  const [issues, setIssues] = useState<string[]>([]);
  const [split, setSplit] = useState("50");
  const [curve, setCurve] = useState("0");
  const [rtl, setRtl] = useState(false);
  const [previews, setPreviews] = useState<string[]>([]);
  // Which pages "Save" writes the enhancement to. The crop always stays per page.
  const [scope, setScope] = useState<"page" | "selected" | "all">("page");
  const [chosen, setChosen] = useState<string[]>([]);
  const [saveNotice, setSaveNotice] = useState("");
  const [undo, setUndo] = useState<PageEditUndo[]>([]);
  const cleanPreview = useRef<(() => void) | null>(null);
  const task = useTask();
  const { refresh } = useDocuments();
  const uri = page ? pageUri(page) : "";
  const inputUri = page && basePath ? pageUri({ ...page, path: basePath }) : undefined;
  const rotated = useRotatedPage(mode === "crop" ? inputUri : undefined, recipe.rotation);
  const displayUri = mode === "crop" ? rotated.uri : uri;
  const ratio = size?.uri === displayUri ? size?.ratio : undefined;
  const dirty = !samePageEdit(recipe, initialRecipe);

  useEffect(() => {
    let mounted = true;
    setLoadError(false);
    void (async () => {
      const [all, draft, saved, preparation] = await Promise.all([
        listPages(draftId), getDraft(draftId), getPageEdit(pageId), getPagePreparation(pageId),
      ]);
      const found = all.find((item) => item.id === pageId);
      if (!found) throw new Error("Page unavailable");
      const source = await originalPageUri(found);
      if (!mounted) return;
      let suggested = preparation?.suggestedCorners;
      if (!suggested && detectedCorners) {
        try {
          const corners = JSON.parse(detectedCorners);
          if (Array.isArray(corners) && validCorners(corners)) suggested = corners;
        } catch {}
      }
      let nextRecipe = saved?.recipe ?? defaultPageEdit(suggested);
      // An enhancement shared from another page is saved with the full-page
      // crop. Until this page's crop has been checked, keep offering the edges
      // that were found for it.
      const full = defaultCorners();
      if (
        saved && suggested && preparation?.needsCropReview && nextRecipe.rotation === 0 &&
        nextRecipe.corners.every((value, index) => value === full[index])
      ) nextRecipe = { ...nextRecipe, corners: suggested };
      setPage(found);
      setPages(all);
      setBasePath(saved?.basePath ?? found.path);
      setOriginal(source);
      setRecipe(nextRecipe);
      setInitialRecipe(nextRecipe);
      setMode(stage ?? (draft?.preset === "book" && !saved ? "book" : "crop"));
      setScope("page");
      setChosen([]);
      setSaveNotice("");
      setUndo([]);
    })().catch(() => { if (mounted) setLoadError(true); });
    return () => {
      mounted = false;
      cleanPreview.current?.();
    };
  }, [detectedCorners, draftId, loadAttempt, pageId, stage]);

  useEffect(() => {
    if (!displayUri) return;
    let mounted = true;
    Image.getSize(
      displayUri,
      (w, h) => {
        if (mounted) setSize({ uri: displayUri, ratio: w > 0 && h > 0 ? w / h : undefined });
      },
      () => { if (mounted) setSize({ uri: displayUri }); },
    );
    return () => { mounted = false; };
  }, [displayUri, loadAttempt]);

  const reviewPages = useCallback(() => {
    router.dismissTo({ pathname: "/draft/[id]", params: { id: draftId } });
  }, [draftId]);

  const exitOrReturn = useCallback(() => {
    if (task.busy) return;
    if (mode === "enhance" && !saveNotice) { setMode("crop"); return; }
    if (mode === "tools" || mode === "book" || mode === "redact") { setMode("crop"); setBoxes([]); setStart(undefined); return; }
    if (!dirty) { reviewPages(); return; }
    Alert.alert("Discard unsaved edits?", "The last saved version of this page will stay in your draft.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Discard edits", style: "destructive", onPress: reviewPages },
    ]);
  }, [dirty, mode, reviewPages, saveNotice, task.busy]);

  useFocusEffect(useCallback(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => { exitOrReturn(); return true; });
    return () => listener.remove();
  }, [exitOrReturn]));

  async function checkQuality(signal: AbortSignal) {
    const result = await runEngine("quality", { uri }, { signal });
    try {
      setIssues(
        result.issues?.length
          ? result.issues
          : [
              "No obvious quality warning. Still check small text and page edges before exporting.",
            ],
      );
    } finally {
      result.clean();
    }
  }
  function tap(x: number, y: number) {
    if (task.busy || !ratio) return;
    const nx = Math.max(0, Math.min(1, x / width));
    const ny = Math.max(0, Math.min(1, y / (width / ratio)));
    if (mode === "redact") {
      if (!start) setStart([nx, ny]);
      else {
        const box: Box = [
          Math.min(start[0], nx),
          Math.min(start[1], ny),
          Math.abs(start[0] - nx),
          Math.abs(start[1] - ny),
        ];
        if (box[2] > 0.005 && box[3] > 0.005) setBoxes((old) => [...old, box]);
        setStart(undefined);
      }
    }
  }
  function updatePages(changed: DraftPage[]) {
    const next = changed.find((item) => item.id === pageId);
    if (next) setPage(next);
    const byId = new Map(changed.map((item) => [item.id, item]));
    setPages((current) => current.map((item) => byId.get(item.id) ?? item));
    return next;
  }

  function saveEdits() {
    if (!page || !validCorners(recipe.corners)) return;
    void task.run(async (signal, progress) => {
      const affected = scope === "all" ? pages
        : scope === "selected" ? pages.filter((item) => item.id === pageId || chosen.includes(item.id))
          : [page];
      const snapshot = await Promise.all(affected.map(async (item) => ({
        page: item,
        previous: await getPageEdit(item.id),
        preparation: await getPagePreparation(item.id),
      })));
      const targets = snapshot.map(({ page: item, previous }) => ({
        page: item,
        keepPreparation: item.id !== pageId,
        edit: {
          basePath: previous?.basePath ?? item.path,
          recipe: item.id === pageId ? recipe : {
            ...previous?.recipe ?? defaultPageEdit(),
            filter: recipe.filter,
            strength: recipe.strength,
            brightness: recipe.brightness,
            contrast: recipe.contrast,
          },
        },
      }));
      const changed = await savePageEdits(targets, signal, progress);
      updatePages(changed);
      setInitialRecipe(recipe);
      setSaveNotice(changed.length === 1 ? "Page saved" : `Enhancement saved to ${changed.length} pages`);
      setUndo(changed.map((updated, index) => ({
        page: updated,
        previous: snapshot[index].previous,
        preparation: snapshot[index].preparation,
        basePath: targets[index].edit.basePath,
      })));
      setScope("page");
      setChosen([]);
      setOriginal(await originalPageUri(page).catch(() => undefined));
    });
  }

  function undoSave() {
    if (!undo.length) return;
    void task.run(async (signal, progress) => {
      const restored = await undoPageEdits(undo, signal, progress);
      const next = updatePages(restored);
      const previous = undo.find((item) => item.page.id === pageId)?.previous;
      if (next) {
        const priorRecipe = previous?.recipe ?? defaultPageEdit();
        setBasePath(previous?.basePath ?? next.path);
        setRecipe(priorRecipe);
        setInitialRecipe(priorRecipe);
      }
      setUndo([]);
      setSaveNotice("Edits undone");
    });
  }

  async function reloadUneditedPage() {
    const next = (await listPages(draftId)).find((item) => item.id === pageId);
    if (!next) return;
    const clean = defaultPageEdit();
    updatePages([next]);
    setBasePath(next.path);
    setRecipe(clean);
    setInitialRecipe(clean);
    setUndo([]);
    setSaveNotice("");
    setIssues([]);
    setOriginal(await originalPageUri(next).catch(() => undefined));
  }

  function applyRedactions() {
    if (!page || !boxes.length) return;
    void task.run(async (signal, progress) => {
      progress("Applying redactions…");
      const result = await runEngine("edit", { uri, redactions: boxes }, { signal });
      try {
        if (signal.aborted) throw new Error("Cancelled");
        await preservePageOriginal(page);
        await replacePage(page, result.uri!);
        await reloadUneditedPage();
        setBoxes([]);
        setStart(undefined);
        setMode("tools");
      } finally { result.clean(); }
    });
  }

  function restoreOriginal() {
    if (!page || !original || original === uri) return;
    Alert.alert("Restore the original photo?", "This removes the saved crop, enhancements and any redactions from this draft page.", [
      { text: "Cancel", style: "cancel" },
      { text: "Restore photo", style: "destructive", onPress: () => void task.run(async () => {
        await replacePage(page, original);
        await reloadUneditedPage();
        setMode("crop");
      }) },
    ]);
  }

  function openTools() {
    if (!dirty) { setMode("tools"); return; }
    Alert.alert("Finish editing this page?", "Save your crop and enhancement before using another tool, or discard the pending edits.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Discard edits", style: "destructive", onPress: () => { setRecipe(initialRecipe); setMode("tools"); } },
    ]);
  }

  function autoDetect() {
    if (!displayUri) return;
    void task.run(async (signal, progress) => {
      progress("Finding page edges…");
      const result = await runEngine("detect", { uri: displayUri }, { signal });
      try {
        const found = result.corners;
        const ordered =
          found && found.length === 8 ? orderCorners(found) : undefined;
        if (ordered && isValidQuad(ordered)) setRecipe((current) => ({ ...current, corners: ordered }));
        else
          Alert.alert(
            "No page edges found",
            "Drag the corners to fit the page, or retake the photo against a background with more contrast.",
          );
      } finally {
        result.clean();
      }
    });
  }
  function nudge(dx: number, dy: number) {
    setRecipe((current) => {
      const next = moveCorner(current.corners, corner, dx, dy);
      return isValidQuad(next) ? { ...current, corners: next } : current;
    });
  }
  if (!page || loadError)
    return (
      <WorkspaceScreen title="Edit page">
        <Label>{loadError ? "Could not open this page." : "Opening your page…"}</Label>
        {loadError && <Button title="Retry" onPress={() => setLoadAttempt((attempt) => attempt + 1)} />}
        <Button title="Review pages" secondary onPress={reviewPages} />
      </WorkspaceScreen>
    );

  const pageNumber = pages.findIndex((item) => item.id === pageId) + 1;
  const pageCount = `Page ${pageNumber} of ${pages.length}`;

  if (mode === "enhance" && inputUri) {
    const finished = Boolean(saveNotice) && !dirty && scope === "page";
    const shared = scope === "all" ? pages.length : scope === "selected" ? chosen.length + 1 : 1;
    return (
      <View style={{ flex: 1, backgroundColor: stageBackground }}>
        <StatusBar style="light" />
        <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom", "left", "right"]}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 8 }}>
            <View style={{ width: 68 }}><StageAction icon="crop-outline" label="Crop" disabled={task.busy} onPress={() => setMode("crop")} /></View>
            <View style={{ flex: 1, alignItems: "center" }}>
              <Label accessibilityRole="header" style={{ color: "#FFFFFF", fontWeight: "700" }}>Enhance</Label>
              <Label style={{ color: stageMuted, fontSize: 12 }}>{pageCount}</Label>
            </View>
            <View style={{ width: 68 }}><StageAction icon="ellipsis-horizontal" label="More" disabled={task.busy} onPress={openTools} /></View>
          </View>
          <EnhanceEditor uri={inputUri} recipe={recipe} disabled={task.busy} onChange={(enhancement) => setRecipe((current) => ({ ...current, ...enhancement }))} />
          <View style={{ paddingHorizontal: 16, gap: 8, paddingBottom: 6 }}>
            {task.busy && (
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <Label accessibilityLiveRegion="polite" style={{ flex: 1, color: stageMuted }}>{task.progress}</Label>
                <Button title="Cancel" secondary onPress={task.cancel} />
              </View>
            )}
            {finished && !task.busy ? (
              <>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <Label accessibilityLiveRegion="polite" style={{ flex: 1, color: "#7AF2C7", fontWeight: "600" }}>{saveNotice}</Label>
                  {undo.length > 0 && <Button title="Undo" secondary onPress={undoSave} />}
                </View>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <View style={{ flex: 1 }}><Button title="Add page" icon="camera-outline" secondary onPress={() => router.replace({ pathname: "/scanner", params: { draftId } })} /></View>
                  <View style={{ flex: 1 }}><Button title="Review pages" onPress={reviewPages} /></View>
                </View>
              </>
            ) : (
              <>
                {pages.length > 1 && (
                  <View style={{ gap: 6 }}>
                    <View accessibilityRole="radiogroup" accessibilityLabel="Apply enhancement to" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Label style={{ color: stageMuted, fontSize: 13 }}>Apply to</Label>
                      {([
                        ["page", "This page", "this page only"],
                        ["selected", "Choose pages", "pages you choose"],
                        ["all", `All ${pages.length}`, `all ${pages.length} pages`],
                      ] as const).map(([value, title, spoken]) => (
                        <Pressable
                          key={value} accessibilityRole="radio" accessibilityLabel={`Apply enhancement to ${spoken}`}
                          accessibilityState={{ checked: scope === value, disabled: task.busy }} disabled={task.busy}
                          onPress={() => setScope(value)}
                          style={{
                            flex: 1, minHeight: 44, paddingHorizontal: 6, borderRadius: 10, borderWidth: 1,
                            alignItems: "center", justifyContent: "center",
                            borderColor: scope === value ? "#6BE3FF" : "#34507E",
                            backgroundColor: scope === value ? "#12356F" : "transparent",
                          }}>
                          <Label numberOfLines={1} style={{ color: scope === value ? "#FFFFFF" : stageMuted, fontSize: 13, fontWeight: scope === value ? "700" : "400" }}>{title}</Label>
                        </Pressable>
                      ))}
                    </View>
                    {scope === "selected" && (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                        {pages.map((item, index) => {
                          const current = item.id === pageId;
                          const checked = current || chosen.includes(item.id);
                          return (
                            <Pressable
                              key={item.id} accessibilityRole="checkbox"
                              accessibilityLabel={current ? `Page ${index + 1}, this page` : `Page ${index + 1}`}
                              accessibilityState={{ checked, disabled: current || task.busy }} disabled={current || task.busy}
                              onPress={() => setChosen((old) => checked ? old.filter((id) => id !== item.id) : [...old, item.id])}
                              style={{
                                minWidth: 44, minHeight: 44, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1,
                                alignItems: "center", justifyContent: "center",
                                borderColor: checked ? "#6BE3FF" : "#34507E",
                                backgroundColor: checked ? "#12356F" : "transparent",
                              }}>
                              <Label style={{ color: checked ? "#FFFFFF" : stageMuted, fontWeight: checked ? "700" : "400" }}>{index + 1}</Label>
                            </Pressable>
                          );
                        })}
                      </ScrollView>
                    )}
                  </View>
                )}
                <Button title={shared > 1 ? `Save enhancement to ${shared} pages` : "Save page"} onPress={saveEdits} disabled={task.busy || !hasEngine} />
              </>
            )}
          </View>
        </SafeAreaView>
      </View>
    );
  }

  if (mode === "crop")
    return (
      <View style={{ flex: 1, backgroundColor: stageBackground }}>
        <StatusBar style="light" />
        <SafeAreaView
          style={{ flex: 1 }}
          edges={["top", "bottom", "left", "right"]}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 8,
            }}
          >
            <View style={{ width: 68 }}>
              <StageAction
                icon="close-outline"
                label="Back"
                disabled={task.busy}
                onPress={exitOrReturn}
              />
            </View>
            <View style={{ flex: 1, alignItems: "center" }}>
              <Label accessibilityRole="header" style={{ color: "#FFFFFF", fontWeight: "700" }}>Crop</Label>
              <Label style={{ color: stageMuted, fontSize: 12 }}>{pageCount}</Label>
            </View>
            <View style={{ width: 68 }}>
              <StageAction
                icon="ellipsis-horizontal"
                label="More"
                disabled={task.busy}
                onPress={openTools}
              />
            </View>
          </View>
          {ratio && displayUri && !rotated.pending && !rotated.failed ? (
            <CropEditor
              uri={displayUri}
              ratio={ratio}
              corners={recipe.corners}
              onChange={(corners) => setRecipe((current) => ({ ...current, corners }))}
              disabled={task.busy}
            />
          ) : (
            <View
              style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
            >
              <Label style={{ color: stageMuted, textAlign: "center" }}>
                {rotated.failed || (size?.uri === displayUri && !ratio) ? "Could not open the page preview." : "Opening your page…"}
              </Label>
              {(rotated.failed || (size?.uri === displayUri && !ratio)) && (
                <Button title="Retry preview" secondary onPress={rotated.failed ? rotated.retry : () => setLoadAttempt((attempt) => attempt + 1)} />
              )}
            </View>
          )}
          <View style={{ paddingHorizontal: 16, paddingTop: 8, gap: 12 }}>
            <Label
              accessibilityLiveRegion="polite"
              style={{
                color: "#C9D8EE",
                fontSize: 12,
                textAlign: "center",
              }}
            >
              {task.busy
                ? task.progress
                : "Drag the corners or edges onto the page. Drag inside the frame to move it."}
            </Label>
            {fine && (
              <View style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {["Top left", "Top right", "Bottom right", "Bottom left"].map(
                    (label, index) => (
                      <Pressable
                        key={label}
                        accessibilityRole="radio"
                        accessibilityLabel={label}
                        accessibilityState={{ selected: corner === index }}
                        onPress={() => setCorner(index)}
                        style={{
                          flex: 1,
                          minHeight: 44,
                          alignItems: "center",
                          justifyContent: "center",
                          paddingHorizontal: 4,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor:
                            corner === index ? "#17D7FF" : "#26364C",
                          backgroundColor:
                            corner === index ? "#0E2A4A" : "transparent",
                        }}
                      >
                        <Label
                          style={{
                            color: "#FFFFFF",
                            fontSize: 11,
                            lineHeight: 15,
                            textAlign: "center",
                          }}
                        >
                          {label}
                        </Label>
                      </Pressable>
                    ),
                  )}
                </View>
                <View style={{ flexDirection: "row" }}>
                  <StageAction
                    icon="chevron-back"
                    label="Left"
                    onPress={() => nudge(-STEP, 0)}
                  />
                  <StageAction
                    icon="chevron-forward"
                    label="Right"
                    onPress={() => nudge(STEP, 0)}
                  />
                  <StageAction
                    icon="chevron-up"
                    label="Up"
                    onPress={() => nudge(0, -STEP)}
                  />
                  <StageAction
                    icon="chevron-down"
                    label="Down"
                    onPress={() => nudge(0, STEP)}
                  />
                </View>
              </View>
            )}
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              <StageAction
                icon="scan-outline"
                label="Detect edges"
                disabled={task.busy || !hasEngine || !ratio || rotated.pending}
                onPress={autoDetect}
              />
              <StageAction
                icon="return-up-back-outline"
                label="Rotate left"
                disabled={task.busy || !hasEngine}
                onPress={() => setRecipe((current) => rotatePageEdit(current, -90))}
              />
              <StageAction
                icon="return-up-forward-outline"
                label="Rotate right"
                disabled={task.busy || !hasEngine}
                onPress={() => setRecipe((current) => rotatePageEdit(current, 90))}
              />
              <StageAction
                icon="expand-outline"
                label="Full page"
                disabled={task.busy}
                onPress={() => setRecipe((current) => ({ ...current, corners: defaultCorners() }))}
              />
              <StageAction
                icon="options-outline"
                label={fine ? "Hide adjust" : "Fine adjust"}
                disabled={task.busy}
                onPress={() => setFine(!fine)}
              />
            </View>
            <Button
              title="Continue to enhance"
              disabled={task.busy || !hasEngine || !ratio || rotated.pending || rotated.failed}
              onPress={() => setMode("enhance")}
            />
            {!hasEngine && (
              <Label
                style={{
                  color: "#C9D8EE",
                  fontSize: 12,
                  textAlign: "center",
                }}
              >
                {engineRequirement}
              </Label>
            )}
          </View>
        </SafeAreaView>
      </View>
    );
  return (
    <WorkspaceScreen
      title={mode === "redact" ? "Redact page" : mode === "book" ? "Split book pages" : "Page tools"}
      subtitle={pageCount}
    >
      <TaskStatus task={task} />
      <Button title="Back to crop" icon="crop-outline" secondary disabled={task.busy} onPress={exitOrReturn} />
      {original && original !== uri && <Button title="Restore original photo" secondary disabled={task.busy} onPress={restoreOriginal} />}
      {uri && (
        <>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {(["redact", "book"] as const).map((value) => (
              <View style={{ flex: 1 }} key={value}>
                <Button
                  title={value === "redact" ? "Redact" : "Split book"}
                  secondary={mode !== value}
                  disabled={task.busy}
                  onPress={() => {
                    setMode(value);
                    setStart(undefined);
                  }}
                />
              </View>
            ))}
          </View>
          {mode !== "tools" && ratio && (
          <View
            onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
            style={{ width: "100%" }}
          >
            <View
              onStartShouldSetResponder={() => !task.busy && mode === "redact"}
              onResponderRelease={(e) =>
                tap(e.nativeEvent.locationX, e.nativeEvent.locationY)
              }
              accessibilityLabel="Page preview. In redaction mode, tap opposite corners of each region to remove."
              style={{
                height: width / ratio,
                backgroundColor: "#FFF",
                overflow: "hidden",
              }}
            >
              <View
                pointerEvents="none"
                style={{ width: "100%", height: "100%" }}
              >
                <Image
                  source={{ uri }}
                  style={{ width: "100%", height: "100%" }}
                />
              </View>
              {mode === "redact" &&
                boxes.map((box, i) => (
                  <View
                    pointerEvents="none"
                    key={i}
                    style={{
                      position: "absolute",
                      left: box[0] * width,
                      top: (box[1] * width) / ratio,
                      width: box[2] * width,
                      height: (box[3] * width) / ratio,
                      backgroundColor: "black",
                    }}
                  />
                ))}
            </View>
          </View>
          )}
          {mode !== "tools" && !ratio && (
            <Label>{size?.uri === displayUri ? "Could not open the preview." : "Opening your page…"}</Label>
          )}
          {!hasEngine && (
            <Card>
              <Label>{engineRequirement}</Label>
            </Card>
          )}
          <Button
            title="Check scan quality"
            secondary
            disabled={task.busy || !hasEngine}
            onPress={() => task.run(checkQuality)}
          />
          {issues.map((issue) => (
            <Label key={issue}>{issue}</Label>
          ))}
          {mode === "redact" && (
            <>
              <Label>
                {start
                  ? "Tap the opposite corner to finish the black region."
                  : "Tap two opposite corners around each area to remove."}
              </Label>
              <Label>
                Include a margin around every character. Applied regions
                permanently replace pixels in this draft; the original library
                file is unchanged. Export an image-only PDF and inspect it
                before sharing.
              </Label>
              <Button
                title="Undo region"
                secondary
                disabled={!boxes.length || task.busy}
                onPress={() => setBoxes((old) => old.slice(0, -1))}
              />
              <Button
                title="Apply permanent redactions"
                disabled={!boxes.length || task.busy || !hasEngine}
                onPress={() =>
                  Alert.alert(
                    "Permanently remove these pixels?",
                    "Review every region first. This updates the draft page and exports no original text layer.",
                    [
                      { text: "Review", style: "cancel" },
                      {
                        text: "Apply",
                        style: "destructive",
                        onPress: applyRedactions,
                      },
                    ],
                  )
                }
              />
            </>
          )}
          {mode === "book" && (
            <>
              <Field
                label="Spine position (%) · 20–80"
                value={split}
                onChangeText={setSplit}
                numeric
              />
              <Field
                label="Manual curve correction (%) · −18 to 18"
                value={curve}
                onChangeText={setCurve}
                numeric
              />
              <Button
                secondary
                title={
                  rtl
                    ? "Reading order: right to left"
                    : "Reading order: left to right"
                }
                onPress={() => setRtl(!rtl)}
              />
              <Label>
                Manual bow correction is for gently curved pages. Preview the
                result; complex folds and warped text may need a flatter rescan.
              </Label>
              <Button
                title="Preview split pages"
                disabled={task.busy || !hasEngine}
                onPress={() =>
                  task.run(async (signal) => {
                    const result = await runEngine(
                      "book",
                      {
                        uri,
                        split: Number(split) / 100,
                        curve: Number(curve) / 100,
                        rtl,
                      },
                      { signal },
                    );
                    cleanPreview.current?.();
                    cleanPreview.current = result.clean;
                    setPreviews(result.uris!);
                  })
                }
              />
              {previews.map((source) => (
                <Image
                  key={source}
                  source={{ uri: source }}
                  resizeMode="contain"
                  style={{ height: 260, width: "100%" }}
                />
              ))}
              {!!previews.length && (
                <Button
                  title="Replace spread with these two pages"
                  disabled={task.busy}
                  onPress={() =>
                    task.run(async () => {
                      await splitPage(page!, previews);
                      router.replace({
                        pathname: "/draft/[id]",
                        params: { id: draftId },
                      });
                    })
                  }
                />
              )}
            </>
          )}
        </>
      )}
      <Button
        title="Save page as image"
        secondary
        disabled={!uri || task.busy}
        onPress={() =>
          task.run(async () => {
            const saved = await importFile(
              uri,
              `Scan_${Date.now()}.${page!.path.split(".").pop()}`,
              "camera",
            );
            await refresh();
            router.push({
              pathname: "/document/[id]",
              params: { id: saved.id },
            });
          })
        }
      />
      <View style={{ flexDirection: "row", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button
            title="Add another page"
            icon="camera-outline"
            secondary
            disabled={task.busy}
            onPress={() =>
              router.replace({ pathname: "/scanner", params: { draftId } })
            }
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            title="Done"
            icon="checkmark-outline"
            disabled={task.busy}
            onPress={() =>
              router.replace({ pathname: "/draft/[id]", params: { id: draftId } })
            }
          />
        </View>
      </View>
    </WorkspaceScreen>
  );
}
