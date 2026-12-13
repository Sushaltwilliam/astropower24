import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { availability, FollowButton, FreeTag, joinQueue, useFreeMinutes } from '@/components/astro-card';
import { WaitlistBanner } from '@/components/waitlist-banner';
import { useWaitlist, waitText } from '@/lib/waitlist';
import { Avatar, Badge, Button, Card, Chip, Columns, H2, IconName, Ionicons, Loading, notify, P, Row, Screen, Section } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api, cached, rupees } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Astrologer, Testimonial } from '@/lib/types';
import { useAppInfo } from '@/lib/app-info';
import { startConsult } from '@/lib/start';

interface Review { id: number; rating: number; comment: string; customer_name: string; created_at: string; via?: 'chat' | 'call' }

function Tile({ icon, label, value, gold }: { icon: IconName; label: string; value: string; gold?: boolean }) {
  return (
    <View style={styles.tile}>
      <Row gap={5}><Ionicons name={icon} size={13} color={gold ? '#F5A623' : C.muted} /><Text style={styles.tileLabel} numberOfLines={1}>{label}</Text></Row>
      <Text style={styles.tileValue} numberOfLines={2}>{value}</Text>
    </View>
  );
}

const compact = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

const TITLES = new Set(['dr', 'dr.', 'pt', 'pt.', 'pandit', 'acharya', 'acharya.', 'guru', 'shri', 'smt', 'smt.', 'mr', 'mr.', 'ms', 'ms.', 'mrs', 'mrs.']);
/** First name for short lines, keeping a title with it: "Dr. Gitika Sharma" -> "Dr. Gitika", not "Dr.". */
function shortName(full: string) {
  const w = full.trim().split(/\s+/);
  return TITLES.has(w[0]?.toLowerCase()) && w[1] ? `${w[0]} ${w[1]}` : w[0] || full;
}

