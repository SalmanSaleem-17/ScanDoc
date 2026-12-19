import { useCallback, useEffect, useRef, useState, type ComponentType, type Ref } from "react";
import { ActivityIndicator, AppState, Image, Pressable, StyleSheet, View, type ViewProps } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { CameraView } from "expo-camera";
import { requireNativeView } from "expo";
import { useIsFocused } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { NavigationBar } from "expo-navigation-bar";
import { Icon, Label, type IconName } from "../../components/ui";
import { hasLiveDetection } from "../../services/engine";
import { pageUri } from "../../services/workspace";
import type { ScanSession } from "./useScanSession";

type Detection = {
  state: string;
  guidance: string;
  progress: number;
  captureReady: boolean;
  confidence: number;
  sharpness: number;
  brightness: number;
  coverage: number;
  motion: number;
  processingMs: number;
  analysisFps: number;
};

type CameraHandle = {
  capture(automatic: boolean): Promise<{ uri: string; corners?: number[] }>;
};
type CameraProps = ViewProps & {
  ref?: Ref<CameraHandle>;
  active: boolean;
  flash: string;
  onReady: () => void;
  onError: (event: { nativeEvent?: { message?: string } }) => void;
  onDetection: (event: { nativeEvent: Detection }) => void;
};

const NativeCamera = (hasLiveDetection ? requireNativeView("ScanDocEngine") : View) as ComponentType<CameraProps>;
const PREVIEW_WATCHDOG_MS = __DEV__ ? 60_000 : 20_000;
const CAPTURE_MODE_KEY = "scandoc.scanner.capture-mode";
const GRID_KEY = "scandoc.scanner.grid";
const guidance: Record<string, string> = {
  SEARCHING: "Fit all four corners in the frame",
  NEXT_PAGE: "Turn or lift the page, or tap the shutter",
  MOVE_CLOSER: "Move closer",
  MOVE_FARTHER: "Move farther away",
  FIT_DOCUMENT: "Fit the whole document in view",
  HOLD_STEADY: "Hold the phone steady",
  MORE_LIGHT: "Turn on the flashlight or add light",
  REDUCE_GLARE: "Tilt slightly to reduce glare",
  REDUCE_ANGLE: "Hold the phone above the page",
};
const lightOptions = [
  { id: "off", title: "Light off", icon: "flash-off-outline" },
  { id: "torch", title: "Flashlight", icon: "flashlight-outline" },
  { id: "auto", title: "Flash automatically", icon: "flash-outline" },
  { id: "on", title: "Flash on capture", icon: "flash" },
] as const;
type Light = typeof lightOptions[number]["id"];

