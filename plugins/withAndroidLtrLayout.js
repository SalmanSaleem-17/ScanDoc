const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

module.exports = function withAndroidLtrLayout(config) {
  return withAndroidManifest(config, (config) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
    // The app uses a fixed left-to-right layout across Android device languages.
    application.$["android:supportsRtl"] = "false";
    return config;
  });
};
