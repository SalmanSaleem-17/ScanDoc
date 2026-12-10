import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Alert,
  BackHandler,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "expo-haptics";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  Button,
  Card,
  EmptyState,
  Header,
  Icon,
  IconAction,
  IconButton,
  Label,
  Loading,
  OptionSheet,
  Screen,
  SearchBar,
  type SheetOption,
} from "../../src/components/ui";
import { useTheme } from "../../src/theme/provider";
import { useDocuments } from "../../src/features/documents/provider";
import { DocumentRow } from "../../src/features/documents/DocumentCard";
import { shareDocument } from "../../src/features/documents/actions";
import type { LocalDocument } from "../../src/types/document";
import { useImport } from "../../src/features/documents/useImport";
import { searchText } from "../../src/services/workspace";
import { assignFolder, folderChildren, type FolderChild } from "../../src/services/folders";
import { isLockedPath, isWithin } from "../../src/services/folderPaths.mjs";
import { FolderPicker } from "../../src/features/documents/FolderPicker";
import {
  deleteDocumentForever,
  emptyTrash,
  forEachDocument,
  trashDocument,
} from "../../src/services/storage";
import { TRASH_RETENTION_DAYS } from "../../src/services/library.mjs";
import { FOLDER_HINT, exportDirectory, saveDestination, saveDocument } from "../../src/services/saveToDevice";
import { NativeAdCard } from "../../src/features/ads/NativeAdCard";

type Sort = "Recent" | "Name" | "Largest";
const SORTS: Sort[] = ["Recent", "Name", "Largest"];
const SORT_DETAIL: Record<Sort, string> = {
  Recent: "Last changed first",
  Name: "A to Z",
  Largest: "Biggest files first",
};
const SORT_KEY = "documents.sort";
const TIP_KEY = "tips.multiselect";
const FILTERS = ["All", "PDF", "Scans", "Images", "Trash"] as const;
const NO_MATCHES: Record<string, string> = {};

