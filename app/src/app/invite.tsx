import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, Share, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Button, Card, Empty, Field, H2, Ionicons, Label, notify, P, Row, Screen, Stat, Stats } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useT } from '@/lib/i18n';

interface Referral {
  enabled: boolean; code: string; bonus_paise: number; invited: number; rewarded: number; earned_paise: number;
  can_enter_code: boolean; share_text: string;
}

/** Invite friends: share a code, both wallets get credit when the friend makes a first recharge. */
export default function Invite() {
  const { t } = useT();
  const { refresh } = useAuth();
  const [r, setR] = useState<Referral | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Referral>('/me/referral').then(setR).catch((e) => notify(e.message)), []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const share = async () => {
    if (!r) return;
    try {
      if (Platform.OS === 'web') {
        if (navigator.share) await navigator.share({ text: r.share_text });
        else {
          await navigator.clipboard.writeText(r.share_text);
          notify(t('Copied'), t('Your invite message is on the clipboard.'));
        }
      } else await Share.share({ message: r.share_text });
    } catch {}
  };

  const apply = async () => {
    setBusy(true);
    try {
      const next = await api<Referral>('/me/referral', { body: { code: code.trim() } });
      setR(next);
      setCode('');
      notify(t('Code applied'), t('You both get {amount} after your first recharge.', { amount: rupees(next.bonus_paise) }));
      refresh();
    } catch (e: any) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!r) return <Screen tabs={false} edges={[]}><Label>{t('Loading…')}</Label></Screen>;
  if (!r.enabled) {
    return <Screen tabs={false} edges={[]}><Empty icon="gift-outline" title={t('Invites are not active right now')} text={t('Check back soon.')} /></Screen>;
  }
  return (
    <Screen tabs={false} edges={[]} onRefresh={load}>
      <Card style={{ alignItems: 'center', gap: 12 }}>
        <View style={styles.gift}><Ionicons name="gift" size={30} color={C.white} /></View>
        <H2 style={{ textAlign: 'center' }}>{t('Invite a friend, you both get {amount}', { amount: rupees(r.bonus_paise) })}</H2>
        <P muted style={{ textAlign: 'center' }}>
          {t('Share your code. When your friend signs up and makes a first recharge, {amount} lands in both wallets.', { amount: rupees(r.bonus_paise) })}
        </P>
        <View style={styles.codeBox}><Text style={styles.code}>{r.code}</Text></View>
        <Button icon="share-social" title={t('Share invite')} onPress={share} />
      </Card>
      <Stats>
        <Stat label={t('Friends joined')} value={String(r.invited)} />
        <Stat label={t('Rewards earned')} value={String(r.rewarded)} />
        <Stat dark label={t('Earned')} value={rupees(r.earned_paise)} />
      </Stats>
      {r.can_enter_code && (
        <Card>
          <H2>{t('Have a code?')}</H2>
          <P muted>{t('Enter a friend’s code before your first recharge.')}</P>
          <Row style={{ alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>
              <Field value={code} onChangeText={(v) => setCode(v.toUpperCase())} placeholder="ABC123" autoCapitalize="characters" />
            </View>
            <Button title={t('Apply')} onPress={apply} loading={busy} disabled={code.trim().length < 4} />
          </Row>
        </Card>
      )}
      <Label>{t('One code per account. Rewards are wallet credit for consultations and cannot be withdrawn.')}</Label>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gift: { width: 64, height: 64, borderRadius: 32, backgroundColor: C.maroon, alignItems: 'center', justifyContent: 'center' },
  codeBox: { paddingHorizontal: 22, paddingVertical: 10, borderRadius: radius.md, backgroundColor: C.goldSoft, borderWidth: 1, borderColor: C.goldLine, borderStyle: 'dashed' },
  code: { fontSize: 28, fontWeight: '700', color: C.ink, letterSpacing: 5 },
});
