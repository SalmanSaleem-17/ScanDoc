import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { Icon, Label } from "../../components/ui";
import { runEngine } from "../../services/engine";
import { noEnhancement, pageFilters, type PageEditRecipe, type PageEnhancement, type PageFilter } from "../../services/pageEdits";

const foreground = "#FFFFFF";
const muted = "#C4D5EB";
const accent = "#6BE3FF";
const panel = "#10233E";
const presets: Record<PageFilter, [string, string]> = {
  none: ["Original", "Keep the source colors and tones."],
  auto: ["Auto enhance", "Add mild contrast to a typical scan."],
  color: ["Color", "Bring out colored notes, stamps and highlights."],
  gray: ["Grayscale", "Remove color while keeping soft tones."],
  bw: ["Text B&W", "Produce high-contrast text on a white page."],
  light: ["Brighten", "Lift a dark page or soft shadows."],
};

type NativeResult = Awaited<ReturnType<typeof runEngine>>;
function usePreview(operation: "edit" | "editPreviews", payload: object | undefined, delay = 0) {
  const key = payload ? JSON.stringify(payload) : undefined;
  const retained = useRef<NativeResult | undefined>(undefined);
  const [preview, setPreview] = useState<{ key: string; result: NativeResult }>();
  const [failed, setFailed] = useState<string>();
  const [attempt, retry] = useState(0);

  useEffect(() => () => { retained.current?.clean(); }, []);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void runEngine(operation, JSON.parse(key), { signal: controller.signal })
        .then((result) => {
          if (controller.signal.aborted) { result.clean(); return; }
          const previous = retained.current;
          retained.current = result;
          setPreview({ key, result });
          setFailed(undefined);
          previous?.clean();
        })
        .catch(() => { if (!controller.signal.aborted) setFailed(key); });
    }, delay);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [attempt, delay, key, operation]);

  return {
    result: preview?.result,
    pending: key !== undefined && preview?.key !== key && failed !== key,
    failed: key !== undefined && failed === key,
    retry: () => { setFailed(undefined); retry((current) => current + 1); },
  };
}

export function useRotatedPage(uri: string | undefined, rotation: PageEditRecipe["rotation"]) {
  const preview = usePreview("edit", uri && rotation ? { uri, rotation, maxEdge: 1600 } : undefined);
  return { ...preview, uri: rotation ? preview.result?.uri : uri };
}

function ZoomablePage({ uri, label, children }: React.PropsWithChildren<{ uri?: string; label: string }>) {
  const scale = useSharedValue(1);
  const startScale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const width = useSharedValue(0);
  const height = useSharedValue(0);
  const zoom = () => {
    "worklet";
    scale.value = withTiming(scale.value > 1.1 ? 1 : 2);
    x.value = withTiming(0);
    y.value = withTiming(0);
  };
  const pinch = Gesture.Pinch()
    .onBegin(() => { startScale.value = scale.value; })
    .onUpdate((event) => { scale.value = Math.max(1, Math.min(3, startScale.value * event.scale)); })
    .onEnd(() => {
      const horizontal = width.value * (scale.value - 1) / 2;
      const vertical = height.value * (scale.value - 1) / 2;
      x.value = withTiming(Math.max(-horizontal, Math.min(horizontal, x.value)));
      y.value = withTiming(Math.max(-vertical, Math.min(vertical, y.value)));
    });
  const pan = Gesture.Pan().maxPointers(1)
    .onBegin(() => { startX.value = x.value; startY.value = y.value; })
    .onUpdate((event) => {
      const horizontal = width.value * (scale.value - 1) / 2;
      const vertical = height.value * (scale.value - 1) / 2;
      x.value = Math.max(-horizontal, Math.min(horizontal, startX.value + event.translationX));
      y.value = Math.max(-vertical, Math.min(vertical, startY.value + event.translationY));
    });
  const twice = Gesture.Tap().numberOfTaps(2).onEnd((_event, success) => { if (success) zoom(); });
  const transform = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] }));

  return (
    <View onLayout={(event) => { width.value = event.nativeEvent.layout.width; height.value = event.nativeEvent.layout.height; }} style={styles.preview}>
      <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, twice)}>
        <View style={StyleSheet.absoluteFill}>
          {uri && <Animated.View style={[StyleSheet.absoluteFill, transform]}><Image accessibilityLabel="Straightened page preview" source={{ uri }} resizeMode="contain" style={styles.full} /></Animated.View>}
        </View>
      </GestureDetector>
      <View pointerEvents="box-none" style={styles.previewActions}>
        <Label style={styles.previewBadge}>{label}</Label>
        <Pressable accessibilityRole="button" accessibilityLabel="Toggle preview zoom" onPress={zoom} style={styles.zoom}>
          <Icon name="search-outline" color={foreground} size={18} />
        </Pressable>
      </View>
      {children}
    </View>
  );
}

