import { useEffect, useState } from 'react';
import {
  Alert, KeyboardAvoidingView, Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, View, type TextInputProps,
} from 'react-native';
import { useDiscoteca, type ConnectionInput } from '../data';
import { matchesServer, shareableConnection, type ConnectionLink } from '../data/library';
import { useMediaLibrary } from '../media';
import { replayGainModeLabels, type ReplayGainMode } from '../media/replay-gain';
import { useNav } from '../nav';
import { Chip, Header } from './components';
import { mediaStyleLabels, mediaStyles } from '../media/media-style';
import { hapticSelection } from './haptics';
import { Action, Icon, Panel, common, usePalette } from './primitives';
import { ThemePicker } from './theme';
import { SceneryPicker } from './scenery';
import { WaveformPicker } from './waveform';
import { PairingForm } from './pairing-form';

const REPLAY_GAIN_MODES: readonly ReplayGainMode[] = ['off', 'track', 'album', 'auto'];

export function Settings({sharedConnection, onSharedConnectionRead, sharedInvite, onSharedInviteRead}: {
  sharedConnection: ConnectionLink | null;
  onSharedConnectionRead: () => void;
  sharedInvite: string | null;
  onSharedInviteRead: () => void;
}) {
  const theme = usePalette();
  const nav = useNav();
  const {
    profile, status, error, saveProfile, disconnect, refresh, storage, preferences, updatePreferences,
  } = useDiscoteca();
  const {clearQueue} = useMediaLibrary();
  const [draft, setDraft] = useState<ConnectionInput>(() => ({
    name: profile?.name ?? '',
    serverUrl: profile?.paired ? '' : profile?.serverUrl ?? '',
    username: profile?.paired ? '' : profile?.username ?? '',
    password: '',
    discotecaUrl: profile?.discotecaUrl ?? '',
  }));
  const [advanced, setAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const invite = profile && !profile.paired ? shareableConnection(profile) : undefined;
  const savedPassword = matchesServer(profile, draft);

  useEffect(() => {
    if (!sharedConnection) return;
    setDraft({...sharedConnection, username: '', password: ''});
    setAdvanced(true);
    setSaveError(null);
    onSharedConnectionRead();
  }, [sharedConnection, onSharedConnectionRead]);

  function field(key: keyof ConnectionInput, value: string) {
    setDraft((previous) => ({...previous, [key]: value}));
    setSaveError(null);
  }

  async function connectPair(input: ConnectionInput) {
    await saveProfile(input);
    if (profile && !matchesServer(profile, input)) clearQueue();
    setDraft({name: input.name, serverUrl: '', username: '', password: '', discotecaUrl: input.discotecaUrl ?? ''});
    setAdvanced(false);
  }

  async function connect() {
    if (saving || pairing) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveProfile(draft);
      if (profile && !matchesServer(profile, draft)) {
        clearQueue();
      }
      setDraft((previous) => ({...previous, password: ''}));
    } catch (exception) {
      setSaveError(exception instanceof Error ? exception.message : 'Não foi possível conectar. Confira o endereço e o acesso.');
    } finally {
      setSaving(false);
    }
  }
  function confirmDisconnect() {
    Alert.alert('Desconectar biblioteca?', 'As faixas baixadas ficam disponíveis no aparelho.', [
      {text: 'Voltar', style: 'cancel'},
      {text: 'Desconectar', style: 'destructive', onPress: () => {
        void disconnect().then(() => clearQueue(), () => setSaveError('Não foi possível desconectar. Tente novamente.'));
      }},
    ]);
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined}>
      <Header onBack={nav.pop} title="Ajustes" />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.page}>
        <Panel>
          <View style={common.row}>
            <Icon name={status === 'online' ? 'check' : 'cloud'} color={theme.accent} />
            <Text accessibilityRole="header" style={[common.heading, {color: theme.ink, flexShrink: 1}]}>Servidor de música</Text>
          </View>
          <Text selectable style={[common.body, {color: theme.muted}]}>
            {profile
              ? (status === 'online' ? `Conectado a ${profile.name}` : status === 'loading' ? 'Consultando o servidor…' : 'Servidor indisponível. Os downloads podem ser reproduzidos.')
              : 'Conecte sua biblioteca Navidrome ou outro servidor OpenSubsonic.'}
          </Text>
          {profile ? (
            <View style={styles.address}>
              <Text style={{color: theme.muted, fontSize: 13}}>Endereço do servidor</Text>
              <Text selectable style={{color: theme.ink, fontWeight: '700', fontSize: 15}}>{serverAddress(profile.serverUrl)}</Text>
            </View>
          ) : null}
          {profile ? (
            <View style={styles.actions}>
              <Action label="Atualizar biblioteca" icon="refresh" onPress={() => void refresh()} disabled={status === 'loading' || pairing} secondary />
              <Action label="Desconectar" onPress={confirmDisconnect} disabled={saving || pairing} secondary />
            </View>
          ) : null}
          <PairingForm incoming={sharedInvite} onConsumed={onSharedInviteRead} disabled={saving} onConnect={connectPair} onBusyChange={setPairing} />
          <Pressable accessibilityRole="button" accessibilityState={{expanded: advanced && !pairing, disabled: pairing}} disabled={pairing}
            style={styles.advanced} onPress={() => setAdvanced(!advanced)}>
            <Text style={{color: theme.ink, fontWeight: '700'}}>Avançado</Text>
            <Text accessibilityElementsHidden style={{color: theme.muted}}>{advanced && !pairing ? '⌃' : '⌄'}</Text>
          </Pressable>
          {advanced && !pairing ? <>
          <Field label="Nome da biblioteca" value={draft.name} onChangeText={(value) => field('name', value)}
            placeholder="Meu homelab" autoComplete="off" />
          <Field label="Endereço HTTPS do servidor" value={draft.serverUrl} onChangeText={(value) => field('serverUrl', value)}
            placeholder="https://musica.exemplo.net" keyboardType="url" autoCapitalize="none" autoCorrect={false} />
          <Field label="Usuário" value={draft.username} onChangeText={(value) => field('username', value)}
            autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" />
          <Field label="Senha" value={draft.password} onChangeText={(value) => field('password', value)}
            placeholder={savedPassword ? 'Usar senha salva' : undefined}
            secureTextEntry autoComplete="current-password" textContentType="password" />
          <Field label="Endereço da Discoteca Web" value={draft.discotecaUrl} onChangeText={(value) => field('discotecaUrl', value)}
            placeholder="https://musica.exemplo.net:8475" keyboardType="url" autoCapitalize="none" autoCorrect={false} />
          <Text style={[common.body, {color: theme.muted}]}>Opcional. Adicione este endereço para acessar o acervo de podcasts do homelab.</Text>
          {saveError || error
            ? <Text selectable accessibilityLiveRegion="polite" style={[common.body, {color: theme.danger}]}>{saveError ?? error}</Text>
            : null}
          <Action label={saving ? 'Conectando…' : profile ? 'Salvar e conectar' : 'Conectar biblioteca'}
            onPress={() => void connect()} icon="cloud"
            disabled={saving || !draft.serverUrl.trim() || !draft.username.trim() || (!draft.password && !savedPassword)} />
          {invite && profile ? (
            <Action label="Compartilhar endereço manual" onPress={() => {
              void Share.share({title: profile.name, message: `${profile.name}\n${invite}`})
                .catch(() => setSaveError('Não foi possível abrir o compartilhamento.'));
            }} secondary />
          ) : null}

          <View style={[styles.divider, {backgroundColor: theme.border}]} />
          <Text style={{color: theme.ink, fontWeight: '800', fontSize: 15}}>Tradução de letras via Ollama (opcional)</Text>
          <Field
            label="URL do Ollama"
            value={preferences.ollamaUrl}
            onChangeText={(value) => updatePreferences({ollamaUrl: value})}
            placeholder="https://ollama.exemplo.net"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Field
            label="Modelo Ollama"
            value={preferences.ollamaModel}
            onChangeText={(value) => updatePreferences({ollamaModel: value})}
            placeholder="llama3.2"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Text style={[common.body, {color: theme.muted}]}>
            Usado apenas quando a música não possui tradução embutida no servidor. Para bibliotecas remotas, conecte o aparelho à rede mesh.
          </Text>
          </> : null}
        </Panel>

        <Panel>
          <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>Reprodução & Visual</Text>

          <View style={{gap: 6}}>
            <Text style={[common.body, {color: theme.muted}]}>ReplayGain (normalização de volume)</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="Modo ReplayGain" style={styles.segmentGrid}>
              {REPLAY_GAIN_MODES.map((mode) => {
                const selected = preferences.replayGainMode === mode;
                return (
                  <Pressable
                    key={mode}
                    accessibilityRole="radio"
                    accessibilityLabel={replayGainModeLabels[mode]}
                    accessibilityState={{checked: selected}}
                    onPress={() => {
                      hapticSelection();
                      updatePreferences({replayGainMode: mode});
                    }}
                    style={({pressed}) => [
                      styles.segmentBtn,
                      {
                        backgroundColor: selected ? theme.accentSoft : theme.elevated,
                        borderColor: selected ? theme.accent : theme.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text numberOfLines={1} style={{color: selected ? theme.accent : theme.ink, fontWeight: selected ? '800' : '600', fontSize: 13}}>
                      {replayGainModeLabels[mode]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={{gap: 6}}>
            <Text style={[common.body, {color: theme.muted}]}>Modo do aleatório</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="Modo do aleatório" style={styles.choices}>
              {[
                {pure: false, label: 'Inteligente'},
                {pure: true, label: 'Aleatório puro'},
              ].map((option) => {
                const selected = preferences.pureRandomShuffle === option.pure;
                return (
                  <Pressable
                    key={option.label}
                    accessibilityRole="radio"
                    accessibilityState={{checked: selected}}
                    onPress={() => {
                      hapticSelection();
                      updatePreferences({pureRandomShuffle: option.pure});
                    }}
                    style={({pressed}) => [
                      styles.choice,
                      {
                        backgroundColor: selected ? theme.accentSoft : theme.elevated,
                        borderColor: selected ? theme.accent : theme.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text style={{color: selected ? theme.accent : theme.ink, fontWeight: selected ? '800' : '600'}}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={{color: theme.muted, fontSize: 12}}>
              Inteligente espaça artistas repetidos, prioriza favoritas e evita faixas marcadas como "Sugerir menos".
            </Text>
          </View>

          <View style={{gap: 8}}>
            <Text style={{color: theme.muted, fontSize: 14}}>Mídia no "Tocando agora"</Text>
            <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
              {mediaStyles.map((style) => (
                <Chip key={style} label={mediaStyleLabels[style]} active={preferences.mediaStyle === style}
                  onPress={() => updatePreferences({mediaStyle: style})} />
              ))}
            </View>
            <Text style={{color: theme.muted, fontSize: 12}}>
              Pela época mostra o aparelho do ano da música: vinil até 1982, fita K7 até 1991, CD até 2002, pendrive até 2005 e player MP3 até 2012.
            </Text>
          </View>

          <ToggleRow
            label="Visualizador Aura"
            description="Halo suave atrás da capa que pulsa conforme os graves."
            value={preferences.visualizerMode === 'aura'}
            onValueChange={(value) => {
              hapticSelection();
              updatePreferences({visualizerMode: value ? 'aura' : 'fixed'});
            }}
          />

          <ToggleRow
            label="Auto-download de curtidas"
            description="Baixa automaticamente para ouvir offline sempre que curtir uma faixa."
            value={preferences.autoDownloadFavorites}
            onValueChange={(value) => {
              hapticSelection();
              updatePreferences({autoDownloadFavorites: value});
            }}
          />
        </Panel>

        <Panel>
          <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>Aparência</Text>
          <ToggleRow
            label="Cover Flow em paisagem"
            description="Navegue por capas em Álbuns, Artistas, Gêneros e Podcasts ao virar a tela."
            value={preferences.coverFlowLandscape}
            onValueChange={(value) => {
              hapticSelection();
              updatePreferences({coverFlowLandscape: value});
            }}
          />
          <Text style={[common.body, {color: theme.muted}]}>Tema</Text>
          <ThemePicker />
          <Text style={[common.body, {color: theme.muted}]}>Forma de onda do player</Text>
          <WaveformPicker />
          <Text style={[common.body, {color: theme.muted}]}>Arte decorativa</Text>
          <SceneryPicker ink={theme.ink} border={theme.border} accent={theme.accent} surface={theme.background} />
        </Panel>

        {storage ? (
          <Panel>
            <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>Armazenamento no servidor</Text>
            {storage.trackCount !== null ? (
              <Text style={[common.body, {color: theme.ink, fontWeight: '700'}]}>
                {number.format(storage.trackCount)} {storage.trackCount === 1 ? 'faixa' : 'faixas'} no servidor
              </Text>
            ) : null}
            <View accessibilityRole="progressbar" accessibilityLabel="Volume usado"
              accessibilityValue={{now: used(storage), min: 0, max: 100}}
              style={{height: 6, borderRadius: 3, backgroundColor: theme.elevated, overflow: 'hidden'}}>
              <View style={{height: '100%', width: `${used(storage)}%`, backgroundColor: theme.accent}} />
            </View>
            <Text style={[common.body, {color: theme.muted}]}>{gb(storage.freeBytes)} GB livres de {gb(storage.totalBytes)} GB</Text>
          </Panel>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ToggleRow({
  label,
  description,
  value,
  onValueChange,
}: {
  label: string;
  description: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
}) {
  const theme = usePalette();
  return (
    <View style={styles.toggleRow}>
      <View style={{flex: 1, minWidth: 0, gap: 2}}>
        <Text style={{color: theme.ink, fontWeight: '700', fontSize: 15}}>{label}</Text>
        <Text style={{color: theme.muted, fontSize: 12, lineHeight: 17}}>{description}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onValueChange}
        trackColor={{false: theme.elevated, true: theme.accent}}
        thumbColor={theme.surface}
      />
    </View>
  );
}

const number = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 1});
const gb = (bytes: number) => number.format(bytes / 1_000_000_000);
const used = (storage: {usedBytes: number; totalBytes: number}) => Math.min(100, Math.max(0, Math.round(storage.usedBytes / storage.totalBytes * 100)));

function serverAddress(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function Field({label, ...props}: TextInputProps & {label: string}) {
  const theme = usePalette();
  return (
    <View style={styles.field}>
      <Text style={{color: theme.ink, fontWeight: '700', fontSize: 14}}>{label}</Text>
      <TextInput {...props} accessibilityLabel={label} placeholderTextColor={theme.muted}
        style={[styles.input, {backgroundColor: theme.background, borderColor: theme.border, color: theme.ink}]} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {flex: 1},
  page: {width: '100%', maxWidth: 700, alignSelf: 'center', padding: 16, paddingBottom: 32, gap: 16},
  field: {gap: 5},
  input: {minHeight: 48, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 13, paddingVertical: 9, fontSize: 16, borderRadius: 13, borderCurve: 'continuous'},
  address: {gap: 2},
  advanced: {minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  divider: {height: StyleSheet.hairlineWidth, marginVertical: 4},
  choices: {flexDirection: 'row', gap: 8},
  choice: {flex: 1, minHeight: 44, paddingHorizontal: 9, borderRadius: 11, borderWidth: 1, justifyContent: 'center', alignItems: 'center'},
  segmentGrid: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  segmentBtn: {minWidth: '46%', flexGrow: 1, minHeight: 42, paddingHorizontal: 10, borderRadius: 11, borderWidth: 1, justifyContent: 'center', alignItems: 'center'},
  toggleRow: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4},
});
