import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Button, Field, Ionicons } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api, setReauthHandler } from '@/lib/api';

/**
 * Step-up confirmation for admins. When the server answers "reauth_required" (money, access or identity
 * actions), the API layer shows this sheet, the admin re-enters the password (and authenticator code),
 * and the original request is repeated. Mount once, at the root.
 */
let waiting: ((ok: boolean) => void)[] = [];
let listener: ((open: boolean) => void) | null = null;

function requestReauth(): Promise<boolean> {
  return new Promise((resolve) => {
    waiting.push(resolve);
    listener?.(true);
  });
}

function finish(ok: boolean) {
  const pending = waiting;
  waiting = [];
  listener?.(false);
  pending.forEach((resolve) => resolve(ok));
}

export function ReauthSheet() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [twoFactor, setTwoFactor] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setReauthHandler(requestReauth);
    listener = (v: boolean) => { if (v) { setPassword(''); setCode(''); setError(''); } setOpen(v); };
    return () => { listener = null; setReauthHandler(async () => false); };
  }, []);
  useEffect(() => {
    if (!open) return;
    api<{ enabled: boolean }>('/admin/2fa').then((r) => setTwoFactor(r.enabled)).catch(() => {});
  }, [open]);

  const confirm = async () => {
    if (!password) return;
    setBusy(true); setError('');
    try {
      await api('/admin/reauth', { body: { password, code } });
      finish(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = () => finish(false);

  if (!open) return null;
  return (
    <Modal transparent animationType="fade" visible onRequestClose={cancel}>
      <Pressable style={styles.backdrop} onPress={cancel} accessibilityLabel="Cancel" />
      <View pointerEvents="box-none" style={styles.center}>
        <View style={styles.box}>
          <View style={styles.icon}><Ionicons name="shield-checkmark" size={24} color={C.royal} /></View>
          <Text style={styles.title}>Confirm it’s you</Text>
          <Text style={styles.message}>
            This action moves money, changes access or reveals identity data. Enter your admin password
            {twoFactor ? ' and the code from your authenticator app' : ''}. You won’t be asked again for 10 minutes.
          </Text>
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoFocus
            onSubmitEditing={twoFactor ? undefined : confirm} />
          {twoFactor && (
            <Field label="6-digit code" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" onSubmitEditing={confirm} />
          )}
          {!!error && <Text style={styles.error}>{error}</Text>}
          <View style={styles.actions}>
            <Button small kind="ghost" title="Cancel" onPress={cancel} />
            <Button small title="Confirm" onPress={confirm} loading={busy} disabled={!password || (twoFactor && code.length < 6)} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(20,12,30,0.5)' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  box: { width: '100%', maxWidth: 420, padding: 22, gap: 12, borderRadius: radius.lg, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge },
  icon: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.royalSoft, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 20, fontWeight: '700', color: C.ink },
  message: { fontSize: 15, lineHeight: 21, color: C.muted },
  error: { color: C.red, fontSize: 13 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
});