export default function LiveScanner({ session, onUnavailable, onClose }: {
  session: ScanSession;
  onUnavailable: () => void;
  onClose: () => void;
}) {
  const native = useRef<CameraHandle>(null);
  const basic = useRef<CameraView>(null);
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === "active");
  const [live, setLive] = useState(hasLiveDetection);
  const [ready, setReady] = useState(false);
  const [automatic, setAutomatic] = useState(true);
  const [modeLoaded, setModeLoaded] = useState(false);
  // Rule-of-thirds lines over the preview, for squaring the page by eye.
  const [grid, setGrid] = useState(false);
  const [light, setLight] = useState<Light>("off");
  const [lightMenu, setLightMenu] = useState(false);
  const [detection, setDetection] = useState<Detection>();
  const [debug, setDebug] = useState(false);
  const cameraActive = active && focused;
  const autoEnabled = live && automatic && modeLoaded && !session.isRetaking && !lightMenu;
  const activeLight = lightOptions.find((item) => item.id === light) ?? lightOptions[0];
  // The low-light reading flickers from frame to frame, so the flashlight offer
  // stays up for a few seconds after the last dark frame instead of blinking.
  const dark = live && detection?.guidance === "MORE_LIGHT";
  const [offerTorch, setOfferTorch] = useState(false);
  useEffect(() => {
    if (dark) { setOfferTorch(true); return; }
    const timer = setTimeout(() => setOfferTorch(false), 4000);
    return () => clearTimeout(timer);
  }, [dark]);

  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => setActive(state === "active"));
    let mounted = true;
    void AsyncStorage.getItem(CAPTURE_MODE_KEY).then((value) => {
      if (mounted && value === "manual") setAutomatic(false);
    }).catch(() => {}).finally(() => {
      if (mounted) setModeLoaded(true);
    });
    void AsyncStorage.getItem(GRID_KEY).then((value) => {
      if (mounted && value === "on") setGrid(true);
    }).catch(() => {});
    return () => { mounted = false; listener.remove(); };
  }, []);

  useEffect(() => {
    if (!cameraActive) {
      setReady(false);
      setDetection(undefined);
      setLightMenu(false);
    }
  }, [cameraActive]);

  const useManualCamera = useCallback(() => {
    setReady(false);
    setDetection(undefined);
    setLight((previous) => previous === "torch" ? previous : "off");
    setLightMenu(false);
    setLive(false);
  }, []);

  useEffect(() => {
    if (!cameraActive || ready) return;
    const timeout = setTimeout(live ? useManualCamera : onUnavailable, PREVIEW_WATCHDOG_MS);
    return () => clearTimeout(timeout);
  }, [cameraActive, ready, live, useManualCamera, onUnavailable]);

  function selectMode(value: boolean) {
    setAutomatic(value);
    void AsyncStorage.setItem(CAPTURE_MODE_KEY, value ? "auto" : "manual").catch(() => {});
  }

  function toggleGrid() {
    const next = !grid;
    setGrid(next);
    void AsyncStorage.setItem(GRID_KEY, next ? "on" : "off").catch(() => {});
  }

  function capture(auto = false) {
    if (!ready || !cameraActive || lightMenu) return;
    if (live && native.current) {
      const camera = native.current;
      void session.capture(() => camera.capture(auto), auto);
    } else if (basic.current) {
      const camera = basic.current;
      void session.capture(async () => {
        const photo = await camera.takePictureAsync({ quality: 0.95 });
        if (!photo) throw new Error("No photo was captured.");
        return photo;
      }, false);
    }
  }

  const progress = autoEnabled && !session.busy ? detection?.progress ?? 0 : 0;
  let cameraMessage = "Tap the shutter when ready";
  if (session.busy) cameraMessage = session.operation;
  else if (!ready) cameraMessage = "Opening camera…";
  else if (session.isRetaking) cameraMessage = "Line up the page and tap the shutter";
  else if (progress > 0) cameraMessage = "Hold still. Capturing automatically…";
  else if (live && (autoEnabled || detection?.guidance !== "NEXT_PAGE"))
    cameraMessage = guidance[detection?.guidance ?? "SEARCHING"] ?? cameraMessage;
  if (dark && light === "torch" && cameraMessage === guidance.MORE_LIGHT) cameraMessage = "Still dark. Move to brighter light";
  const showGuide = ready && !session.busy && (!live || !detection || detection.state === "SEARCHING");
  const showTorchOffer = offerTorch && light === "off" && ready && cameraActive && !session.busy && !lightMenu;

  return (
    <SafeAreaView style={styles.screen}>
      {focused && <StatusBar style="light" />}
      {focused && <NavigationBar style="light" />}
      <View style={styles.toolbar}>
        <Action title="Close scanner" icon="close" hideTitle disabled={session.busy} onPress={onClose} />
        <Pressable accessibilityRole="header" onLongPress={__DEV__ ? () => setDebug((previous) => !previous) : undefined} style={styles.heading}>
          <Label style={styles.title}>{session.isRetaking ? "Retake page" : "Scan document"}</Label>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={activeLight.title}
          accessibilityHint="Opens lighting options"
          accessibilityState={{ expanded: lightMenu, disabled: session.busy }}
          disabled={session.busy}
          onPress={() => setLightMenu((previous) => !previous)}
          style={styles.action}
        >
          <Icon name={activeLight.icon} color={light === "off" ? "#FFFFFF" : "#17D7FF"} />
          <Label style={styles.small}>Light</Label>
        </Pressable>
      </View>
      <View style={styles.modes}>
        {live ? (
          <View accessibilityRole="radiogroup" style={styles.segmented}>
            <Mode title="Auto" selected={automatic} disabled={!modeLoaded || session.busy} onPress={() => selectMode(true)} />
            <Mode title="Manual" selected={!automatic} disabled={!modeLoaded || session.busy} onPress={() => selectMode(false)} />
          </View>
        ) : (
          <Label style={[styles.small, styles.manualNote]}>Manual camera · check edges after capture</Label>
        )}
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel="Grid lines"
          accessibilityState={{ checked: grid }}
          onPress={toggleGrid}
          style={styles.gridToggle}
        >
          <Icon name="grid-outline" size={20} color={grid ? "#17D7FF" : "#FFFFFF"} />
          <Label style={styles.small}>Grid</Label>
        </Pressable>
      </View>
      <View style={styles.preview}>
        {live ? (
          <NativeCamera
            ref={native}
            style={StyleSheet.absoluteFill}
            active={cameraActive}
            flash={light}
            onReady={() => { if (cameraActive) setReady(true); }}
            onError={({ nativeEvent }) => {
              if (__DEV__) console.warn("[LiveScanner] native camera error:", nativeEvent?.message);
              useManualCamera();
            }}
            onDetection={({ nativeEvent: next }) => {
              if (!cameraActive) return;
              setDetection((previous) => !debug && previous?.state === next.state &&
                previous.guidance === next.guidance && Math.abs(previous.progress - next.progress) < 0.04
                ? previous : next);
              if (next.captureReady && autoEnabled) capture(true);
            }}
          />
        ) : cameraActive && (
          <CameraView
            ref={basic}
            facing="back"
            enableTorch={light === "torch"}
            onCameraReady={() => setReady(true)}
            onMountError={onUnavailable}
            style={StyleSheet.absoluteFill}
          />
        )}
        {grid && ready && (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <View style={[styles.gridLine, { left: "33.333%", top: 0, bottom: 0, width: 1 }]} />
            <View style={[styles.gridLine, { left: "66.667%", top: 0, bottom: 0, width: 1 }]} />
            <View style={[styles.gridLine, { top: "33.333%", left: 0, right: 0, height: 1 }]} />
            <View style={[styles.gridLine, { top: "66.667%", left: 0, right: 0, height: 1 }]} />
          </View>
        )}
        {showGuide && <FrameGuide />}
        {__DEV__ && debug && detection && (
          <View pointerEvents="none" style={styles.debug}>
            <Label style={styles.small}>{`CV ${detection.analysisFps.toFixed(1)} fps · ${detection.processingMs} ms
Confidence ${detection.confidence.toFixed(2)} · Motion ${detection.motion.toFixed(3)}
Sharpness ${detection.sharpness.toFixed(0)} · Light ${detection.brightness.toFixed(2)}
Coverage ${detection.coverage.toFixed(2)} · ${detection.state}`}</Label>
          </View>
        )}
        {showTorchOffer && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Turn on flashlight"
            onPress={() => { setLight("torch"); setOfferTorch(false); }}
            style={styles.torchOffer}
          >
            <Icon name="flashlight-outline" size={18} color="#07111F" />
            <Label style={styles.torchOfferText}>Turn on flashlight</Label>
          </Pressable>
        )}
        <View pointerEvents="none" style={styles.guidance}>
          {!ready && !session.busy && <ActivityIndicator color="#17D7FF" size="small" />}
          <Label accessibilityLiveRegion="polite" style={styles.guidanceText}>{cameraMessage}</Label>
        </View>
      </View>
      <View style={styles.controls}>
        <View style={styles.captureRow}>
          <View style={styles.side}>
            <Action title="Import photos" icon="images-outline" disabled={session.busy || session.isRetaking} onPress={() => void session.gallery()} />
          </View>
          <Shutter progress={progress} disabled={!ready || !cameraActive || session.busy} onPress={() => capture()} />
          <View style={styles.side}>
            {session.isRetaking ? (
              <Action title="Cancel retake" icon="close-circle-outline" disabled={session.busy} onPress={session.cancelRetake} />
            ) : (
              <Action title={session.pages.length ? `Review pages (${session.pages.length})` : "Review pages"} icon="layers-outline" disabled={!session.pages.length || session.busy} onPress={session.review} />
            )}
          </View>
        </View>
        {(session.latestPage || session.confirmation) && !session.isRetaking && (
          <View style={styles.review}>
            {session.latestPage && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={session.needsCropReview ? "Review the crop on the latest page" : "Edit latest page"}
                accessibilityState={{ disabled: session.busy }}
                disabled={session.busy}
                onPress={session.editLatest}
                style={styles.thumbnailButton}
              >
                <Image source={{ uri: pageUri(session.latestPage) }} resizeMethod="resize" resizeMode="cover" style={styles.thumbnail} />
              </Pressable>
            )}
            <Label accessibilityLiveRegion="polite" style={[styles.small, styles.confirmation]}>
              {session.confirmation || `${session.pages.length} ${session.pages.length === 1 ? "page in draft" : "pages in draft"}`}
            </Label>
            {session.lastShot && <Action title="Retake" icon="camera-reverse-outline" compact disabled={session.busy} onPress={session.retake} />}
            {session.canUndo && <Action title="Undo" icon="arrow-undo-outline" compact disabled={session.busy} onPress={() => void session.undo()} />}
            {session.canRetryPhotos && <Action title="Retry photos" icon="refresh-outline" compact disabled={session.busy} onPress={() => void session.retryPhotos()} />}
          </View>
        )}
      </View>
      {lightMenu && (
        <View style={styles.menuOverlay}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Close lighting options" onPress={() => setLightMenu(false)} />
          <View accessibilityRole="radiogroup" style={styles.menu}>
            {(live ? lightOptions : lightOptions.slice(0, 2)).map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: light === item.id }}
                onPress={() => { setLight(item.id); setLightMenu(false); }}
                style={styles.menuItem}
              >
                <Icon name={item.icon} size={19} color={light === item.id ? "#17D7FF" : "#FFFFFF"} />
                <Label style={styles.menuLabel}>{item.title}</Label>
                {light === item.id && <Icon name="checkmark" size={18} color="#17D7FF" />}
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

function Mode({ title, selected, disabled, onPress }: {
  title: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.mode, selected && styles.modeSelected]}
    >
      {selected && <Icon name="checkmark" color="#07111F" size={15} />}
      <Label style={[styles.modeLabel, selected && styles.modeLabelSelected]}>{title}</Label>
    </Pressable>
  );
}

