import { useCallback, useState } from "react";
import { Alert, Image, Pressable, View, useWindowDimensions } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import {
  Button,
  EmptyState,
  Icon,
  IconButton,
  Label,
  Loading,
  BrandHeader,
  OptionSheet,
  RowCard,
  Screen,
  Section,
  ToolTile,
  useToolTileWidth,
  type IconName,
  type SheetOption,
} from "../../src/components/ui";
import { FolderArt, ScanArt } from "../../src/components/art";
import { NativeAdCard } from "../../src/features/ads/NativeAdCard";
import { useTheme, type Tone } from "../../src/theme/provider";
import { useDocuments } from "../../src/features/documents/provider";
import { DocumentRow } from "../../src/features/documents/DocumentCard";
import { shareDocument } from "../../src/features/documents/actions";
import { listDrafts } from "../../src/services/workspace";
import { trashDocument } from "../../src/services/storage";
import { TRASH_RETENTION_DAYS } from "../../src/services/library.mjs";
import type { LocalDocument } from "../../src/types/document";

// The four PDF tools people reach for most; everything else is on the Tools tab.
const tools: { title: string; icon: IconName; tone: Tone; route: "/merge" | "/export-size" | "/split" | "/pdf-to-image" }[] = [
  { title: "Merge PDFs", icon: "git-merge-outline", tone: "red", route: "/merge" },
  { title: "Compress PDF", icon: "contract-outline", tone: "purple", route: "/export-size" },
  { title: "Split PDF", icon: "git-branch-outline", tone: "violet", route: "/split" },
  { title: "PDF to Images", icon: "image-outline", tone: "cyan", route: "/pdf-to-image" },
];

