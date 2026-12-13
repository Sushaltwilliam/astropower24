import { useState } from 'react';
import { Text } from '@/components/text';

import { Button, Card, Field, H1, Ionicons, P, Row, Screen } from '@/components/ui';
import { C } from '@/constants/theme';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function AdminLogin() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api('/auth/admin-login', { body: { email, password, code } });
      if (r.two_factor_required) {
        setNeedsCode(true);
        return;
      }
      await signIn(r.token, r.user);
    } catch (e: any) {
      setError(e.message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={[]}>
      <H1>Operations portal</H1>
      <P muted>Approvals, pricing, sessions, refunds and payouts.</P>
      <Card>
        {needsCode ? (
          <>
            <Row gap={10}>
              <Ionicons name="shield-checkmark" size={22} color={C.royal} />
              <Text style={{ flex: 1, color: C.ink, fontWeight: '600' }}>Enter the 6-digit code from your authenticator app</Text>
            </Row>
            <Field label="Authentication code" value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
              keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" autoFocus onSubmitEditing={submit} />
            <Button title="Verify and sign in" onPress={submit} loading={busy} disabled={code.length < 6} />
            <Button kind="ghost" small title="Use a different account" onPress={() => { setNeedsCode(false); setCode(''); setPassword(''); }} />
          </>
        ) : (
          <>
            <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
            <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" onSubmitEditing={submit} />
            <Button title="Sign in" onPress={submit} loading={busy} />
          </>
        )}
        {error ? <Text style={{ color: C.red }}>{error}</Text> : null}
      </Card>
      <Text style={{ color: C.muted, fontSize: 12, textAlign: 'center' }}>
        Repeated wrong attempts are paused for 15 minutes. Every sign-in is recorded in the activity log.
      </Text>
    </Screen>
  );
}
