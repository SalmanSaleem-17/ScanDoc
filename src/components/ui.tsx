import React from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type TextProps,
  type ViewStyle,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useTheme, type Tone } from "../theme/provider";
export type IconName = React.ComponentProps<typeof Ionicons>["name"];
export function Label({ style, ...props }: TextProps) {
  const { colors } = useTheme();
  return (
    <Text
      {...props}
      style={[{ color: colors.text, fontSize: 15, lineHeight: 22 }, style]}
    />
  );
}
export function Icon({
  name,
  size = 22,
  color,
}: {
  name: IconName;
  size?: number;
  color?: string;
}) {
  const { colors } = useTheme();
  return <Ionicons name={name} size={size} color={color || colors.blue} />;
}
export function Screen({
  children,
  scroll = true,
  tabScreen = false,
  hideFromAccessibility = false,
}: React.PropsWithChildren<{ scroll?: boolean; tabScreen?: boolean; hideFromAccessibility?: boolean }>) {
  const { colors } = useTheme();
  return (
    <SafeAreaView
      edges={tabScreen ? ["top", "left", "right"] : ["top", "bottom", "left", "right"]}
      importantForAccessibility={hideFromAccessibility ? "no-hide-descendants" : "auto"}
      accessibilityElementsHidden={hideFromAccessibility}
      style={{ flex: 1, backgroundColor: colors.background }}
    >
      {scroll ? (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.content, { flex: 1 }]}>{children}</View>
      )}
    </SafeAreaView>
  );
}
export function Header({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.header}>
      <View style={{ flex: 1 }}>
        <Label
          accessibilityRole="header"
          numberOfLines={2}
          style={{
            fontSize: 24,
            lineHeight: 30,
            fontWeight: "700",
            letterSpacing: -0.6,
          }}
        >
          {title}
        </Label>
        {subtitle && (
          <Label
            style={{ color: colors.secondary, marginTop: 1, fontSize: 13, lineHeight: 18 }}
          >
            {subtitle}
          </Label>
        )}
      </View>
      {action}
    </View>
  );
}
/** The app's own header: icon, wordmark and tagline, with round actions. */
export function BrandHeader({
  logo,
  actions,
}: {
  logo: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.header}>
      {logo}
      <View style={{ flex: 1 }}>
        {/* Three header buttons leave little width on a narrow phone, so the
            title shrinks to fit and the subtitle truncates instead of wrapping. */}
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={{ fontSize: 23, lineHeight: 27, fontWeight: "800", letterSpacing: -0.6, color: colors.text }}
        >
          Scan
          <Text style={{ color: colors.blueText }}>Doc</Text>
        </Text>
        <Label numberOfLines={1} style={{ color: colors.secondary, fontSize: 12, lineHeight: 16 }}>
          Scanner, PDF & OCR
        </Label>
      </View>
      {actions}
    </View>
  );
}
export function Button({
  title,
  onPress,
  icon,
  secondary,
  destructive,
  disabled,
  trailingIcon,
  buttonRef,
}: {
  title: string;
  onPress: () => void;
  icon?: IconName;
  secondary?: boolean;
  /** Tinted red: for actions that remove data and cannot be undone. */
  destructive?: boolean;
  disabled?: boolean;
  trailingIcon?: IconName;
  buttonRef?: React.Ref<React.ComponentRef<typeof Pressable>>;
}) {
  const { colors } = useTheme();
  const color = destructive ? colors.danger : secondary ? colors.blueText : colors.onBlue;
  return (
    <Pressable
      ref={buttonRef}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: destructive
            ? colors.dangerTint
            : secondary
              ? colors.tint
              : colors.blue,
          opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
        },
      ]}
    >
      {icon && <Icon name={icon} color={color} size={20} />}
      <Label style={{ color, fontWeight: "600", flexShrink: 1, textAlign: "center" }}>{title}</Label>
      {trailingIcon && <Icon name={trailingIcon} color={color} size={18} />}
    </Pressable>
  );
}
/**
 * A compact action: icon above a short label, for rows of two to four
 * equally weighted actions (share, rename, trash). Full-width Buttons are for
 * the one thing a screen is mainly for.
 */
export function IconAction({
  name,
  title,
  onPress,
  destructive,
  disabled,
  style,
}: {
  name: IconName;
  title: string;
  onPress: () => void;
  destructive?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const { colors } = useTheme();
  const color = destructive ? colors.danger : colors.blueText;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconAction,
        style,
        {
          backgroundColor: destructive ? colors.dangerTint : colors.tint,
          opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
        },
      ]}
    >
      <Icon name={name} color={color} size={22} />
      <Label style={{ color, fontSize: 12, lineHeight: 16, fontWeight: "600", textAlign: "center" }}>
        {title}
      </Label>
    </Pressable>
  );
}
/** Round icon button on a surface disc, as in the screen headers. */
export function IconButton({
  name,
  label,
  onPress,
  plain = false,
  size = 21,
  disabled = false,
}: {
  name: IconName;
  label: string;
  onPress: () => void;
  /** No disc, just the icon (for tight rows). */
  plain?: boolean;
  size?: number;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        !plain && {
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.border,
        },
        { opacity: disabled ? 0.45 : pressed ? 0.7 : 1 },
      ]}
    >
      <Icon name={name} color={colors.text} size={size} />
    </Pressable>
  );
}
export type SheetOption = {
  key: string;
  title: string;
  detail?: string;
  icon?: IconName;
  /** The current choice in a pick-one list: tinted, with a checkmark. */
  selected?: boolean;
  destructive?: boolean;
  onPress: () => void;
};
/**
 * A list of choices rising from the bottom edge: what a dropdown or a "more"
 * button opens. Choosing a row closes the sheet first, then runs the row.
 */
