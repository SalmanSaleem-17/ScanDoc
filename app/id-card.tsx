import { useState } from "react";
import { router } from "expo-router";
import { Button, Card, Label, SegmentedControl } from "../src/components/ui";
import {
  DocumentPicker,
  TaskStatus,
  useTask,
  WorkspaceScreen,
} from "../src/features/workflows/components";
import type { LocalDocument } from "../src/types/document";
import { pageCountOf, withRenderedPages, type Selection } from "../src/features/pdf/operations";
import { runEngine } from "../src/services/engine";
import { createDraft, storePdf } from "../src/services/workspace";
import { useDocuments } from "../src/features/documents/provider";
import { useAds } from "../src/features/ads/provider";
import { useTheme } from "../src/theme/provider";
import { formatBytes, timestampName } from "../src/utils/files.mjs";

// Front and back of an ID card, licence or bank card on one A4 page, laid out
// like a photocopy. The sides come from scans already in the library: either
// one scan with both sides as its first two pages, or two separate scans.
export default function IdCard() {
  const { colors } = useTheme();
  const [front, setFront] = useState<LocalDocument>();
  const [back, setBack] = useState<LocalDocument>();
  const [scale, setScale] = useState<"card" | "large">("card");
  const [result, setResult] = useState<{ id: string; size: number; sides: number }>();
  const task = useTask();
  const ads = useAds();
  const { refresh } = useDocuments();

  function create() {
    if (!front) return;
    void task.run(async (signal, progress) => {
      let selections: Selection[];
      if (back) selections = [{ document: front, pages: [1] }, { document: back, pages: [1] }];
      else {
        // One scan holding both sides: its first two pages are front and back.
        const count = await pageCountOf(front, signal);
        selections = [{ document: front, pages: count >= 2 ? [1, 2] : [1] }];
      }
      await withRenderedPages(selections, signal, progress, async (uris) => {
        progress("Laying out the card…");
        const sheet = await runEngine("idCard", { uris, scale }, { signal });
        try {
          const output = await runEngine(
            "pdf",
            { uris: [sheet.uri!], watermark: ads.pdfWatermark },
            { signal, progress },
          );
          try {
            const saved = await storePdf(output.uri!, timestampName("ID_Card", "pdf"), 1);
            await refresh();
            setResult({ id: saved.id, size: saved.size, sides: uris.length });
          } finally {
            output.clean();
          }
        } finally {
          sheet.clean();
        }
      });
    });
  }

  return (
    <WorkspaceScreen title="ID card" subtitle="Front and back on one A4 page." native>
      <Card style={{ gap: 12 }}>
        <Label style={{ fontSize: 13 }}>
          Scan the front and the back of the card first, as two pages of one
          scan or as two scans, and crop each side to the card. Then choose
          them here.
        </Label>
        <Button
          title="Scan the card now"
          icon="scan-outline"
          secondary
          disabled={task.busy}
          onPress={() =>
            task.run(async () => {
              const draft = await createDraft("document");
              router.push({ pathname: "/scanner", params: { draftId: draft.id } });
            })
          }
        />
      </Card>
      <DocumentPicker
        title="Front side"
        value={front}
        onSelect={(d) => {
          if (task.busy) return;
          setFront(d);
          setResult(undefined);
        }}
      />
      <DocumentPicker
        title="Back side (optional)"
        value={back}
        onSelect={(d) => {
          if (task.busy) return;
          setBack(d);
          setResult(undefined);
        }}
      />
      {back ? (
        <Button title="Clear back side" secondary disabled={task.busy} onPress={() => setBack(undefined)} />
      ) : (
        <Label style={{ fontSize: 13, color: colors.secondary }}>
          Without a back side, the second page of the front scan is used when it has one.
        </Label>
      )}
      <SegmentedControl
        label="Size on the page"
        value={scale}
        options={[
          { value: "card", title: "Real card size" },
          { value: "large", title: "Large" },
        ]}
        onChange={setScale}
      />
      <Label style={{ fontSize: 13, color: colors.secondary }}>
        {scale === "card"
          ? "The card prints 85.6 mm wide, like a photocopy, when the page is printed at 100%."
          : "The card fills most of the page width, which keeps small print readable."}
      </Label>
      <TaskStatus task={task} />
      <Button title="Create ID page" icon="card-outline" disabled={!front || task.busy} onPress={create} />
      {result && (
        <Card style={{ gap: 12 }}>
          <Label style={{ fontWeight: "600" }}>
            {`${result.sides === 2 ? "Front and back" : "One side"} on one page · ${formatBytes(result.size)}`}
          </Label>
          <Label style={{ fontSize: 13 }}>Saved as a new PDF. Your scans are unchanged.</Label>
          <Button
            title="Open / share result"
            onPress={() => router.push({ pathname: "/document/[id]", params: { id: result.id } })}
          />
        </Card>
      )}
    </WorkspaceScreen>
  );
}
