import { useCallback, useEffect, useState } from "react";
import { Alert, AppState, Linking, View } from "react-native";
import { useCameraPermissions } from "expo-camera";
import { router } from "expo-router";
import { Button, EmptyState, Header, Label, Screen } from "../src/components/ui";
import { beginSystemFlow } from "../src/features/ads/systemFlow";
import LiveScanner from "../src/features/scanner/LiveScanner";
import { useScanSession } from "../src/features/scanner/useScanSession";
import { useLocalSearchParams } from "expo-router";

export default function Scanner() {
  const { draftId, appendTo, retakePageId } = useLocalSearchParams<{
    draftId?: string;
    appendTo?: string;
    retakePageId?: string;
  }>();
  const session = useScanSession({ draftId, appendTo, retakePageId });
  const [permission, requestPermission, checkPermission] = useCameraPermissions();
  const [failed, setFailed] = useState(false);
  const onUnavailable = useCallback(() => setFailed(true), []);
  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void checkPermission().catch(() => {});
    });
    return () => subscription.remove();
  }, [checkPermission]);

  if (permission?.granted && !failed) {
    return <LiveScanner session={session} onUnavailable={onUnavailable} onClose={close} />;
  }

  function enableCamera() {
    if (failed) {
      setFailed(false);
    } else if (permission?.canAskAgain) {
      void requestPermission().catch(() => Alert.alert("Could not request camera access", "Try again or import photos."));
    } else {
      beginSystemFlow();
      void Linking.openSettings().catch(() => Alert.alert("Could not open Settings", "Open your device settings to allow camera access."));
    }
  }

  return (
    <Screen>
      <Header title={session.isRetaking ? "Retake page" : "Scan document"} />
      <EmptyState
        title={failed ? "Camera unavailable" : permission ? "Camera access" : "Checking camera access…"}
        description={failed
          ? "Retry the camera or add photos from your device."
          : "Allow camera access to scan paper documents. You can also work with photos already on this device."}
        action={
          <View style={{ gap: 12 }}>
            {(failed || permission) && (
              <Button
                title={failed ? "Retry camera" : permission?.canAskAgain ? "Allow camera" : "Open Settings"}
                icon={failed ? "refresh-outline" : "camera-outline"}
                disabled={session.busy}
                onPress={enableCamera}
              />
            )}
            <Button
              title="Import photos"
              icon="images-outline"
              secondary
              disabled={session.busy}
              onPress={() => void session.gallery(true)}
            />
            {session.canRetryPhotos && (
              <Button title="Retry photos" secondary disabled={session.busy} onPress={() => void session.retryPhotos(true)} />
            )}
            {session.pages.length > 0 && (
              <Button
                title={`Review pages (${session.pages.length})`}
                secondary
                disabled={session.busy}
                onPress={session.review}
              />
            )}
            <Button title="Close" secondary disabled={session.busy} onPress={close} />
            {(session.busy || session.confirmation) && (
              <Label accessibilityLiveRegion="polite" style={{ textAlign: "center" }}>
                {session.busy ? session.operation : session.confirmation}
              </Label>
            )}
          </View>
        }
      />
    </Screen>
  );
}