export function OptionSheet({
  visible,
  title,
  options,
  onClose,
}: {
  visible: boolean;
  title?: string;
  options: SheetOption[];
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(6,16,36,0.45)" }]}
        />
        <View
          accessibilityViewIsModal
          style={{
            width: "100%",
            maxWidth: 860,
            alignSelf: "center",
            maxHeight: "75%",
            backgroundColor: colors.surface,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            paddingTop: 10,
            paddingBottom: insets.bottom + 12,
          }}
        >
          <View
            style={{
              alignSelf: "center",
              width: 40,
              height: 4,
              borderRadius: 2,
              backgroundColor: colors.border,
              marginBottom: 8,
            }}
          />
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, gap: 8 }}>
            {title ? (
              <Label accessibilityRole="header" style={{ flex: 1, fontSize: 16, fontWeight: "700", paddingVertical: 8 }}>
                {title}
              </Label>
            ) : <View style={{ flex: 1 }} />}
            <IconButton name="close-outline" label="Close menu" plain onPress={onClose} />
          </View>
          <ScrollView>
            {options.map((option) => {
              const color = option.destructive
                ? colors.danger
                : option.selected
                  ? colors.blueText
                  : colors.text;
              return (
                <Pressable
                  key={option.key}
                  accessibilityRole="button"
                  accessibilityLabel={option.title}
                  accessibilityState={{ selected: !!option.selected }}
                  onPress={() => {
                    onClose();
                    option.onPress();
                  }}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 14,
                    minHeight: 52,
                    paddingHorizontal: 20,
                    paddingVertical: 8,
                    backgroundColor: pressed || option.selected ? colors.tint : "transparent",
                  })}
                >
                  {option.icon && <Icon name={option.icon} size={21} color={color} />}
                  <View style={{ flex: 1 }}>
                    <Label style={{ color, fontWeight: option.selected ? "600" : "500" }}>
                      {option.title}
                    </Label>
                    {!!option.detail && (
                      <Label style={{ fontSize: 12, lineHeight: 16, color: colors.secondary }}>
                        {option.detail}
                      </Label>
                    )}
                  </View>
                  {option.selected && <Icon name="checkmark" size={20} />}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
export function Card({
  children,
  style,
}: React.PropsWithChildren<{ style?: ViewStyle }>) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border },
        style,
      ]}
    >
      {children}
    </View>
  );
}
/** A tinted square with an icon: the tool tiles on Home and Tools. */
export function ToolTile({
  title,
  icon,
  tone,
  onPress,
  disabled,
  width,
}: {
  title: string;
  icon: IconName;
  tone: Tone;
  onPress: () => void;
  disabled?: boolean;
  width: number;
}) {
  const { colors } = useTheme();
  const pair = colors.tones[tone];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width,
        alignItems: "center",
        gap: 6,
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width,
          height: Math.min(72, Math.round(width * 0.78)),
          borderRadius: width < 80 ? 16 : 18,
          backgroundColor: pair.bg,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name={icon} color={pair.fg} size={Math.min(32, Math.round(width * 0.4))} />
      </View>
      <Label
        style={{ fontSize: width < 80 ? 12 : 13, lineHeight: width < 80 ? 16 : 17, fontWeight: "600", textAlign: "center" }}
      >
        {title}
      </Label>
    </Pressable>
  );
}
export function useToolTileWidth() {
  const { width, fontScale } = useWindowDimensions();
  const contentWidth = Math.min(width, 860) - 40;
  // Four across on every phone. Only large text drops a column or two, so the
  // two-word titles still fit under their tiles.
  const columns = fontScale < 1.3 ? 4 : contentWidth < 340 ? 2 : 3;
  return Math.floor((contentWidth - (columns - 1) * 12) / columns);
}
/** Icon disc, title, detail and a chevron: list rows that go somewhere. */
export function RowCard({
  title,
  detail,
  icon,
  tone = "blue",
  onPress,
  trailing,
  disabled,
  style,
}: {
  title: string;
  detail?: string;
  icon: IconName;
  tone?: Tone;
  onPress?: () => void;
  trailing?: React.ReactNode;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const { colors } = useTheme();
  const pair = colors.tones[tone];
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={title}
      accessibilityHint={detail}
      accessibilityState={{ disabled }}
      disabled={disabled || !onPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        styles.row,
        { backgroundColor: colors.surface, borderColor: colors.border, opacity: disabled ? 0.45 : pressed ? 0.75 : 1 },
        style,
      ]}
    >
      <View
        style={{
          width: 48,
          height: 48,
          borderRadius: 24,
          backgroundColor: pair.bg,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name={icon} color={pair.fg} size={23} />
      </View>
      <View style={{ flex: 1 }}>
        <Label numberOfLines={1} style={{ fontWeight: "700", fontSize: 15 }}>
          {title}
        </Label>
        {detail ? (
          <Label numberOfLines={2} style={{ fontSize: 13, lineHeight: 18, color: colors.secondary }}>
            {detail}
          </Label>
        ) : null}
      </View>
      {trailing ?? (onPress ? <Icon name="chevron-forward" size={18} color={colors.secondary} /> : null)}
    </Pressable>
  );
}
export function SearchBar({
  value,
  onChangeText,
  placeholder = "Search documents",
  pill = false,
  inputRef,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  /** Fully rounded ends. */
  pill?: boolean;
  inputRef?: React.Ref<React.ComponentRef<typeof TextInput>>;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.search,
        { backgroundColor: colors.surface, borderColor: colors.border },
        pill && { borderRadius: 26, paddingHorizontal: 18 },
      ]}
    >
      <Icon name="search-outline" color={colors.secondary} size={20} />
      <TextInput
        ref={inputRef}
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.secondary}
        returnKeyType="search"
        style={{ flex: 1, color: colors.text, minHeight: 48, fontSize: 14 }}
      />
      {!!value && (
        <IconButton name="close-circle-outline" label="Clear search" plain onPress={() => onChangeText("")} />
      )}
    </View>
  );
}
export function Section({
  title,
  action,
  onPress,
}: {
  title: string;
  action?: string;
  onPress?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.header, { marginTop: 18, marginBottom: 8, minHeight: 32 }]}>
      <Label
        accessibilityRole="header"
        style={{ fontSize: 18, lineHeight: 24, fontWeight: "700", letterSpacing: -0.4, flex: 1 }}
      >
        {title}
      </Label>
      {action && (
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          // A short row with the full touch target kept around it.
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: 2 }}
        >
          <Label style={{ color: colors.blueText, fontSize: 14, fontWeight: "600" }}>{action}</Label>
          <Icon name="chevron-forward" size={16} />
        </Pressable>
      )}
    </View>
  );
}
export function EmptyState({
  title = "Nothing here yet",
  description = "Scan a page or import a PDF to get started.",
  action,
  art,
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  /** Illustration shown above the title; a folder icon otherwise. */
  art?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Card style={{ alignItems: "center", paddingVertical: 28, gap: 10 }}>
      {art ?? (
        <View style={{ padding: 18, backgroundColor: colors.tint, borderRadius: 22 }}>
          <Icon name="folder-open-outline" size={34} />
        </View>
      )}
      <Label style={{ fontWeight: "700", fontSize: 18, marginTop: 4 }}>{title}</Label>
      <Label
        style={{
          color: colors.secondary,
          textAlign: "center",
          maxWidth: 280,
          fontSize: 14,
        }}
      >
        {description}
      </Label>
      {action ? <View style={{ marginTop: 6, width: "100%" }}>{action}</View> : null}
    </Card>
  );
}
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; title: string }[];
  onChange: (value: T) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 8 }} accessibilityRole="radiogroup">
      <Label style={{ fontWeight: "600", fontSize: 13 }}>{label}</Label>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => onChange(option.value)}
              style={{
                flexGrow: 1,
                minWidth: 96,
                minHeight: 48,
                alignItems: "center",
                justifyContent: "center",
                paddingHorizontal: 14,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: selected ? colors.blue : colors.border,
                backgroundColor: selected ? colors.tint : colors.surface,
              }}
            >
              <Label
                style={{
                  fontSize: 13,
                  fontWeight: selected ? "600" : "400",
                  color: selected ? colors.blueText : colors.text,
                }}
              >
                {option.title}
              </Label>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
