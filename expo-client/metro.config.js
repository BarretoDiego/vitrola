const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// 3D devices for "Tocando agora" (react-native-filament loads .glb models and .ktx lighting).
config.resolver.assetExts.push('glb', 'ktx');

module.exports = config;
