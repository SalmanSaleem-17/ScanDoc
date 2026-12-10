import { useState } from "react";
import { View } from "react-native";
import { Button, Card, Icon, IconButton, Label } from "./ui";
import { useTheme } from "../theme/provider";
import type { PhotoImportResult } from "../features/scanner/pagePreparation";

export function PhotoImportStatus({
  result,
  busy,
  onRetry,
  onReview,
}: {
  result: PhotoImportResult;
  busy: boolean;
  /** Retries every failed photo, or only `failures[only]`. */
  onRetry?: (only?: number) => void;
  onReview?: () => void;
}) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const { pages, failures } = result;
  if (!pages.length && !failures.length) return null;
  const title = pages.length === 1 ? "1 photo added" : pages.length + " photos added";
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
        <Icon
          name={failures.length ? "alert-circle-outline" : "checkmark-circle-outline"}
          color={failures.length ? colors.blue : colors.success}
        />
        <Label accessibilityLiveRegion="polite" style={{ fontWeight: "700", flex: 1 }}>
          {failures.length ? title + " · " + failures.length + " failed" : title}
        </Label>
      </View>
      {(expanded ? failures : failures.slice(0, 3)).map((failure, index) => (
        <View key={failure.name + "-" + index} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Label numberOfLines={1} style={{ fontWeight: "600" }}>{failure.name}</Label>
            <Label style={{ color: colors.secondary }}>{failure.reason}</Label>
          </View>
          {onRetry && failures.length > 1 && (
            <IconButton name="refresh-outline" label={"Retry " + failure.name} plain disabled={busy} onPress={() => onRetry(index)} />
          )}
        </View>
      ))}
      {failures.length > 3 && (
        <Button
          title={expanded ? "Show fewer files" : "Show all failed files"}
          secondary
          onPress={() => setExpanded(!expanded)}
        />
      )}
      {onRetry && failures.length > 0 && (
        <Button title={failures.length === 1 ? "Retry this photo" : "Retry all failed photos"} secondary disabled={busy} onPress={() => onRetry()} />
      )}
      {onReview && pages.length > 0 && (
        <Button title="Review pages" disabled={busy} onPress={onReview} />
      )}
    </Card>
  );
}
