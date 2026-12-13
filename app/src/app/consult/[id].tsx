import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar, Backdrop, Button, Card, confirm, Field, Glass, H2, IconName, Ionicons, Label, Loading, notify, P, Row } from '@/components/ui';
import { C, MaxWidth, radius } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useSocket } from '@/lib/realtime';
import { useT } from '@/lib/i18n';
import { startWith } from '@/lib/start';
import { KundliSnapshot } from '@/components/kundli-snapshot';
import { SafetyButton, SafetySheet } from '@/components/safety-sheet';
import { VoiceControls } from '@/components/voice-controls';
import { Consultation, Message } from '@/lib/types';

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (s: number) => `${pad(Math.floor(s / 60))}:${pad(Math.floor(s % 60))}`;
const since = (iso: string | null) => (iso ? Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000) : 0);

export default function ConsultScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, refresh } = useAuth();
  const { t } = useT();
  const [c, setC] = useState<Consultation | null>(null);
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [safety, setSafety] = useState<'sos' | 'complaint' | null>(null);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const [, tick] = useState(0);
  const listRef = useRef<FlatList>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const isAstro = user?.role === 'astrologer';

  const load = useCallback(async () => {
    try {
      const [cc, mm] = await Promise.all([api<Consultation>(`/consultations/${id}`), api<Message[]>(`/consultations/${id}/messages`)]);
      setC(cc);
      setMsgs(mm);
    } catch (e: any) {
      notify(e.message);
    }
  }, [id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const send = useSocket(`/consultations/${id}/ws`, (ev) => {
    if (ev.type === 'message') setMsgs((m) => (m.some((x) => x.id === ev.message.id) ? m : [...m, ev.message]));
    else if (ev.type === 'consultation') {
      load();
      if (ev.consultation.status !== 'active') refresh();
    } else if (ev.type === 'typing' && ev.user_id !== user?.id) {
      setTyping(true);
      clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => setTyping(false), 2500);
    } else if (ev.type === 'open') load();
  });

  // 1s clock for the timer + slow poll as a safety net if the socket drops.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    const p = setInterval(() => { if (c && ['requested', 'connecting', 'active'].includes(c.status)) load(); }, 8000);
    return () => { clearInterval(t); clearInterval(p); };
  }, [c, load]);

  if (!c || !user) return <Loading />;

  const act = async (path: string) => {
    try {
      setC(await api<Consultation>(`/consultations/${c.id}/${path}`, { method: 'POST' }));
      await load();
      refresh();
    } catch (e: any) {
      notify(e.message);
    }
  };

  const sendMsg = async () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    if (!send({ type: 'message', body })) {
      try {
        const m = await api<Message>(`/consultations/${c.id}/messages`, { body: { body } });
        setMsgs((x) => [...x, m]);
      } catch (e: any) {
        notify(e.message);
      }
    }
  };

  const other = isAstro ? c.customer.name : c.astrologer.display_name;
  const elapsed = since(c.started_at);
  const remaining = c.max_seconds !== undefined ? Math.max(0, c.max_seconds - elapsed) : null;
  const endIt = () => confirm(t('End consultation?'), t('Billing stops when the consultation ends.'), () => act('end'), t('End'));
  const freeLeft = c.free_minutes ? Math.max(0, c.free_minutes * 60 - elapsed) : 0;

  // Astrologers get an SOS button and customers a report flag, during the session and for a week after it.
  const reportable = c.status !== 'cancelled' && (!c.ended_at || withinAWeek(c.ended_at));
  const safetyKind = isAstro ? 'sos' as const : user?.role === 'customer' ? 'complaint' as const : null;
  const header = (
    <>
      <Stack.Screen options={{ title: other, headerRight: safetyKind && reportable ? () => <SafetyButton kind={safetyKind} onPress={() => setSafety(safetyKind)} /> : undefined }} />
      <SafetySheet kind={safety} consultationId={c.id} onClose={() => setSafety(null)} />
    </>
  );

  // ---------- Waiting for astrologer ----------
  if (c.status === 'requested') {
    const wait = Math.max(0, 60 - since(c.requested_at));
    return (
      <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
        <Backdrop />
        {header}
        <ScrollView contentContainerStyle={styles.center}>
        <View style={styles.ring}><Avatar uri={isAstro ? undefined : c.astrologer.photo_url} name={isAstro ? c.customer.name : c.astrologer.display_name} size={112} /></View>
        {isAstro ? (
          <>
            <Text style={styles.big}>{c.kind === 'call' ? t('New call request') : t('New chat request')}</Text>
            <CustomerCard c={c} />
            <P muted>{t('Auto-declines in {s}s', { s: Math.ceil(wait) })} · {t('{price}/min', { price: rupees(c.rate_paise) })}{c.free_minutes ? ` · ${t('first {n} min free for the customer', { n: c.free_minutes })}` : ''}</P>
            <Row style={{ width: '100%', maxWidth: 420 }}>
              <Button style={{ flex: 1 }} kind="outline" title={t('Decline')} onPress={() => act('reject')} />
              <Button style={{ flex: 1 }} title={t('Accept')} icon="checkmark" onPress={() => act('accept')} />
            </Row>
          </>
        ) : (
          <>
            <Text style={styles.big}>{t('Connecting you to {name}', { name: c.astrologer.display_name })}</Text>
            <P muted style={{ textAlign: 'center' }}>{t('Usually accepts within a minute')} · {Math.ceil(wait)}s{'\n'}{t('You are not charged until they join and reply.')}</P>
            <Button kind="glass" icon="close" title={t('Cancel request')} onPress={() => act('cancel')} />
          </>
        )}
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ---------- Not connected ----------
  if (['rejected', 'missed', 'cancelled'].includes(c.status)) {
    return (
      <SafeAreaView style={styles.center} edges={['bottom']}>
        <Backdrop />
        {header}
        <View style={[styles.ring, { padding: 22 }]}><Ionicons name="moon" size={44} color={C.gold} /></View>
        <Text style={styles.big}>{c.status === 'cancelled' ? t('Request cancelled') : c.status === 'missed' ? t('No response') : t('Request declined')}</Text>
        <P muted style={{ textAlign: 'center' }}>{t(c.end_reason)}. {t('No money was deducted.')}</P>
        <Button title={isAstro ? t('Back to dashboard') : t('Find another astrologer')} onPress={() => router.replace(isAstro ? '/astro' : '/astrologers')} />
      </SafeAreaView>
    );
  }

  // ---------- Voice call (active) ----------
  if (c.kind === 'call' && ['connecting', 'active'].includes(c.status)) {
    return <CallScreen c={c} other={other} photo={isAstro ? undefined : c.astrologer.photo_url} isAstro={isAstro} elapsed={elapsed} remaining={remaining} onEnd={endIt} header={header} />;
  }

  // ---------- Chat (active or ended) ----------
  const active = c.status === 'active';
  return (
    <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
      <Backdrop />
      {header}
      <KeyboardAvoidingView style={styles.chatWrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
        {active ? (
          <Glass strong style={styles.timerBar}>
            <View style={styles.live} />
            <View style={{ flex: 1 }}>
              <Text style={styles.timer}>{clock(elapsed)}</Text>
              <Text style={styles.timerLabel}>
                {freeLeft > 0 ? t('Free for {time}', { time: clock(freeLeft) }) : t('{price}/min', { price: rupees(c.rate_paise) })}
                {remaining !== null ? ` · ${t('{time} left', { time: clock(remaining) })}` : ''}
                {c.spend_limit_paise ? ` · ${t('limit {amount}', { amount: rupees(c.spend_limit_paise) })}` : ''}
              </Text>
            </View>
            {!isAstro && remaining !== null && remaining < 180 && (
              <Button small kind="ghost" icon="add" title={t('Add money')} onPress={() => router.push('/wallet')} />
            )}
            <Button small kind="danger" title={t('End')} onPress={endIt} />
          </Glass>
        ) : (
          <EndedSummary c={c} isAstro={isAstro} onReviewed={load} onReport={!isAstro && reportable ? () => setSafety('complaint') : undefined} />
        )}
        {isAstro && active && <CustomerCard c={c} chartsOpen={false} />}
        <FlatList
          ref={listRef}
          data={msgs}
          keyExtractor={(m) => String(m.id)}
          contentContainerStyle={{ padding: 14, gap: 8 }}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
          renderItem={({ item }) =>
            item.sender_id === null ? (
              <Text style={styles.system}>{item.body}</Text>
            ) : (
              <View style={[styles.bubble, item.sender_id === user.id ? styles.mine : styles.theirs]}>
                <Text style={{ color: item.sender_id === user.id ? C.white : C.ink, fontSize: 16, lineHeight: 21 }}>{item.body}</Text>
                <Text style={[styles.time, item.sender_id === user.id && { color: 'rgba(255,255,255,0.7)' }]}>
                  {new Date(item.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </Text>
              </View>
            )
          }
          ListFooterComponent={typing ? <Text style={styles.system}>{t('{name} is typing…', { name: other })}</Text> : undefined}
        />
        {active && (
          <Row gap={6} style={styles.safety}>
            <Ionicons name="shield-checkmark" size={13} color={C.muted} />
            <Text style={styles.safetyText}>{t('Keep chats and payments on AstroPower24. Phone numbers, emails and links are hidden.')}</Text>
          </Row>
        )}
        {active && (
          <Glass strong style={styles.composer}>
            <TextInput
              value={text}
              onChangeText={(t) => { setText(t); send({ type: 'typing' }); }}
              placeholder={t('Type a message…')}
              placeholderTextColor="#A99C88"
              style={styles.input}
              multiline
              onSubmitEditing={sendMsg}
              blurOnSubmit={Platform.OS === 'web'}
            />
            <Pressable onPress={sendMsg} disabled={!text.trim()} style={[styles.sendBtn, !text.trim() && { opacity: 0.35 }]}>
              <Ionicons name="arrow-up" size={20} color={C.white} />
            </Pressable>
          </Glass>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** Who the astrologer is reading for, with every birth detail spelled out. Shown to astrologers only. */
export function CustomerCard({ c, compact, chartsOpen = true, dark }: { c: Consultation; compact?: boolean; chartsOpen?: boolean; dark?: boolean }) {
  const { t } = useT();
  const k = c.customer;
  const p = c.for_profile;
  const date = k.birth_date
    ? new Date(k.birth_date + 'T00:00:00').toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }) : null;
  const time = k.birth_time
    ? new Date('2000-01-01T' + k.birth_time + ':00').toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
  const rows: [IconName, string, string | null][] = [
    ['calendar', t('Date of birth'), date],
    ['time', t('Time of birth'), time],
    ['location', t('Place of birth'), k.birth_place || null],
    ['person', t('Gender'), k.gender ? t(k.gender).replace(/^./, (ch) => ch.toUpperCase()) : null],
  ];
  return (
    <View style={{ marginHorizontal: 12, marginTop: 10, width: '100%', maxWidth: 520, alignSelf: 'center' }}>
      <Card style={compact ? { paddingVertical: 12, gap: 8 } : undefined}>
        <Row>
          <Ionicons name="planet" size={20} color={C.gold} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink }}>{p ? p.name : k.name}</Text>
            <Label>{p ? t('{relation} of {name}', { relation: t(p.relation), name: k.name }) : t('Customer details')}</Label>
          </View>
        </Row>
        <View style={{ gap: compact ? 4 : 8 }}>
          {rows.map(([icon, label, value]) => (
            <Row key={label} gap={10} style={{ alignItems: 'flex-start' }}>
              <Ionicons name={icon} size={16} color={value ? C.gold : C.faint} style={{ marginTop: 2 }} />
              <Text style={{ width: 110, color: C.muted, fontSize: 13, paddingTop: 1 }}>{label}</Text>
              <Text style={{ flex: 1, color: value ? C.ink : C.faint, fontSize: 15, fontWeight: value ? '600' : '400' }} selectable>
                {value || t('Not given')}
              </Text>
            </Row>
          ))}
        </View>
        {k.birth_date ? <KundliSnapshot consultationId={c.id} chartsOpen={chartsOpen} dark={dark} /> : null}
      </Card>
    </View>
  );
}

const DAY = 24 * 3600 * 1000;

/** Complaints and SOS stay open for a week after a session. */
function withinAWeek(iso: string) { return Date.now() - new Date(iso).getTime() < 7 * 86400000; }

/** Recordings are fetched on demand (each view is logged) and open in the phone's audio player. */
async function openRecording(id: number) {
  try {
    const r = await api<{ url: string }>(`/consultations/${id}/recording`);
    if (Platform.OS === 'web') window.open(r.url, '_blank', 'noopener');
    else await Linking.openURL(r.url);
  } catch (e: any) { notify(e.message); }
}

function EndedSummary({ c, isAstro, onReviewed, onReport }: { c: Consultation; isAstro: boolean; onReviewed: () => void; onReport?: () => void }) {
  const { t } = useT();
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [remedies, setRemedies] = useState(c.remedies);
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());
  const ago = c.ended_at ? now - new Date(c.ended_at).getTime() : 0;

  const submit = async () => {
    setBusy(true);
    try {
      await api(`/consultations/${c.id}/review`, { body: { rating, comment } });
      onReviewed();
    } catch (e: any) {
      notify(e.message);
    }
    setBusy(false);
  };

  const saveRemedies = async () => {
    setBusy(true);
    try {
      await api(`/consultations/${c.id}/remedies`, { body: { text: remedies } });
      notify(t('Saved'), t('The customer can read this under My remedies.'));
      onReviewed();
    } catch (e: any) {
      notify(e.message);
    }
    setBusy(false);
  };

  const canRefund = !isAstro && c.amount_paise > 0 && !c.refunded && ago < DAY;

  return (
    <View style={{ padding: 12, gap: 10 }}>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <View>
            <Label>{t('Consultation ended')}</Label>
            <Text style={{ fontSize: 24, fontWeight: '700', color: C.ink }}>{t('{n} min', { n: c.billed_minutes })} · {rupees(c.amount_paise, 2)}</Text>
          </View>
          {isAstro && c.astrologer_share_paise !== undefined && (
            <View style={{ alignItems: 'flex-end' }}>
              <Label>{t('Your earning')}</Label>
              <Text style={{ fontWeight: '700', color: C.green }}>{rupees(c.astrologer_share_paise, 2)}</Text>
            </View>
          )}
        </Row>
        <P muted>{t(c.end_reason)}{c.refunded ? ` · ${t('refunded')}` : ''}{c.free_minutes ? ` · ${t('first {n} min free', { n: c.free_minutes })}` : ''}</P>
        {c.has_recording && <Button small kind="outline" icon="play-circle-outline" title="Play call recording" onPress={() => openRecording(c.id)} />}
      </Card>

      {!isAstro && c.remedies ? (
        <Card>
          <Row gap={8}><Ionicons name="leaf" size={18} color={C.green} /><H2>{t('Remedies from {name}', { name: c.astrologer.display_name })}</H2></Row>
          <P>{c.remedies}</P>
        </Card>
      ) : null}

      {isAstro && ago < 2 * DAY && (
        <Card>
          <H2>{t('Remedies and notes for the customer')}</H2>
          <Field value={remedies} onChangeText={setRemedies} multiline maxLength={2000}
            placeholder={t('Mantras, practices, dates to keep in mind…')} hint={t('Saved in the customer’s My remedies. Never ask them to buy from you directly.')} />
          <Button kind="dark" title={c.remedies ? t('Update remedies') : t('Save remedies')} onPress={saveRemedies} loading={busy} disabled={remedies.trim().length < 3} />
        </Card>
      )}

      {!isAstro && !c.reviewed && (
        <Card>
          <H2>{t('Rate {name}', { name: c.astrologer.display_name })}</H2>
          <Row gap={6}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable key={n} onPress={() => setRating(n)} accessibilityLabel={t('{n} stars', { n })}>
                <Ionicons name={n <= rating ? 'star' : 'star-outline'} size={34} color="#F5A623" />
              </Pressable>
            ))}
          </Row>
          <Field value={comment} onChangeText={setComment} placeholder={t('Share your experience (optional)')} multiline />
          <Button title={t('Submit review')} onPress={submit} loading={busy} />
        </Card>
      )}
      {!isAstro && (
        <Row style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
          {canRefund && (
            <Button kind="outline" small title={t('Request a refund')} icon="return-down-back"
              onPress={() => router.push({ pathname: '/support', params: { consultation: String(c.id), refund: '1' } })} />
          )}
          <Button kind="ghost" small title={t('Report an issue')} icon="help-buoy-outline"
            onPress={() => router.push({ pathname: '/support', params: { consultation: String(c.id) } })} />
          {onReport && <Button kind="ghost" small title={t('Report astrologer')} icon="flag-outline" onPress={onReport} />}
          <Button kind="ghost" small title={t('Chat again')} icon="chatbubbles-outline" onPress={() => startWith(c.astrologer.id, 'chat')} />
        </Row>
      )}
    </View>
  );
}

