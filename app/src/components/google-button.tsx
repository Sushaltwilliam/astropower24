import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Ionicons } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { useT } from '@/lib/i18n';

// Finishes the browser hand-off on web after Google redirects back to the page.
WebBrowser.maybeCompleteAuthSession();

// OAuth client IDs are baked in at build time; without one for this platform the button is not shown.
const WEB_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || '';
const ANDROID_ID = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID || '';
const IOS_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || '';

export const googleAvailable = !!(Platform.OS === 'web' ? WEB_ID : Platform.OS === 'android' ? ANDROID_ID : IOS_ID);

/**
 * "Continue with Google": gets a Google ID token for the person and hands it to `onToken`,
 * which sends it to POST /auth/google. The server verifies the token with Google, so the
 * app never sees or stores a Google password.
 */
type Props = { onToken: (idToken: string) => Promise<void>; onError: (message: string) => void; disabled?: boolean };

export function GoogleButton(props: Props) {
  // The Google hook throws when this platform has no client ID, so it must not even mount then.
  if (!googleAvailable) return null;
  return <GoogleButtonInner {...props} />;
}

function GoogleButtonInner({ onToken, onError, disabled }: Props) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [request, response, promptAsync] = Google.useIdTokenAuthRequest({
    webClientId: WEB_ID || undefined,
    androidClientId: ANDROID_ID || undefined,
    iosClientId: IOS_ID || undefined,
    selectAccount: true,
  });

  useEffect(() => {
    if (!response) return;
    if (response.type === 'success' && response.params.id_token) {
      onToken(response.params.id_token).catch((e: any) => onError(e.message)).finally(() => setBusy(false));
    } else if (response.type === 'error') {
      onError(response.error?.message || t('Google sign-in failed. Please try again.'));
    }
    // onToken/onError are fresh closures each render; only a new response should trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [response]);

  const off = disabled || busy || !request;
  return (
    <View style={{ gap: 14 }}>
      <View style={styles.orRow}>
        <View style={styles.rule} />
        <Text style={styles.or}>{t('or')}</Text>
        <View style={styles.rule} />
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Continue with Google')} disabled={off}
        onPress={() => {
          setBusy(true);
          // Busy until Google answers; a success keeps it on until the server sign-in finishes (see the effect).
          promptAsync().then((r) => { if (r.type !== 'success') setBusy(false); }).catch(() => setBusy(false));
        }}
        style={({ pressed }) => [styles.btn, (pressed || off) && { opacity: 0.6 }]}>
        <Ionicons name="logo-google" size={18} color={C.ink} />
        <Text style={styles.label}>{busy ? t('Signing in…') : t('Continue with Google')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  orRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: C.line },
  or: { color: C.muted, fontSize: 13 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 50,
    borderRadius: radius.pill, borderWidth: 1, borderColor: C.line, backgroundColor: C.white },
  label: { fontSize: 15, fontWeight: '600', color: C.ink },
});
