import { ConnectionState, Room, RoomEvent, Track, setLogLevel } from 'livekit-client';
import { api } from './api';
import { initialVoiceState, VoiceSession, VoiceState } from './voice-session.types';
import { logVoiceError, voiceError } from './voice-errors';

setLogLevel('silent');

export function createVoiceSession(update: (state: VoiceState) => void): VoiceSession {
  const room = new Room({ adaptiveStream: false, dynacast: false });
  let state = { ...initialVoiceState, speaker: true };
  let closed = false;
  let joining = false;
  const audio = new Set<HTMLMediaElement>();
  const set = (next: Partial<VoiceState>) => { state = { ...state, ...next }; if (!closed) update(state); };
  room.on(RoomEvent.ConnectionStateChanged, connection => {
    const reconnecting = connection === ConnectionState.Reconnecting || connection === ConnectionState.SignalReconnecting;
    set({ connected: connection === ConnectionState.Connected || reconnecting,
      status: connection === ConnectionState.Connected ? 'Connected' : connection === ConnectionState.Connecting ? 'Connecting…' : reconnecting ? 'Reconnecting…' : 'Disconnected' });
  });
  room.on(RoomEvent.AudioPlaybackStatusChanged, () => set({ audioBlocked: !room.canPlaybackAudio }));
  room.on(RoomEvent.TrackSubscribed, track => {
    if (track.kind === Track.Kind.Audio) {
      const element = track.attach(); element.style.display = 'none'; document.body.appendChild(element); audio.add(element);
    }
  });
  room.on(RoomEvent.TrackUnsubscribed, track => track.detach().forEach(el => { audio.delete(el); el.remove(); }));
  return {
    async join(id) {
      if (joining || closed || state.connected) return;
      joining = true; set({ status: 'Connecting…' });
      // Called directly by the Join button to unlock browser audio playback.
      const playback = room.startAudio().catch(() => set({ audioBlocked: true }));
      let stage = 'credentials';
      try {
        const credentials = await api<{ url: string; token: string }>(`/consultations/${id}/voice-token`, { method: 'POST' });
        if (closed) return;
        stage = 'room';
        await room.connect(credentials.url, credentials.token);
        if (closed) { await room.disconnect(); return; }
        stage = 'microphone';
        await room.localParticipant.setMicrophoneEnabled(true);
        await playback;
        set({ connected: true, muted: false, status: 'Connected' });
      } catch (e: any) {
        logVoiceError(stage, e);
        await room.disconnect();
        set({ connected: false, status: voiceError(e) });
      } finally { joining = false; }
    },
    async mute() { const enabled = !room.localParticipant.isMicrophoneEnabled; await room.localParticipant.setMicrophoneEnabled(enabled); set({ muted: !enabled }); },
    async speaker() {},
    async play() { await room.startAudio(); set({ audioBlocked: !room.canPlaybackAudio }); },
    async close() { closed = true; await room.disconnect(); for (const el of audio) el.remove(); audio.clear(); },
  };
}
