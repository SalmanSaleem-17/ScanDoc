import { useEffect, useRef, useState, type ComponentRef, type Ref } from "react";
import {
  AccessibilityInfo,
  Alert,
  BackHandler,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { StatusBar } from "expo-status-bar";
import { useLocalSearchParams, router } from "expo-router";
import {
  Button,
  Card,
  EmptyState,
  Header,
  Icon,
  IconAction,
  IconButton,
  type IconName,
  Label,
  Loading,
  OptionSheet,
  Screen,
} from "../../src/components/ui";
import { useDocuments } from "../../src/features/documents/provider";
import {
  deleteDocumentForever,
  renameDocument,
  trashDocument,
} from "../../src/services/storage";
import { shareDocument } from "../../src/features/documents/actions";
import { usePreview } from "../../src/features/documents/thumbnails";
import { FOLDER_HINT, exportDirectory, saveDestination, saveDocument } from "../../src/services/saveToDevice";
import { hasEngine } from "../../src/services/engine";
import { useTheme } from "../../src/theme/provider";
import { formatBytes } from "../../src/utils/files.mjs";
import { daysUntilPurge, describeDirectory } from "../../src/services/library.mjs";
import type { LocalDocument } from "../../src/types/document";
import { FolderPicker } from "../../src/features/documents/FolderPicker";
import { PinGate } from "../../src/features/documents/PinGate";
import { assignFolder } from "../../src/services/folders";

// A document is shown the way people think of a scan: one file name, and its
// pages laid out in a numbered grid underneath. Tapping a page opens it full
// screen; the bar at the bottom holds the handful of things done to a file.
export default function Document() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { documents, allDocuments, isLocked, unlocked } = useDocuments();
  const document = documents.find((d) => d.id === id);
  const hidden = !document ? allDocuments.find((d) => d.id === id) : undefined;
  const [asking, setAsking] = useState(true);
  if (!document && hidden && isLocked(hidden) && !unlocked)
    return (
      <Screen>
        <EmptyState
          title="This document is in a locked folder"
          description="Enter your PIN to open it."
          action={<Button title="Unlock" icon="lock-open-outline" onPress={() => setAsking(true)} />}
        />
        <PinGate visible={asking} mode="unlock" onDone={() => setAsking(false)} onClose={() => router.back()} />
      </Screen>
    );
  if (!document)
    return (
      <Screen>
        <EmptyState
          title="Document unavailable"
          description="It may have been deleted from another screen."
          action={<Button title="Go back" onPress={() => router.back()} />}
        />
      </Screen>
    );
  return <DocumentView document={document} />;
}

