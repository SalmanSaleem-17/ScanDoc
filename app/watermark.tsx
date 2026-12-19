import { useState } from "react";
import { router } from "expo-router";
import { Button, Card, Label, SegmentedControl } from "../src/components/ui";
import {
  DocumentPicker,
  Field,
  TaskStatus,
  useTask,
  WorkspaceScreen,
} from "../src/features/workflows/components";
import type { LocalDocument } from "../src/types/document";
import { rasterNotice, withRenderedPages } from "../src/features/pdf/operations";
import { copyName } from "../src/features/pdf/options.mjs";
import { runEngine } from "../src/services/engine";
import { storePdf } from "../src/services/workspace";
import { useDocuments } from "../src/features/documents/provider";
import { useAds } from "../src/features/ads/provider";
import { formatBytes } from "../src/utils/files.mjs";

const SUGGESTIONS = ["CONFIDENTIAL", "COPY", "DRAFT", "DO NOT COPY"];
const STRENGTHS = { light: 0.12, medium: 0.2, strong: 0.32 } as const;

// The person's own text across every page, drawn into the page image so it
// cannot be removed by deleting a PDF object.
export default function Watermark() {
  const [document, setDocument] = useState<LocalDocument>();
  const [text, setText] = useState("CONFIDENTIAL");
  const [style, setStyle] = useState<"diagonal" | "tiled">("diagonal");
  const [strength, setStrength] = useState<keyof typeof STRENGTHS>("medium");
  const [result, setResult] = useState<{ id: string; size: number; pages: number }>();
  const task = useTask();
  const ads = useAds();
  const { refresh } = useDocuments();
  const mark = text.trim();

  return (
    <WorkspaceScreen title="Watermark" subtitle="Your text across every page." native>
      <DocumentPicker
        title="Choose document"
        value={document}
        onSelect={(d) => {
          if (task.busy) return;
          setDocument(d);
          setResult(undefined);
        }}
      />
      <Field label="Watermark text" value={text} onChangeText={setText} maxLength={40} />
      <SegmentedControl
        label="Quick text"
        value={SUGGESTIONS.includes(mark) ? mark : ""}
        options={SUGGESTIONS.map((value) => ({ value, title: value }))}
        onChange={setText}
      />
      <SegmentedControl
        label="Layout"
        value={style}
        options={[
          { value: "diagonal", title: "One large line" },
          { value: "tiled", title: "Repeated" },
        ]}
        onChange={setStyle}
      />
      <SegmentedControl
        label="Strength"
        value={strength}
        options={[
          { value: "light", title: "Light" },
          { value: "medium", title: "Medium" },
          { value: "strong", title: "Strong" },
        ]}
        onChange={setStrength}
      />
      <Label style={{ fontSize: 13 }}>{rasterNotice}</Label>
      <TaskStatus task={task} />
      <Button
        title="Create watermarked PDF"
        icon="water-outline"
        disabled={!document || task.busy || !mark}
        onPress={() =>
          task.run(async (signal, progress) => {
            await withRenderedPages([{ document: document! }], signal, progress, async (uris) => {
              const output = await runEngine(
                "pdf",
                {
                  uris,
                  mark,
                  markStyle: style,
                  markOpacity: STRENGTHS[strength],
                  watermark: ads.pdfWatermark,
                },
                { signal, progress },
              );
              try {
                const saved = await storePdf(output.uri!, copyName(document!.name, "watermarked"), uris.length);
                await refresh();
                setResult({ id: saved.id, size: saved.size, pages: uris.length });
              } finally {
                output.clean();
              }
            });
          })
        }
      />
      {result && (
        <Card style={{ gap: 12 }}>
          <Label style={{ fontWeight: "600" }}>
            {`Watermarked ${result.pages} ${result.pages === 1 ? "page" : "pages"} · ${formatBytes(result.size)}`}
          </Label>
          <Label style={{ fontSize: 13 }}>
            Saved as a new document. Check that the text underneath is still
            easy to read; choose Light if it is not.
          </Label>
          <Button
            title="Open / share result"
            onPress={() => router.push({ pathname: "/document/[id]", params: { id: result.id } })}
          />
        </Card>
      )}
    </WorkspaceScreen>
  );
}