// Home: the scan card, a way back into unfinished scans when there are any,
// one row of quick tools, and the latest documents.
export default function Home() {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 370 || fontScale >= 1.3;
  const tile = useToolTileWidth();
  const { documents, loading, error, refresh } = useDocuments();
  const [drafts, setDrafts] = useState(0);
  const [menu, setMenu] = useState<LocalDocument>();
  useFocusEffect(
    useCallback(() => {
      let live = true;
      listDrafts()
        .then((rows) => {
          if (live) setDrafts(rows.length);
        })
        .catch(() => {});
      return () => {
        live = false;
      };
    }, []),
  );
  const recent = documents.filter((d) => !d.trashedAt).slice(0, 5);

  function confirmTrash(document: LocalDocument) {
    Alert.alert(
      "Move this document to Trash?",
      `You can restore it from the Trash tab for ${TRASH_RETENTION_DAYS} days.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Move to Trash",
          style: "destructive",
          onPress: () =>
            void trashDocument(document.id)
              .catch(() => Alert.alert("Could not move to Trash", "Try again in a moment."))
              .then(refresh),
        },
      ],
    );
  }

  const options: SheetOption[] = menu
    ? [
        {
          key: "open",
          title: "Open",
          icon: "open-outline",
          onPress: () => router.push({ pathname: "/document/[id]", params: { id: menu.id } }),
        },
        {
          key: "share",
          title: "Share",
          icon: "share-social-outline",
          onPress: () =>
            void shareDocument(menu).catch((e) =>
              Alert.alert("Could not share", e instanceof Error ? e.message : "Try again in a moment."),
            ),
        },
        {
          key: "trash",
          title: "Move to Trash",
          icon: "trash-outline",
          destructive: true,
          onPress: () => confirmTrash(menu),
        },
      ]
    : [];

  return (
    <Screen tabScreen>
      <BrandHeader
        logo={
          <Image
            source={require("../../assets/icon.png")}
            style={{ width: 44, height: 44, borderRadius: 12 }}
          />
        }
        actions={
          // One white pill holding all three actions; short dividers keep them
          // reading as separate buttons.
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              borderRadius: 25,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
              paddingHorizontal: 2,
            }}
          >
            <IconButton
              plain
              name="folder-outline"
              label="Folders"
              onPress={() => router.push("/folders")}
            />
            <View style={{ width: 1, height: 20, backgroundColor: colors.border }} />
            <IconButton
              plain
              name="search-outline"
              label="Search documents"
              onPress={() => router.navigate({ pathname: "/documents", params: { focusSearch: String(Date.now()) } })}
            />
            <View style={{ width: 1, height: 20, backgroundColor: colors.border }} />
            <IconButton
              plain
              name="settings-outline"
              label="Settings"
              onPress={() => router.push("/settings")}
            />
          </View>
        }
      />
      <LinearGradient
        colors={colors.hero}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ borderRadius: 22, padding: 16, gap: 12, overflow: "hidden" }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Label
              accessibilityRole="header"
              style={{
                color: colors.heroText,
                fontSize: 22,
                lineHeight: 28,
                fontWeight: "800",
                letterSpacing: -0.6,
              }}
            >
              New scan
            </Label>
            <Label style={{ color: colors.heroMuted, fontSize: 14, lineHeight: 20 }}>
              Use your camera or choose photos to create a PDF.
            </Label>
          </View>
          {!compact && (
            <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <ScanArt width={92} height={86} />
            </View>
          )}
        </View>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <HeroButton
            title="Scan"
            label="Scan a document with the camera"
            icon="camera-outline"
            color={colors.onBlue}
            background={colors.blue}
            onPress={() => router.push("/scanner")}
          />
          <HeroButton
            title="Import"
            label="Import photos"
            icon="images-outline"
            color={colors.blueText}
            background={colors.surface}
            onPress={() => router.push({ pathname: "/workspace", params: { action: "photos" } })}
          />
        </View>
      </LinearGradient>
      {drafts > 0 && (
        <RowCard
          style={{ marginTop: 12 }}
          icon="layers-outline"
          title={`Resume ${drafts} unfinished ${drafts === 1 ? "scan" : "scans"}`}
          detail="Continue where you left off"
          onPress={() => router.push("/workspace")}
        />
      )}
      <Section title="Quick tools" action="See all" onPress={() => router.push("/tools")} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, rowGap: 14 }}>
        {tools.map((tool) => (
          <ToolTile
            key={tool.title}
            width={tile}
            title={tool.title}
            icon={tool.icon}
            tone={tool.tone}
            onPress={() => router.push(tool.route)}
          />
        ))}
      </View>
      <Section
        title="Recent Documents"
        action={recent.length ? "See all" : undefined}
        onPress={() => router.push("/documents")}
      />
      {loading ? (
        <Loading />
      ) : error ? (
        <EmptyState
          title="Library unavailable"
          description={error}
          action={<Button title="Try again" onPress={refresh} />}
        />
      ) : recent.length ? (
        // Flat rows on the screen background; the section heading already has
        // the space above, so the first row sits close under it.
        <View style={{ marginTop: -4 }}>
          {recent.map((document, index) => (
            <DocumentRow
              key={document.id}
              document={document}
              compact
              divider={index < recent.length - 1}
              onMore={() => setMenu(document)}
            />
          ))}
        </View>
      ) : (
        <EmptyState
          art={<FolderArt />}
          title="No documents yet"
          description="Your saved scans and imported files appear here."
        />
      )}
      <NativeAdCard />
      <View style={{ height: 8 }} />
      <Label style={{ fontSize: 12, color: colors.secondary, textAlign: "center" }}>
        <Icon name="shield-checkmark-outline" size={12} color={colors.success} /> Documents are stored on this device.
      </Label>
      <OptionSheet
        visible={!!menu}
        title={menu?.name}
        options={options}
        onClose={() => setMenu(undefined)}
      />
    </Screen>
  );
}

// The two actions of the scan card: one word each, side by side at any width.
function HeroButton({ title, label, icon, color, background, onPress }: {
  title: string;
  /** What a screen reader says; the visible title is a single word. */
  label: string;
  icon: IconName;
  color: string;
  background: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 48,
        borderRadius: 14,
        paddingHorizontal: 12,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        backgroundColor: background,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Icon name={icon} color={color} size={20} />
      <Label numberOfLines={1} style={{ color, fontSize: 15, fontWeight: "700" }}>{title}</Label>
    </Pressable>
  );
}