export default function ExpertProfile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useT();
  const [a, setA] = useState<Astrologer | null>(() => cached(`/astrologers/${id}`)
    || (cached<Astrologer[]>('/astrologers') || []).find((x) => String(x.id) === String(id)) || null);
  const [reviews, setReviews] = useState<Review[]>(() => cached(`/astrologers/${id}/reviews`) || []);
  const [testimonials, setTestimonials] = useState<Testimonial[]>(() => cached(`/astrologers/${id}/testimonials`) || []);
  const [saved, setSaved] = useState({ fav: false, alert: false });
  const calls = useAppInfo()?.calls_enabled ?? true;
  const queue = useWaitlist();
  const free = useFreeMinutes();
  const load = useCallback(() => { api<Astrologer>(`/astrologers/${id}`).then(setA).catch(() => {}); }, [id]);
  // A turn offered or taken changes who can start: refresh the profile when the customer's place changes.
  useEffect(() => { load(); }, [load, queue?.status, queue?.position]);

  const loadSaved = useCallback(() => {
    api<{ favorites: number[]; alerts: number[] }>('/me/saved')
      .then((s) => setSaved({ fav: s.favorites.includes(Number(id)), alert: s.alerts.includes(Number(id)) })).catch(() => {});
  }, [id]);
  useEffect(() => {
    api<Astrologer>(`/astrologers/${id}`).then(setA).catch((e) => notify(e.message));
    api<Review[]>(`/astrologers/${id}/reviews`).then(setReviews).catch(() => {});
    api<Testimonial[]>(`/astrologers/${id}/testimonials`).then(setTestimonials).catch(() => {});
    loadSaved();
  }, [id, loadSaved]);

  if (!a) return <Loading />;

  const toggle = async (what: 'favorite' | 'alert') => {
    const key = what === 'favorite' ? 'fav' : 'alert';
    const on = !saved[key];
    setSaved((s) => ({ ...s, [key]: on }));
    try {
      await api(`/astrologers/${a.id}/${what}`, { body: { on } });
      if (what === 'alert' && on) notify(t('We’ll let you know'), t('You’ll get a notification when {name} is available.', { name: a.display_name }));
    } catch (e: any) {
      setSaved((s) => ({ ...s, [key]: !on }));
      notify(e.message);
    }
  };

  const myPlace = queue?.astrologer.id === a.id ? queue : null;
  const ready = a.is_online && !a.is_busy && (!a.waiting || myPlace?.status === 'offered');
  const waitable = a.is_online && !ready && (a.is_busy || (a.waiting || 0) > 0);
  const estimate = ((a.waiting || 0) + (a.is_busy ? 1 : 0)) * (a.avg_session_minutes || 10);
  const [status, color] = availability(a);
  const topRated = a.rating_avg >= 4.8 && a.rating_count >= 20;
  const breakdown = [5, 4, 3, 2, 1].map((n) => [n, reviews.filter((r) => r.rating === n).length] as const);

  const short = shortName(a.display_name);
  const footer = (
    <>
      <Row gap={6} style={{ justifyContent: 'center' }}>
        <View style={[styles.liveDot, { backgroundColor: a.is_busy ? C.orange : a.is_online ? C.green : C.faint }]} />
        <Text style={styles.cta} numberOfLines={1}>
          {waitable && a.waiting ? t('{name} is busy · {n} waiting', { name: short, n: a.waiting })
            : a.is_busy ? t('{name} is in a consultation right now', { name: short })
            : a.is_online ? t('{name} is online now · start a chat or call', { name: short })
            : t('{name} is offline · we can notify you', { name: short })}
        </Text>
      </Row>
      <Row gap={10}>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={styles.rate}>{calls ? t('{price}/min', { price: rupees(a.call_rate_paise) }) : t('Calls coming soon')}</Text>
          <Button kind={ready && calls ? 'gold' : 'glass'} title={t('Call now')} icon="call" onPress={() => startConsult(a, 'call')} disabled={!ready || !calls} />
        </View>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={styles.rate}>{t('{price}/min', { price: rupees(a.chat_rate_paise) })}</Text>
          <Button kind={ready ? 'gold' : 'glass'} title={t('Chat now')} icon="chatbubble" onPress={() => startConsult(a, 'chat')} disabled={!ready} />
        </View>
      </Row>
      {free > 0 && ready && <View style={{ alignSelf: 'center' }}><FreeTag n={free} /></View>}
      {myPlace ? <WaitlistBanner /> : waitable ? (
        <Button kind="outline" icon="time-outline" onPress={() => joinQueue(a, t).then(load)}
          title={t('Join waitlist · about {time}', { time: waitText(estimate) })} />
      ) : !ready && (
        <Button small kind={saved.alert ? 'ghost' : 'outline'} icon={saved.alert ? 'notifications' : 'notifications-outline'}
          title={saved.alert ? t('We’ll notify you when available') : t('Notify me when available')} onPress={() => toggle('alert')} />
      )}
    </>
  );

  return (
    <Screen edges={['top']} tabs={false} footer={footer}>
      <Columns weights={[2, 3]}>
        <View style={{ gap: 16 }}>
          {/* Hero: photo beside the facts a person decides on, in reading order. */}
          <Card style={{ marginTop: 44 }}>
            <Row gap={18} style={{ alignItems: 'center' }}>
              <View style={styles.photoBox}>
                {a.photo_url ? <Image source={{ uri: a.photo_url }} style={styles.photo} contentFit="cover" contentPosition="top" transition={150} />
                  : <View style={[styles.photo, { backgroundColor: C.royalSoft, alignItems: 'center', justifyContent: 'center' }]}><Text style={{ color: C.royal, fontWeight: '700', fontSize: 40 }}>{(a.display_name || '?')[0].toUpperCase()}</Text></View>}
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 7 }}>
                <Row gap={6} style={{ flexWrap: 'wrap' }}>
                  <Badge text={t('Verified')} color={C.green} />
                  <Badge text={t('Exp: {n} yrs', { n: a.experience_years })} color={C.gold} />
                  {topRated && <Badge text={t('Top rated')} color={C.royal} />}
                </Row>
                <Text display style={styles.name} numberOfLines={2}>{a.display_name}</Text>
                <Row gap={6}><Ionicons name="sparkles" size={13} color={C.muted} /><Text style={styles.factRow} numberOfLines={2}>{a.skills.join(', ')}</Text></Row>
                <Row gap={6} style={{ alignItems: 'baseline' }}>
                  <Text style={styles.price}>{rupees(a.chat_rate_paise)}<Text style={styles.per}>{t('/min')}</Text></Text>
                  <Badge text={t(status)} color={color} />
                </Row>
                <FollowButton a={a} large />
              </View>
            </Row>
          </Card>

          {/* Bento facts: short, icon-led, scannable. */}
          <View style={styles.bento}>
            <Tile icon="language" label={t('Speaks')} value={a.languages.join(', ') || '—'} />
            <Tile icon="chatbubble" label={t('Chat')} value={t('{n} mins', { n: compact(a.chat_minutes || 0) })} />
            <Tile icon="call" label={t('Call')} value={t('{n} mins', { n: compact(a.call_minutes || 0) })} />
            <Tile icon="star" label={t('{n} orders', { n: a.total_consultations || 0 })} value={a.rating_avg ? a.rating_avg.toFixed(1) : t('New')} gold />
          </View>
          {!!a.week_consultations && (
            <Row gap={8} style={styles.proof}>
              <Ionicons name="flame" size={16} color={C.gold} />
              <Text style={styles.proofText}>{t('{n} consultations in the past week', { n: a.week_consultations })}</Text>
            </Row>
          )}
        </View>
        <View style={{ gap: 16 }}>
          <Card>
            <H2>{t('About')}</H2>
            <P style={{ color: C.muted }}>{a.bio || t('Experienced astrologer offering personalised guidance.')}</P>
            {a.topics?.length ? (
              <View style={{ gap: 8 }}>
                <Text style={{ color: C.muted, fontSize: 13, fontWeight: '600' }}>{t('Helps with')}</Text>
                <Row gap={6} style={{ flexWrap: 'wrap' }}>{a.topics.map((x) => <Chip key={x} label={t(x)} />)}</Row>
              </View>
            ) : null}
          </Card>

          <Section title={`${t('Reviews')} (${a.rating_count})`} />
          {reviews.length >= 3 && (
            <Card style={{ gap: 6 }}>
              {breakdown.map(([n, count]) => (
                <Row key={n} gap={8}>
                  <Row gap={1}>{Array.from({ length: 5 }, (_, i) => <Ionicons key={i} name="star" size={11} color={i < n ? '#F5A623' : C.line} />)}</Row>
                  <View style={styles.barTrack}><View style={[styles.barFill, { width: `${Math.round((count / reviews.length) * 100)}%` }]} /></View>
                  <Text style={{ width: 28, textAlign: 'right', color: C.muted, fontSize: 12 }}>{count}</Text>
                </Row>
              ))}
            </Card>
          )}
          <Row gap={6} style={{ marginTop: -6 }}>
            <Ionicons name="shield-checkmark" size={14} color={C.green} />
            <Text style={{ color: C.muted, fontSize: 13 }}>{t('Only from customers who completed a consultation')}</Text>
          </Row>
          {reviews.length ? reviews.map((r) => (
            <Card key={r.id}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Row gap={10}>
                  <Avatar name={r.customer_name} size={34} />
                  <View>
                    <Text style={{ fontWeight: '600', color: C.ink, fontSize: 15 }}>{r.customer_name}</Text>
                    <Text style={{ color: C.muted, fontSize: 12 }}>
                      {r.via === 'call' ? t('Via call') : t('Via chat')} · {new Date(r.created_at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}
                    </Text>
                  </View>
                </Row>
                <Row gap={1}>{Array.from({ length: 5 }, (_, i) => <Ionicons key={i} name={i < r.rating ? 'star' : 'star-outline'} size={13} color="#F5A623" />)}</Row>
              </Row>
              {r.comment ? <P>{r.comment}</P> : null}
            </Card>
          )) : (
            <Card>
              <Row gap={12}>
                <View style={styles.emptyIcon}><Ionicons name="star-outline" size={20} color={C.gold} /></View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: C.ink, fontWeight: '600', fontSize: 15 }}>{a.rating_count ? t('{n} ratings', { n: a.rating_count }) : t('No reviews yet')}</Text>
                  <Text style={{ color: C.muted, fontSize: 13 }}>{t('Reviews appear here after customers complete a chat or call with {name}.', { name: short })}</Text>
                </View>
              </Row>
            </Card>
          )}

          {/* Testimonials the astrologer brought from clients outside the app: no stars, kept apart from reviews. */}
          {testimonials.length > 0 && (
            <>
              <Section title={t('Testimonials from previous clients')} />
              <Row gap={8} style={styles.testiNote}>
                <Ionicons name="information-circle-outline" size={16} color={C.muted} />
                <Text style={{ flex: 1, color: C.muted, fontSize: 12, lineHeight: 17 }}>
                  {t('Shared by the astrologer from clients outside AstroPower24, with their permission. Not verified by AstroPower24 and not part of the rating.')}
                </Text>
              </Row>
              {testimonials.map((x) => (
                <Card key={x.id} style={{ gap: 8 }}>
                  <Ionicons name="chatbox-ellipses-outline" size={18} color={C.gold} />
                  <P>{x.text}</P>
                  <Text style={{ color: C.muted, fontSize: 13 }}>
                    <Text style={{ color: C.ink, fontWeight: '600' }}>{x.author}</Text>{x.place ? `, ${x.place}` : ''} · {t('via {source}', { source: x.source })}
                  </Text>
                </Card>
              ))}
            </>
          )}
        </View>
      </Columns>
    </Screen>
  );
}