function Adjustment({ label, value, min, onChange, disabled }: {
  label: string; value: number; min: number; onChange: (value: number) => void; disabled: boolean;
}) {
  const [width, setWidth] = useState(0);
  const change = (next: number) => {
    if (!disabled) onChange(Math.round(Math.max(min, Math.min(1, next)) * 20) / 20);
  };
  const percent = Math.round(value * 100);
  const fill = `${((value - min) / (1 - min)) * 100}%` as const;
  return (
    <View accessible accessibilityRole="adjustable" accessibilityLabel={label} accessibilityState={{ disabled }}
      accessibilityValue={{ min: min * 100, max: 100, now: percent }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) => change(value + (event.nativeEvent.actionName === "increment" ? 0.05 : -0.05))}
      style={styles.adjustment}>
      <Label style={styles.adjustmentTitle}>{label}</Label>
      <Pressable disabled={disabled} accessibilityLabel={`Decrease ${label.toLowerCase()}`} onPress={() => change(value - 0.05)} style={styles.adjustmentAction}>
        <Icon name="remove-outline" color={foreground} size={17} />
      </Pressable>
      <Pressable disabled={disabled} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onPress={(event) => { if (width) change(min + (1 - min) * event.nativeEvent.locationX / width); }} style={styles.trackTouch}>
        <View pointerEvents="none" style={styles.track}><View style={[styles.fill, { width: fill }]} /></View>
      </Pressable>
      <Pressable disabled={disabled} accessibilityLabel={`Increase ${label.toLowerCase()}`} onPress={() => change(value + 0.05)} style={styles.adjustmentAction}>
        <Icon name="add-outline" color={foreground} size={17} />
      </Pressable>
      <Label style={styles.adjustmentValue}>{percent}%</Label>
    </View>
  );
}

