import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import type { ConnectionInput } from '../data';
import { acknowledgePair, PairNetworkError, pairStatus, readPairInvite, requestPairing } from '../data/pairing';
import { Action, common, usePalette } from './primitives';

export function PairingForm({incoming, onConsumed, onConnect, onBusyChange, disabled}: {
  incoming: string | null;
  onConsumed: () => void;
  onConnect: (input: ConnectionInput) => Promise<void>;
  onBusyChange: (busy: boolean) => void;
  disabled: boolean;
}) {
  const theme = usePalette();
  const [link, setLink] = useState('');
  const [code, setCode] = useState<string>();
  const [phase, setPhase] = useState<'idle' | 'requesting' | 'waiting' | 'saving'>('idle');
  const [message, setMessage] = useState<string>();
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    if (incoming && !pending.current) {
      setLink(incoming);
      setMessage(undefined);
      onConsumed();
    }
  }, [incoming, onConsumed, phase]);
  useEffect(() => () => pending.current?.abort(), []);

  function cancel() {
    pending.current?.abort();
    pending.current = null;
    onBusyChange(false);
    setPhase('idle');
    setCode(undefined);
  }

  async function pair() {
    if (pending.current) return;
    const invite = readPairInvite(link);
    if (!invite) {
      setMessage('Cole o convite exibido no servidor ou leia o QR com a câmera.');
      return;
    }
    const attempt = new AbortController();
    pending.current = attempt;
    onBusyChange(true);
    setMessage(undefined);
    setPhase('requesting');
    try {
      const claim = await requestPairing(invite, Platform.OS === 'ios' ? 'iPhone ou iPad' : 'Android', attempt.signal);
      if (attempt.signal.aborted) return;
      setCode(claim.code);
      setPhase('waiting');
      const deadline = Date.now() + 124_000;
      while (!attempt.signal.aborted && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 1400));
        if (attempt.signal.aborted) return;
        const result = await pairStatus(invite, claim.id, attempt.signal).catch(error => {
          if (error instanceof PairNetworkError) return null;
          throw error;
        });
        if (!result) continue;
        if (result.status === 'denied') throw new Error('O servidor recusou o pedido.');
        if (result.status === 'pending') continue;
        if (result.status !== 'approved' || !result.key || !/^[a-f0-9]{64}$/.test(result.key)) {
          throw new Error('O pedido venceu. Gere outro convite no servidor.');
        }
        setPhase('saving');
        await onConnect({
          name: invite.name, username: 'Aparelho pareado', password: result.key,
          serverUrl: invite.origin + '/paired', discotecaUrl: result.catalog ? invite.origin : undefined, paired: true,
        });
        void acknowledgePair(invite, claim.id, new AbortController().signal).catch(() => {});
        if (!attempt.signal.aborted) {
          setLink('');
          setMessage('Biblioteca pareada.');
        }
        return;
      }
      if (!attempt.signal.aborted) throw new Error('O pedido venceu. Gere outro convite no servidor.');
    } catch (error) {
      if (!attempt.signal.aborted) {
        setMessage(error instanceof Error ? error.message : 'Não foi possível conectar ao servidor.');
      }
    } finally {
      if (pending.current === attempt) {
        pending.current = null;
        onBusyChange(false);
        if (!attempt.signal.aborted) {
          setCode(undefined);
          setPhase('idle');
        }
      }
    }
  }

  return (
    <View style={styles.form}>
      {phase === 'idle' ? <>
        <Text style={[common.body, {color: theme.muted}]}>Leia o QR do servidor com a câmera ou cole o convite aqui.</Text>
        <TextInput accessibilityLabel="Link de pareamento" placeholder="Cole o link do convite"
          placeholderTextColor={theme.muted} value={link} onChangeText={setLink} editable={!disabled}
          autoCapitalize="none" autoCorrect={false} textContentType="none" testID="pairing-link"
          style={[styles.input, {color: theme.ink, backgroundColor: theme.background, borderColor: theme.border}]} />
        <Action label="Parear com servidor" icon="cloud" disabled={disabled || !link.trim()} onPress={() => void pair()} />
      </> : <>
        {code ? <Text selectable accessibilityLabel={`Código de confirmação ${code.split('').join(' ')}`}
          style={[styles.code, {color: theme.accent}]}>{code.slice(0, 3)} {code.slice(3)}</Text> : null}
        <Text accessibilityLiveRegion="polite" style={[common.body, {color: theme.muted}]}>
          {phase === 'waiting' ? 'Confira o código e aprove o pedido no servidor.' :
            phase === 'saving' ? 'Salvando a conexão…' : 'Enviando pedido…'}
        </Text>
        {phase !== 'saving' ? <Action label="Cancelar pareamento" onPress={cancel} secondary /> : null}
      </>}
      {message ? <Text accessibilityLiveRegion="polite" style={[common.body, {color: theme.ink}]}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: {gap: 10},
  input: {minHeight: 48, paddingHorizontal: 13, borderWidth: 1, borderRadius: 13, fontSize: 16},
  code: {fontSize: 30, fontWeight: '800', fontVariant: ['tabular-nums'], letterSpacing: 3},
});
