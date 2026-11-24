import { useEffect, useState } from 'react';
import {
  Alert, KeyboardAvoidingView, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View, type TextInputProps,
} from 'react-native';
import { useDiscoteca, type ConnectionInput } from '../data';
import { matchesServer, shareableConnection, type ConnectionLink } from '../data/library';
import { useMediaLibrary } from '../media';
import { Action, Icon, Panel, common, usePalette } from './primitives';
import { SceneryPicker } from './scenery';
import { WaveformPicker } from './waveform';
import { PairingForm } from './pairing-form';

export function Settings({sharedConnection, onSharedConnectionRead, sharedInvite, onSharedInviteRead}: {
  sharedConnection: ConnectionLink | null;
  onSharedConnectionRead: () => void;
  sharedInvite: string | null;
  onSharedInviteRead: () => void;
}) {
  const theme = usePalette();
  const {profile, status, error, saveProfile, disconnect, refresh} = useDiscoteca();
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
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.page}>
        <Text accessibilityRole="header" style={[common.title, {color: theme.ink}]}>Ajustes</Text>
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
            placeholder="https://servidor.rede.ts.net" keyboardType="url" autoCapitalize="none" autoCorrect={false} />
          <Field label="Usuário" value={draft.username} onChangeText={(value) => field('username', value)}
            autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" />
          <Field label="Senha" value={draft.password} onChangeText={(value) => field('password', value)}
            placeholder={savedPassword ? 'Usar senha salva' : undefined}
            secureTextEntry autoComplete="current-password" textContentType="password" />
          <Field label="Endereço da Discoteca Web" value={draft.discotecaUrl} onChangeText={(value) => field('discotecaUrl', value)}
            placeholder="https://servidor.rede.ts.net:8475" keyboardType="url" autoCapitalize="none" autoCorrect={false} />
          <Text style={[common.body, {color: theme.muted}]}>Opcional. Adicione este endereço para acessar o acervo completo de podcasts e a curadoria.</Text>
          {saveError || error
            ? <Text selectable accessibilityLiveRegion="polite" style={[common.body, {color: theme.danger}]}>{saveError ?? error}</Text>
            : null}
          <Action label={saving ? 'Conectando…' : profile ? 'Salvar e conectar' : 'Conectar biblioteca'}
            onPress={() => void connect()} icon="cloud"
            disabled={saving || !draft.serverUrl.trim() || !draft.username.trim() || (!draft.password && !savedPassword)} />
          {invite && profile ? (
            <Action label="Compartilhar endereço manual" onPress={() => {
              void Share.share({title: profile.name, message: `${profile.name}
${invite}`})
                .catch(() => setSaveError('Não foi possível abrir o compartilhamento.'));
            }} secondary />
          ) : null}
          <Text style={[common.body, {color: theme.muted}]}>Para bibliotecas remotas, conecte o aparelho à rede Tailscale do servidor.</Text>
          </> : null}
        </Panel>
        <Panel>
          <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>Forma de onda</Text>
          <WaveformPicker />
        </Panel>
        <Panel>
          <Text accessibilityRole="header" style={[common.heading, {color: theme.ink}]}>Arte decorativa</Text>
          <SceneryPicker ink={theme.ink} border={theme.border} accent={theme.accent} surface={theme.background} />
        </Panel>
      </ScrollView>
    </KeyboardAvoidingView>
  );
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
  page: {width: '100%', maxWidth: 700, alignSelf: 'center', padding: 18, gap: 16},
  field: {gap: 5},
  input: {minHeight: 48, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 13, paddingVertical: 9, fontSize: 16, borderRadius: 13, borderCurve: 'continuous'},
  advanced: {minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
});