const styles = StyleSheet.create({
  testiNote: { alignItems: 'flex-start', backgroundColor: C.fill, borderRadius: radius.md, padding: 10 },
  name: { fontSize: 24, fontWeight: '600', color: C.ink, letterSpacing: -0.4, lineHeight: 30 },
  photoBox: { width: 124, aspectRatio: 1, borderRadius: radius.md, overflow: 'hidden', backgroundColor: C.fill, borderWidth: 1, borderColor: C.line },
  emptyIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.goldSoft, alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
  factRow: { flex: 1, color: C.muted, fontSize: 15 },
  price: { fontSize: 20, fontWeight: '700', color: C.green },
  per: { fontSize: 13, fontWeight: '500', color: C.muted },
  bento: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { flexGrow: 1, flexBasis: '45%', gap: 4, padding: 12, borderRadius: radius.md, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge },
  tileLabel: { color: C.muted, fontSize: 12, fontWeight: '600' },
  tileValue: { color: C.ink, fontSize: 16, fontWeight: '700' },
  barTrack: { flex: 1, height: 6, borderRadius: 3, backgroundColor: C.fill, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: '#F5A623', borderRadius: 3 },
  rate: { textAlign: 'center', fontSize: 13, color: C.muted, fontWeight: '600' },
  divider: { width: StyleSheet.hairlineWidth, backgroundColor: C.line, alignSelf: 'stretch' },
  proof: { alignSelf: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: C.goldSoft },
  proofText: { color: C.ink, fontSize: 15, fontWeight: '600' },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  cta: { color: C.muted, fontSize: 13, fontWeight: '600', textAlign: 'center' },
});
