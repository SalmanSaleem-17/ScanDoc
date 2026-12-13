const { withGradleProperties } = require("expo/config-plugins");

const KEY = "android.r8.strictFullModeForKeepRules";

// Android Gradle Plugin 9 (Expo SDK 58) no longer keeps a class's no-argument
// constructor when a keep rule names only the class. Older libraries still ship
// such rules and create those classes by reflection: Room 2.2.5 does it for
// WorkManager's database, which is opened before the first screen, so release
// build 9 crashed on launch. This restores the earlier meaning for every
// library's rules; the explicit rules in app.json cover the known cases for the
// day this switch goes away (it is enforced from AGP 10).
module.exports = function withR8KeepRuleCompat(config) {
  return withGradleProperties(config, (config) => {
    config.modResults = config.modResults.filter(
      (item) => !(item.type === "property" && item.key === KEY),
    );
    config.modResults.push({ type: "property", key: KEY, value: "false" });
    return config;
  });
};
