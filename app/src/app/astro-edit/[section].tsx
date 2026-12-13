import * as DocumentPicker from 'expo-document-picker';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';

import { Avatar, Button, Card, Chip, Field, FieldError, H2, Ionicons, notify, P, Row, Screen, Segmented } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Astrologer } from '@/lib/types';
import { useSensitiveScreen } from '@/lib/protect';
import { PhoneCard } from '@/components/phone-card';

const LANGS = ['Hindi', 'English', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Marathi', 'Gujarati', 'Bengali', 'Punjabi'];
const ID_TYPES: [string, string][] = [['PAN', 'PAN'], ['Aadhaar', 'Aadhaar'], ['Passport', 'Passport']];
const TITLES: Record<string, string> = { public: 'Public profile', rates: 'Consultation rates', kyc: 'Identity verification', bank: 'Bank account' };
const BIO_MIN = 30;

/** One section of the astrologer's profile on its own screen; saving sends the whole profile back. */
export default function EditSection() {
  const { section = 'public' } = useLocalSearchParams<{ section: string }>();
  useSensitiveScreen('astro-edit', section === 'kyc' || section === 'bank');
  const { refresh } = useAuth();
  const [a, setA] = useState<Astrologer | null>(null);
  const [skills, setSkills] = useState<string[]>([]);
  const [topics, setTopics] = useState<string[]>([]);
  const [form, setForm] = useState<any>({});
  const [confirmAcc, setConfirmAcc] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Astrologer>('/panel/profile').then((p) => {
      setA(p);
      setForm({ ...p, chat_rate: String(p.chat_rate_paise / 100), call_rate: String(p.call_rate_paise / 100), experience: String(p.experience_years) });
      setConfirmAcc(p.bank_account || '');
    });
    api<string[]>('/astrologers/skills').then(setSkills).catch(() => {});
    api<string[]>('/astrologers/topics').then(setTopics).catch(() => {});
  }, []);

  const set = (k: string) => (v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  const toggleIn = (k: 'skills' | 'topics' | 'languages', v: string) =>
    setForm((f: any) => ({ ...f, [k]: f[k]?.includes(v) ? f[k].filter((x: string) => x !== v) : [...(f[k] || []), v] }));

  // What must be filled on this screen before it can be saved.
  const problems: Record<string, string> = {};
  if (section === 'public') {
    if ((form.display_name || '').trim().length < 2) problems.display_name = 'Enter the name customers will see';
    if (form.experience === '') problems.experience = 'Enter your years of experience';
    if (!form.skills?.length) problems.skills = 'Pick at least one speciality';
    if (!form.topics?.length) problems.topics = 'Pick at least one topic';
    if (!form.languages?.length) problems.languages = 'Pick at least one language';
    if ((form.bio || '').trim().length < BIO_MIN) problems.bio = `Write at least ${BIO_MIN} characters`;
  } else if (section === 'rates') {
    if (!(Number(form.chat_rate) >= 1)) problems.chat_rate = 'Enter at least ₹1 per minute';
    if (!(Number(form.call_rate) >= 1)) problems.call_rate = 'Enter at least ₹1 per minute';
  } else if (section === 'kyc') {
    if (!form.kyc_id_type) problems.kyc_id_type = 'Choose an ID type';
    if ((form.kyc_id_number || '').trim().length < 6) problems.kyc_id_number = 'Enter your ID number';
  } else if (section === 'bank') {
    if (!/^\d{9,18}$/.test(form.bank_account || '')) problems.bank_account = 'Enter a 9 to 18 digit account number';
    if (confirmAcc !== form.bank_account) problems.confirm = 'Account numbers don’t match';
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(form.bank_ifsc || '')) problems.bank_ifsc = 'Enter an 11-character IFSC, like HDFC0001234';
  }
  const show = (k: string) => (tried ? problems[k] : undefined);

  const save = async () => {
    if (Object.keys(problems).length) return setTried(true);
    setBusy(true);
    try {
      const p = await api<Astrologer>('/panel/profile', { method: 'PUT', body: {
        display_name: form.display_name.trim(), bio: (form.bio || '').trim(), skills: form.skills || [], topics: form.topics || [], languages: form.languages || [],
        experience_years: Number(form.experience) || 0, chat_rate_paise: Math.round(Number(form.chat_rate) * 100),
        call_rate_paise: Math.round(Number(form.call_rate) * 100), photo_url: form.photo_url || '',
        kyc_id_type: form.kyc_id_type || '', kyc_id_number: (form.kyc_id_number || '').trim(),
        bank_account: form.bank_account || '', bank_ifsc: form.bank_ifsc || '',
      } });
      setA(p);
      refresh();
      notify('Saved', p.status === 'pending' ? 'Our team reviews new profiles within 48 hours.' : '');
      router.back();
    } catch (e: any) {
      notify('Not saved', e.message);
    } finally {
      setBusy(false);
    }
  };

  const uploadId = async () => {
    const pick = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', 'application/pdf'], copyToCacheDirectory: true });
    if (pick.canceled) return;
    const doc = pick.assets[0];
    const fd = new FormData();
    // Web gives a real File; on phones React Native uploads from the file's uri.
    fd.append('file', doc.file ?? ({ uri: doc.uri, name: doc.name, type: doc.mimeType || 'application/octet-stream' } as any));
    try {
      await api('/panel/kyc-document', { form: fd });
      setA((x) => (x ? { ...x, has_kyc_document: true } : x));
      notify('ID uploaded', 'Our team will review it shortly.');
    } catch (e: any) {
      notify('Upload failed', e.message);
    }
  };

  if (!a) return <Screen tabs={false} edges={[]}><Stack.Screen options={{ title: TITLES[section] }} /><P muted>Loading…</P></Screen>;
  const locked = a.status === 'approved';

  return (
    <Screen tabs={false} edges={[]}>
      <Stack.Screen options={{ title: TITLES[section] || 'Profile' }} />

      {section === 'public' && (
        <>
          <Card>
            <Row gap={14}>
              <Avatar uri={form.photo_url} name={form.display_name || ''} size={64} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink }}>{form.display_name || 'Your name'}</Text>
                <P muted>This is how customers see you in search and on your profile.</P>
              </View>
            </Row>
            <Field label="Display name" required error={show('display_name')} value={form.display_name} onChangeText={set('display_name')} />
            <Field label="Photo URL" value={form.photo_url} onChangeText={set('photo_url')} placeholder="https://…" autoCapitalize="none"
              hint="A clear, friendly face photo gets more consultations" />
            <Field label="Years of experience" required error={show('experience')} value={form.experience} keyboardType="number-pad"
              onChangeText={(t) => set('experience')(t.replace(/\D/g, '').slice(0, 2))} />
          </Card>
          <PhoneCard note="Customer calls ring this number. Customers never see it." />
          <Card>
            <H2>Specialities<Text style={{ color: C.red }}> *</Text></H2>
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              {skills.map((s) => <Chip key={s} label={s} active={form.skills?.includes(s)} onPress={() => toggleIn('skills', s)} />)}
            </Row>
            {show('skills') ? <FieldError text={show('skills')!} /> : null}
            <H2>Topics you help with<Text style={{ color: C.red }}> *</Text></H2>
            <P muted>Customers browse by topic on the home screen.</P>
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              {topics.map((s) => <Chip key={s} label={s} active={form.topics?.includes(s)} onPress={() => toggleIn('topics', s)} />)}
            </Row>
            {show('topics') ? <FieldError text={show('topics')!} /> : null}
            <H2>Languages<Text style={{ color: C.red }}> *</Text></H2>
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              {LANGS.map((s) => <Chip key={s} label={s} active={form.languages?.includes(s)} onPress={() => toggleIn('languages', s)} />)}
            </Row>
            {show('languages') ? <FieldError text={show('languages')!} /> : null}
          </Card>
          <Card>
            <Field label="About you" required error={show('bio')} value={form.bio} onChangeText={set('bio')} multiline maxLength={1000}
              hint={`${(form.bio || '').trim().length} characters · customers read this before they consult you`} />
          </Card>
        </>
      )}

      {section === 'rates' && (
        <Card>
          <P muted>Customers pay per started minute from their wallet. The platform commission is deducted from each session and the rest is added to your earnings.</P>
          <Row style={{ alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}><Field label="Chat (₹ per minute)" required error={show('chat_rate')} value={form.chat_rate} onChangeText={set('chat_rate')} keyboardType="decimal-pad" /></View>
            <View style={{ flex: 1 }}><Field label="Call (₹ per minute)" required error={show('call_rate')} value={form.call_rate} onChangeText={set('call_rate')} keyboardType="decimal-pad" /></View>
          </Row>
          <Row gap={8} style={{ backgroundColor: C.goldSoft, padding: 12, borderRadius: 12 }}>
            <Ionicons name="information-circle" size={16} color={C.gold} />
            <Text style={{ color: C.gold, flex: 1, fontSize: 13 }}>
              A 30-minute chat at {rupees(Math.round(Number(form.chat_rate || 0) * 100))}/min costs the customer {rupees(Math.round(Number(form.chat_rate || 0) * 3000))}. Admin may adjust rates.
            </Text>
          </Row>
        </Card>
      )}

      {section === 'kyc' && (
        <Card>
          {locked ? (
            <Row gap={8} style={{ backgroundColor: 'rgba(36,138,61,0.1)', padding: 12, borderRadius: 12 }}>
              <Ionicons name="shield-checkmark" size={18} color={C.green} />
              <Text style={{ color: C.green, flex: 1, fontWeight: '600' }}>Your identity is verified. Contact support to change these details.</Text>
            </Row>
          ) : (
            <P muted>We verify every astrologer before they go live. Your ID is stored privately and only our verification team can see it.</P>
          )}
          <Text style={{ fontSize: 13, color: C.muted, fontWeight: '500', marginLeft: 4 }}>ID type<Text style={{ color: C.red }}> *</Text></Text>
          {locked ? <P>{form.kyc_id_type || '—'}</P> : <Segmented value={form.kyc_id_type || ''} options={ID_TYPES} onChange={set('kyc_id_type')} />}
          {show('kyc_id_type') ? <FieldError text={show('kyc_id_type')!} /> : null}
          <Field label="ID number" required error={show('kyc_id_number')} value={form.kyc_id_number} onChangeText={set('kyc_id_number')}
            editable={!locked} autoCapitalize="characters" placeholder={form.kyc_id_type === 'Aadhaar' ? '1234 5678 9012' : 'ABCDE1234F'} />
          <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <Row gap={6} style={{ flex: 1 }}>
              <Ionicons name={a.has_kyc_document || locked ? 'checkmark-circle' : 'document-outline'} size={18} color={a.has_kyc_document || locked ? C.green : C.muted} />
              <Text style={{ color: a.has_kyc_document || locked ? C.green : C.muted, flex: 1 }}>
                {locked ? 'Document verified' : a.has_kyc_document ? 'ID document uploaded' : 'Upload a photo or PDF of your ID'}
              </Text>
            </Row>
            {!locked && <Button small kind="ghost" title={a.has_kyc_document ? 'Replace' : 'Upload ID'} icon="cloud-upload" onPress={uploadId} />}
          </Row>
        </Card>
      )}

      {section === 'bank' && (
        <Card>
          <P muted>Payouts are sent to this account. It must be in your own name.</P>
          <Field label="Account number" required error={show('bank_account')} value={form.bank_account}
            onChangeText={(t) => set('bank_account')(t.replace(/\D/g, ''))} keyboardType="number-pad" />
          <Field label="Confirm account number" required error={show('confirm')} value={confirmAcc}
            onChangeText={(t) => setConfirmAcc(t.replace(/\D/g, ''))} keyboardType="number-pad" />
          <Field label="IFSC" required error={show('bank_ifsc')} value={form.bank_ifsc} placeholder="HDFC0001234"
            onChangeText={(t) => set('bank_ifsc')(t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11))} autoCapitalize="characters" />
        </Card>
      )}

      {!(section === 'kyc' && locked) && <Button title="Save" icon="checkmark" onPress={save} loading={busy} />}
    </Screen>
  );
}
