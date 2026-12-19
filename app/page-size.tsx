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
import { rasterNotice, withRenderedPages } from "../src/features/pdf/operations";
import {
  MARGINS,
  PAGE_SIZES,
  copyName,
  marginPoints,
  type MarginId,
  type PageSizeId,
} from "../src/features/pdf/options.mjs";
import { runEngine } from "../src/services/engine";
import { storePdf } from "../src/services/workspace";
import { useDocuments } from "../src/features/documents/provider";
import { useAds } from "../src/features/ads/provider";
import { useTheme } from "../src/theme/provider";
import { formatBytes } from "../src/utils/files.mjs";

// Puts every page on one paper size with one margin: what a printer, a
// portal or an office expects, whatever shape the scans were.
export default function PageSize() {
  const { colors } = useTheme();
  const [document, setDocument] = useState<LocalDocument>();
  const [size, setSize] = useState<PageSizeId>("a4");
  const [margin, setMargin] = useState<MarginId>("narrow");
  const [result, setResult] = useState<{ id: string; size: number; pages: number }>();
  const task = useTask();
  const ads = useAds();
  const { refresh } = useDocuments();
  const chosen = PAGE_SIZES.find((item) => item.id === size);

  return (
    <WorkspaceScreen title="Page size" subtitle="One paper size and margin for every page." native>
      <DocumentPicker
        title="Choose document"
        value={document}
        onSelect={(d) => {
          if (task.busy) return;
          setDocument(d);
          setResult(undefined);
        }}
      />
      <SegmentedControl
        label="Paper"
        value={size}
        options={PAGE_SIZES.map((item) => ({ value: item.id, title: item.title }))}
        onChange={setSize}
      />
      {chosen && (
        <Label style={{ fontSize: 13, color: colors.secondary }}>
          {size === "fit"
            ? "Each page takes the shape of its scan, with only the margin around it."
            : `${chosen.detail}. A wide page is turned sideways; a page of another shape is centred, never stretched.`}
        </Label>
      )}
      <SegmentedControl
        label="Margin"
        value={margin}
        options={MARGINS.map((item) => ({ value: item.id, title: item.title }))}
        onChange={setMargin}
      />
      <Label style={{ fontSize: 13 }}>{rasterNotice}</Label>
      <TaskStatus task={task} />
      <Button
        title="Create resized PDF"
        icon="document-outline"
        disabled={!document || task.busy}
        onPress={() =>
          task.run(async (signal, progress) => {
            await withRenderedPages([{ document: document! }], signal, progress, async (uris) => {
              const output = await runEngine(
                "pdf",
                { uris, pageSize: size, margin: marginPoints(margin), watermark: ads.pdfWatermark },
                { signal, progress },
              );
              try {
                const saved = await storePdf(
                  output.uri!,
                  copyName(document!.name, chosen?.id === "fit" ? "fitted" : (chosen?.title ?? "resized")),
                  uris.length,
                );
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
            {`${result.pages} ${result.pages === 1 ? "page" : "pages"} · ${formatBytes(result.size)}`}
          </Label>
          <Label style={{ fontSize: 13 }}>Saved as a new document. The original is unchanged.</Label>
          <Button
            title="Open / share result"
            onPress={() => router.push({ pathname: "/document/[id]", params: { id: result.id } })}
          />
        </Card>
      )}
    </WorkspaceScreen>
  );
}
