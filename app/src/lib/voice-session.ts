import { AudioSession, AndroidAudioTypePresets, registerGlobals } from '@livekit/react-native';
import { requireNativeModule } from 'expo-modules-core';
import { ConnectionState, Room, RoomEvent, setLogLevel } from 'livekit-client';
import { Platform } from 'react-native';
import { api } from './api';
import { endIncomingCall } from './incoming-calls';
import { initialVoiceState, VoiceSession, VoiceState } from './voice-session.types';
import { logVoiceError, voiceError } from './voice-errors';

registerGlobals();
setLogLevel('silent'); // SDK info logs include participant access tokens in signaling URLs.

export function createVoiceSession(update: (state: VoiceState) => void): VoiceSession {
  const room = new Room({ adaptiveStream: false, dynacast: false });
  const service = Platform.OS === 'android' ? requireNativeModule('Ap24CallService') : null;
  let state = { ...initialVoiceState };
  let closed = false;
  let joining = false;
  let consultationId: number | string | null = null;
  const set = (next: Partial<VoiceState>) => { state = { ...state, ...next }; if (!closed) update(state); };
  // Ending the voice session also ends the CallKit call on iOS when the astrologer answered from the ringing screen.
  const stop = async () => { service?.stop(); if (consultationId != null) endIncomingCall(consultationId); await AudioSession.stopAudioSession(); };
  room.on(RoomEvent.ConnectionStateChanged, connection => {
    const reconnecting = connection === ConnectionState.Reconnecting || connection === ConnectionState.SignalReconnecting;
    set({ connected: connection === ConnectionState.Connected || reconnecting,
      status: connection === ConnectionState.Connected ? 'Connected' : connection === ConnectionState.Connecting ? 'Connecting…' : reconnecting ? 'Reconnecting…' : 'Disconnected' });
  });
  room.on(RoomEvent.Disconnected, () => { void stop(); });
  return {
    async join(id) {
      if (joining || closed || state.connected) return;
      joining = true; consultationId = id; set({ status: 'Connecting…' });
      let stage = 'credentials';
      try {
        const credentials = await api<{ url: string; token: string }>(`/consultations/${id}/voice-token`, { method: 'POST' });
        if (closed) return;
        await AudioSession.configureAudio({ android: { preferredOutputList: ['bluetooth', 'headset', 'earpiece', 'speaker'], audioTypeOptions: AndroidAudioTypePresets.communication }, ios: { defaultOutput: 'earpiece' } });
        await AudioSession.startAudioSession();
        stage = 'room';
        await room.connect(credentials.url, credentials.token);
        if (closed) { await room.disconnect(); await stop(); return; }
        stage = 'microphone';
        await room.localParticipant.setMicrophoneEnabled(true);
        // Start only after foreground microphone permission has been granted.
        stage = 'foreground audio';
        service?.start(String(id));
        set({ connected: true, muted: false, status: 'Connected' });
      } catch (e) {
        logVoiceError(stage, e);
        await room.disconnect(); await stop();
        set({ connected: false, status: voiceError(e) });
      } finally { joining = false; }
    },
    async mute() { const enabled = !room.localParticipant.isMicrophoneEnabled; await room.localParticipant.setMicrophoneEnabled(enabled); set({ muted: !enabled }); },
    async speaker() { const speaker = !state.speaker; await AudioSession.selectAudioOutput(Platform.OS === 'ios' ? (speaker ? 'force_speaker' : 'default') : (speaker ? 'speaker' : 'earpiece')); set({ speaker }); },
    async play() {},
    async close() { closed = true; await room.disconnect(); await stop(); },
  };
}