function CallScreen({ c, other, photo, isAstro, elapsed, remaining, onEnd, header }: {
  c: Consultation; other: string; photo?: string; isAstro?: boolean; elapsed: number; remaining: number | null; onEnd: () => void; header: React.ReactNode;
}) {
  const { t } = useT();
  const phone = c.call_mode === 'phone';
  return (
    <View style={{ flex: 1 }}>
      <Backdrop dark />
      {header}
      <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.callWrap}>
        <Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 15, fontWeight: '500' }}>{phone ? t('Private phone call') : t('Private voice call')}</Text>
        <Avatar uri={photo} name={other} size={120} />
        <Text style={{ fontSize: 28, fontWeight: '700', color: C.white, letterSpacing: -0.6 }}>{other}</Text>
        <Text style={{ fontSize: 24, color: C.goldLight, fontWeight: '500', fontVariant: ['tabular-nums'] }}>{clock(elapsed)}</Text>
        <Text style={{ color: 'rgba(255,255,255,0.6)' }}>{t('{price}/min', { price: rupees(c.rate_paise) })}{remaining !== null ? ` · ${t('{time} left', { time: clock(remaining) })}` : ''}</Text>
        {phone ? <PhoneCallStatus c={c} isAstro={isAstro} /> : (
          <Text style={{ color: '#CDBF9F', fontSize: 13, textAlign: 'center' }}>
            {c.status === 'connecting' ? 'No charge until both microphones connect.' : 'Internet voice consultation'}
          </Text>
        )}
        {isAstro && <CustomerCard c={c} compact dark />}
        {!phone && <VoiceControls consultationId={c.id} />}
        {!phone && (
          <>
            <Pressable onPress={onEnd} style={[styles.callBtn, { backgroundColor: C.red, width: 72, height: 72, borderRadius: 36, marginTop: 24 }]}>
              <Ionicons name="call" size={30} color={C.white} style={{ transform: [{ rotate: '135deg' }] }} />
            </Pressable>
            <Text style={{ color: '#CDBF9F' }}>{t('End call')}</Text>
          </>
        )}
      </ScrollView>
      </SafeAreaView>
    </View>
  );
}

