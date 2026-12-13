export type VoiceState = { status: string; connected: boolean; muted: boolean; speaker: boolean; audioBlocked: boolean };
export type VoiceSession = {
  join: (id: number) => Promise<void>;
  mute: () => Promise<void>;
  speaker: () => Promise<void>;
  play: () => Promise<void>;
  close: () => Promise<void>;
};
export const initialVoiceState: VoiceState = { status: 'Ready to join', connected: false, muted: false, speaker: false, audioBlocked: false };
