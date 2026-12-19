import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  BackHandler,
  FlatList,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import {
  Button,
  Card,
  EmptyState,
  Header,
  Icon,
  IconButton,
  Label,
  Screen,
  SearchBar,
  SegmentedControl,
} from "../../components/ui";
import { useTheme } from "../../theme/provider";
import { useDocuments } from "../documents/provider";
import { DocumentRow } from "../documents/DocumentCard";
import type { LocalDocument } from "../../types/document";
import { engineRequirement, hasEngine } from "../../services/engine";
import { useAds } from "../ads/provider";
import { PREMIUM_FEATURES, describeTimeLeft, type PremiumFeature } from "../ads/rewards.mjs";

// The document picker is deliberately NOT a react-native Modal. A Modal is a
// separate Android window, and that window does not inherit the activity's
// status bar appearance, so its clock and icons stayed white and unreadable on
// a light page. Setting statusBarTranslucent fixes the colour but makes Android
// draw a second status bar at the bottom of the modal. Rendering the picker as
// an overlay inside the app's own window avoids both problems: it reuses the
// same insets and system bars as every other screen.
type PickRequest = {
  title: string;
  onSelect: (document: LocalDocument) => void;
  restoreFocus: () => void;
};
const PickerContext = React.createContext<((request: PickRequest) => void) | null>(null);

export function WorkspaceScreen({
  title,
  subtitle,
  children,
  native = false,
  scroll = true,
  premium,
}: React.PropsWithChildren<{
  title: string;
  subtitle?: string;
  native?: boolean;
  scroll?: boolean;
  /** A tool other apps charge for: a short video unlocks it for 24 hours. */
  premium?: PremiumFeature;
}>) {
  const ads = useAds();
  const gated = !!premium && ads.gateFor(premium);
  const [pick, setPick] = useState<PickRequest | null>(null);
  const { colors } = useTheme();
  const closePicker = useCallback(() => {
    setPick(null);
    if (pick) requestAnimationFrame(pick.restoreFocus);
  }, [pick]);
  // The overlay is a screen of its own as far as the user is concerned, so the
  // Android back gesture must close it rather than leave the workflow.
  useEffect(() => {
    if (!pick) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        closePicker();
        return true;
      },
    );
    return () => subscription.remove();
  }, [pick, closePicker]);
  return (
    <PickerContext.Provider value={setPick}>
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <Screen scroll={scroll} hideFromAccessibility={!!pick}>
          <Header
            title={title}
            subtitle={subtitle}
            action={
              <IconButton
                name="close-outline"
                label="Back"
                onPress={() => router.back()}
              />
            }
          />
          <View style={{ gap: 16, flex: scroll ? undefined : 1 }}>
            {native && !hasEngine ? (
              <Card>
                <Label>{engineRequirement}</Label>
                <Label style={{ marginTop: 12 }}>
                  Build command: npm run android
                </Label>
              </Card>
            ) : gated && premium ? (
              <PremiumGate feature={premium} />
            ) : (
              <>
                {premium && ads.available && ads.isUnlocked(premium) && (
                  <Label style={{ fontSize: 12, color: colors.secondary }}>
                    {`Unlocked for another ${describeTimeLeft(ads.rewards.unlocks[premium])}.`}
                  </Label>
                )}
                {children}
              </>
            )}
          </View>
        </Screen>
        {pick && (
          <PickerOverlay title={pick.title} onClose={closePicker} onSelect={(document) => { closePicker(); pick.onSelect(document); }} />
        )}
      </View>
    </PickerContext.Provider>
  );
}