export function Toggle({
  label,
  detail,
  value,
  onChange,
  disabled,
}: {
  label: string;
  detail?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={detail}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 48,
        opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
      })}
    >
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 7,
          borderWidth: 2,
          borderColor: value ? colors.blue : colors.border,
          backgroundColor: value ? colors.blue : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {value && <Icon name="checkmark" size={15} color={colors.onBlue} />}
      </View>
      <View style={{ flex: 1 }}>
        <Label style={{ fontSize: 14 }}>{label}</Label>
        {detail && (
          <Label style={{ fontSize: 12, color: colors.secondary }}>{detail}</Label>
        )}
      </View>
    </Pressable>
  );
}
export function Loading({ text = "Opening your library…" }: { text?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ padding: 28, alignItems: "center", gap: 12 }}>
      <ActivityIndicator color={colors.blue} />
      <Label>{text}</Label>
    </View>
  );
}
const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
    width: "100%",
    maxWidth: 860,
    alignSelf: "center",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 14,
    gap: 12,
  },
  button: {
    minHeight: 52,
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
  },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  iconAction: {
    flex: 1,
    minHeight: 64,
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  card: { borderWidth: 1, borderRadius: 20, padding: 18 },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 14, paddingHorizontal: 16 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    borderRadius: 16,
  },
});
