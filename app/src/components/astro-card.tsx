import { router } from 'expo-router';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { C, radius } from '@/constants/theme';
import { rupees } from '@/lib/api';
import { useAppInfo } from '@/lib/app-info';
import { fmtCount, useFollow } from '@/lib/follows';
import { adClick } from '@/lib/sponsored';
import { useT } from '@/lib/i18n';
import { startConsult } from '@/lib/start';
import { useAuth } from '@/lib/auth';
import { joinWaitlist, useWaitlist, waitText } from '@/lib/waitlist';
import { Astrologer } from '@/lib/types';

import { Avatar, Badge, Button, Card, Ionicons, notify, Row, Stars } from './ui';

/** Small proofs of quality, computed from numbers everyone can see. */
export function highlights(a: Astrologer): [string, string][] {
  const out: [string, string][] = [];
  if (a.rating_avg >= 4.7 && a.rating_count >= 10) out.push(['Top rated', C.gold]);
  if ((a.total_consultations || 0) >= 50) out.push(['Popular', '#C2477A']);
  if (a.experience_years >= 10) out.push(['10+ years', C.royal]);
  return out.slice(0, 2);
}

/** Heart + follower count; tapping follows or unfollows. Customers use the count as a trust signal. */
export function FollowButton({ a, large, heartOnly }: { a: Astrologer; large?: boolean; heartOnly?: boolean }) {
  const { t } = useT();
  const { following, count, toggle } = useFollow(a.id, a.followers || 0);
  if (heartOnly) {
    // Small cards: a heart is enough; filled means following.
    return (
      <Pressable onPress={(e) => { e.stopPropagation?.(); toggle().catch((err) => notify(err.message)); }} hitSlop={8}
        accessibilityRole="button" accessibilityState={{ selected: following }}
        accessibilityLabel={`${following ? t('Following') : t('Follow')} · ${count} ${t('followers')}`}
        style={({ pressed }) => [styles.heart, following && styles.followOn, pressed && { opacity: 0.7 }]}>
        <Ionicons name={following ? 'heart' : 'heart-outline'} size={16} color={following ? C.white : C.maroon} />
      </Pressable>
    );
  }
  return (
    <Pressable onPress={(e) => { e.stopPropagation?.(); toggle().catch((err) => notify(err.message)); }} hitSlop={6}
      accessibilityRole="button" accessibilityState={{ selected: following }}
      accessibilityLabel={`${following ? t('Following') : t('Follow')} · ${count} ${t('followers')}`}
      style={({ pressed }) => [styles.follow, following && styles.followOn, large && styles.followLarge, pressed && { opacity: 0.7 }]}>
      <Ionicons name={following ? 'heart' : 'heart-outline'} size={large ? 16 : 13} color={following ? C.white : C.maroon} />
      <Text style={[styles.followText, large && { fontSize: 14 }, following && { color: C.white }]}>
        {following ? t('Following') : t('Follow')} · {fmtCount(count)}
      </Text>
    </Pressable>
  );
}

/** "Ad" tag on promoted astrologers: always shown on paid placements. */
export function SponsoredTag() {
  const { t } = useT();
  return <View style={styles.sponsored}><Text style={styles.sponsoredText}>{t('Ad')}</Text></View>;
}

/** "First 5 min free" on cards while a new customer's welcome offer is unused. */
export function useFreeMinutes() {
  const { user } = useAuth();
  return user?.role === 'customer' ? user.free_minutes_available || 0 : 0;
}

export function FreeTag({ n }: { n: number }) {
  const { t } = useT();
  return <View style={styles.free}><Ionicons name="gift" size={11} color={C.white} /><Text style={styles.freeText}>{t('First {n} min free', { n })}</Text></View>;
}

/** Join a busy astrologer's queue from any card, and say where that puts the customer. */
export async function joinQueue(a: Astrologer, t: (s: string, v?: Record<string, string | number>) => string) {
  try {
    const e = await joinWaitlist(a, 'chat');
    notify(t('You are number {n}', { n: e.position }),
      t("About {time} (estimate). We'll notify you when it's your turn. You won't be charged while you wait.", { time: waitText(e.wait_minutes) }));
  } catch (err: any) { notify(err.message); }
}

