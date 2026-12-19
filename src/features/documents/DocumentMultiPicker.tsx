import { useEffect, useMemo, useState } from "react";
import { BackHandler, FlatList, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, EmptyState, Header, IconButton, Label, SearchBar } from "../../components/ui";
import { useTheme } from "../../theme/provider";
import { useDocuments } from "./provider";
import { DocumentRow } from "./DocumentCard";

/**
 * Choose several documents at once: a full-screen list with a tick on each
 * row and one confirm button. Like the single picker in workflows/components
 * it is an overlay inside the app's own window rather than a Modal, so the
 * status bar and insets behave like every other screen.
 */
export function DocumentMultiPicker({
  title,
  hint,
  confirmTitle,
  exclude,
  onClose,
  onConfirm,
}: {
  title: string;
  hint?: string;
  /** The confirm button's text for a given number of chosen documents. */
  confirmTitle: (count: number) => string;
  /** Documents left out of the list, such as those already in the folder. */
  exclude?: (documentId: string) => boolean;
  onClose: () => void;
  onConfirm: (documentIds: string[]) => void;
}) {
  const { colors } = useTheme();
  const { documents, folderOf } = useDocuments();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const search = query.trim().toLowerCase();
  const available = useMemo(
    () => documents.filter((document) => !document.trashedAt && !exclude?.(document.id)),
    [documents, exclude],
  );
  const matching = available.filter((document) =>
    `${document.name} ${folderOf[document.id] ?? ""}`.toLowerCase().includes(search),
  );
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);
  const toggle = (id: string) =>
    setChosen((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  const allShown = matching.length > 0 && matching.every((document) => chosen.includes(document.id));
  return (
    <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
      <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom", "left", "right"]}>
        <View style={{ paddingHorizontal: 20, paddingTop: 12, gap: 10 }}>
          <Header
            title={title}
            subtitle={hint}
            action={<IconButton name="close-outline" label="Close" onPress={onClose} />}
          />
          <SearchBar value={query} onChangeText={setQuery} placeholder="Search names and folders" />
          {matching.length > 1 && (
            <View style={{ flexDirection: "row", alignItems: "center", minHeight: 32 }}>
              <Label style={{ flex: 1, fontSize: 13, color: colors.secondary }}>
                {`${chosen.length} selected`}
              </Label>
              <Label
                accessibilityRole="button"
                onPress={() =>
                  setChosen((current) =>
                    allShown
                      ? current.filter((id) => !matching.some((document) => document.id === id))
                      : [...new Set([...current, ...matching.map((document) => document.id)])],
                  )
                }
                style={{ color: colors.blueText, fontWeight: "600", fontSize: 14, paddingVertical: 6, paddingLeft: 12 }}
              >
                {allShown ? "Clear all" : "Select all"}
              </Label>
            </View>
          )}
        </View>
        <FlatList
          style={{ flex: 1 }}
          data={matching}
          extraData={chosen}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(document) => document.id}
          ListEmptyComponent={
            <View style={{ paddingHorizontal: 20, paddingTop: 8 }}>
              <EmptyState
                title={search ? "No matching files" : "Nothing to add"}
                description={
                  search
                    ? "Try another search."
                    : "There are no other documents. Scan or import one from Home."
                }
              />
            </View>
          }
          renderItem={({ item }) => (
            <DocumentRow
              document={item}
              folder={folderOf[item.id] || undefined}
              selecting
              selected={chosen.includes(item.id)}
              onToggle={() => toggle(item.id)}
            />
          )}
        />
        <View style={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: 12 }}>
          <Button
            title={confirmTitle(chosen.length)}
            icon="checkmark-outline"
            disabled={!chosen.length}
            onPress={() => onConfirm(chosen)}
          />
        </View>
      </SafeAreaView>
    </View>
  );
}
