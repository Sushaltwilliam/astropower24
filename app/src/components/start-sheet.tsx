import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Button, Chip, Glass, Ionicons, notify, Row } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api, ApiError, rupees } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { pauseStart } from '@/lib/start';
import { Astrologer, FamilyProfile } from '@/lib/types';

const LIMITS = [10000, 20000, 50000]; // Rs 100, 200, 500

/**
 * Confirm a consultation before it starts: who it is for, the price, what the wallet covers,
 * the welcome offer, and an optional "stop at" spending limit. Nothing is charged until the
 * astrologer accepts and replies. Render it with `key={kind}` so each opening starts fresh.
 */
export function StartSheet({ a, kind, topic, onClose }: { a: Astrologer; kind: 'chat' | 'call' | null; topic?: string; onClose: () => void }) {
  const { user, refresh } = useAuth();
  const { t } = useT();
  const [family, setFamily] = useState<FamilyProfile[]>([]);
  const [who, setWho] = useState<number | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!kind) return;
    refresh();
    api<FamilyProfile[]>('/me/family').then(setFamily).catch(() => {});
  }, [kind, refresh]);

  if (!kind || !user) return null;
  const rate = kind === 'chat' ? a.chat_rate_paise : a.call_rate_paise;
  const free = user.free_minutes_available || 0;
  const wallet = user.wallet_paise;
  const budget = limit ? Math.min(limit, wallet) : wallet;
  const minutes = Math.floor(budget / rate) + free;
  const minBalance = rate * (user.min_balance_minutes || 5);
  const needsMoney = !free && wallet < minBalance;
  const needsBirth = who === null && !user.birth_date;

  const start = async () => {
    if (needsBirth) {
      // Come back to this sheet as soon as the details are saved.
      pauseStart({ a, kind, topic });
      onClose();
      notify(t('One quick step'), t('Add your birth details so the astrologer can read your chart.'));
      router.push('/birth-details');
      return;
    }
    setBusy(true);
    try {
      const c = await api('/consultations', { body: { astrologer_id: a.id, kind, spend_limit_paise: limit, profile_id: who, topic: topic || undefined } });
      onClose();
      router.push(`/consult/${c.id}`);
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 402) {
        onClose();
        notify(t('Add money to continue'), err.message);
        router.push('/wallet');
      } else notify(t('Could not start'), err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal transparent animationType="slide" visible onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t('Close')} />
      <View style={styles.sheetWrap} pointerEvents="box-none">
        <Glass strong style={styles.sheet}>
          <ScrollView contentContainerStyle={{ gap: 16 }} showsVerticalScrollIndicator={false}>
            <View style={styles.grabber} />
            <Text display style={styles.title}>{kind === 'chat' ? t('Chat with {name}', { name: a.display_name }) : t('Call {name}', { name: a.display_name })}</Text>

            {free > 0 && (
              <Row gap={10} style={styles.offer}>
                <Ionicons name="gift" size={20} color={C.green} />
                <Text style={{ flex: 1, color: C.green, fontWeight: '600' }}>{t('Your first {n} minutes are free', { n: free })}</Text>
              </Row>
            )}

            <View style={{ gap: 8 }}>
              <Text style={styles.label}>{t('Who is this consultation for?')}</Text>
              <Row gap={8} style={{ flexWrap: 'wrap' }}>
                <Chip icon="person" label={t('Me')} active={who === null} onPress={() => setWho(null)} />
                {family.map((f) => <Chip key={f.id} label={`${f.name} · ${t(f.relation)}`} active={who === f.id} onPress={() => setWho(f.id)} />)}
                <Chip icon="add" label={t('Add family')} onPress={() => { onClose(); router.push('/family'); }} />
              </Row>
            </View>

            <View style={styles.priceBox}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={styles.muted}>{t('Price')}</Text>
                <Text style={styles.strong}>{t('{price}/min', { price: rupees(rate) })}</Text>
              </Row>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={styles.muted}>{t('Wallet balance')}</Text>
                <Text style={styles.strong}>{rupees(wallet)}</Text>
              </Row>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={styles.muted}>{t('Enough for about')}</Text>
                <Text style={[styles.strong, { color: C.royal }]}>{t('{n} min', { n: minutes })}</Text>
              </Row>
              <Text style={styles.small}>{t('Every started minute is billed. You are not charged if the astrologer doesn’t reply.')}</Text>
            </View>

            <View style={{ gap: 8 }}>
              <Text style={styles.label}>{t('Stop the session at')}</Text>
              <Row gap={8} style={{ flexWrap: 'wrap' }}>
                <Chip label={t('No limit')} active={limit === null} onPress={() => setLimit(null)} />
                {LIMITS.filter((l) => l >= rate).map((l) => (
                  <Chip key={l} label={rupees(l)} active={limit === l} onPress={() => setLimit(l)} />
                ))}
              </Row>
              {limit ? <Text style={styles.small}>{t('The session ends by itself when it reaches {amount}.', { amount: rupees(limit) })}</Text> : null}
            </View>

            {needsMoney ? (
              <>
                <Text style={[styles.small, { color: C.red }]}>{t('Add at least {amount} to start ({n} minutes).', { amount: rupees(minBalance), n: user.min_balance_minutes || 5 })}</Text>
                <Button title={t('Add money')} icon="wallet" onPress={() => { onClose(); router.push('/wallet'); }} />
              </>
            ) : (
              <Button title={kind === 'chat' ? t('Start chat') : t('Start call')} icon={kind === 'chat' ? 'chatbubble' : 'call'} onPress={start} loading={busy} />
            )}
            <Button kind="ghost" small title={t('Cancel')} onPress={onClose} />
          </ScrollView>
        </Glass>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(20,12,30,0.45)' },
  sheetWrap: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 560, maxHeight: '88%', padding: 20, paddingBottom: 34, borderBottomLeftRadius: 0, borderBottomRightRadius: 0, borderRadius: radius.lg },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.line },
  title: { fontSize: 24, fontWeight: '600', color: C.ink },
  offer: { backgroundColor: C.greenSoft, padding: 12, borderRadius: 14 },
  label: { fontSize: 13, color: C.muted, fontWeight: '600' },
  priceBox: { backgroundColor: C.fill, borderRadius: 16, padding: 14, gap: 8 },
  muted: { color: C.muted, fontSize: 15 },
  strong: { color: C.ink, fontSize: 15, fontWeight: '700' },
  small: { color: C.muted, fontSize: 13, lineHeight: 17 },
});
