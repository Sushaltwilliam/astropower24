import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '@/components/text';

import { Avatar, Badge, Card, Columns, confirm, H1, ListRow, notify, Row, Screen, Stars } from '@/components/ui';
import { C, STATUS_COLOR } from '@/constants/theme';
import { api, rupees } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Astrologer } from '@/lib/types';
import { NotificationSettings } from '@/components/notification-settings';

/** Profile menu: each part of the astrologer's profile opens on its own screen. */
export default function AstroProfile() {
  const { signOut, signOutEverywhere, deleteAccount } = useAuth();
  const [a, setA] = useState<Astrologer | null>(null);
  useFocusEffect(useCallback(() => { api<Astrologer>('/panel/profile').then(setA).catch(() => {}); }, []));

  if (!a) return <Screen><H1>Profile</H1></Screen>;
  const locked = a.status === 'approved';
  const steps = [
    ['Public profile', a.bio.trim().length >= 30 && a.skills.length > 0 && a.languages.length > 0],
    ['Identity verification', !!(a.kyc_id_type && a.kyc_id_number && a.has_kyc_document) || locked],
    ['Bank account', !!(a.bank_account && a.bank_ifsc)],
  ] as const;
  const done = steps.filter(([, ok]) => ok).length;
  const go = (section: string) => router.push(`/astro-edit/${section}`);

  return (
    <Screen>
      <H1>Profile</H1>
      <Columns>
        <View style={{ gap: 16 }}>
          <Card>
            <Row gap={14}>
              <Avatar uri={a.photo_url} name={a.display_name} size={64} online={a.is_online} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, letterSpacing: -0.3 }}>{a.display_name}</Text>
                <Pressable onPress={() => router.push('/astro-reviews')} accessibilityRole="button" accessibilityLabel="See all reviews" hitSlop={6}
                  style={({ pressed }) => pressed && { opacity: 0.6 }}>
                  <Row gap={6} style={{ minWidth: 0 }}><Stars value={a.rating_avg} size={13} />
                    <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, color: C.muted }}>
                      <Text style={{ color: C.gold, fontWeight: '600' }}>{a.rating_count} reviews</Text> · {a.experience_years} yrs
                    </Text></Row>
                </Pressable>
                <View style={{ alignSelf: 'flex-start', marginTop: 4 }}>
                  <Badge text={a.status === 'approved' ? 'Verified' : a.status || ''} color={STATUS_COLOR[a.status || ''] || C.muted} />
                </View>
              </View>
            </Row>
            {!locked && (
              <View style={{ gap: 8 }}>
                <Text style={{ fontWeight: '600', color: C.ink }}>{done} of {steps.length} steps complete before review</Text>
                <View style={{ height: 6, borderRadius: 3, backgroundColor: C.fill, overflow: 'hidden' }}>
                  <View style={{ width: `${(done / steps.length) * 100}%`, height: '100%', backgroundColor: C.gold }} />
                </View>
              </View>
            )}
          </Card>

          <NotificationSettings />
          <Card style={{ paddingVertical: 2, gap: 0 }}>
            <ListRow first icon="person-circle" title="Public profile" tint={C.royal}
              subtitle={`${a.skills.join(', ') || 'Add specialities'} · ${a.languages.join(', ') || 'add languages'}`} onPress={() => go('public')} />
            <ListRow icon="pricetag" title="Consultation rates" tint={C.gold}
              subtitle={`Chat ${rupees(a.chat_rate_paise)}/min · Call ${rupees(a.call_rate_paise)}/min`} onPress={() => go('rates')} />
            <ListRow icon="shield-checkmark" title="Identity verification" tint={C.green}
              subtitle={locked ? 'Verified' : a.has_kyc_document ? 'Document uploaded · awaiting review' : 'Upload your ID'} onPress={() => go('kyc')} />
            <ListRow icon="business" title="Bank account" tint="#3478F6"
              subtitle={a.bank_account ? `Account ending ${a.bank_account.slice(-4)} · ${a.bank_ifsc}` : 'Add an account for payouts'} onPress={() => go('bank')} />
          </Card>
        </View>

        <View style={{ gap: 16 }}>
          <Card style={{ paddingVertical: 2, gap: 0 }}>
            <ListRow first icon="cash" title="Earnings and payouts" subtitle="Balance, history and withdrawals" tint={C.green} onPress={() => router.push('/astro/earnings')} />
            <ListRow icon="megaphone" title="Ads & promotion" subtitle="Ad views, clicks and spend" tint={C.gold} onPress={() => router.push('/astro-ads')} />
            <ListRow icon="help-buoy" title="Help & support" subtitle="Raise a ticket with our team" tint="#7A0E15" onPress={() => router.push('/support')} />
            <ListRow icon="document-text" title="Privacy & terms" subtitle="Your agreement with AstroPower24" tint={C.muted} onPress={() => router.push('/legal')} />
          </Card>
          <Card style={{ paddingVertical: 2, gap: 0 }}>
            <ListRow first icon="log-out" title="Sign out" tint={C.red} right={<View />}
              onPress={() => confirm('Sign out?', 'You will stop receiving requests until you sign in again.', signOut, 'Sign out')} />
            <ListRow icon="phone-portrait" title="Sign out of all devices" subtitle="Use this if you lost a phone" tint={C.red} right={<View />}
              onPress={() => confirm('Sign out everywhere?', 'Every phone and browser signed in to this account will be signed out.', signOutEverywhere, 'Sign out everywhere')} />
            <ListRow icon="trash" title="Delete my account" subtitle="Erase your personal data permanently" tint={C.red} right={<View />}
              onPress={() => confirm('Delete your account?', 'Your profile, ID document, bank details and messages are erased and you are removed from the app. Withdraw any earnings first. Payment records are kept as the law requires. This cannot be undone.',
                () => deleteAccount().catch((e) => notify('Account not deleted', e.message)), 'Delete account')} />
          </Card>
        </View>
      </Columns>
    </Screen>
  );
}
