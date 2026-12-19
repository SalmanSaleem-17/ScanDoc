import { Tabs, router } from "expo-router";
import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, Label, type IconName } from "../../src/components/ui";
import { useTheme } from "../../src/theme/provider";

type Destination = { route: string; title: string; icon: IconName; active: IconName };

const destinations: Destination[] = [
  { route: "index", title: "Home", icon: "home-outline", active: "home" },
  { route: "documents", title: "Documents", icon: "document-text-outline", active: "document-text" },
  { route: "tools", title: "Tools", icon: "grid-outline", active: "grid" },
  { route: "settings", title: "Settings", icon: "settings-outline", active: "settings" },
];

// A flat bar across the full width, five equal columns, with Scan in the
// middle as a blue rounded square. Scan opens the scanner rather than a tab.
// Ads never sit here: the one in-feed placement is the native card at the end
// of each tab screen (src/features/ads/NativeAdCard.tsx).
export default function TabLayout() {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 370 || fontScale >= 1.3;

  const labelStyle = (selected: boolean) => ({
    textAlign: "center" as const,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: selected ? ("700" as const) : ("500" as const),
    color: selected ? colors.blueText : colors.secondary,
  });

  return (
    <Tabs
      screenOptions={{ headerShown: false }}
      tabBar={({ state, navigateToTab }) => {
        const tab = (item: Destination) => {
          const selected = state.routes[state.index].name === item.route;
          return (
            <Pressable
              key={item.route}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={item.title}
              onPress={() => {
                const target = state.routes.find((route) => route.name === item.route);
                if (target) navigateToTab(target.key);
              }}
              style={styles.cell}
            >
              <Icon
                name={selected ? item.active : item.icon}
                color={selected ? colors.blue : colors.secondary}
                size={24}
              />
              <Label numberOfLines={1} style={labelStyle(selected)}>
                {compact && item.route === "documents" ? "Docs" : item.title}
              </Label>
            </Pressable>
          );
        };

        return (
          <View
            style={{
              flexDirection: "row",
              alignItems: "stretch",
              backgroundColor: colors.surface,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: colors.border,
              paddingTop: 6,
              paddingBottom: Math.max(insets.bottom, 6),
              paddingLeft: insets.left,
              paddingRight: insets.right,
            }}
          >
            {destinations.slice(0, 2).map(tab)}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Scan document"
              onPress={() => router.push("/scanner")}
              style={styles.cell}
            >
              <View
                style={{
                  width: 48,
                  height: 42,
                  borderRadius: 13,
                  marginTop: -4,
                  backgroundColor: colors.blue,
                  alignItems: "center",
                  justifyContent: "center",
                  ...Platform.select({
                    android: { elevation: isDark ? 0 : 4 },
                    default: {
                      shadowColor: colors.blue,
                      shadowOpacity: isDark ? 0 : 0.3,
                      shadowRadius: 8,
                      shadowOffset: { width: 0, height: 3 },
                    },
                  }),
                }}
              >
                <Icon name="scan-outline" color={colors.onBlue} size={26} />
              </View>
              <Label numberOfLines={1} style={labelStyle(true)}>
                Scan
              </Label>
            </Pressable>
            {destinations.slice(2).map(tab)}
          </View>
        );
      }}
    >
      {destinations.map((item) => (
        <Tabs.Screen key={item.route} name={item.route} options={{ title: item.title }} />
      ))}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  cell: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 56, gap: 4 },
});
