import { useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, PanResponder, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Line, Path } from "react-native-svg";
import { Button, Header, IconAction, IconButton, Label } from "../../components/ui";
import { useTheme } from "../../theme/provider";
import { extendStroke, normalizeSignature, strokesPath, type Signature, type Stroke } from "./strokes.mjs";

/**
 * A full-screen pad to sign on with a finger. It is an overlay with nothing
 * that scrolls, so a stroke is never mistaken for a scroll gesture. The paper
 * is white in both themes: the ink colours are dark.
 */
export function SignaturePad({
  color,
  onClose,
  onDone,
}: {
  color: string;
  onClose: () => void;
  onDone: (signature: Signature) => void;
}) {
  const { colors } = useTheme();
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [current, setCurrent] = useState<Stroke>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const live = useRef<Stroke>([]);
  const bounds = useRef({ width: 0, height: 0 });
  // Where the pad sits on the screen, taken from the first touch of each
  // stroke. Later points use screen coordinates, which stay reliable when the
  // finger slides past the pad's edge.
  const origin = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);

  const responder = useMemo(() => {
    const point = (pageX: number, pageY: number): [number, number] => [
      Math.max(0, Math.min(bounds.current.width, pageX - origin.current.x)),
      Math.max(0, Math.min(bounds.current.height, pageY - origin.current.y)),
    ];
    const finish = () => {
      const stroke = live.current;
      live.current = [];
      setCurrent([]);
      if (stroke.length >= 2) setStrokes((all) => [...all, stroke]);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        const { pageX, pageY, locationX, locationY } = event.nativeEvent;
        origin.current = { x: pageX - locationX, y: pageY - locationY };
        live.current = point(pageX, pageY);
        setCurrent(live.current);
      },
      onPanResponderMove: (event) => {
        const [x, y] = point(event.nativeEvent.pageX, event.nativeEvent.pageY);
        const next = extendStroke(live.current, x, y);
        if (next !== live.current) {
          live.current = next;
          setCurrent(next);
        }
      },
      onPanResponderRelease: finish,
      onPanResponderTerminate: finish,
    });
  }, []);

  const drawn = useMemo(() => strokesPath(strokes), [strokes]);
  const empty = !strokes.length;
  return (
    <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
      <SafeAreaView style={{ flex: 1, padding: 20, gap: 12 }} edges={["top", "bottom", "left", "right"]}>
        <Header
          title="Draw your signature"
          subtitle="Sign with your finger inside the box."
          action={<IconButton name="close-outline" label="Close" onPress={onClose} />}
        />
        <View
          {...responder.panHandlers}
          accessibilityLabel="Signature area"
          onLayout={(event) => {
            const { width, height } = event.nativeEvent.layout;
            bounds.current = { width, height };
            setSize({ width, height });
          }}
          style={{
            flex: 1,
            maxHeight: 360,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: "#FFFFFF",
            overflow: "hidden",
          }}
        >
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {size.width > 0 && (
              <Svg width={size.width} height={size.height}>
                <Line
                  x1={24}
                  x2={size.width - 24}
                  y1={size.height * 0.72}
                  y2={size.height * 0.72}
                  stroke="#C9D1DC"
                  strokeWidth={1.5}
                  strokeDasharray="6 6"
                />
                <Path d={drawn} stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
                {current.length >= 2 && (
                  <Path
                    d={strokesPath([current])}
                    stroke={color}
                    strokeWidth={3}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                )}
              </Svg>
            )}
          </View>
        </View>
        <Label style={{ fontSize: 13, color: colors.secondary }}>
          The signature is kept on this device only, so you can reuse it. You can remove it at any time.
        </Label>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <IconAction
            name="arrow-undo-outline"
            title="Undo stroke"
            disabled={empty}
            onPress={() => setStrokes((all) => all.slice(0, -1))}
          />
          <IconAction name="refresh-outline" title="Clear" disabled={empty} onPress={() => setStrokes([])} />
        </View>
        <Button
          title="Use this signature"
          icon="checkmark-outline"
          disabled={empty}
          onPress={() => {
            const signature = normalizeSignature(strokes);
            if (signature) onDone(signature);
          }}
        />
      </SafeAreaView>
    </View>
  );
}
