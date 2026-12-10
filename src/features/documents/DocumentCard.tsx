import { Pressable, View, Image } from "react-native";
import { router } from "expo-router";
import { Card, Icon, Label } from "../../components/ui";
import { useTheme } from "../../theme/provider";
import { usePreview } from "./thumbnails";
import { formatBytes } from "../../utils/files.mjs";
import type { LocalDocument } from "../../types/document";

/**
 * A document as a flat, full-width list row: large thumbnail, name, details,
 * its folder, and a "more" button. Used where the list is the whole screen.
 * `compact` is the shorter row for a few documents among other content, as on
 * Home: it sits on the screen background inside the screen's own padding.
 */
export function DocumentRow({
  document,
  folder,
  excerpt,
  selecting = false,
  selected = false,
  compact = false,
  divider = true,
  onToggle,
  onOpen,
  onLongPress,
  onMore,
}: {
  document: LocalDocument;
  compact?: boolean;
  /** The hairline under the row; off for the last row of a short list. */
  divider?: boolean;
  /** Folder path, shown under the details. */
  folder?: string;
  /** Matching recognized text, when a search found the document by content. */
  excerpt?: string;
  selecting?: boolean;
  selected?: boolean;
  onToggle?: () => void;
  onOpen?: () => void;
  onLongPress?: () => void;
  onMore?: () => void;
}) {
  const { colors } = useTheme();
  const preview = usePreview(document);
  const open = () =>
    router.push({ pathname: "/document/[id]", params: { id: document.id } });
  const thumbnail = compact ? { width: 44, height: 52 } : { width: 54, height: 62 };
  return (
    <View style={{ paddingHorizontal: compact ? 0 : 20, backgroundColor: selected ? colors.tint : "transparent" }}>
      <View style={{ flexDirection: "row", alignItems: "center", borderBottomWidth: divider ? 1 : 0, borderBottomColor: colors.border }}>
      <Pressable
        accessibilityRole={selecting ? "checkbox" : "button"}
        accessibilityLabel={selecting ? document.name : `${onOpen ? "Choose" : "Open"} ${document.name}`}
        accessibilityState={selecting ? { checked: selected } : undefined}
        accessibilityHint={onLongPress && !selecting ? "Long press to select" : undefined}
        onPress={selecting ? onToggle : onOpen ?? open}
        onLongPress={selecting ? undefined : onLongPress}
        delayLongPress={350}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingVertical: compact ? 9 : 11,
          opacity: pressed ? 0.65 : 1,
        })}
      >
        <View
          style={{
            ...thumbnail,
            backgroundColor: colors.tint,
            borderRadius: compact ? 8 : 10,
            borderWidth: 1,
            borderColor: colors.border,
            justifyContent: "center",
            alignItems: "center",
            overflow: "hidden",
          }}
        >
          {preview ? (
            <Image
              source={{ uri: preview }}
              resizeMode="cover"
              style={thumbnail}
            />
          ) : (
            <Icon name="document-text-outline" size={compact ? 24 : 28} />
          )}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Label numberOfLines={compact ? 1 : 2} style={{ fontWeight: compact ? "600" : "700", fontSize: 15, lineHeight: 20 }}>
            {document.name}
          </Label>
          <Label numberOfLines={compact ? 1 : 2} style={{ color: colors.secondary, fontSize: compact ? 12 : 13, lineHeight: compact ? 17 : 18 }}>
            {document.kind.toUpperCase()}
            {document.pageCount && document.pageCount > 1
              ? ` · ${document.pageCount} pages`
              : ""}{" "}
            · {formatBytes(document.size)} ·{" "}
            {new Date(document.updatedAt).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })}
          </Label>
          {!!folder && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name="folder-outline" size={15} color={colors.secondary} />
              <Label numberOfLines={1} style={{ flex: 1, color: colors.secondary, fontSize: 13, lineHeight: 19 }}>
                {folder.split("/").join(" › ")}
              </Label>
            </View>
          )}
          {!!excerpt && (
            <Label numberOfLines={2} style={{ color: colors.blueText, fontSize: 12, lineHeight: 17 }}>
              {excerpt}
            </Label>
          )}
        </View>
        {selecting && (
          <View style={{ width: 36, alignItems: "center" }}>
            <Icon
              name={selected ? "checkmark-circle" : "ellipse-outline"}
              size={24}
              color={selected ? colors.blue : colors.secondary}
            />
          </View>
        )}
      </Pressable>
        {!selecting && onMore && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`More actions for ${document.name}`}
            onPress={onMore}
            style={({ pressed }) => ({
              width: 48,
              height: 48,
              marginRight: -8,
              borderRadius: 24,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.5 : 1,
            })}
          >
            <Icon name="ellipsis-vertical" size={20} color={colors.text} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

export function DocumentCard({
  document,
  selecting = false,
  selected = false,
  onToggle,
  onLongPress,
}: {
  document: LocalDocument;
  /** A selection is in progress: taps select instead of opening. */
  selecting?: boolean;
  selected?: boolean;
  onToggle?: () => void;
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  const preview = usePreview(document);
  const open = () =>
    router.push({ pathname: "/document/[id]", params: { id: document.id } });
  return (
    <Pressable
      accessibilityRole={selecting ? "checkbox" : "button"}
      accessibilityLabel={selecting ? document.name : `Open ${document.name}`}
      accessibilityState={selecting ? { checked: selected } : undefined}
      accessibilityHint={
        onLongPress && !selecting ? "Long press to select" : undefined
      }
      onPress={selecting ? onToggle : open}
      onLongPress={onLongPress}
      delayLongPress={350}
    >
      <Card
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 14,
          marginBottom: 10,
          padding: 14,
          borderColor: selected ? colors.blue : colors.border,
          backgroundColor: selected ? colors.tint : colors.surface,
        }}
      >
        <View
          style={{
            width: 46,
            height: 58,
            backgroundColor: colors.tint,
            borderRadius: 8,
            justifyContent: "center",
            alignItems: "center",
            overflow: "hidden",
          }}
        >
          {preview ? (
            <Image
              source={{ uri: preview }}
              resizeMode="cover"
              style={{ width: 46, height: 58 }}
            />
          ) : (
            <Icon name="document-text-outline" size={26} />
          )}
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Label numberOfLines={1} style={{ fontWeight: "600", fontSize: 14 }}>
            {document.name}
          </Label>
          <Label style={{ color: colors.secondary, fontSize: 12 }}>
            {document.kind.toUpperCase()}
            {document.pageCount && document.pageCount > 1
              ? ` · ${document.pageCount} pages`
              : ""}{" "}
            · {formatBytes(document.size)} ·{" "}
            {new Date(document.updatedAt).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })}
          </Label>
        </View>
        {selecting ? (
          <Icon
            name={selected ? "checkmark-circle" : "ellipse-outline"}
            size={24}
            color={selected ? colors.blue : colors.secondary}
          />
        ) : (
          <Icon name="chevron-forward" size={17} color={colors.secondary} />
        )}
      </Card>
    </Pressable>
  );
}
