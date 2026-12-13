import { router, useFocusEffect } from 'expo-router';
import { formatBirthTime } from '@/components/birth-time';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';

import { Avatar, Card, Columns, confirm, H1, H2, ListRow, notify, Row, Screen, Segmented } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, cached, rupees } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Lang, LANGUAGES, useT } from '@/lib/i18n';
import { NotificationSettings } from '@/components/notification-settings';

export default function Profile() {
  const { user, signOut, signOutEverywhere, deleteAccount } = useAuth();
  const { t, lang, setLang } = useT();
  // The last sign-ins to this account: a stranger's session is noticed, and "Sign out of all devices" is one tap below.
  const [signIns, setSignIns] = useState<{ at: string; ip: string; method: string }[]>(() => cached('/me/sign-ins') || []);
  useFocusEffect(useCallback(() => { api<{ at: string; ip: string; method: string }[]>('/me/sign-ins').then(setSignIns).catch(() => {}); }, []));
  if (!user) return null;

  const birth = user.birth_date
    ? `${new Date(user.birth_date).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}${user.birth_time ? ` · ${formatBirthTime(user.birth_time)}` : ''}`
    : t('Add to get accurate readings');

  return (
    <Screen>
      <H1>{t('Me')}</H1>
      <Columns>
        <View style={{ gap: 16 }}>
          <Card onPress={() => router.push('/birth-details')}>
            <Row gap={14}>
              <Avatar name={user.name} size={60} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, letterSpacing: -0.3 }}>{user.name || t('Add your name')}</Text>
                <Text style={{ color: C.muted, fontSize: 15, marginTop: 2 }}>{user.phone || user.email}</Text>
              </View>
            </Row>
          </Card>

          <Card style={{ paddingVertical: 2, gap: 0 }}>
            <ListRow first icon="planet" title={t('Birth details')} subtitle={birth} onPress={() => router.push('/birth-details')} />
            <ListRow icon="people" title={t('Family profiles')} subtitle={t('Ask about your spouse, children or parents')} onPress={() => router.push('/family')} tint="#C2477A" />
            <ListRow icon="sparkles" title={t('Your Kundli')} subtitle={t('Vedic sun sign and chart reading')} onPress={() => router.push('/kundli')} tint="#920A11" />
            <ListRow icon="leaf" title={t('My remedies')} subtitle={t('Remedies your astrologers gave you')} onPress={() => router.push('/remedies')} tint={C.green} />
          </Card>
          <Card style={{ paddingVertical: 2, gap: 0 }}>
            <ListRow first icon="wallet" title={t('Wallet')} subtitle={rupees(user.wallet_paise, 2)} onPress={() => router.push('/wallet')} tint={C.green} />
            <ListRow icon="chatbubbles" title={t('Chats & calls')} onPress={() => router.push('/history')} tint="#3478F6" />
            <ListRow icon="gift" title={t('Invite friends')} subtitle={t('Share your code, earn wallet credit')} onPress={() => router.push('/invite')} tint="#C2477A" />
          </Card>
        </View>
        <View style={{ gap: 16 }}>
          {signIns.length > 0 && (
            <Card>
              <H2>{t('Recent sign-ins')}</H2>
              {signIns.slice(0, 4).map((s, i) => (
                <Row key={i} style={{ justifyContent: 'space-between' }}>
                  <Text style={{ color: C.ink, fontSize: 15 }}>{new Date(s.at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</Text>
                  <Text style={{ color: C.muted, fontSize: 13 }}>{s.ip}{s.method === 'google' ? ' · Google' : ''}</Text>
                </Row>
              ))}
              <Text style={{ color: C.muted, fontSize: 13 }}>{t('Not you? Use “Sign out of all devices” below.')}</Text>
            </Card>
          )}
          <Card>
            <Row gap={8}><Text style={{ color: C.ink, fontSize: 16, fontWeight: '600', flex: 1 }}>{t('App language')}</Text></Row>
            <Segmented<Lang> value={lang} onChange={setLang} options={LANGUAGES} />
          </Card>

          <NotificationSettings />

          <Card style={{ paddingVertical: 2, gap: 0 }}>
            <ListRow first icon="help-buoy" title={t('Help & support')} subtitle={t('Raise a ticket, ask for a refund, stay safe')} onPress={() => router.push('/support')} tint="#7A0E15" />
            <ListRow icon="shield-checkmark" title={t('Privacy & terms')} subtitle={t('Your details are shared only with the expert you consult')} tint={C.muted}
              onPress={() => router.push('/legal')} />
          </Card>

          <Card style={{ paddingVertical: 2, gap: 0 }}>
            <ListRow first icon="log-out" title={t('Sign out')} tint={C.red} right={<View />}
              onPress={() => confirm(t('Sign out?'), t('You can sign back in with an OTP anytime.'), signOut, t('Sign out'))} />
            <ListRow icon="phone-portrait" title={t('Sign out of all devices')} subtitle={t('Use this if you lost a phone')} tint={C.red} right={<View />}
              onPress={() => confirm(t('Sign out everywhere?'), t('Every phone and browser signed in to this account will be signed out.'), signOutEverywhere, t('Sign out everywhere'))} />
            <ListRow icon="trash" title={t('Delete my account')} subtitle={t('Erase your personal data permanently')} tint={C.red} right={<View />}
              onPress={() => confirm(t('Delete your account?'), t('Your name, number, birth details and messages are erased. Any wallet balance is forfeited. Payment records are kept as the law requires. This cannot be undone.'),
                () => deleteAccount().catch((e) => notify(t('Account not deleted'), e.message)), t('Delete account'))} />
          </Card>
        </View>
      </Columns>
    </Screen>
  );
}