function Action({ title, icon, disabled = false, hideTitle = false, compact = false, onPress }: {
  title: string;
  icon: IconName;
  disabled?: boolean;
  hideTitle?: boolean;
  compact?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        compact && styles.actionCompact,
        (disabled || pressed) && { opacity: disabled ? 0.45 : 0.7 },
      ]}
    >
      <Icon name={icon} size={compact ? 18 : 22} color="#FFFFFF" />
      {!hideTitle && <Label style={styles.small}>{title}</Label>}
    </Pressable>
  );
}

function Shutter({ progress, disabled, onPress }: {
  progress: number;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <View style={styles.shutterArea}>
      <View
        accessible={progress > 0}
        accessibilityElementsHidden={progress <= 0}
        importantForAccessibility={progress > 0 ? "yes" : "no-hide-descendants"}
        accessibilityRole="progressbar"
        accessibilityLabel="Automatic capture progress"
        accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      >
        {Array.from({ length: 24 }, (_, index) => (
          <View key={index} style={[styles.ringTick, { transform: [{ rotate: `${index * 15}deg` }] }]}>
            <View style={[styles.ringMark, index < progress * 24 && styles.ringMarkActive]} />
          </View>
        ))}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Capture document"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [styles.shutter, (disabled || pressed) && { opacity: disabled ? 0.5 : 0.72 }]}
      >
        <View style={styles.shutterInner} />
      </Pressable>
    </View>
  );
}