export function EnhanceEditor({ uri, recipe, onChange, disabled }: {
  uri: string; recipe: PageEditRecipe; onChange: (change: PageEnhancement) => void; disabled: boolean;
}) {
  const [before, setBefore] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const geometry = { uri, corners: recipe.corners, rotation: recipe.rotation };
  const enhanced = recipe.filter !== "none" || recipe.brightness !== 0 || recipe.contrast !== 0;
  const original = usePreview("edit", { ...geometry, maxEdge: 1350 });
  const processed = usePreview("edit", enhanced ? { ...geometry, ...recipe, maxEdge: 1350 } : undefined, 130);
  const thumbnails = usePreview("editPreviews", { ...geometry, maxEdge: 240, filters: pageFilters }, 180);
  const current = before || !enhanced ? original : processed;

  function update(change: Partial<PageEnhancement>) {
    onChange({ filter: recipe.filter, strength: recipe.strength, brightness: recipe.brightness, contrast: recipe.contrast, ...change });
    setBefore(false);
  }

  return (
    <>
      <ZoomablePage uri={current.result?.uri ?? original.result?.uri} label={before || !enhanced ? "Before" : "After"}>
        {current.pending && <View pointerEvents="none" style={styles.loading}><ActivityIndicator color={accent} /></View>}
        {current.failed && (<View style={styles.previewError}>
          <Label style={styles.caption}>Could not generate this preview.</Label>
          <Pressable onPress={current.retry} accessibilityRole="button" style={styles.textButton}><Label style={styles.actionText}>Retry</Label></Pressable>
        </View>)}
      </ZoomablePage>
      <View style={styles.controlRow}>
        <Pressable accessibilityRole="switch" accessibilityLabel="Show before enhancement"
          accessibilityState={{ checked: before, disabled: disabled || !enhanced }} disabled={disabled || !enhanced}
          onPress={() => setBefore(!before)} style={[styles.textButton, (!enhanced || disabled) && styles.disabled]}>
          <Icon name="contrast-outline" size={18} color={accent} />
          <Label style={styles.actionText}>{before ? "Show after" : "Show before"}</Label>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: adjust }} onPress={() => setAdjust(!adjust)} style={styles.textButton}>
          <Icon name="options-outline" size={18} color={accent} />
          <Label style={styles.actionText}>{adjust ? "Hide adjustments" : "Adjust"}</Label>
        </Pressable>
      </View>
      {adjust ? (
        <View style={styles.adjustments}>
          {recipe.filter !== "none" && <Adjustment label="Strength" value={recipe.strength} min={0} disabled={disabled} onChange={(strength) => update({ strength })} />}
          <Adjustment label="Brightness" value={recipe.brightness} min={-1} disabled={disabled} onChange={(brightness) => update({ brightness })} />
          <Adjustment label="Contrast" value={recipe.contrast} min={-1} disabled={disabled} onChange={(contrast) => update({ contrast })} />
          <Pressable accessibilityRole="button" disabled={disabled || !enhanced} onPress={() => update(noEnhancement)} style={styles.textButton}>
            <Label style={[styles.actionText, (!enhanced || disabled) && styles.disabled]}>Reset enhancement</Label>
          </Pressable>
        </View>
      ) : (
        <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} accessibilityLabel="Page filters">
            {pageFilters.map((filter, index) => {
              const selected = filter === recipe.filter;
              const thumbnail = thumbnails.result?.uris?.[index];
              return (
                <Pressable key={filter} accessibilityRole="radio" accessibilityLabel={presets[filter][0]} accessibilityHint={presets[filter][1]}
                  accessibilityState={{ checked: selected, disabled }} disabled={disabled}
                  onPress={() => update(filter === "none" ? noEnhancement : { filter, strength: 1 })} style={styles.filter}>
                  <View style={[styles.thumbnail, selected && styles.thumbnailSelected]}>
                    {thumbnail ? <Image source={{ uri: thumbnail }} resizeMode="contain" style={styles.full} /> : <Icon name="document-outline" color={muted} size={22} />}
                    {selected && <View style={styles.selected}><Icon name="checkmark" size={14} color={panel} /></View>}
                  </View>
                  <Label style={[styles.filterName, selected && styles.filterNameSelected]}>{presets[filter][0]}</Label>
                </Pressable>
              );
            })}
          </ScrollView>
          {thumbnails.failed ? <Pressable onPress={thumbnails.retry} accessibilityRole="button" style={styles.textButton}>
            <Label style={styles.actionText}>Retry filter thumbnails</Label>
          </Pressable> : <Label style={styles.caption}>{presets[recipe.filter][1]}</Label>}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  preview: { flex: 1, minHeight: 100, marginHorizontal: 16, borderRadius: 14, backgroundColor: "#061328", overflow: "hidden" },
  full: { width: "100%", height: "100%" },
  previewActions: { position: "absolute", left: 10, right: 10, top: 10, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  previewBadge: { backgroundColor: "#10233EEA", borderRadius: 20, paddingHorizontal: 12, paddingVertical: 4, color: foreground, fontWeight: "600", fontSize: 12, lineHeight: 18 },
  zoom: { width: 48, height: 48, alignItems: "center", justifyContent: "center", backgroundColor: "#10233EEA", borderRadius: 24 },
  loading: { ...StyleSheet.absoluteFill, justifyContent: "center", alignItems: "center" },
  previewError: { ...StyleSheet.absoluteFill, justifyContent: "center", alignItems: "center", backgroundColor: "#061328C8" },
  controlRow: { paddingHorizontal: 16, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  textButton: { minHeight: 44, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 7 },
  actionText: { color: accent, fontSize: 13, fontWeight: "600" },
  disabled: { opacity: 0.48 },
  filters: { paddingHorizontal: 16, gap: 10, alignItems: "flex-start" },
  filter: { width: 81, alignItems: "center", gap: 4 },
  thumbnail: { width: 81, height: 64, alignItems: "center", justifyContent: "center", borderRadius: 8, borderWidth: 2, borderColor: "#304663", backgroundColor: panel, overflow: "hidden" },
  thumbnailSelected: { borderColor: accent },
  selected: { position: "absolute", right: 3, bottom: 3, width: 20, height: 20, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: accent },
  filterName: { color: muted, fontSize: 11, lineHeight: 15, textAlign: "center" },
  filterNameSelected: { color: accent, fontWeight: "700" },
  caption: { minHeight: 20, marginHorizontal: 16, marginVertical: 4, color: muted, fontSize: 12, lineHeight: 17, textAlign: "center" },
  adjustments: { paddingHorizontal: 16 },
  adjustment: { flexDirection: "row", alignItems: "center" },
  adjustmentTitle: { flex: 1, flexBasis: 68, flexShrink: 0, color: foreground, fontSize: 12 },
  adjustmentValue: { minWidth: 42, color: foreground, fontSize: 11, textAlign: "right" },
  adjustmentAction: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  trackTouch: { flex: 3, height: 44, justifyContent: "center" },
  track: { height: 6, backgroundColor: panel, borderRadius: 3, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 3, backgroundColor: accent },
});