/** Chat and Call side by side; Call stays visible and explains itself when voice calls are not available yet. */
function ChatCall({ a, ready, small, short, iconOnly, callFirst }: { a: Astrologer; ready: boolean; small?: boolean; short?: boolean; iconOnly?: boolean; callFirst?: boolean }) {
  const { t } = useT();
  const calls = useAppInfo()?.calls_enabled ?? true;
  const free = useFreeMinutes();
  const queued = useWaitlist(false)?.astrologer.id === a.id;
  const open = () => { adClick(a); router.push(`/astrologer/${a.id}`); };
  const start = (kind: 'chat' | 'call') => { adClick(a); startConsult(a, kind); };
  const waitable = a.is_online && (a.is_busy || (a.waiting || 0) > 0);
  const brief = small || short; // one-word labels where the button is narrow
  const chatTitle = ready && !a.waiting ? (free ? (brief ? t('Free') : t('Free chat')) : brief ? t('Chat') : t('Chat now'))
    : waitable ? (queued ? t('In line') : brief ? t('Waitlist') : t('Join waitlist')) : brief ? t('Notify') : t('Notify me');
  const chatPress = ready && !a.waiting ? () => start('chat') : waitable && !queued ? () => { adClick(a); joinQueue(a, t); } : open;
  const live = ready && !a.waiting;
  return (
    <Row gap={6} style={{ alignSelf: 'stretch', flexDirection: callFirst ? 'row-reverse' : 'row' }}>
      {iconOnly ? (
        // The narrowest cards: a symbol is enough, the label is still read out by screen readers.
        <Pressable onPress={chatPress} accessibilityRole="button" accessibilityLabel={chatTitle}
          style={({ pressed }) => [styles.chatIcon, !live && styles.chatIconOff, pressed && { opacity: 0.8 }]}>
          <Ionicons name={live ? 'chatbubble' : waitable ? 'time-outline' : 'notifications-outline'} size={18} color={live ? C.white : C.maroon} />
        </Pressable>
      ) : <Button small kind={ready && !a.waiting ? 'gold' : waitable ? 'outline' : 'glass'} icon={waitable ? 'time-outline' : 'chatbubble'} title={chatTitle}
        style={{ flex: small ? 1 : 1.4 }} onPress={chatPress} />}
      {small ? (
        // Narrow cards: a phone-icon button next to Chat, so both fit without cutting the labels.
        <Pressable onPress={!calls ? () => notify(t('Voice calls are coming soon'), t('Start a chat instead for now.')) : ready ? () => start('call') : open}
          accessibilityRole="button" accessibilityLabel={t('Call')}
          style={({ pressed }) => [styles.callIcon, !(ready && calls) && { opacity: 0.55 }, pressed && { opacity: 0.7 }]}>
          <Ionicons name="call" size={17} color={C.maroon} />
        </Pressable>
      ) : (
        <Button small kind={ready && calls ? 'outline' : 'glass'} icon="call" title={t('Call')} style={{ flex: 1 }}
          onPress={!calls ? () => notify(t('Voice calls are coming soon'), t('Start a chat instead for now.')) : ready ? () => start('call') : open} />
      )}
    </Row>
  );
}

export function availability(a: Astrologer): [string, string] {
  return a.is_busy ? ['Busy', C.orange] : a.is_online ? ['Online', C.green] : ['Offline', C.muted];
}

