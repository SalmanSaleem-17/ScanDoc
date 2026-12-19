import { useCallback, useEffect, useState } from "react";
import { Alert, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";
import { Button, Card, Label, SegmentedControl, Toggle } from "../src/components/ui";
import {
  DocumentPicker,
  Field,
  TaskStatus,
  useTask,
  WorkspaceScreen,
} from "../src/features/workflows/components";
import type { LocalDocument } from "../src/types/document";
import { pageCountOf, rasterNotice, withRenderedPages } from "../src/features/pdf/operations";
import { copyName } from "../src/features/pdf/options.mjs";
import { runEngine } from "../src/services/engine";
import { storePdf } from "../src/services/workspace";
import { useDocuments } from "../src/features/documents/provider";
import { usePreview } from "../src/features/documents/thumbnails";
import { useAds } from "../src/features/ads/provider";
import { useTheme } from "../src/theme/provider";
import { formatBytes } from "../src/utils/files.mjs";
import { SignaturePad } from "../src/features/sign/SignaturePad";
import { MarkPreview, Placement, type Box, type Mark } from "../src/features/sign/Placement";
import { validSignature, type Signature } from "../src/features/sign/strokes.mjs";

const SIGNATURE_KEY = "signature.v1";
const INKS = [
  { value: "#0B3FA8", title: "Blue" },
  { value: "#111111", title: "Black" },
];
const STAMP_COLORS = [
  { value: "#C62828", title: "Red" },
  { value: "#0B3FA8", title: "Blue" },
  { value: "#1B7F3B", title: "Green" },
  { value: "#111111", title: "Black" },
];
const WEIGHTS = { fine: 0.7, normal: 1, bold: 1.5 } as const;
const STAMPS = ["APPROVED", "PAID", "RECEIVED", "COPY"];

// Sign a page with a finger-drawn signature, or mark it with a text stamp.
// The mark is drawn into the page image and saved as a new document; the
// original is never changed.
export default function Sign() {
  const { colors } = useTheme();
  const [document, setDocument] = useState<LocalDocument>();
  const [pages, setPages] = useState<number | null>();
  const [page, setPage] = useState("1");
  const [kind, setKind] = useState<"signature" | "stamp">("signature");
  const [signature, setSignature] = useState<Signature | null>(null);
  const [ink, setInk] = useState(INKS[0].value);
  const [weight, setWeight] = useState<keyof typeof WEIGHTS>("normal");
  const [stampText, setStampText] = useState("APPROVED");
  const [stampColor, setStampColor] = useState(STAMP_COLORS[0].value);
  const [dated, setDated] = useState(false);
  const [overlay, setOverlay] = useState<"pad" | "place" | null>(null);
  const [result, setResult] = useState<{ id: string; size: number; pages: number; stamped: boolean }>();
  const task = useTask();
  const ads = useAds();
  const { refresh } = useDocuments();

  // The saved signature, if this device has one from an earlier visit.
  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(SIGNATURE_KEY)
      .then((stored) => {
        const value: unknown = stored ? JSON.parse(stored) : null;
        if (active && validSignature(value)) setSignature(value);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // The page count comes from the file itself; signing defaults to the last
  // page, where a signature usually goes.
  useEffect(() => {
    if (!document) return;
    const controller = new AbortController();
    setPages(undefined);
    void pageCountOf(document, controller.signal).then(
      (count) => {
        if (controller.signal.aborted) return;
        setPages(count >= 1 ? count : null);
        setPage(String(Math.max(1, count)));
      },
      () => {
        if (!controller.signal.aborted) setPages(null);
      },
    );
    return () => controller.abort();
  }, [document]);

  const pageNumber = /^\d{1,4}$/.test(page.trim()) ? Number(page.trim()) : NaN;
  const pageValid = !!pages && pageNumber >= 1 && pageNumber <= pages;
  const stamp = `${stampText.trim()}${dated ? ` · ${new Date().toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : ""}`.slice(0, 40);
  const mark: Mark | null =
    kind === "signature"
      ? signature
        ? { kind: "signature", signature, color: ink, weight: WEIGHTS[weight] }
        : null
      : stampText.trim()
        ? { kind: "stamp", text: stamp, color: stampColor, aspect: Math.max(2.2, Math.min(7, stamp.length * 0.32 + 1)) }
        : null;
  const closeOverlay = useCallback(() => setOverlay(null), []);

  function apply(box: Box) {
    if (!document || !mark || !pageValid) return;
    setOverlay(null);
    void task.run(async (signal, progress) => {
      await withRenderedPages([{ document }], signal, progress, async (uris) => {
        progress(mark.kind === "stamp" ? "Adding the stamp…" : "Adding your signature…");
        const marked = await runEngine(
          "sign",
          mark.kind === "stamp"
            ? { uri: uris[pageNumber - 1], box, kind: "stamp", text: mark.text, color: mark.color }
            : {
                uri: uris[pageNumber - 1],
                box,
                kind: "signature",
                strokes: mark.signature.strokes,
                color: mark.color,
                weight: mark.weight,
              },
          { signal },
        );
        try {
          const output = await runEngine(
            "pdf",
            {
              uris: uris.map((uri, index) => (index === pageNumber - 1 ? marked.uri! : uri)),
              watermark: ads.pdfWatermark,
            },
            { signal, progress },
          );
          try {
            const saved = await storePdf(
              output.uri!,
              copyName(document.name, mark.kind === "stamp" ? "stamped" : "signed"),
              uris.length,
            );
            await refresh();
            setResult({ id: saved.id, size: saved.size, pages: uris.length, stamped: mark.kind === "stamp" });
          } finally {
            output.clean();
          }
        } finally {
          marked.clean();
        }
      });
    });
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <WorkspaceScreen title="Sign & stamp" subtitle="Add your signature or a stamp to a page." native>
        <DocumentPicker
          title="Choose document"
          value={document}
          onSelect={(d) => {
            if (task.busy) return;
            setDocument(d);
            setResult(undefined);
          }}
        />
        {document && pages === null && (
          <Label style={{ fontSize: 13, color: colors.danger }}>
            This document could not be read. Choose another one.
          </Label>
        )}
        {!!pages && pages > 1 && (
          <Field label={`Page to mark (1–${pages})`} value={page} onChangeText={setPage} numeric maxLength={4} />
        )}
        <SegmentedControl
          label="Add"
          value={kind}
          options={[
            { value: "signature", title: "Signature" },
            { value: "stamp", title: "Stamp" },
          ]}
          onChange={setKind}
        />
        {kind === "signature" ? (
          <>
            {signature ? (
              <Card style={{ gap: 12, alignItems: "center" }}>
                <View style={{ backgroundColor: "#FFFFFF", borderRadius: 12, padding: 10 }}>
                  <MarkPreview
                    mark={{ kind: "signature", signature, color: ink, weight: WEIGHTS[weight] }}
                    width={signature.aspect >= 2.4 ? 240 : 100 * signature.aspect}
                    height={signature.aspect >= 2.4 ? 240 / signature.aspect : 100}
                  />
                </View>
                <View style={{ flexDirection: "row", gap: 8, width: "100%" }}>
                  <View style={{ flex: 1 }}>
                    <Button title="Draw again" icon="create-outline" secondary onPress={() => setOverlay("pad")} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button
                      title="Remove"
                      icon="trash-outline"
                      destructive
                      onPress={() =>
                        Alert.alert("Remove the saved signature?", "Documents you already signed keep it.", [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Remove",
                            style: "destructive",
                            onPress: () => {
                              setSignature(null);
                              void AsyncStorage.removeItem(SIGNATURE_KEY).catch(() => {});
                            },
                          },
                        ])
                      }
                    />
                  </View>
                </View>
              </Card>
            ) : (
              <Button title="Draw your signature" icon="create-outline" secondary onPress={() => setOverlay("pad")} />
            )}
            <SegmentedControl label="Ink" value={ink} options={INKS} onChange={setInk} />
            <SegmentedControl
              label="Pen"
              value={weight}
              options={[
                { value: "fine", title: "Fine" },
                { value: "normal", title: "Normal" },
                { value: "bold", title: "Bold" },
              ]}
              onChange={setWeight}
            />
          </>
        ) : (
          <>
            <Field label="Stamp text" value={stampText} onChangeText={setStampText} maxLength={24} />
            <SegmentedControl
              label="Quick text"
              value={STAMPS.includes(stampText.trim()) ? stampText.trim() : ""}
              options={STAMPS.map((value) => ({ value, title: value }))}
              onChange={setStampText}
            />
            <Toggle label="Add today's date" value={dated} onChange={setDated} />
            <SegmentedControl label="Colour" value={stampColor} options={STAMP_COLORS} onChange={setStampColor} />
            {mark?.kind === "stamp" && (
              <View style={{ alignItems: "center", backgroundColor: "#FFFFFF", borderRadius: 12, padding: 14 }}>
                <MarkPreview mark={mark} width={Math.min(280, 46 * mark.aspect)} height={Math.min(280, 46 * mark.aspect) / mark.aspect} />
              </View>
            )}
          </>
        )}
        <Label style={{ fontSize: 13 }}>{rasterNotice}</Label>
        <Label style={{ fontSize: 13, color: colors.secondary }}>
          This places a picture of your signature on the page. It is not a
          certificate-based digital signature.
        </Label>
        <TaskStatus task={task} />
        <Button
          title="Place on page"
          icon="move-outline"
          disabled={!document || !mark || !pageValid || task.busy}
          onPress={() => setOverlay("place")}
        />
        {result && (
          <Card style={{ gap: 12 }}>
            <Label style={{ fontWeight: "600" }}>
              {`${result.stamped ? "Stamped" : "Signed"} · ${result.pages} ${result.pages === 1 ? "page" : "pages"} · ${formatBytes(result.size)}`}
            </Label>
            <Label style={{ fontSize: 13 }}>
              Saved as a new document. Choose it here again to add another mark.
            </Label>
            <Button
              title="Open / share result"
              onPress={() => router.push({ pathname: "/document/[id]", params: { id: result.id } })}
            />
          </Card>
        )}
      </WorkspaceScreen>
      {overlay === "pad" && (
        <SignaturePad
          color={ink}
          onClose={closeOverlay}
          onDone={(next) => {
            setSignature(next);
            setOverlay(null);
            void AsyncStorage.setItem(SIGNATURE_KEY, JSON.stringify(next)).catch(() => {});
          }}
        />
      )}
      {overlay === "place" && document && mark && pageValid && (
        <PlacePage
          document={document}
          page={pageNumber}
          mark={mark}
          onClose={closeOverlay}
          onApply={apply}
        />
      )}
    </View>
  );
}

// Its own component so the page preview is requested only once placing starts.
function PlacePage({
  document,
  page,
  mark,
  onClose,
  onApply,
}: {
  document: LocalDocument;
  page: number;
  mark: Mark;
  onClose: () => void;
  onApply: (box: Box) => void;
}) {
  const preview = usePreview(document, "page", page - 1);
  const { colors } = useTheme();
  if (!preview)
    return (
      <View
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          backgroundColor: colors.background,
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          padding: 20,
        }}
      >
        <Label>Opening the page…</Label>
        <Button title="Cancel" secondary onPress={onClose} />
      </View>
    );
  return (
    <Placement
      pageUri={preview}
      title={mark.kind === "stamp" ? "Place the stamp" : "Place your signature"}
      mark={mark}
      applyTitle={mark.kind === "stamp" ? "Stamp this page" : "Sign this page"}
      onClose={onClose}
      onApply={onApply}
    />
  );
}