export default function Documents() {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 370 || fontScale >= 1.3;
  const { focusSearch } = useLocalSearchParams<{ focusSearch?: string }>();
  const searchInput = useRef<ComponentRef<typeof TextInput>>(null);
  const lastSearchRequest = useRef<string | undefined>(undefined);
  const { documents, allDocuments, folderOf, lockedPaths, unlocked, hiddenCount, loading, error, refresh } = useDocuments();
  const { importDocuments, progress } = useImport();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");
  const [sort, setSort] = useState<Sort>("Recent");
  const [indexed, setIndexed] = useState<{ query: string; matches: Record<string, string> }>();
  const folderMap = folderOf;
  // Top-level folders as chips; choosing one narrows the list to everything
  // inside it (sub-folders included). The full tree lives on /folders.
  const [folderList, setFolderList] = useState<FolderChild[]>([]);
  const [folder, setFolder] = useState<string | null>(null);
  // The documents being filed: the selection, or one row's "Move to folder".
  const [moving, setMoving] = useState<string[] | null>(null);
  const [menu, setMenu] = useState<"folder" | "sort" | null>(null);
  const [actionsFor, setActionsFor] = useState<LocalDocument | null>(null);
  const [indexRevision, setIndexRevision] = useState(0);
  const [indexError, setIndexError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  // Long-pressing a document starts a selection; the order of selection is
  // kept because it becomes the page order when the files are merged.
  const [selected, setSelected] = useState<string[]>([]);
  const [working, setWorking] = useState("");
  // Long-press is not discoverable on its own; one line says so until it has
  // been used once.
  const [tipSeen, setTipSeen] = useState(true);
  useEffect(() => {
    AsyncStorage.getItem(TIP_KEY)
      .then((value) => setTipSeen(value === "1"))
      .catch(() => {});
  }, []);
  const selecting = selected.length > 0;
  const inTrash = filter === "Trash";
  const search = query.trim().toLowerCase();
  const matches = indexed?.query === search ? indexed.matches : NO_MATCHES;
  const hasFilters = !!search || (!inTrash && (!!folder || filter !== "All"));

  useFocusEffect(
    useCallback(() => {
      if (!focusSearch || lastSearchRequest.current === focusSearch) return;
      if (selecting) {
        setSelected([]);
        return;
      }
      setFilter("All");
      setFolder(null);
      const frame = requestAnimationFrame(() => {
        if (searchInput.current) {
          searchInput.current.focus();
          lastSearchRequest.current = focusSearch;
        }
      });
      return () => cancelAnimationFrame(frame);
    }, [focusSearch, selecting]),
  );

  useEffect(() => {
    AsyncStorage.getItem(SORT_KEY)
      .then((value) => {
        if (SORTS.includes(value as Sort)) setSort(value as Sort);
      })
      .catch(() => {});
  }, []);
  function chooseSort(next: Sort) {
    setSort(next);
    void AsyncStorage.setItem(SORT_KEY, next).catch(() => {});
  }

  useEffect(() => {
    if (!selecting) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        setSelected([]);
        return true;
      },
    );
    return () => subscription.remove();
  }, [selecting]);

  async function onRefresh() {
    setRefreshing(true);
    try {
      await refresh();
      setIndexRevision((value) => value + 1);
    } finally {
      setRefreshing(false);
    }
  }
  useFocusEffect(
    useCallback(() => {
      setIndexRevision((value) => value + 1);
      void refresh();
    }, [refresh]),
  );
  useEffect(() => {
    const trashed = new Set(allDocuments.filter((d) => d.trashedAt).map((d) => d.id));
    void folderChildren("", trashed)
      .then((rows) => {
        setFolderList(rows);
        if (folder && !rows.some((f) => f.path === folder)) setFolder(null);
      })
      .catch(() => {});
  }, [allDocuments, folderOf, folder]);
  async function reloadFolders() {
    await refresh();
  }
  async function moveTo(target: string | null) {
    const ids = moving ?? [];
    setMoving(null);
    if (!ids.length) return;
    setWorking(`Moving ${ids.length} ${ids.length === 1 ? "document" : "documents"}…`);
    const failed = await forEachDocument(ids, (id) => assignFolder(id, target));
    setWorking("");
    setSelected([]);
    await reloadFolders();
    if (failed.length)
      Alert.alert("Some documents were skipped", `${failed.length} of ${ids.length} could not be moved.`);
  }
  useEffect(() => {
    let active = true;
    setIndexError("");
    if (!search) {
      setIndexed(undefined);
      return;
    }
    const timer = setTimeout(() => {
      void searchText(search)
        .then((rows) => {
          if (active) {
            setIndexed({
              query: search,
              matches: Object.fromEntries(
                rows.map((row) => [row.documentId, row.excerpt]),
              ),
            });
            setIndexError("");
          }
        })
        .catch(() => {
          if (active) {
            setIndexed(undefined);
            setIndexError("Recognized text is unavailable. You can still search names and folders.");
          }
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search, indexRevision]);
  const visible = useMemo(
    () =>
      documents
        .filter(
          (d) =>
            (inTrash ? !!d.trashedAt : !d.trashedAt) &&
            (filter !== "PDF" || d.kind === "pdf") &&
            (filter !== "Images" || d.kind === "image") &&
            (filter !== "Scans" || d.source === "camera" || d.source === "scan") &&
            (inTrash || !folder || isWithin(folderMap[d.id] ?? "", folder)) &&
            (`${d.name} ${d.kind} ${folderMap[d.id] || ""}`
              .toLowerCase()
              .includes(search) ||
              !!matches[d.id]),
        )
        .sort((a, b) =>
          sort === "Name"
            ? a.name.localeCompare(b.name)
            : sort === "Largest"
              ? b.size - a.size
              : b.updatedAt - a.updatedAt,
        ),
    [documents, search, filter, inTrash, sort, matches, folderMap, folder],
  );
  useEffect(() => {
    setSelected((current) => {
      if (!current.length) return current;
      const ids = new Set(visible.map((document) => document.id));
      const next = current.filter((id) => ids.has(id));
      return next.length === current.length ? current : next;
    });
  }, [visible]);

  function clearFilters() {
    setQuery("");
    if (!inTrash) {
      setFilter("All");
      setFolder(null);
    }
  }

  function toggle(id: string) {
    setSelected((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  }
  function beginSelection(id: string) {
    void Haptics.selectionAsync().catch(() => {});
    if (!tipSeen) {
      setTipSeen(true);
      void AsyncStorage.setItem(TIP_KEY, "1").catch(() => {});
    }
    setSelected((current) => (current.includes(id) ? current : [...current, id]));
  }
  async function applyTo(
    ids: string[],
    verb: string,
    action: (id: string) => Promise<unknown>,
  ) {
    if (working) return;
    setWorking(`${verb} ${ids.length} ${ids.length === 1 ? "document" : "documents"}…`);
    const failed = await forEachDocument(ids, action);
    setWorking("");
    setSelected([]);
    await refresh();
    if (failed.length)
      Alert.alert(
        "Some documents were skipped",
        `${failed.length} of ${ids.length} could not be changed. Try again in a moment.`,
      );
  }
  async function saveToDevice(ids: string[]) {
    if (working) return;
    const chosen = ids
      .map((id) => documents.find((d) => d.id === id))
      .filter((d): d is NonNullable<typeof d> => !!d);
    let saved = 0;
    let failed = 0;
    // First time only, and only when a PDF is among them: say what the folder
    // picker will and will not accept. Images go to the gallery.
    if (chosen.some((d) => saveDestination(d) === "folder") && !(await exportDirectory())) {
      const proceed = await new Promise<boolean>((resolve) =>
        Alert.alert("Choose a folder", FOLDER_HINT, [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Choose folder", onPress: () => resolve(true) },
        ]),
      );
      if (!proceed) return;
    }
    setWorking(`Saving ${chosen.length} ${chosen.length === 1 ? "document" : "documents"}…`);
    try {
      for (const document of chosen) {
        try {
          const outcome = await saveDocument(document);
          if (outcome.status === "cancelled") break;
          saved++;
        } catch {
          failed++;
        }
      }
    } finally {
      setWorking("");
    }
    if (saved) setSelected([]);
    if (saved || failed)
      Alert.alert(
        failed ? "Saved with problems" : "Saved",
        `${saved} saved: images to your gallery, PDFs to your export folder${failed ? `; ${failed} could not be written` : ""}. Change the folder in Settings → Storage.`,
      );
  }
  function confirmFor(
    ids: string[],
    title: string,
    message: string,
    button: string,
    action: (id: string) => Promise<unknown>,
  ) {
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel" },
      {
        text: button,
        style: "destructive",
        onPress: () => void applyTo(ids, button, action),
      },
    ]);
  }
  function confirmEmptyTrash() {
    Alert.alert(
      "Empty trash?",
      "Every document in the Trash is deleted from this device, along with its recognized text. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Empty trash",
          style: "destructive",
          onPress: () =>
            void emptyTrash()
              .then(async (result) => {
                await refresh();
                if (result.failed)
                  Alert.alert(
                    "Trash partly emptied",
                    `${result.removed} removed; ${result.failed} could not be deleted. Restart the app and try again.`,
                  );
              })
              .catch(() =>
                Alert.alert(
                  "Could not empty the trash",
                  "The library could not be opened. Restart the app and try again.",
                ),
              ),
        },
      ],
    );
  }

  const folderOptions: SheetOption[] = [
    {
      key: "__all",
      title: "All folders",
      icon: "albums-outline",
      selected: !folder,
      onPress: () => setFolder(null),
    },
    ...folderList.map((item): SheetOption => {
      const locked = isLockedPath(item.path, lockedPaths) && !unlocked;
      return {
        key: item.path,
        title: item.name,
        detail: locked ? "Locked" : `${item.total} ${item.total === 1 ? "document" : "documents"}`,
        icon: locked ? "lock-closed-outline" : "folder-outline",
        selected: folder === item.path,
        // A locked folder is opened on the Folders screen, which asks for the PIN.
        onPress: () =>
          locked
            ? router.push({ pathname: "/folders", params: { path: item.path } })
            : setFolder(item.path),
      };
    }),
    {
      key: "__manage",
      title: "Manage folders",
      icon: "settings-outline",
      onPress: () => router.push("/folders"),
    },
  ];
  function documentOptions(document: LocalDocument): SheetOption[] {
    const id = document.id;
    if (document.trashedAt)
      return [
        {
          key: "restore",
          title: "Restore",
          icon: "refresh-outline",
          onPress: () => void applyTo([id], "Restoring", (item) => trashDocument(item, true)),
        },
        {
          key: "delete",
          title: "Delete forever",
          icon: "trash-outline",
          destructive: true,
          onPress: () =>
            confirmFor(
              [id],
              "Delete this document forever?",
              "The file and its recognized text are removed from this device. This cannot be undone.",
              "Delete forever",
              deleteDocumentForever,
            ),
        },
      ];
    return [
      {
        key: "open",
        title: "Open",
        icon: "open-outline",
        onPress: () => router.push({ pathname: "/document/[id]", params: { id } }),
      },
      {
        key: "share",
        title: "Share",
        icon: "share-social-outline",
        onPress: () =>
          void shareDocument(document).catch((e) =>
            Alert.alert("Could not share", e instanceof Error ? e.message : "Try again in a moment."),
          ),
      },
      {
        key: "folder",
        title: "Move to folder",
        icon: "folder-outline",
        onPress: () => setMoving([id]),
      },
      {
        key: "save",
        title: "Save to device",
        icon: "download-outline",
        onPress: () => void saveToDevice([id]),
      },
      {
        key: "select",
        title: "Select",
        icon: "checkmark-circle-outline",
        onPress: () => beginSelection(id),
      },
      {
        key: "trash",
        title: "Move to Trash",
        icon: "trash-outline",
        destructive: true,
        onPress: () =>
          confirmFor(
            [id],
            "Move this document to Trash?",
            `You can restore it from the Trash tab for ${TRASH_RETENTION_DAYS} days.`,
            "Move to Trash",
            (item) => trashDocument(item),
          ),
      },
    ];
  }

  const count = selected.length;
  const plural = count === 1 ? "document" : "documents";
  const activeFolder = folder ? folderList.find((f) => f.path === folder) : undefined;
  return (
    <Screen tabScreen scroll={false}>
      {selecting ? (
        <Header
          title={`${count} selected`}
          action={
            <View style={{ flexDirection: "row" }}>
              {count < visible.length && (
                <IconButton
                  name="checkmark-done-outline"
                  label="Select all"
                  onPress={() => setSelected(visible.map((d) => d.id))}
                />
              )}
              <IconButton
                name="close-outline"
                label="Cancel selection"
                onPress={() => setSelected([])}
              />
            </View>
          }
        />
      ) : (
        <>
          <Header
            title="Documents"
            subtitle={hiddenCount > 0 ? `${hiddenCount} in locked folders` : undefined}
            action={
              <View style={{ flexDirection: "row", marginRight: -10 }}>
                <IconButton
                  plain
                  size={26}
                  name="folder-outline"
                  label="Folders"
                  onPress={() => router.push("/folders")}
                />
                <IconButton
                  plain
                  size={30}
                  name="add-outline"
                  label="Import documents"
                  disabled={!!progress}
                  onPress={importDocuments}
                />
              </View>
            }
          />
          <SearchBar
            pill
            value={query}
            onChangeText={setQuery}
            placeholder="Search names, folders & text"
            inputRef={searchInput}
          />
        </>
      )}
      {!selecting && <View style={{ borderBottomWidth: 1, borderBottomColor: colors.border, marginTop: 4 }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={compact}
          contentContainerStyle={{ flexGrow: 1, justifyContent: "space-between" }}
          style={{ flexGrow: 0, marginBottom: -1 }}
        >
          {FILTERS.map((item) => {
            const active = filter === item;
            return (
              <Pressable
                key={item}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setFilter(item)}
                style={{
                  minHeight: 48,
                  paddingHorizontal: compact ? 11 : 14,
                  justifyContent: "center",
                  borderBottomWidth: 2,
                  borderBottomColor: active ? colors.blue : "transparent",
                }}
              >
                <Label
                  style={{
                    fontSize: 15,
                    fontWeight: active ? "700" : "400",
                    color: active ? colors.blueText : colors.secondary,
                  }}
                >
                  {item}
                </Label>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>}
      {!selecting && <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          paddingVertical: 6,
        }}
      >
        {!inTrash && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Showing ${activeFolder ? activeFolder.name : "all folders"}. Choose a folder`}
            onPress={() => setMenu("folder")}
            hitSlop={{ top: 4, bottom: 4 }}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              flexShrink: 1,
              minHeight: 40,
              paddingHorizontal: 14,
              borderRadius: 20,
              borderWidth: 1,
              borderColor: activeFolder ? colors.blue : colors.secondary,
              backgroundColor: activeFolder ? colors.tint : colors.surface,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Icon name="folder-outline" size={18} color={activeFolder ? colors.blue : colors.text} />
            <Label
              numberOfLines={1}
              style={{ flexShrink: 1, fontSize: 14, fontWeight: "500", color: activeFolder ? colors.blueText : colors.text }}
            >
              {activeFolder ? activeFolder.name : "All folders"}
            </Label>
            <Icon name="chevron-down" size={16} color={activeFolder ? colors.blue : colors.text} />
          </Pressable>
        )}
        {/* Always in reach while a search, type or folder narrows the list. */}
        {hasFilters && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear filters"
            accessibilityHint="Shows every file again"
            onPress={clearFilters}
            hitSlop={{ top: 4, bottom: 4 }}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              minHeight: 40,
              paddingHorizontal: 4,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Icon name="close-circle-outline" size={18} color={colors.blue} />
            <Label style={{ fontSize: 14, fontWeight: "600", color: colors.blueText }}>Clear filters</Label>
          </Pressable>
        )}
        <View style={{ flex: 1 }} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Sorted by ${sort.toLowerCase()}. Change sort order`}
          onPress={() => setMenu("sort")}
          hitSlop={{ top: 4, bottom: 4 }}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            minHeight: 40,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Icon name="swap-vertical" size={18} />
          <Label style={{ fontSize: 14, fontWeight: "500" }}>{sort}</Label>
          <Icon name="chevron-down" size={16} color={colors.text} />
        </Pressable>
        <View style={{ width: 1, height: 20, backgroundColor: colors.border }} />
        <Label style={{ fontSize: 14, color: colors.secondary }}>
          {`${visible.length} ${visible.length === 1 ? "file" : "files"}`}
        </Label>
      </View>}
      {/* The list runs edge to edge on its own surface, down to the tab bar. */}
      <View
        style={{
          flex: 1,
          marginHorizontal: -20,
          marginBottom: -24,
          backgroundColor: colors.surface,
          borderTopWidth: 1,
          borderTopColor: colors.border,
        }}
      >
        {!!indexError && (
          <Label style={{ fontSize: 12, color: colors.secondary, paddingHorizontal: 20, paddingTop: 10 }}>
            {indexError}
          </Label>
        )}
        {progress && <Loading text={progress} />}
        {working && <Loading text={working} />}
        {loading ? (
          <Loading />
        ) : error ? (
          <View style={{ padding: 20 }}>
            <EmptyState
              title="Library unavailable"
              description={error}
              action={<Button title="Try again" onPress={refresh} />}
            />
          </View>
        ) : (
          <FlatList
            data={visible}
            keyExtractor={(d) => d.id}
            extraData={selected}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={colors.blue}
                colors={[colors.blue]}
              />
            }
            ListHeaderComponent={
              <>
                {!selecting && !tipSeen && visible.length >= 2 && (
                  <Label style={{ fontSize: 12, color: colors.secondary, paddingHorizontal: 20, paddingTop: 10 }}>
                    Tip: long-press a document to select several.
                  </Label>
                )}
                {inTrash && !selecting && (
                  <View style={{ paddingHorizontal: 20, paddingTop: 14, gap: 10 }}>
                    <Label style={{ fontSize: 13, color: colors.secondary }}>
                      {`Items in Trash are removed after ${TRASH_RETENTION_DAYS} days. Long press to restore several at once.`}
                    </Label>
                    {documents.some((d) => d.trashedAt) && (
                      <Button
                        title="Empty trash"
                        icon="trash-outline"
                        destructive
                        onPress={confirmEmptyTrash}
                      />
                    )}
                  </View>
                )}
              </>
            }
            renderItem={({ item }) => (
              <DocumentRow
                document={item}
                folder={folderMap[item.id] || undefined}
                excerpt={matches[item.id]}
                selecting={selecting}
                selected={selected.includes(item.id)}
                onToggle={() => toggle(item.id)}
                onLongPress={() => beginSelection(item.id)}
                onMore={() => setActionsFor(item)}
              />
            )}
            initialNumToRender={12}
            windowSize={5}
            ListFooterComponent={
              visible.length ? (
                <NativeAdCard style={{ marginTop: 16, marginBottom: 16, marginHorizontal: 20 }} />
              ) : undefined
            }
            ListEmptyComponent={
              <View style={{ padding: 20 }}>
                <EmptyState
                  title={
                    search
                      ? "No matching documents"
                      : inTrash
                        ? "Your trash is empty"
                        : activeFolder
                          ? `Nothing in ${activeFolder.name}`
                          : hasFilters ? "No files match this filter" : "No documents yet"
                  }
                  description={
                    search
                      ? "Try another name or search term."
                      : inTrash
                        ? "Deleted files appear here and can be restored."
                        : hasFilters ? "Choose another filter or scan a new page." : "Scan a page or add a file to your library."
                  }
                  action={hasFilters ? <Button title="Clear filters" onPress={clearFilters} secondary /> : !inTrash ? (
                    <View style={{ gap: 8 }}>
                      <Button title="Scan document" icon="camera-outline" onPress={() => router.push("/scanner")} />
                      <Button title="Import files" icon="folder-open-outline" secondary disabled={!!progress} onPress={importDocuments} />
                    </View>
                  ) : undefined}
                />
              </View>
            }
          />
        )}
        {selecting && (
          <Card
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 8,
              padding: 8,
              marginHorizontal: 20,
              marginTop: 8,
              marginBottom: 16,
            }}
          >
            {inTrash ? (
              <>
                <IconAction
                  name="refresh-outline"
                  title="Restore"
                  disabled={!!working}
                  onPress={() =>
                    void applyTo([...selected], "Restoring", (id) =>
                      trashDocument(id, true),
                    )
                  }
                />
                <IconAction
                  name="trash-outline"
                  title="Delete forever"
                  destructive
                  disabled={!!working}
                  onPress={() =>
                    confirmFor(
                      [...selected],
                      `Delete ${count} ${plural} forever?`,
                      "The files and their recognized text are removed from this device. This cannot be undone.",
                      "Delete forever",
                      deleteDocumentForever,
                    )
                  }
                />
              </>
            ) : (
              <>
                <IconAction
                  name="git-merge-outline"
                  title="Merge PDF"
                  style={compact ? { flexBasis: "45%" } : undefined}
                  disabled={count < 2 || !!working}
                  onPress={() => {
                    const ids = selected.join(",");
                    setSelected([]);
                    router.push({ pathname: "/merge", params: { ids } });
                  }}
                />
                <IconAction
                  name="folder-outline"
                  title="Move to folder"
                  style={compact ? { flexBasis: "45%" } : undefined}
                  disabled={!!working}
                  onPress={() => setMoving([...selected])}
                />
                <IconAction
                  name="download-outline"
                  title="Save to device"
                  style={compact ? { flexBasis: "45%" } : undefined}
                  disabled={!!working}
                  onPress={() => void saveToDevice([...selected])}
                />
                <IconAction
                  name="trash-outline"
                  title="Move to Trash"
                  style={compact ? { flexBasis: "45%" } : undefined}
                  destructive
                  disabled={!!working}
                  onPress={() =>
                    confirmFor(
                      [...selected],
                      `Move ${count} ${plural} to Trash?`,
                      `You can restore them from the Trash filter for ${TRASH_RETENTION_DAYS} days.`,
                      "Move to Trash",
                      (id) => trashDocument(id),
                    )
                  }
                />
              </>
            )}
          </Card>
        )}
      </View>
      <FolderPicker
        visible={moving !== null}
        count={moving?.length ?? 1}
        current={moving?.length === 1 ? folderMap[moving[0]] ?? null : null}
        onSelect={(target) => void moveTo(target)}
        onClose={() => setMoving(null)}
      />
      <OptionSheet
        visible={menu === "folder"}
        title="Show folder"
        options={folderOptions}
        onClose={() => setMenu(null)}
      />
      <OptionSheet
        visible={menu === "sort"}
        title="Sort by"
        options={SORTS.map((item) => ({
          key: item,
          title: item,
          detail: SORT_DETAIL[item],
          selected: sort === item,
          onPress: () => chooseSort(item),
        }))}
        onClose={() => setMenu(null)}
      />
      <OptionSheet
        visible={actionsFor !== null}
        title={actionsFor?.name}
        options={actionsFor ? documentOptions(actionsFor) : []}
        onClose={() => setActionsFor(null)}
      />
    </Screen>
  );
}
