module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // react-native-filament runs its render callbacks as worklets.
    plugins: [['react-native-worklets-core/plugin', { processNestedWorklets: true }]],
  };
};
