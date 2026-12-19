import { useState } from "react";
import { Alert } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { Button, Card, Label, Toggle } from "../src/components/ui";
import {
  DocumentPicker,
  Field,
  TaskStatus,
  useTask,
  WorkspaceScreen,
} from "../src/features/workflows/components";
import type { LocalDocument } from "../src/types/document";
import { withRenderedPages } from "../src/features/pdf/operations";
import { PASSWORD_MAX, passwordProblem } from "../src/features/pdf/options.mjs";
import { runEngine } from "../src/services/engine";
import { shareFile } from "../src/features/documents/actions";
import { describeDirectory, exportFileName } from "../src/services/library.mjs";
import { exportDirectory, saveFileToDevice } from "../src/services/saveToDevice";
import { useAds } from "../src/features/ads/provider";
import { useTheme } from "../src/theme/provider";
import { formatBytes } from "../src/utils/files.mjs";

// A password-protected copy for sending. It is not added to the library:
// Android's PDF renderer, which draws every preview in this app, cannot open
// a protected file, so the copy would sit in the list as a blank card. The
// original stays in the library; the copy is shared or saved to the device.
export default function Protect() {
  const { colors } = useTheme();
  const [document, setDocument] = useState<LocalDocument>();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<{ uri: string; name: string; size: number; pages: number }>();
  const task = useTask();
  const ads = useAds();
  const problem = passwordProblem(password, visible ? undefined : again);

  function protect() {
    if (!document || problem) return;
    void task.run(async (signal, progress) => {
      await withRenderedPages([{ document }], signal, progress, async (uris) => {
        const output = await runEngine(
          "pdf",
          { uris, password, watermark: ads.pdfWatermark },
          { signal, progress },
        );
        try {
          // One protected copy is kept at a time, under the document's own
          // name so the share sheet and the saved file read properly.
          const folder = new Directory(Paths.cache, "Protected");
          try {
            if (folder.exists) folder.delete();
          } catch {}
          folder.create({ idempotent: true, intermediates: true });
          const name = `${exportFileName(document.name, "pdf").slice(0, 80)} (protected)`;
          const copy = new File(folder, `${name}.pdf`);
          await new File(output.uri!).copy(copy);
          setResult({ uri: copy.uri, name, size: copy.size, pages: uris.length });
          setPassword("");
          setAgain("");
        } finally {
          output.clean();
        }
      });
    });
  }

  async function act(work: () => Promise<void>, failure: string) {
    try {
      await work();
    } catch (error) {
      Alert.alert(failure, error instanceof Error ? error.message : "Try again.");
    }
  }

  return (
    <WorkspaceScreen title="Protect PDF" subtitle="A copy that opens only with your password." native>
      <DocumentPicker
        title="Choose document"
        value={document}
        onSelect={(d) => {
          if (task.busy) return;
          setDocument(d);
          setResult(undefined);
        }}
      />
      <Field label="Password" value={password} onChangeText={setPassword} secure={!visible} maxLength={PASSWORD_MAX} />
      {!visible && (
        <Field label="Password again" value={again} onChangeText={setAgain} secure maxLength={PASSWORD_MAX} />
      )}
      <Toggle label="Show password" value={visible} onChange={setVisible} />
      {!!password && !!problem && <Label style={{ fontSize: 13, color: colors.danger }}>{problem}</Label>}
      <Label style={{ fontSize: 13 }}>
        Anyone opening the copy must type this password. It cannot be
        recovered: if it is forgotten, the copy cannot be opened. Your original
        stays in ScanDoc, unprotected.
      </Label>
      <Label style={{ fontSize: 13, color: colors.secondary }}>
        The copy is an image-only PDF encrypted with AES-128. It is not added to
        your library, because ScanDoc cannot preview protected files; share it
        or save it to your device.
      </Label>
      <TaskStatus task={task} />
      <Button
        title="Create protected copy"
        icon="lock-closed-outline"
        disabled={!document || task.busy || !!problem}
        onPress={protect}
      />
      {result && (
        <Card style={{ gap: 12 }}>
          <Label style={{ fontWeight: "600" }}>
            {`Protected · ${result.pages} ${result.pages === 1 ? "page" : "pages"} · ${formatBytes(result.size)}`}
          </Label>
          <Label style={{ fontSize: 13, color: colors.secondary }}>{`${result.name}.pdf`}</Label>
          <Button
            title="Share"
            icon="share-social-outline"
            onPress={() => void act(() => shareFile(result.uri, "application/pdf", result.name), "Could not share")}
          />
          <Button
            title="Save to device"
            icon="download-outline"
            secondary
            onPress={() =>
              void act(async () => {
                const outcome = await saveFileToDevice(result.uri, result.name, "application/pdf");
                if (outcome.status !== "saved") return;
                const directory = await exportDirectory();
                Alert.alert(
                  "Copy saved",
                  `“${outcome.name}” is in ${(directory && describeDirectory(directory)) || "your chosen folder"}.`,
                );
              }, "Could not save")
            }
          />
        </Card>
      )}
    </WorkspaceScreen>
  );
}
