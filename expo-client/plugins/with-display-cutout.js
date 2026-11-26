// Lets the immersive screens (Cover Flow hides the status bar) draw edge to edge in landscape.
// Without it Android keeps the window away from the camera cutout and paints that side black;
// SafeAreaView still keeps the content itself clear of the cutout.
const { withAndroidStyles, AndroidConfig } = require('@expo/config-plugins');

module.exports = function withDisplayCutout(config) {
  return withAndroidStyles(config, (mod) => {
    mod.modResults = AndroidConfig.Styles.assignStylesValue(mod.modResults, {
      add: true,
      parent: AndroidConfig.Styles.getAppThemeGroup(),
      name: 'android:windowLayoutInDisplayCutoutMode',
      value: 'shortEdges',
    });
    return mod;
  });
};
