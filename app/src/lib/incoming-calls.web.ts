/** The web app has no ringing screen: requests arrive in the open page and as browser notifications. */
export async function unregisterVoipToken() {}
export function endIncomingCall(_consultationId: number | string) {}
export function startIncomingCalls(): () => void { return () => {}; }