/** A CallerDesk phone call: the phones ring from the AstroPower24 number; people hang up on the phone itself. */
function PhoneCallStatus({ c, isAstro }: { c: Consultation; isAstro?: boolean }) {
  const { t } = useT();
  const ringing = c.status === 'connecting';
  const from = c.call_from ? ` ${c.call_from}` : '';
  return (
    <View style={styles.phoneBox}>
      <Row gap={8}>
        <Ionicons name={ringing ? 'phone-portrait-outline' : 'call'} size={18} color={C.goldLight} />
        <Text style={styles.phoneTitle}>
          {ringing ? (isAstro ? t('Your phone is ringing') : t('Your phone will ring next')) : t('Connected on your phone')}
        </Text>
      </Row>
      <Text style={styles.phoneText}>
        {ringing
          ? (isAstro ? t('Pick up the call from{from}. The customer is called as soon as you answer.', { from })
            : t('{name} is being connected. Pick up the call from{from}. Your number stays private.', { name: c.astrologer.display_name, from }))
          : t('Talk on your phone. Hang up on your phone to end the call.')}
      </Text>
      <Text style={styles.phoneNote}>{t('Billing starts only when you are both connected, and uses the actual talk time.')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  phoneBox: { gap: 8, padding: 14, borderRadius: radius.md, backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(240,210,140,0.3)', maxWidth: 420, width: '100%' },
  phoneTitle: { color: C.white, fontSize: 16, fontWeight: '700', flexShrink: 1 },
  phoneText: { color: 'rgba(255,255,255,0.85)', fontSize: 14, lineHeight: 20 },
  phoneNote: { color: '#CDBF9F', fontSize: 12, lineHeight: 17 },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  ring: { padding: 6, borderRadius: 999, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge },
  big: { fontSize: 24, fontWeight: '700', letterSpacing: -0.5, color: C.ink, textAlign: 'center' },
  chatWrap: { flex: 1, width: '100%', maxWidth: MaxWidth, alignSelf: 'center' },
  timerBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 14, marginHorizontal: 12, marginTop: 10, borderRadius: radius.md },
  live: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#34C759' },
  timerLabel: { color: C.muted, fontSize: 12, fontWeight: '500' },
  timer: { color: C.ink, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  system: { alignSelf: 'center', color: C.muted, fontSize: 12, textAlign: 'center', backgroundColor: 'rgba(255,255,255,0.6)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, overflow: 'hidden', maxWidth: '85%' },
  bubble: { maxWidth: '78%', paddingVertical: 10, paddingHorizontal: 14, borderRadius: 20, gap: 2 },
  mine: { alignSelf: 'flex-end', backgroundColor: C.gold, borderBottomRightRadius: 6 },
  theirs: { alignSelf: 'flex-start', backgroundColor: C.white, borderWidth: 1, borderColor: C.edge, borderBottomLeftRadius: 6 },
  time: { fontSize: 11, color: C.faint, alignSelf: 'flex-end' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, margin: 10, padding: 6, paddingLeft: 16, borderRadius: 26 },
  input: { position: 'relative', flex: 1, fontSize: 16, maxHeight: 120, color: C.ink, paddingVertical: 10, outlineStyle: 'none' } as object,
  safety: { justifyContent: 'center', paddingHorizontal: 16, paddingBottom: 4 },
  safetyText: { color: C.muted, fontSize: 12, textAlign: 'center', flexShrink: 1 },
  sendBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.gold, alignItems: 'center', justifyContent: 'center' },
  callWrap: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  callBtn: { width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
});
