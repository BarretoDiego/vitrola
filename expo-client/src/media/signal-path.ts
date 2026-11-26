export type SignalQualityTier = 'bitPerfect' | 'enhanced' | 'adaptive';

export type SignalNodeStage = 'source' | 'transport' | 'processing' | 'output';

export type SignalNode = {
  id: string;
  stage: SignalNodeStage;
  title: string;
  detail: string;
  tier: SignalQualityTier;
};

export type SignalTrackInfo = {
  kind?: 'song' | 'podcast' | 'radio' | 'preview';
  codec?: string;
  fileExtension?: string;
  bitRate?: number;
  bitDepth?: number;
  samplingRate?: number;
  channelCount?: number;
};

export type SignalPlaybackState = {
  isOfflinePlayback?: boolean;
  isAdaptivePlayback?: boolean;
  isLive?: boolean;
  replayGainDb?: number | null;
  activePeqProfileName?: string | null;
  outputRouteName?: string | null;
};

export type SignalPath = {
  tier: SignalQualityTier;
  badge: string;
  label: string;
  summary: string;
  nodes: SignalNode[];
};

const losslessCodecs = new Set(['flac', 'alac', 'wav', 'aiff', 'aif', 'pcm', 'dsd', 'dsf', 'dff', 'ape', 'wv']);

function formatSampleRate(hz: number | undefined): string | null {
  if (!hz || !Number.isFinite(hz) || hz <= 0) return null;
  const khz = hz / 1000;
  return Number.isInteger(khz) ? `${khz}` : khz.toFixed(1);
}

function formatChannels(channels: number | undefined): string | null {
  if (!channels || !Number.isFinite(channels) || channels <= 0) return null;
  if (channels === 1) return 'Mono';
  if (channels === 2) return 'Estéreo';
  return `${channels} canais`;
}

export function isLosslessCodec(codec?: string, extension?: string): boolean {
  const normalized = (codec ?? extension ?? '').replace(/^\./, '').toLowerCase();
  return losslessCodecs.has(normalized);
}

export function buildSignalPath(
  track: SignalTrackInfo | null | undefined,
  state: SignalPlaybackState = {},
): SignalPath {
  const live = Boolean(state.isLive || track?.kind === 'radio');
  const offline = Boolean(state.isOfflinePlayback);
  const adaptive = Boolean(state.isAdaptivePlayback);
  const codecRaw = (track?.codec ?? track?.fileExtension ?? '').replace(/^\./, '').toUpperCase();
  const lossless = isLosslessCodec(track?.codec, track?.fileExtension);
  const sampleKhz = formatSampleRate(track?.samplingRate);
  const bitDepth = track?.bitDepth && Number.isFinite(track.bitDepth) && track.bitDepth > 0 ? track.bitDepth : null;
  const bitRate = track?.bitRate && Number.isFinite(track.bitRate) && track.bitRate > 0 ? Math.round(track.bitRate) : null;
  const channels = formatChannels(track?.channelCount);

  const hasDsp = (typeof state.replayGainDb === 'number' && Number.isFinite(state.replayGainDb) && Math.abs(state.replayGainDb) > 0.05)
    || Boolean(state.activePeqProfileName);

  const tier: SignalQualityTier =
    live || adaptive || !lossless
      ? 'adaptive'
      : hasDsp
        ? 'enhanced'
        : 'bitPerfect';

  let badge: string;
  if (live) {
    badge = 'Ao vivo';
  } else if (adaptive) {
    badge = 'Adaptativo';
  } else if (lossless && codecRaw) {
    const spec = bitDepth && sampleKhz
      ? `${bitDepth}/${sampleKhz}`
      : sampleKhz
        ? `${sampleKhz} kHz`
        : bitDepth
          ? `${bitDepth}-bit`
          : '';
    badge = spec ? `${codecRaw} ${spec}` : codecRaw;
    if (offline) badge = `${badge} · Offline`;
  } else if (offline) {
    badge = 'Offline';
  } else if (codecRaw && bitRate) {
    badge = `${codecRaw} ${bitRate}k`;
  } else if (codecRaw) {
    badge = codecRaw;
  } else {
    badge = 'Áudio';
  }

  const label =
    tier === 'bitPerfect'
      ? 'Lossless Bit-Perfect'
      : tier === 'enhanced'
        ? 'Lossless Aprimorado'
        : live
          ? 'Transmissão ao vivo'
          : 'Adaptativo';

  const summary =
    tier === 'bitPerfect'
      ? 'Arquivo original reproduzido sem perdas nem transcodificação.'
      : tier === 'enhanced'
        ? 'Arquivo lossless com processamento de ganho/equalização ativo.'
        : live
          ? 'Fluxo contínuo de rádio pela rede.'
          : adaptive
            ? 'Fluxo transcodificado para economizar banda ou recuperar conexão.'
            : 'Arquivo com compressão de origem reproduzido diretamente.';

  const sourceParts = [
    codecRaw || (live ? 'Stream HTTP' : 'Arquivo original'),
    bitDepth ? `${bitDepth}-bit` : null,
    sampleKhz ? `${sampleKhz} kHz` : null,
    bitRate ? `${bitRate} kbps` : null,
    channels,
  ].filter(Boolean);

  const sourceNode: SignalNode = {
    id: 'source',
    stage: 'source',
    title: 'Fonte',
    detail: sourceParts.join(' · ') || 'Áudio da biblioteca',
    tier: lossless ? 'bitPerfect' : 'adaptive',
  };

  const transportNode: SignalNode = {
    id: 'transport',
    stage: 'transport',
    title: 'Transporte',
    detail: offline
      ? 'Arquivo local offline (sem rede)'
      : live
        ? 'Stream de rádio em tempo real'
        : adaptive
          ? 'Streaming adaptativo transcodificado'
          : 'Direct Play original (format=raw)',
    tier: adaptive || live ? 'adaptive' : 'bitPerfect',
  };

  const processingParts: string[] = [];
  if (typeof state.replayGainDb === 'number' && Number.isFinite(state.replayGainDb) && Math.abs(state.replayGainDb) > 0.05) {
    const sign = state.replayGainDb > 0 ? '+' : '';
    processingParts.push(`ReplayGain ${sign}${state.replayGainDb.toFixed(1)} dB`);
  }
  if (state.activePeqProfileName) {
    processingParts.push(`PEQ ${state.activePeqProfileName}`);
  }

  const processingNode: SignalNode = {
    id: 'processing',
    stage: 'processing',
    title: 'Processamento',
    detail: processingParts.length ? processingParts.join(' · ') : 'Sem alteração DSP (bypass)',
    tier: processingParts.length ? 'enhanced' : 'bitPerfect',
  };

  const outputNode: SignalNode = {
    id: 'output',
    stage: 'output',
    title: 'Saída',
    detail: state.outputRouteName?.trim() || 'Mixer de áudio do sistema',
    tier,
  };

  return {
    tier,
    badge,
    label,
    summary,
    nodes: [sourceNode, transportNode, processingNode, outputNode],
  };
}