function DocumentView({ document }: { document: LocalDocument }) {
  const { refresh } = useDocuments();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  // Screen content is padded 20 on each side and capped at 860 wide.
  const contentWidth = Math.min(width, 860) - 40;
  const cellWidth = (contentWidth - 12) / 2;
  const pages =
    document.kind === "pdf" && hasEngine
      ? Math.max(1, document.pageCount ?? 1)
      : 1;
  const [viewing, setViewing] = useState<number | null>(null);
  const gridButtons = useRef(new Map<number, ComponentRef<typeof Pressable>>());
  const { folderOf } = useDocuments();
  const folder = folderOf[document.id] ?? null;
  const [pickingFolder, setPickingFolder] = useState(false);
  const [sheet, setSheet] = useState<"source" | "actions" | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      await refresh();
    } catch {
      Alert.alert(
        "Could not complete this action",
        "Check the file and available storage, then try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const details = [
    document.kind.toUpperCase(),
    document.pageCount ? `${document.pageCount} ${document.pageCount === 1 ? "page" : "pages"}` : undefined,
    formatBytes(document.size),
    new Date(document.updatedAt).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }),
  ].filter(Boolean).join(" · ");
  const destination = saveDestination(document);

  function moveToTrash() {
    Alert.alert("Move to Trash?", "You can restore it from the Trash filter in Documents.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Move to Trash",
        style: "destructive",
        onPress: () => perform(async () => {
          await trashDocument(document.id);
          router.back();
        }),
      },
    ]);
  }

  async function exportCopy() {
    if (destination === "folder" && !(await exportDirectory())) {
      const proceed = await new Promise<boolean>((resolve) =>
        Alert.alert("Choose a folder", FOLDER_HINT, [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Choose folder", onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) }),
      );
      if (!proceed) return;
    }
    await perform(async () => {
      const outcome = await saveDocument(document);
      if (outcome.status !== "saved") return;
      const directory = destination === "folder" ? await exportDirectory() : null;
      const location = destination === "gallery" ? "your photo gallery" : directory && describeDirectory(directory) || "your chosen folder";
      Alert.alert("Copy saved", `“${outcome.name}” is in ${location}.`);
    });
  }

  const days = document.trashedAt ? daysUntilPurge(document.trashedAt) : 0;
  const header = (
    <View>
      <Header
        title={document.name}
        subtitle={details}
        action={
          <View style={{ flexDirection: "row", gap: 4 }}>
            {!document.trashedAt && <IconButton name="ellipsis-vertical" label="More document actions" disabled={busy} onPress={() => setSheet("actions")} />}
            <IconButton name="close-outline" label="Close document" onPress={() => router.back()} />
          </View>
        }
      />
      {!document.trashedAt && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={folder ? `Folder ${folder}, change` : "Add to a folder"}
          onPress={() => setPickingFolder(true)}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            alignSelf: "flex-start",
            paddingHorizontal: 12,
            minHeight: 48,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: folder ? colors.blue : colors.border,
            backgroundColor: folder ? colors.tint : colors.surface,
            marginBottom: 16,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Icon name={folder ? "folder" : "folder-outline"} size={16} color={folder ? colors.blue : colors.secondary} />
          <Label style={{ flexShrink: 1, fontSize: 13, color: folder ? colors.blueText : colors.secondary }}>
            {folder ? folder.split("/").join(" › ") : "Add to folder"}
          </Label>
          <Icon name="chevron-down" size={14} color={colors.secondary} />
        </Pressable>
      )}
      {editing && (
        <Card style={{ gap: 12, marginBottom: 16 }}>
          <TextInput
            accessibilityLabel="Document name"
            value={name}
            onChangeText={setName}
            autoFocus
            maxLength={100}
            style={{
              color: colors.text,
              borderBottomWidth: 1,
              borderColor: colors.border,
              minHeight: 48,
              fontSize: 16,
            }}
          />
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button
                title="Cancel"
                secondary
                onPress={() => setEditing(false)}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                title="Save"
                disabled={busy || !name.trim()}
                onPress={() =>
                  perform(async () => {
                    await renameDocument(document.id, name);
                    setEditing(false);
                  })
                }
              />
            </View>
          </View>
        </Card>
      )}
      {document.trashedAt ? (
        <Card style={{ gap: 12, marginBottom: 16 }}>
          <Label style={{ color: colors.secondary, fontSize: 13 }}>
            {`In Trash · removed automatically in ${days} ${days === 1 ? "day" : "days"}.`}
          </Label>
          <Button
            title="Restore document"
            icon="refresh-outline"
            disabled={busy}
            onPress={() => perform(() => trashDocument(document.id, true))}
          />
          <Button
            title="Delete forever"
            icon="trash-outline"
            destructive
            disabled={busy}
            onPress={() =>
              Alert.alert(
                "Delete forever?",
                "This removes the file and its recognized text from this device. It cannot be undone.",
                [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Delete forever",
                    style: "destructive",
                    onPress: () =>
                      perform(async () => {
                        await deleteDocumentForever(document.id);
                        router.back();
                      }),
                  },
                ],
              )
            }
          />
        </Card>
      ) : null}
    </View>
  );
  // The viewer sits beside the padded screen, not inside it, so it covers the
  // whole display including the status bar area.
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
    <Screen scroll={false} hideFromAccessibility={viewing !== null}>
      <FlatList
        data={Array.from({ length: pages }, (_, index) => index)}
        keyExtractor={(index) => String(index)}
        numColumns={2}
        columnWrapperStyle={{ gap: 12 }}
        ListHeaderComponent={header}
        initialNumToRender={6}
        windowSize={5}
        renderItem={({ item }) => (
          <Pressable
            ref={(node) => {
              if (node) gridButtons.current.set(item, node);
              else gridButtons.current.delete(item);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Open page ${item + 1}`}
            onPress={() => setViewing(item)}
            style={{ width: cellWidth, marginBottom: 16, alignItems: "center", gap: 6 }}
          >
            <PageImage
              document={document}
              index={item}
              size="grid"
              width={cellWidth}
              height={Math.round(cellWidth * 1.32)}
            />
            <Label style={{ fontSize: 13, color: colors.secondary }}>
              {String(item + 1).padStart(2, "0")}
            </Label>
          </Pressable>
        )}
      />
      {!document.trashedAt && (
        <View style={{ gap: 8, paddingTop: 8 }}>
          {document.kind === "pdf" && hasEngine && (
            <Button
              icon="add-outline"
              title="Add pages"
              disabled={busy}
              onPress={() => setSheet("source")}
            />
          )}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <IconAction name="share-outline" title="Share" disabled={busy} onPress={() => void perform(() => shareDocument(document))} />
            <IconAction name={destination === "gallery" ? "images-outline" : "download-outline"} title={destination === "gallery" ? "Save to gallery" : "Save to device"} disabled={busy} onPress={() => void exportCopy()} />
          </View>
        </View>
      )}
    </Screen>
      <OptionSheet
        visible={sheet !== null}
        title={sheet === "source" ? "Add pages" : "Document actions"}
        onClose={() => setSheet(null)}
        options={sheet === "source" ? [
          { key: "scan", title: "Scan with camera", icon: "camera-outline", onPress: () => router.push({ pathname: "/scanner", params: { appendTo: document.id } }) },
          { key: "photos", title: "Import photos", icon: "images-outline", onPress: () => router.push({ pathname: "/workspace", params: { action: "photos", appendTo: document.id } }) },
        ] : [
          { key: "rename", title: "Rename", icon: "pencil-outline", onPress: () => { setName(document.name); setEditing(true); } },
          { key: "folder", title: "Move to folder", icon: "folder-outline", onPress: () => setPickingFolder(true) },
          { key: "trash", title: "Move to Trash", icon: "trash-outline", destructive: true, onPress: moveToTrash },
        ]}
      />
      <FolderPicker
        visible={pickingFolder}
        current={folder}
        onSelect={(target) => {
          setPickingFolder(false);
          void perform(() => assignFolder(document.id, target));
        }}
        onClose={() => setPickingFolder(false)}
      />
      {viewing !== null && (
        <PageViewer
          document={document}
          pages={pages}
          initial={viewing}
          onClose={() => {
            const previous = viewing;
            setViewing(null);
            requestAnimationFrame(() => {
              const button = gridButtons.current.get(previous);
              if (button) AccessibilityInfo.sendAccessibilityEvent(button, "focus");
            });
          }}
        />
      )}
    </View>
  );
}

// One rendered page (or the image itself), drawn only when it scrolls into
// view; the render is cached per page and size by usePreview.
function PageImage({
  document,
  index,
  size,
  width,
  height,
  dark = false,
}: {
  document: LocalDocument;
  index: number;
  size: "grid" | "page";
  width: number;
  height: number;
  dark?: boolean;
}) {
  const { colors } = useTheme();
  const uri = usePreview(document, size, index);
  const frame = {
    width,
    height,
    borderRadius: dark ? 0 : 10,
    backgroundColor: dark ? "#000000" : colors.border,
  };
  if (uri)
    return (
      <Image
        source={{ uri }}
        resizeMode="contain"
        accessibilityLabel={
          document.kind === "pdf" ? `Page ${index + 1}` : "Document image"
        }
        style={frame}
      />
    );
  return (
    <View
      style={{
        ...frame,
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
      }}
    >
      {document.kind === "pdf" && hasEngine ? (
        <Loading text={size === "grid" ? "" : `Rendering page ${index + 1}…`} />
      ) : (
        <>
          <Icon name="document-text-outline" size={44} />
          {size === "page" && (
            <Label style={{ color: colors.secondary, fontSize: 13 }}>
              Share to open in a PDF reader.
            </Label>
          )}
        </>
      )}
    </View>
  );
}

// Full-screen page viewer drawn inside the app's own window (no Modal, so the
// status bar keeps behaving), swiping between pages, closed by the back
// gesture or the close button.
function PageViewer({
  document,
  pages,
  initial,
  onClose,
}: {
  document: LocalDocument;
  pages: number;
  initial: number;
  onClose: () => void;
}) {
  const window = useWindowDimensions();
  // Pages are sized to the overlay itself, measured once it is laid out.
  const [size, setSize] = useState({ width: window.width, height: window.height });
  const { width, height } = size;
  const [page, setPage] = useState(initial);
  const [zoomed, setZoomed] = useState(false);
  const list = useRef<FlatList<number>>(null);
  const closeButton = useRef<ComponentRef<typeof Pressable>>(null);
  const canZoom = document.kind === "image" || hasEngine;
  function goToPage(next: number) {
    setZoomed(false);
    list.current?.scrollToIndex({ index: next, animated: false });
    setPage(next);
  }
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (closeButton.current) AccessibilityInfo.sendAccessibilityEvent(closeButton.current, "focus");
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (zoomed) setZoomed(false);
        else onClose();
        return true;
      },
    );
    return () => subscription.remove();
  }, [onClose, zoomed]);
  return (
    <View
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, { backgroundColor: "#000000" }]}
      onLayout={(event) => {
        const { width: w, height: h } = event.nativeEvent.layout;
        if (w && h && (w !== size.width || h !== size.height))
          setSize({ width: w, height: h });
      }}
    >
      <StatusBar style="light" />
      <FlatList
        key={width}
        ref={list}
        horizontal
        pagingEnabled
        scrollEnabled={!zoomed}
        importantForAccessibility={zoomed ? "no-hide-descendants" : "auto"}
        accessibilityElementsHidden={zoomed}
        showsHorizontalScrollIndicator={false}
        data={Array.from({ length: pages }, (_, index) => index)}
        keyExtractor={(index) => String(index)}
        initialScrollIndex={page}
        getItemLayout={(_, index) => ({
          length: width,
          offset: width * index,
          index,
        })}
        onMomentumScrollEnd={(event) =>
          setPage(Math.round(event.nativeEvent.contentOffset.x / width))
        }
        initialNumToRender={1}
        windowSize={3}
        renderItem={({ item }) => (
          <PageImage
            document={document}
            index={item}
            size="page"
            width={width}
            height={height}
            dark
          />
        )}
      />
      {zoomed && <ZoomedPage key={`${page}:${width}:${height}`} document={document} page={page} width={width} height={height} />}
      <SafeAreaView
        pointerEvents="box-none"
        style={[StyleSheet.absoluteFill, { justifyContent: "space-between" }]}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 8,
            backgroundColor: "#00000088",
          }}
        >
          <ViewerButton name="close" label="Close page view" buttonRef={closeButton} onPress={onClose} />
          <Label style={{ flex: 1, textAlign: "center", color: "white", fontWeight: "600" }} numberOfLines={1}>
            {document.name}
          </Label>
          {canZoom ? (
            <ViewerButton name={zoomed ? "contract-outline" : "expand-outline"} label={zoomed ? "Fit page" : "Zoom to 200 percent"} onPress={() => setZoomed((value) => !value)} />
          ) : <View style={{ width: 52 }} />}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", backgroundColor: "#000000AA", paddingHorizontal: 8 }}>
          {pages > 1 && <ViewerButton name="chevron-back" label="Previous page" disabled={page <= 0} onPress={() => goToPage(page - 1)} />}
          <Label accessibilityLiveRegion="polite" style={{ flex: 1, paddingVertical: 12, color: "white", textAlign: "center" }}>
            {pages > 1 ? `${page + 1} / ${pages}` : zoomed ? "200%" : "Fit page"}
          </Label>
          {pages > 1 && <ViewerButton name="chevron-forward" label="Next page" disabled={page >= pages - 1} onPress={() => goToPage(page + 1)} />}
        </View>
      </SafeAreaView>
    </View>
  );
}

function ViewerButton({ name, label, disabled, onPress, buttonRef }: { name: IconName; label: string; disabled?: boolean; onPress: () => void; buttonRef?: Ref<ComponentRef<typeof Pressable>> }) {
  return (
    <Pressable
      ref={buttonRef}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ width: 52, minHeight: 52, alignItems: "center", justifyContent: "center", opacity: disabled ? 0.4 : pressed ? 0.7 : 1 })}
    >
      <Icon name={name} color="white" />
    </Pressable>
  );
}

function ZoomedPage({ document, page, width, height }: { document: LocalDocument; page: number; width: number; height: number }) {
  const position = useSharedValue({ x: 0, y: 0 });
  const start = useSharedValue({ x: 0, y: 0 });
  const pan = Gesture.Pan()
    .onStart(() => { start.value = position.value; })
    .onUpdate((event) => {
      position.value = {
        x: Math.max(-width / 2, Math.min(width / 2, start.value.x + event.translationX)),
        y: Math.max(-height / 2, Math.min(height / 2, start.value.y + event.translationY)),
      };
    });
  const transform = useAnimatedStyle(() => ({
    transform: [{ translateX: position.value.x }, { translateY: position.value.y }, { scale: 2 }],
  }));
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: "black" }]}>
        <Animated.View style={transform}>
          <PageImage document={document} index={page} width={width} height={height} size="page" dark />
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}