export function AstroCard({ a, compact }: { a: Astrologer; compact?: boolean }) {
  const { t } = useT();
  const [status, color] = availability(a);
  const open = () => { adClick(a); router.push(`/astrologer/${a.id}`); };
  const ready = a.is_online && !a.is_busy;

  if (compact) {
    return (
      <Card onPress={open} style={styles.compact}>
        <Avatar uri={a.photo_url} name={a.display_name} size={68} online={a.is_online} busy={a.is_busy} />
        <View style={{ alignItems: 'center', gap: 3 }}>
          <Text style={styles.name} numberOfLines={1}>{a.display_name.split(' ').slice(0, 2).join(' ')}</Text>
          <Text style={styles.meta} numberOfLines={1}>{a.skills[0]}</Text>
        </View>
        <Row gap={6}>
          <Stars value={a.rating_avg} size={12} />
          <Text style={styles.rateSmall}>{t('{price}/min', { price: rupees(a.chat_rate_paise) })}</Text>
        </Row>
        <View style={styles.heartCorner}><FollowButton a={a} heartOnly /></View>
        <ChatCall a={a} ready={ready} small iconOnly />
      </Card>
    );
  }

  return (
    <Card onPress={open} style={{ gap: 14 }}>
      <Row gap={14} style={{ alignItems: 'flex-start' }}>
        <View>
          {a.photo_url
            ? <Image source={{ uri: a.photo_url }} style={styles.photoSq} contentFit="cover" transition={150} />
            : <Avatar name={a.display_name} size={64} />}
          <View style={[styles.statusDot, { backgroundColor: a.is_busy ? C.orange : a.is_online ? '#34C759' : C.faint }]} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
          <Row gap={8} style={{ alignItems: 'flex-start' }}>
            <Row gap={5} style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.name, { flexShrink: 1 }]} numberOfLines={1}>{a.display_name}</Text>
              <Ionicons name="checkmark-circle" size={16} color="#2F7DE1" accessibilityLabel={t('Verified')} />
            </Row>
            <FollowButton a={a} />
          </Row>
          <Text style={styles.meta} numberOfLines={1}>{a.skills.join(' · ')}</Text>
          <Row gap={6} style={{ flexWrap: 'wrap', rowGap: 6 }}>
            {highlights(a).map(([label, color]) => <Badge key={label} text={t(label)} color={color} />)}
            {!highlights(a).some(([l]) => l === '10+ years') && a.experience_years > 0
              ? <Badge text={t('{n}+ years', { n: a.experience_years })} color={C.muted} /> : null}
            <Row gap={3}><Ionicons name="star" size={13} color="#F5A623" /><Text style={styles.ratingText}>{a.rating_avg.toFixed(1)}</Text></Row>
            {!ready ? <Badge text={t(status)} color={color} /> : null}
          </Row>
        </View>
      </Row>
      <View style={styles.rule} />
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={[styles.meta, { flex: 1 }]} numberOfLines={1}>
          {t('Languages')}: <Text style={{ color: C.ink, fontWeight: '500' }}>{a.languages.join(', ')}</Text>
        </Text>
        <Text style={styles.rate}>{rupees(a.chat_rate_paise)}<Text style={styles.per}> {t('/min')}</Text></Text>
      </Row>
      <ChatCall a={a} ready={ready} short callFirst />
    </Card>
  );
}

/**
 * Photo-first grid card (two per row on a phone): the picture carries the card, the facts
 * below are short rows with icons so they can be scanned, and one strong button starts a chat.
 */
