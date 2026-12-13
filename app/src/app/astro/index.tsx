import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';
import { Text } from '@/components/text';

import { Avatar, Badge, Brand, Button, Card, Columns, Empty, Grid, H1, H2, Ionicons, IconName, notify, P, Row, Screen } from '@/components/ui';
import { KundliSnapshot } from '@/components/kundli-snapshot';
import { WeekBars } from '@/components/week-bars';
import { C, radius } from '@/constants/theme';
import { api, cached, rupees } from '@/lib/api';
import { setAstroStatus, setOnline, useAstroStatus } from '@/lib/astro-status';
import { endIncomingCall } from '@/lib/incoming-calls';
import { useAuth } from '@/lib/auth';
import { useWide } from '@/lib/layout';
import { useSocket } from '@/lib/realtime';
import { Astrologer, Consultation } from '@/lib/types';

interface Earnings {
  available_paise: number; earnings_paise: number; total_minutes: number;
  daily?: { date: string; paise: number; minutes: number; sessions: number }[];
  week_paise?: number; week_sessions?: number; week_minutes?: number; best_hour?: number | null; rating_week?: number | null; reviews_week?: number;
}
const hour12 = (h: number) => `${((h + 11) % 12) + 1}${h < 12 ? 'am' : 'pm'}`;
const hourRange = (h: number) => `${hour12(h)} – ${hour12((h + 1) % 24)}`;
const shortDate = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString([], { day: 'numeric', month: 'short' });
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?';
const waited = (iso: string, now: number) => {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

export default function Dashboard() {
  const wide = useWide();
  const { user } = useAuth();
  const [me, setMe] = useState<Astrologer | null>(() => cached('/panel/profile') || null);
  const [queue, setQueue] = useState<Consultation[]>(() => cached('/panel/requests') || []);
  const [earn, setEarn] = useState<Earnings | null>(() => cached('/panel/earnings') || null);
  const status = useAstroStatus();

  // A reply that started before the last switch flip must not undo it.
  const flipCount = useRef(0);
  const load = useCallback(async () => {
    const flips = flipCount.current;
    try {
      const [p, q, e] = await Promise.all([api<Astrologer>('/panel/profile'), api<Consultation[]>('/panel/requests'), api<Earnings>('/panel/earnings')]);
      setMe(p);
      setQueue(q);
      setEarn(e);
      if (flips === flipCount.current) setAstroStatus({ online: p.is_online });
    } catch {}
  }, []);
  const loadQueue = useCallback(async () => {
    try { setQueue(await api<Consultation[]>('/panel/requests')); } catch {}
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => { if (me) setAstroStatus({ online: me.is_online }); }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [waiting, setWaiting] = useState<{ id: number; position: number; status: string; kind: string; topic: string | null; name: string; joined_at: string }[]>([]);
  const loadWaiting = useCallback(() => { api<{ waiting: typeof waiting }>('/panel/waitlist').then((r) => setWaiting(r.waiting)).catch(() => {}); }, []);
  useSocket(user ? '/ws' : null, (ev) => {
    if (ev.type === 'incoming' || ev.type === 'consultation') load();
    if (ev.type === 'waitlist' || ev.type === 'consultation') loadWaiting();
  });
  useEffect(() => { loadWaiting(); const t = setInterval(loadWaiting, 15000); return () => clearInterval(t); }, [loadWaiting]);
  // The socket delivers requests as they come; this is only a fallback, and it fetches just the queue.
  useEffect(() => {
    const t = setInterval(loadQueue, 8000);
    return () => clearInterval(t);
  }, [loadQueue]);

  const requests = queue.filter((c) => c.status === 'requested');
  useEffect(() => { setAstroStatus({ waiting: requests.length }); }, [requests.length]);

  // Tick once a second while someone is waiting, so "Waiting 12s" counts up.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!requests.length) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [requests.length]);

  const isOnline = status.online;
  const toggle = async (online: boolean) => {
    flipCount.current++;
    try { await setOnline(online); } catch (e: any) { notify(e.message); }
  };

  if (me && me.status !== 'approved') {
    return (
      <Screen>
        {!wide && <Brand />}
        <H1>Welcome to AstroPower24</H1>
        <Columns>
            <Card>
              <Badge text={me.status === 'pending' ? 'Awaiting approval' : me.status || ''} color={me.status === 'pending' ? '#C77C1E' : C.red} />
              <P>
                {me.status === 'pending'
                  ? 'Complete your professional profile, upload an ID and add bank details. Our team reviews new experts within 48 hours.'
                  : 'Your profile was not approved. Update your details and resubmit, or contact support.'}
              </P>
              <Button title="Complete profile & KYC" icon="id-card" onPress={() => router.push('/astro/profile')} />
            </Card>
            <Card>
              <H2>How it works</H2>
              {['Register and upload ID', 'Admin verification', 'Set languages and rates', 'Go online and accept consultations', 'Earnings recorded → weekly payout'].map((s, i) => (
                <Row key={s}><View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: C.goldSoft, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: C.gold, fontWeight: '700' }}>{i + 1}</Text></View><P>{s}</P></Row>
              ))}
            </Card>
        </Columns>
      </Screen>
    );
  }

  const active = queue.find((c) => ['connecting', 'active'].includes(c.status));
  const days = earn?.daily || [];
  const range = days.length ? `${shortDate(days[0].date)} – ${shortDate(days[days.length - 1].date)}` : '';

  return (
    <Screen onRefresh={load}>
      {!wide && (
        <Row style={{ justifyContent: 'space-between' }}>
          <Brand />
          <Pressable onPress={() => router.push('/astro/profile')} accessibilityLabel={requests.length ? `${requests.length} customers waiting` : 'Notification settings'}
            style={({ pressed }) => [styles.bell, pressed && { opacity: 0.6 }]}>
            <Ionicons name="notifications-outline" size={20} color={C.ink} />
            {requests.length > 0 && <View style={styles.bellDot} />}
          </Pressable>
        </Row>
      )}

      <Row style={{ justifyContent: 'space-between' }}>
        {/* Tapping the photo or name opens the Profile tab. */}
        <Pressable accessibilityRole="button" accessibilityLabel="Open profile" hitSlop={6}
          onPress={() => router.push('/astro/profile')}
          style={({ pressed }) => [{ flex: 1, minWidth: 0 }, pressed && { opacity: 0.6 }]}>
          <Row gap={12}>
            <View style={styles.ring}><Avatar uri={me?.photo_url} name={me?.display_name || ''} size={54} online={isOnline} /></View>
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Row gap={8} style={{ minWidth: 0 }}>
                <Text style={styles.name} numberOfLines={1}>{me?.display_name}</Text>
                {me?.skills?.[0] ? <View style={styles.chip}><Text style={styles.chipText} numberOfLines={1}>{me.skills[0]}</Text></View> : null}
              </Row>
              <Row gap={6}>
                <View style={[styles.dot, { backgroundColor: isOnline ? C.green : C.faint }]} />
                <Text style={[styles.statusText, { color: isOnline ? C.green : C.muted }]}>{isOnline ? 'You are online' : 'You are offline'}</Text>
              </Row>
            </View>
          </Row>
        </Pressable>
        <Switch value={isOnline} onValueChange={toggle} disabled={status.busy} trackColor={{ true: C.gold, false: C.line }} thumbColor={C.white} {...({ activeThumbColor: C.white } as object)} />
      </Row>

      <View style={styles.tiles}>
        <Tile label="Available" value={rupees(earn?.available_paise || 0)} sub="Payout ›" subGold
          mark={<View style={[styles.dot, { backgroundColor: C.green }]} />} onPress={() => router.push('/astro/earnings')} />
        <Tile label="Lifetime" value={rupees(earn?.earnings_paise || 0)} sub="Total earned" icon="trending-up" onPress={() => router.push('/astro/earnings')} />
        <Tile label="Minutes" value={String(earn?.total_minutes || 0)} sub="Talk time" icon="time-outline" onPress={() => router.push('/astro/history')} />
      </View>

      {earn?.daily && (
        <Card style={{ gap: 14 }}>
          <View style={{ gap: 4 }}>
            <Row gap={8} style={{ justifyContent: 'space-between' }}>
              <H2 style={{ flexShrink: 0 }}>This week</H2>
              {range ? <View style={styles.rangePill}><Text style={styles.rangeText}>{range}</Text></View> : null}
            </Row>
            <Text style={styles.summary}>{rupees(earn.week_paise || 0)} · {earn.week_sessions || 0} sessions · {earn.week_minutes || 0} min</Text>
          </View>
          <View style={styles.rule} />
          <WeekBars days={days} format={(p) => rupees(p)} height={wide ? 170 : 140} />
          <View style={styles.rule} />
          {earn.best_hour != null && (
            <View style={styles.pill}>
              <Ionicons name="time-outline" size={17} color={C.gold} />
              <Text style={styles.pillText}>Busiest hour: <Text style={styles.pillStrong}>{hourRange(earn.best_hour)}</Text></Text>
            </View>
          )}
          <Pressable onPress={() => router.push('/astro-reviews')} accessibilityRole="button" accessibilityLabel="See all reviews"
            style={(st) => [styles.pill, (st as { hovered?: boolean }).hovered && { borderColor: C.goldLine }, st.pressed && { opacity: 0.7 }]}>
            <Ionicons name="star" size={16} color="#F5A623" />
            {earn.rating_week != null ? (
              <Text style={styles.pillText}><Text style={styles.pillStrong}>{Number(earn.rating_week).toFixed(1)}</Text> this week · {earn.reviews_week} {earn.reviews_week === 1 ? 'review' : 'reviews'}</Text>
            ) : (
              <Text style={styles.pillText}>No reviews this week</Text>
            )}
            <Text style={styles.pillLink}>See all ›</Text>
          </Pressable>
          {earn.best_hour != null && !isOnline && <P muted>Go online around {hourRange(earn.best_hour)}: that is when your customers usually come.</P>}
        </Card>
      )}

      {active && (
        <Card dark onPress={() => router.push(`/consult/${active.id}`)}>
          <Row>
            <Ionicons name="radio-button-on" size={18} color={C.goldLight} />
            <Text style={{ color: C.white, fontWeight: '700', flex: 1 }}>Live {active.kind} with {active.customer.name}</Text>
            <Text style={{ color: C.goldLight }}>Open ›</Text>
          </Row>
        </Card>
      )}

      {waiting.length > 0 && (
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <H2>Waiting for you</H2>
            <Badge text={`${waiting.length} in line`} color={C.orange} />
          </Row>
          {waiting.map((w) => (
            <Row key={w.id} gap={10}>
              <Text style={{ width: 22, fontWeight: '700', color: C.muted }}>{w.position}</Text>
              <Text style={{ flex: 1, color: C.ink, fontWeight: '600' }} numberOfLines={1}>{w.name}{w.topic ? ` · ${w.topic}` : ''}</Text>
              <Text style={{ fontSize: 12, color: w.status === 'offered' ? C.green : C.muted }}>
                {w.status === 'offered' ? 'Their turn now' : `${w.kind} · since ${new Date(w.joined_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
              </Text>
            </Row>
          ))}
          <Text style={{ fontSize: 12, color: C.muted }}>When you finish a session, the first customer gets a few minutes to start. Stay online to keep your line.</Text>
        </Card>
      )}

      <Row style={{ justifyContent: 'space-between' }}>
        <Row gap={8}>
          <H2>Incoming requests</H2>
          {isOnline && <View style={[styles.dot, { backgroundColor: C.green, width: 9, height: 9 }]} />}
        </Row>
        {requests.length > 0 && <View style={styles.newPill}><Text style={styles.newText}>{requests.length} New</Text></View>}
      </Row>
      {requests.length ? (
        <Grid cols={2}>
          {requests.map((c) => <RequestCard key={c.id} c={c} now={now} onDone={load} />)}
        </Grid>
      ) : (
        <Empty icon="notifications-outline" title={isOnline ? 'Waiting for customers' : 'Go online to receive requests'}
          text={isOnline ? 'New chat and call requests will appear here instantly.' : wide ? 'Turn on the switch at the top to go online.' : 'Tap the lightning button below to go online.'} />
      )}
    </Screen>
  );
}

function Tile({ label, value, sub, subGold, icon, mark, onPress }: {
  label: string; value: string; sub: string; subGold?: boolean; icon?: IconName; mark?: React.ReactNode; onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`}
      style={(st) => [styles.tile, (st as { hovered?: boolean }).hovered && { borderColor: C.goldLine }, st.pressed && { opacity: 0.75 }]}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={styles.tileLabel} numberOfLines={1}>{label}</Text>
        {mark ?? (icon ? <Ionicons name={icon} size={15} color={icon === 'trending-up' ? C.gold : C.muted} /> : null)}
      </Row>
      <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={[styles.tileSub, subGold && { color: C.gold, fontWeight: '700' }]} numberOfLines={1}>{sub}</Text>
    </Pressable>
  );
}

/** One waiting customer: who, what about, their birth details, the chart, and the two actions. */
function RequestCard({ c, now, onDone }: { c: Consultation; now: number; onDone: () => void }) {
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null);
  const call = c.kind === 'call';
  const k = c.customer;
  const birth = [
    k.birth_date ? new Date(k.birth_date + 'T00:00:00').toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : 'DOB not given',
    k.birth_time ? new Date('2000-01-01T' + k.birth_time + ':00').toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null,
    k.birth_place || null,
  ].filter(Boolean).join(' · ');
  const maxMin = c.spend_limit_paise && c.rate_paise ? Math.floor(c.spend_limit_paise / c.rate_paise) : null;

  const accept = async () => {
    setBusy('accept');
    endIncomingCall(c.id); // stop the ringing screen: the request is being handled here
    try {
      await api(`/consultations/${c.id}/accept`, { method: 'POST' });
      router.push(`/consult/${c.id}`);
    } catch (e: any) {
      notify(e.message);
      onDone();
    } finally { setBusy(null); }
  };
  const decline = async () => {
    setBusy('decline');
    endIncomingCall(c.id);
    await api(`/consultations/${c.id}/reject`, { method: 'POST' }).catch((e) => notify(e.message));
    setBusy(null);
    onDone();
  };

  return (
    <View style={styles.req}>
      <View style={styles.reqStrip} />
      <View style={{ padding: 16, gap: 12 }}>
        <Row gap={12} style={{ alignItems: 'flex-start' }}>
          <View>
            <View style={styles.initials}><Text style={styles.initialsText}>{initials(k.name || '')}</Text></View>
            <View style={styles.verified}><Ionicons name="checkmark" size={11} color={C.white} /></View>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Row gap={8} style={{ flexWrap: 'wrap', rowGap: 4 }}>
              <Text style={styles.reqName} numberOfLines={1}>{k.name}</Text>
              <View style={styles.kindChip}><Text style={styles.kindText}>{call ? 'Audio call' : 'Chat'}</Text></View>
            </Row>
            <Text style={styles.topic} numberOfLines={1}>
              {c.for_profile ? `For ${c.for_profile.name} (${c.for_profile.relation}) · ` : ''}{c.topic || 'General guidance'}
            </Text>
            <Text style={styles.reqMeta} numberOfLines={1}>
              {rupees(c.rate_paise)}/min{maxMin ? `  ·  Up to ${maxMin} min` : ''}
            </Text>
          </View>
          <View style={styles.wait} accessibilityLabel={`Waiting ${waited(c.requested_at, now)}`}>
            <Ionicons name="timer-outline" size={14} color={C.orange} />
            <Text style={styles.waitText}>{waited(c.requested_at, now)}</Text>
          </View>
        </Row>

        <View style={styles.birthBox}>
          <Ionicons name="planet-outline" size={16} color={C.royal} />
          <Text style={styles.birthText} numberOfLines={2}>{birth}</Text>
        </View>
        {k.birth_date ? <KundliSnapshot consultationId={c.id} /> : null}

        <Row gap={10}>
          <Pressable onPress={decline} disabled={!!busy} accessibilityRole="button"
            style={({ pressed }) => [styles.decline, pressed && { opacity: 0.7 }]}>
            <Text style={styles.declineText}>{busy === 'decline' ? 'Declining…' : 'Decline'}</Text>
          </Pressable>
          <Pressable onPress={accept} disabled={!!busy} accessibilityRole="button"
            style={({ pressed }) => [styles.accept, pressed && { opacity: 0.85 }]}>
            <Ionicons name={call ? 'call' : 'chatbubble-ellipses'} size={17} color={C.white} />
            <Text style={styles.acceptText}>{busy === 'accept' ? 'Connecting…' : call ? 'Accept call' : 'Accept chat'}</Text>
          </Pressable>
        </Row>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bell: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge, alignItems: 'center', justifyContent: 'center' },
  bellDot: { position: 'absolute', top: 9, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: C.maroon, borderWidth: 1.5, borderColor: C.white },
  ring: { padding: 3, borderRadius: 40, borderWidth: 1.5, borderColor: C.goldLine },
  name: { fontSize: 19, fontWeight: '700', color: C.ink, flexShrink: 1, letterSpacing: -0.3 },
  chip: { backgroundColor: C.goldSoft, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, flexShrink: 0 },
  chipText: { fontSize: 12, fontWeight: '600', color: C.gold },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontSize: 14, fontWeight: '500' },
  tiles: { flexDirection: 'row', gap: 10 },
  tile: { flex: 1, minWidth: 0, backgroundColor: C.white, borderRadius: radius.md, borderWidth: 1, borderColor: C.edge, padding: 14, gap: 6 },
  tileLabel: { fontSize: 13, color: C.muted, flexShrink: 1 },
  tileValue: { fontSize: 20, fontWeight: '700', color: C.ink, letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  tileSub: { fontSize: 12, color: C.muted },
  rangePill: { borderWidth: 1, borderColor: C.edge, backgroundColor: C.bg, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  rangeText: { fontSize: 13, fontWeight: '600', color: C.ink },
  summary: { fontSize: 14, color: C.muted },
  rule: { height: 1, backgroundColor: C.line },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.bg, borderWidth: 1, borderColor: C.edge, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14 },
  pillText: { fontSize: 14, color: C.muted, flex: 1 },
  pillLink: { fontSize: 13, fontWeight: '700', color: C.gold },
  pillStrong: { color: C.ink, fontWeight: '700' },
  newPill: { backgroundColor: C.goldSoft, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  newText: { fontSize: 13, fontWeight: '700', color: C.gold },
  req: { backgroundColor: C.white, borderRadius: radius.lg, borderWidth: 1, borderColor: C.goldLine, overflow: 'hidden' },
  reqStrip: { height: 4, backgroundColor: C.gold },
  initials: { width: 52, height: 52, borderRadius: 26, backgroundColor: C.fill, borderWidth: 1, borderColor: C.edge, alignItems: 'center', justifyContent: 'center' },
  initialsText: { fontSize: 17, fontWeight: '700', color: C.ink },
  verified: { position: 'absolute', right: -2, bottom: -2, width: 19, height: 19, borderRadius: 10, backgroundColor: C.green, borderWidth: 2, borderColor: C.white, alignItems: 'center', justifyContent: 'center' },
  reqName: { fontSize: 17, fontWeight: '700', color: C.ink, flexShrink: 1 },
  kindChip: { borderWidth: 1, borderColor: C.edge, backgroundColor: C.bg, borderRadius: 7, paddingHorizontal: 7, paddingVertical: 2 },
  kindText: { fontSize: 12, color: C.muted, fontWeight: '500' },
  topic: { fontSize: 14, color: C.gold, fontWeight: '600' },
  reqMeta: { fontSize: 13, color: C.muted },
  wait: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(194,106,0,0.10)', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5 },
  waitText: { fontSize: 12, fontWeight: '700', color: C.orange, fontVariant: ['tabular-nums'] },
  reqBell: { width: 36, height: 36, borderRadius: 18, backgroundColor: C.goldSoft, alignItems: 'center', justifyContent: 'center' },
  birthBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.royalSoft, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12 },
  birthText: { flex: 1, fontSize: 13, color: C.ink, fontWeight: '500' },
  decline: { flex: 1, height: 48, borderRadius: radius.md, borderWidth: 1, borderColor: C.edge, backgroundColor: C.white, alignItems: 'center', justifyContent: 'center' },
  declineText: { fontSize: 15, fontWeight: '600', color: C.ink },
  accept: { flex: 1.25, height: 48, borderRadius: radius.md, backgroundColor: C.green, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  acceptText: { fontSize: 15, fontWeight: '700', color: C.white },
});