function FrameGuide() {
  return (
    <View pointerEvents="none" style={styles.frame}>
      <View style={[styles.corner, styles.topLeft]} />
      <View style={[styles.corner, styles.topRight]} />
      <View style={[styles.corner, styles.bottomLeft]} />
      <View style={[styles.corner, styles.bottomRight]} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#07111F" },
  toolbar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8 },
  heading: { flex: 1, alignItems: "center" },
  title: { color: "#FFFFFF", fontWeight: "700", fontSize: 18, textAlign: "center" },
  small: { color: "#D9E5F4", fontSize: 12, lineHeight: 16, textAlign: "center" },
  modes: { minHeight: 48, alignItems: "center", justifyContent: "center", marginBottom: 7 },
  segmented: { flexDirection: "row", padding: 3, gap: 3, backgroundColor: "#19283B", borderRadius: 24 },
  mode: { minWidth: 88, minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 12, borderRadius: 21 },
  modeSelected: { backgroundColor: "#17D7FF" },
  manualNote: { paddingHorizontal: 66 },
  gridToggle: { position: "absolute", right: 8, top: 0, bottom: 0, minWidth: 54, alignItems: "center", justifyContent: "center", gap: 3 },
  gridLine: { position: "absolute", backgroundColor: "#FFFFFF73" },
  modeLabel: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  modeLabelSelected: { color: "#07111F" },
  preview: { flex: 1, minHeight: 120, overflow: "hidden", backgroundColor: "#101C2E" },
  debug: { position: "absolute", top: 8, left: 8, padding: 8, backgroundColor: "#07111FDD" },
  guidance: { position: "absolute", bottom: 12, flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "center", maxWidth: "92%", paddingVertical: 9, paddingHorizontal: 14, borderRadius: 18, backgroundColor: "#07111FEE" },
  torchOffer: { position: "absolute", bottom: 64, alignSelf: "center", minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 18, borderRadius: 24, backgroundColor: "#17D7FF" },
  torchOfferText: { color: "#07111F", fontSize: 14, fontWeight: "700" },
  guidanceText: { color: "#FFFFFF", fontSize: 14, textAlign: "center", flexShrink: 1, fontWeight: "600" },
  controls: { paddingHorizontal: 12, paddingVertical: 8, maxWidth: 660, width: "100%", alignSelf: "center" },
  captureRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  side: { flex: 1, alignItems: "center" },
  action: { minWidth: 54, minHeight: 48, alignItems: "center", justifyContent: "center", gap: 3, paddingVertical: 4, paddingHorizontal: 5, flexShrink: 1 },
  actionCompact: { minWidth: 48 },
  shutterArea: { width: 82, height: 82, alignItems: "center", justifyContent: "center" },
  shutter: { width: 66, height: 66, borderWidth: 2, borderColor: "#D9E5F4", borderRadius: 33, padding: 4 },
  shutterInner: { flex: 1, backgroundColor: "#FFFFFF", borderRadius: 30 },
  ringTick: { position: "absolute", width: 6, height: 82, top: 0, left: 38 },
  ringMark: { height: 4, borderRadius: 2, backgroundColor: "#34465D" },
  ringMarkActive: { backgroundColor: "#17D7FF" },
  review: { flexDirection: "row", alignItems: "center", minHeight: 52, marginTop: 5, paddingTop: 4, borderTopWidth: StyleSheet.hairlineWidth, borderColor: "#34465D", gap: 8 },
  thumbnailButton: { width: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  thumbnail: { width: 34, height: 42, borderRadius: 5, backgroundColor: "#283A53" },
  confirmation: { flex: 1, textAlign: "left" },
  frame: { position: "absolute", top: "13%", bottom: "15%", left: "13%", right: "13%" },
  corner: { position: "absolute", width: 23, height: 23, borderColor: "#FFFFFFBB" },
  topLeft: { top: 0, left: 0, borderTopWidth: 2, borderLeftWidth: 2, borderTopLeftRadius: 9 },
  topRight: { top: 0, right: 0, borderTopWidth: 2, borderRightWidth: 2, borderTopRightRadius: 9 },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: 2, borderLeftWidth: 2, borderBottomLeftRadius: 9 },
  bottomRight: { bottom: 0, right: 0, borderBottomWidth: 2, borderRightWidth: 2, borderBottomRightRadius: 9 },
  menuOverlay: { ...StyleSheet.absoluteFill, alignItems: "flex-end", paddingTop: 56, paddingRight: 12 },
  menu: { backgroundColor: "#17263A", borderColor: "#34465D", borderWidth: 1, borderRadius: 16, padding: 6, maxWidth: "86%" },
  menuItem: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 10 },
  menuLabel: { color: "#FFFFFF", flexShrink: 1 },
});
