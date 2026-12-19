import { useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Image, PanResponder, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { Button, Header, IconAction, IconButton, Label } from "../../components/ui";
import { useTheme } from "../../theme/provider";
import { placeBox, strokesPath, type Signature } from "./strokes.mjs";

export type Mark =
  | { kind: "signature"; signature: Signature; color: string; weight: number }
  | { kind: "stamp"; text: string; color: string; aspect: number };

export type Box = [number, number, number, number];

const MIN_WIDTH = 0.1;
const MAX_WIDTH = 0.9;

/** How the mark will look, at the size it has on the preview. */
export function MarkPreview({ mark, width, height }: { mark: Mark; width: number; height: number }) {
  if (mark.kind === "signature")
    return (
      <Svg width={width} height={height}>
        <Path
          d={strokesPath(mark.signature.strokes, width, height)}
          stroke={mark.color}
          // The engine draws the pen at this share of the box width.
          strokeWidth={Math.max(1, width * 0.012 * mark.weight)}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </Svg>
    );
  const line = Math.max(1, height * 0.07);
  return (
    <View
      style={{
        width,
        height,
        borderWidth: line,
        borderColor: mark.color,
        borderRadius: height * 0.16,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: line * 1.5,
        opacity: 0.88,
      }}
    >
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        allowFontScaling={false}
        style={{ color: mark.color, fontWeight: "700", fontSize: height * 0.5, lineHeight: height * 0.62, includeFontPadding: false }}
      >
        {mark.text}
      </Text>
    </View>
  );
}

/**
 * The page with the signature or stamp on it: drag to move, buttons to
 * resize, then apply. Nothing here scrolls, so a drag is always a drag.
 * Positions are fractions of the page, so what is shown is what the engine
 * draws on the full-size page.
 */
export function Placement({
  pageUri,
  title,
  mark,
  applyTitle,
  onClose,
  onApply,
}: {
  pageUri: string;
  title: string;
  mark: Mark;
  applyTitle: string;
  onClose: () => void;
  onApply: (box: Box) => void;
}) {
  const { colors } = useTheme();
  const aspect = mark.kind === "signature" ? mark.signature.aspect : mark.aspect;
  const [ratio, setRatio] = useState<number>();
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [center, setCenter] = useState({ x: 0.68, y: 0.82 });
  const [width, setWidth] = useState(mark.kind === "signature" ? 0.36 : 0.32);

  useEffect(() => {
    let active = true;
    Image.getSize(
      pageUri,
      (w, h) => active && setRatio(w > 0 && h > 0 ? w / h : 595 / 842),
      () => active && setRatio(595 / 842),
    );
    return () => {
      active = false;
    };
  }, [pageUri]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);

  // The page as large as the space allows, keeping its shape.
  const pageWidth = ratio && area.width ? Math.min(area.width, area.height * ratio) : 0;
  const pageHeight = ratio && pageWidth ? pageWidth / ratio : 0;
  const shown = useRef({ width: 0, height: 0 });
  shown.current = { width: pageWidth, height: pageHeight };
  const origin = useRef({ x: 0, y: 0 });

  const responder = useMemo(() => {
    const move = (pageX: number, pageY: number) => {
      const { width: w, height: h } = shown.current;
      if (!w || !h) return;
      setCenter({
        x: Math.max(0, Math.min(1, (pageX - origin.current.x) / w)),
        y: Math.max(0, Math.min(1, (pageY - origin.current.y) / h)),
      });
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        const { pageX, pageY, locationX, locationY } = event.nativeEvent;
        origin.current = { x: pageX - locationX, y: pageY - locationY };
        move(pageX, pageY);
      },
      onPanResponderMove: (event) => move(event.nativeEvent.pageX, event.nativeEvent.pageY),
    });
  }, []);

  const box = ratio ? placeBox(center.x, center.y, width, aspect, ratio) : null;
  const resize = (delta: number) =>
    setWidth((current) => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round((current + delta) * 100) / 100)));
  return (
    <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
      <SafeAreaView style={{ flex: 1, padding: 20, gap: 12 }} edges={["top", "bottom", "left", "right"]}>
        <Header
          title={title}
          subtitle="Drag it into place, then apply."
          action={<IconButton name="close-outline" label="Close" onPress={onClose} />}
        />
        <View
          style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
          onLayout={(event) => {
            const { width: w, height: h } = event.nativeEvent.layout;
            setArea({ width: w, height: h });
          }}
        >
          {pageWidth > 0 && box ? (
            <View
              {...responder.panHandlers}
              accessibilityLabel="Page preview. Drag to move the mark."
              style={{
                width: pageWidth,
                height: pageHeight,
                backgroundColor: "#FFFFFF",
                borderWidth: 1,
                borderColor: colors.border,
                overflow: "hidden",
              }}
            >
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <Image source={{ uri: pageUri }} resizeMode="stretch" style={{ width: "100%", height: "100%" }} />
                <View
                  style={{
                    position: "absolute",
                    left: box[0] * pageWidth,
                    top: box[1] * pageHeight,
                    width: box[2] * pageWidth,
                    height: box[3] * pageHeight,
                  }}
                >
                  <MarkPreview mark={mark} width={box[2] * pageWidth} height={box[3] * pageHeight} />
                  <View
                    style={[
                      StyleSheet.absoluteFill,
                      { margin: -3, borderWidth: 1, borderStyle: "dashed", borderColor: "#075FE4", borderRadius: 4 },
                    ]}
                  />
                </View>
              </View>
            </View>
          ) : (
            <Label>Opening the page…</Label>
          )}
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <IconAction name="remove-outline" title="Smaller" disabled={width <= MIN_WIDTH} onPress={() => resize(-0.04)} />
          <IconAction name="add-outline" title="Larger" disabled={width >= MAX_WIDTH} onPress={() => resize(0.04)} />
        </View>
        <Button title={applyTitle} icon="checkmark-outline" disabled={!box} onPress={() => box && onApply(box)} />
      </SafeAreaView>
    </View>
  );
}
