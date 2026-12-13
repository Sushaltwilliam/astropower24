import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { Text } from './text';
import { Button, notify, Row } from './ui';
import { initialVoiceState, VoiceSession } from '@/lib/voice-session.types';

export function VoiceControls({ consultationId }: { consultationId: number }) {
  const [state, setState] = useState(initialVoiceState);
  const session = useRef<VoiceSession | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // The call engine (LiveKit) is the largest module in the app: it is loaded only when a call
    // screen is open, never at app start or for a chat.
    let current: VoiceSession | null = null;
    let cancelled = false;
    import('@/lib/voice-session')
      .then(({ createVoiceSession }) => {
        if (cancelled) return;
        current = createVoiceSession(setState); session.current = current;
      })
      .catch(() => notify('Could not load the call module. Please reopen the consultation.'));
    return () => { cancelled = true; session.current = null; void current?.close(); };
  }, [consultationId]);
  const action = async (fn: () => Promise<void> | undefined) => {
    setBusy(true);
    try { await fn(); } catch { notify('Could not change the audio setting. Please try again.'); }
    finally { setBusy(false); }
  };
  return <View style={{ gap: 12, alignItems: 'center', maxWidth: 420 }}>
    <Text style={{ color: '#FFF', textAlign: 'center' }} accessibilityLiveRegion="polite">{state.status}</Text>
    {!state.connected ? <Button title="Join call" icon="mic" loading={busy} onPress={() => action(() => session.current?.join(consultationId))} /> :
      <Row>
        <Button title={state.muted ? 'Unmute' : 'Mute'} icon={state.muted ? 'mic-off' : 'mic'} disabled={busy} onPress={() => action(() => session.current?.mute())} />
        {Platform.OS !== 'web' && <Button title={state.speaker ? 'Use earpiece' : 'Speaker'} icon="volume-high" disabled={busy} onPress={() => action(() => session.current?.speaker())} />}
      </Row>}
    {state.audioBlocked && <Button title="Enable call audio" onPress={() => action(() => session.current?.play())} />}
    {Platform.OS === 'web' && <Text style={{ color: '#CDBF9F', textAlign: 'center', fontSize: 12 }}>Keep this page open during your call. Use your device’s volume and audio output controls.</Text>}
  </View>;
}
