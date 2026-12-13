import { useState } from 'react';
import { View } from 'react-native';

import { Text } from '@/components/text';
import { Badge, Button, Card, Field, H2, notify, P, Row } from '@/components/ui';
import { C } from '@/constants/theme';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { User } from '@/lib/types';

/** "+919444488440" -> "+91 94444 88440" */
function pretty(phone?: string | null) {
  const m = /^\+91(\d{5})(\d{5})$/.exec(phone || '');
  return m ? `+91 ${m[1]} ${m[2]}` : phone || '';
}

/**
 * The account's mobile number, verified. Changing it sends a code to the new number; nothing changes until that
 * code is entered. Other devices are signed out afterwards, because sign-ins are tied to the number.
 */
export function PhoneCard({ note }: { note?: string }) {
  const { user, signIn } = useAuth();
  const [step, setStep] = useState<'view' | 'number' | 'code'>('view');
  const [phone, setPhone] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reset = () => { setStep('view'); setPhone(''); setCode(''); setDevCode(''); setError(''); };
  const send = async () => {
    setBusy(true); setError('');
    try {
      const r = await api<{ phone: string; dev_code?: string }>('/auth/phone/request', { body: { phone } });
      setSentTo(r.phone); setDevCode(r.dev_code || ''); setStep('code');
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const verify = async () => {
    setBusy(true); setError('');
    try {
      const r = await api<{ user: User; token: string }>('/auth/phone/verify', { body: { phone: sentTo, code } });
      await signIn(r.token, r.user);
      reset();
      notify('Number updated', `${pretty(r.user.phone)} is verified. Other devices were signed out.`);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <Card>
      <Row style={{ justifyContent: 'space-between' }}>
        <H2>Mobile number</H2>
        {user?.phone ? <Badge text="Verified" color={C.green} /> : <Badge text="Not added" color={C.orange} />}
      </Row>
      {step === 'view' && (
        <>
          <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 8 }}>
            <Text style={{ fontSize: 18, fontWeight: '600', color: C.ink }}>{pretty(user?.phone) || 'No number yet'}</Text>
            <Button small kind="outline" icon="create-outline" title={user?.phone ? 'Change' : 'Add number'} onPress={() => setStep('number')} />
          </Row>
          {note ? <P muted>{note}</P> : null}
        </>
      )}
      {step === 'number' && (
        <>
          <Field label="New mobile number" value={phone} onChangeText={(t) => setPhone(t.replace(/[^\d+ ]/g, '').slice(0, 16))}
            keyboardType="phone-pad" placeholder="98765 43210" autoFocus error={error || undefined} />
          <P muted>{'We will send a 6-digit code to this number. Your number changes only after you enter it.'}</P>
          <Row gap={8}>
            <View style={{ flex: 1 }}><Button kind="ghost" title="Cancel" onPress={reset} /></View>
            <View style={{ flex: 1 }}><Button title="Get code" onPress={send} loading={busy} disabled={phone.replace(/\D/g, '').length < 10} /></View>
          </Row>
        </>
      )}
      {step === 'code' && (
        <>
          <P>Enter the code sent to {pretty(sentTo)}.</P>
          <Field label="6-digit code" value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad" autoFocus error={error || undefined} />
          {devCode ? <Text style={{ color: C.gold, fontWeight: '600' }}>Test mode code: {devCode}</Text> : null}
          <Row gap={8}>
            <View style={{ flex: 1 }}><Button kind="ghost" title="Back" onPress={() => { setStep('number'); setCode(''); setError(''); }} /></View>
            <View style={{ flex: 1 }}><Button title="Verify" icon="shield-checkmark" onPress={verify} loading={busy} disabled={code.length < 6} /></View>
          </Row>
        </>
      )}
    </Card>
  );
}