function PickerOverlay({ title, onClose, onSelect }: { title: string; onClose: () => void; onSelect: (document: LocalDocument) => void }) {
  const { colors } = useTheme();
  const { documents, folderOf } = useDocuments();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | LocalDocument["kind"]>("all");
  const searchInput = useRef<React.ComponentRef<typeof TextInput>>(null);
  const search = query.trim().toLowerCase();
  const matching = documents.filter((document) =>
    !document.trashedAt && (kind === "all" || document.kind === kind) &&
    `${document.name} ${folderOf[document.id] ?? ""}`.toLowerCase().includes(search),
  );
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (searchInput.current) AccessibilityInfo.sendAccessibilityEvent(searchInput.current, "focus");
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
      <SafeAreaView style={{ flex: 1, padding: 20 }} edges={["top", "bottom", "left", "right"]}>
        <Header title={title} action={<IconButton name="close-outline" label="Close picker" onPress={onClose} />} />
        <View style={{ gap: 12, marginBottom: 12 }}>
          <SearchBar value={query} onChangeText={setQuery} placeholder="Search names and folders" inputRef={searchInput} />
          <SegmentedControl
            label="File type"
            value={kind}
            options={[{ value: "all", title: "All" }, { value: "pdf", title: "PDFs" }, { value: "image", title: "Images" }]}
            onChange={setKind}
          />
        </View>
        <FlatList
          data={matching}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(document) => document.id}
          ListEmptyComponent={<EmptyState title={search || kind !== "all" ? "No matching files" : "No documents yet"} description={search || kind !== "all" ? "Try another search or file type." : "Scan or import a document from Home."} />}
          renderItem={({ item }) => <DocumentRow document={item} folder={folderOf[item.id] || undefined} onOpen={() => onSelect(item)} />}
        />
      </SafeAreaView>
    </View>
  );
}
// Shown in place of a premium tool until a rewarded video has been watched.
// It only ever appears when a video can be shown (see rewards.mjs), so the
// tool is never blocked in Expo Go, without consent or offline.
function PremiumGate({ feature }: { feature: PremiumFeature }) {
  const ads = useAds();
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const name = PREMIUM_FEATURES[feature];
  return (
    <Card style={{ alignItems: "center", gap: 12, paddingVertical: 28 }}>
      <View style={{ padding: 18, borderRadius: 22, backgroundColor: colors.tones.orange.bg }}>
        <Icon name="sparkles-outline" size={34} color={colors.tones.orange.fg} />
      </View>
      <Label style={{ fontWeight: "700", fontSize: 18, textAlign: "center" }}>
        {`${name} is free with a short video`}
      </Label>
      <Label style={{ color: colors.secondary, fontSize: 14, textAlign: "center", maxWidth: 300 }}>
        Other apps sell this tool. Here one short video unlocks it for 4 hours,
        on this device, with nothing to sign up for.
      </Label>
      <View style={{ width: "100%", marginTop: 4 }}>
        <Button
          title={busy ? "Loading video…" : ads.rewardedReady ? "Watch video · unlock for 4 hours" : "Video loading…"}
          icon="play-circle-outline"
          disabled={busy || !ads.rewardedReady}
          onPress={() => {
            setBusy(true);
            void ads.watchRewarded(feature).then((outcome) => {
              setBusy(false);
              if (outcome === "unavailable")
                Alert.alert("No video available", "Try again in a moment.");
              else if (outcome === "dismissed")
                Alert.alert("Video not finished", "Watch it to the end to unlock the tool.");
            });
          }}
        />
      </View>
      <Label style={{ color: colors.secondary, fontSize: 12, textAlign: "center" }}>
        Or remove all ads for 15 minutes in Settings.
      </Label>
    </Card>
  );
}
export function Field({
  label,
  value,
  onChangeText,
  multiline = false,
  numeric = false,
  secure = false,
  maxLength,
  placeholder,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  multiline?: boolean;
  numeric?: boolean;
  /** A password: the characters are hidden and never suggested or corrected. */
  secure?: boolean;
  maxLength?: number;
  placeholder?: string;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Label style={{ fontWeight: "600", fontSize: 13 }}>{label}</Label>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        multiline={multiline}
        keyboardType={numeric ? "decimal-pad" : "default"}
        secureTextEntry={secure}
        autoCapitalize={secure ? "none" : undefined}
        autoCorrect={secure ? false : undefined}
        maxLength={maxLength}
        placeholder={placeholder}
        placeholderTextColor={colors.secondary}
        style={{
          color: colors.text,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 10,
          backgroundColor: colors.surface,
          minHeight: multiline ? 180 : 48,
          padding: 12,
          textAlignVertical: multiline ? "top" : "center",
        }}
      />
    </View>
  );
}
export function useTask() {
  const ads = useAds();
  const active = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.abort();
    };
  }, []);
  async function run(
    work: (
      signal: AbortSignal,
      progress: (message: string) => void,
    ) => Promise<void>,
  ) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setProgress("Preparing…");
    let succeeded = false;
    try {
      await work(controller.signal, (message) => {
        if (mounted.current) setProgress(message);
      });
      succeeded = true;
    } catch (error) {
      // The engine rejects with a coded, user-safe message (memory limit,
      // internal error, unsupported file); those are shown as they are,
      // because "could not complete" hides the one fact that helps.
      const coded =
        error instanceof Error && "code" in error && typeof error.message === "string" && error.message.length < 240
          ? error.message
          : null;
      if (mounted.current)
        Alert.alert(
          controller.signal.aborted ? "Cancelled" : "Could not complete",
          controller.signal.aborted
            ? "Your saved files and original documents are safe."
            : coded ??
              "Check the selected file, available storage, and entered values, then try again. Password-protected PDFs must be unlocked before importing.",
        );
    } finally {
      active.current = null;
      if (mounted.current) {
        setBusy(false);
        setProgress("");
      }
      // After the result is on screen, not before: the policy in ads/policy.mjs
      // decides whether this break is one where an ad may appear.
      if (succeeded && mounted.current) void ads.showInterstitial();
    }
  }
  return {
    busy,
    progress,
    run,
    cancel: () => {
      active.current?.abort();
      setProgress("Cancelling after the current step…");
    },
  };
}
export function TaskStatus({ task }: { task: ReturnType<typeof useTask> }) {
  return task.busy ? (
    <Card style={{ gap: 12 }}>
      <Label accessibilityLiveRegion="polite">{task.progress}</Label>
      <Button title="Cancel" secondary onPress={task.cancel} />
    </Card>
  ) : null;
}
export function DocumentPicker({
  title,
  value,
  onSelect,
}: {
  title: string;
  value?: LocalDocument;
  onSelect: (document: LocalDocument) => void;
}) {
  const open = React.useContext(PickerContext);
  const button = useRef<React.ComponentRef<typeof Pressable>>(null);
  return (
    <Button
      secondary
      buttonRef={button}
      title={value ? `${title}: ${value.name}` : title}
      onPress={() => open?.({
        title,
        onSelect,
        restoreFocus: () => {
          if (button.current) AccessibilityInfo.sendAccessibilityEvent(button.current, "focus");
        },
      })}
    />
  );
}