export function PhotoCard({ a }: { a: Astrologer }) {
  const { t } = useT();
  const free = useFreeMinutes();
  const [status, color] = availability(a);
  const open = () => { adClick(a, 'experts'); router.push(`/astrologer/${a.id}`); };
  const ready = a.is_online && !a.is_busy;
  const orders = a.total_consultations || 0;
  return (
    <Card onPress={open} style={styles.photoCard}>
      <View style={styles.photoWrap}>
        {a.photo_url ? (
          <Image source={{ uri: a.photo_url }} style={styles.photo} contentFit="cover" transition={150} />
        ) : (
          <View style={[styles.photo, { backgroundColor: C.royalSoft, alignItems: 'center', justifyContent: 'center' }]}>
            <Text style={{ color: C.royal, fontWeight: '700', fontSize: 40 }}>{(a.display_name || '?')[0].toUpperCase()}</Text>
          </View>
        )}
        <View style={styles.statusPill}><Badge text={t(status)} color={color} /></View>
        {a.sponsored ? <View style={styles.adCorner}><SponsoredTag /></View> : null}
        <View style={styles.overlay}>
          {free > 0 && a.is_online && <FreeTag n={free} />}
          <View style={[styles.tag, { backgroundColor: 'rgba(22,120,60,0.92)' }]}>
            <Ionicons name="shield-checkmark" size={11} color={C.white} />
            <Text style={styles.tagText}>{t('Verified')}</Text>
          </View>
          <View style={[styles.tag, { backgroundColor: 'rgba(28,23,20,0.78)' }]}>
            <Text style={styles.tagText}>{t('Exp: {n} yrs', { n: a.experience_years })}</Text>
          </View>
        </View>
      </View>
      <View style={styles.photoBody}>
        <Row gap={6}>
          {a.rating_avg || orders ? (
            <>
              <Stars value={a.rating_avg} size={11} />
              {orders ? <Text style={styles.metaSmall}>{t('{n} orders', { n: orders })}</Text> : null}
            </>
          ) : (
            <>
              <Ionicons name="sparkles" size={11} color={C.gold} />
              <Text style={[styles.metaSmall, { color: C.gold, fontWeight: '600' }]}>{t('New on AstroPower24')}</Text>
            </>
          )}
        </Row>
        <Row gap={4}>
          <Text style={[styles.name, { flexShrink: 1 }]} numberOfLines={1}>{a.display_name}</Text>
          <Ionicons name="checkmark-circle" size={15} color={C.green} />
        </Row>
        <Row gap={6}><Ionicons name="sparkles" size={12} color={C.muted} /><Text style={styles.meta} numberOfLines={1}>{a.skills.join(', ')}</Text></Row>
        <Row gap={6}><Ionicons name="language" size={12} color={C.muted} /><Text style={styles.meta} numberOfLines={1}>{a.languages.join(', ')}</Text></Row>
        <Row style={{ justifyContent: 'space-between' }}>
          <Text style={styles.price}>{rupees(a.chat_rate_paise)}<Text style={styles.per}>{t('/min')}</Text></Text>
          {a.waiting ? <Text style={styles.waiting}>{t('{n} waiting', { n: a.waiting })}</Text> : null}
        </Row>
        <FollowButton a={a} />
        <ChatCall a={a} ready={ready} small />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  chatIcon: { flex: 1, height: 40, borderRadius: 12, backgroundColor: C.gold, alignItems: 'center', justifyContent: 'center' },
  chatIconOff: { backgroundColor: 'rgba(146,10,17,0.05)', borderWidth: 1, borderColor: 'rgba(146,10,17,0.35)' },
  heart: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(146,10,17,0.3)', backgroundColor: C.white,
    alignItems: 'center', justifyContent: 'center' },
  heartCorner: { position: 'absolute', top: 10, right: 10 },
  photoSq: { width: 64, height: 64, borderRadius: 14, backgroundColor: C.fill },
  statusDot: { position: 'absolute', right: -3, bottom: -3, width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: C.white },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: C.line },
  ratingText: { fontSize: 13, fontWeight: '700', color: C.ink },
  callIcon: { width: 44, height: 40, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(146,10,17,0.35)', backgroundColor: 'rgba(146,10,17,0.05)', alignItems: 'center', justifyContent: 'center' },
  follow: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', borderWidth: 1, borderColor: 'rgba(146,10,17,0.3)',
    backgroundColor: 'rgba(146,10,17,0.05)', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  followOn: { backgroundColor: C.maroon, borderColor: C.maroon },
  followLarge: { paddingHorizontal: 14, paddingVertical: 8 },
  followText: { fontSize: 12, fontWeight: '700', color: C.maroon },
  sponsored: { backgroundColor: '#FFF3D6', borderWidth: 1, borderColor: 'rgba(164,112,31,0.45)', borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 },
  sponsoredText: { fontSize: 10, fontWeight: '800', color: '#8A5A00', letterSpacing: 0.3 },
  adCorner: { position: 'absolute', top: 8, right: 8 },
  compact: { width: 156, alignItems: 'center', gap: 10, paddingVertical: 18 },
  name: { fontSize: 16, fontWeight: '600', color: C.ink, letterSpacing: -0.2 },
  meta: { fontSize: 13, color: C.muted },
  rate: { fontSize: 17, fontWeight: '700', color: C.ink },
  per: { fontSize: 13, fontWeight: '500', color: C.muted },
  rateSmall: { fontSize: 12, fontWeight: '600', color: C.muted },
  photoCard: { padding: 0, gap: 0, overflow: 'hidden' },
  photoWrap: { width: '100%', aspectRatio: 1, backgroundColor: C.fill },
  photo: { width: '100%', height: '100%' },
  statusPill: { position: 'absolute', top: 8, left: 8, backgroundColor: 'rgba(255,255,255,0.94)', borderRadius: radius.pill },
  overlay: { position: 'absolute', right: 8, bottom: 8, alignItems: 'flex-end', gap: 4 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
  tagText: { color: C.white, fontSize: 11, fontWeight: '700' },
  photoBody: { padding: 12, gap: 5 },
  metaSmall: { fontSize: 12, color: C.muted },
  price: { fontSize: 17, fontWeight: '700', color: C.green, marginTop: 2 },
  waiting: { fontSize: 11, fontWeight: '700', color: C.orange },
  free: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.maroon, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
  freeText: { color: C.goldLight, fontSize: 11, fontWeight: '800' },
});
