import { NotificationSettings } from '@/components/notification-settings';
import { router, useFocusEffect } from 'expo-router';
import { ReactNode, useCallback, useEffect, useState } from 'react';
import { Linking, Platform, Pressable, Switch, View } from 'react-native';
import { Text } from '@/components/text';
import { QrCode } from '@/components/qr-code';

import { Badge, Button, Card, Columns, Field, H1, H2, Ionicons, ListRow, notify, P, Row, Screen } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, saveToken } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useSensitiveScreen } from '@/lib/protect';

type Form = Record<string, string>;

function toForm(s: any): Form {
  return {
    support_email: s.support_email || '',
    support_phone: s.support_phone || '',
    commission_percent: String(s.commission_percent),
    gst_percent: String(s.gst_percent),
    packs: s.recharge_packs_paise.map((p: number) => p / 100).join(', '),
    signup_bonus: String(s.signup_bonus_paise / 100),
    min_balance_minutes: String(s.min_balance_minutes),
    request_timeout_seconds: String(s.request_timeout_seconds),
    min_payout: String(s.min_payout_paise / 100),
    recharge_min: String((s.recharge_min_paise ?? 1000) / 100),
    recharge_max: String((s.recharge_max_paise ?? 5000000) / 100),
    recharge_daily_cap: String((s.recharge_daily_cap_paise ?? 10000000) / 100),
    recharge_attempts: String(s.recharge_attempts_per_hour ?? 10),
    recharge_bonus_percent: String(s.recharge_bonus_percent ?? 0),
    recharge_bonus_min: String((s.recharge_bonus_min_paise ?? 50000) / 100),
    referral_bonus: String((s.referral_bonus_paise ?? 0) / 100),
    free_first_minutes: String(s.free_first_minutes ?? 0),
    no_reply_minutes: String(s.no_reply_minutes ?? 2),
    horoscope_push_hour: String(s.horoscope_push_hour ?? 7),
    sms_cost: ((s.sms_cost_paise ?? 25) / 100).toFixed(2),
    business_name: s.business_name || '',
    business_gstin: s.business_gstin || '',
    business_address: s.business_address || '',
  };
}


export default function AdminSettings() {
  const { user, signOut } = useAuth();
  const [form, setForm] = useState<Form | null>(null);
  const [signupOpen, setSignupOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const [pwBusy, setPwBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const s = await api('/admin/settings');
      setForm(toForm(s));
      setSignupOpen(!!s.astrologer_signup_open);
    } catch {}
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const set = (k: string) => (v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));

  const save = async () => {
    if (!form) return;
    setSaving(true);
    try {
      const s = await api('/admin/settings', { method: 'PUT', body: {
        support_email: form.support_email.trim(),
        support_phone: form.support_phone.trim(),
        commission_percent: Number(form.commission_percent),
        gst_percent: Number(form.gst_percent),
        recharge_packs_paise: form.packs.split(',').map((x) => Math.round(Number(x.trim()) * 100)).filter(Boolean),
        signup_bonus_paise: Math.round(Number(form.signup_bonus) * 100),
        min_balance_minutes: Number(form.min_balance_minutes),
        request_timeout_seconds: Number(form.request_timeout_seconds),
        min_payout_paise: Math.round(Number(form.min_payout) * 100),
        recharge_min_paise: Math.round(Number(form.recharge_min) * 100),
        recharge_max_paise: Math.round(Number(form.recharge_max) * 100),
        recharge_daily_cap_paise: Math.round(Number(form.recharge_daily_cap) * 100),
        recharge_attempts_per_hour: Number(form.recharge_attempts),
        recharge_bonus_percent: Number(form.recharge_bonus_percent),
        recharge_bonus_min_paise: Math.round(Number(form.recharge_bonus_min) * 100),
        referral_bonus_paise: Math.round(Number(form.referral_bonus) * 100),
        astrologer_signup_open: signupOpen,
        free_first_minutes: Number(form.free_first_minutes),
        no_reply_minutes: Number(form.no_reply_minutes),
        horoscope_push_hour: Number(form.horoscope_push_hour),
        sms_cost_paise: Math.round(Number(form.sms_cost) * 100),
        business_name: form.business_name.trim(),
        business_gstin: form.business_gstin.trim().toUpperCase(),
        business_address: form.business_address.trim(),
      } });
      setForm(toForm(s));
      notify('Settings saved', 'Changes apply to new recharges and consultations right away.');
    } catch (e: any) {
      notify('Could not save', e.message);
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async () => {
    if (pw.next !== pw.again) return notify('The new passwords don’t match');
    setPwBusy(true);
    try {
      const res = await api<{ token: string }>('/admin/password', { body: { current: pw.current, new: pw.next } });
      await saveToken(res.token); // other devices are signed out; this one continues with a fresh token
      setPw({ current: '', next: '', again: '' });
      notify('Password changed', 'Use the new password next time you sign in.');
    } catch (e: any) {
      notify('Password not changed', e.message);
    } finally {
      setPwBusy(false);
    }
  };

  if (!form) return <Screen><H1>Settings</H1></Screen>;
  const pair = (a: ReactNode, b: ReactNode) => (
    <Row style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
      <View style={{ flex: 1, minWidth: 150 }}>{a}</View>
      <View style={{ flex: 1, minWidth: 150 }}>{b}</View>
    </Row>
  );

  return (
    <Screen onRefresh={load}>
      <H1>Settings</H1>
      <NotificationSettings />
      <Columns>
        <View style={{ gap: 16 }}>
          <Card>
            <H2>Pricing and commission</H2>
            {pair(
              <Field label="Platform commission (%)" value={form.commission_percent} onChangeText={set('commission_percent')} keyboardType="decimal-pad"
                hint="Kept from every consultation" />,
              <Field label="GST on recharge (%)" value={form.gst_percent} onChangeText={set('gst_percent')} keyboardType="decimal-pad"
                hint="Added on top at checkout" />,
            )}
          </Card>
          <Card>
            <H2>Wallet</H2>
            <Field label="Recharge packs (₹, comma separated)" value={form.packs} onChangeText={set('packs')} hint="The second pack is marked Popular" />
            <Field label="Welcome bonus for new customers (₹)" value={form.signup_bonus} onChangeText={set('signup_bonus')} keyboardType="decimal-pad"
              hint="Set to 0 for no bonus" />
            <H2>Offers</H2>
            {pair(
              <Field label="Recharge bonus (%)" value={form.recharge_bonus_percent} onChangeText={set('recharge_bonus_percent')} keyboardType="decimal-pad"
                hint="0 = off. Extra wallet credit on bigger packs" />,
              <Field label="Bonus from a pack of (₹)" value={form.recharge_bonus_min} onChangeText={set('recharge_bonus_min')} keyboardType="decimal-pad" />,
            )}
            <Field label="Invite reward (₹, to each friend)" value={form.referral_bonus} onChangeText={set('referral_bonus')} keyboardType="decimal-pad"
              hint="0 = off. Paid to both when the invited customer makes a first recharge" />
            <H2>Recharge limits</H2>
            <P muted>Stops card testing and runaway spending: outside these limits the payment is refused and the attempt is written to the activity log.</P>
            {pair(
              <Field label="Smallest recharge (₹)" value={form.recharge_min} onChangeText={set('recharge_min')} keyboardType="decimal-pad" />,
              <Field label="Largest single recharge (₹)" value={form.recharge_max} onChangeText={set('recharge_max')} keyboardType="decimal-pad" />,
            )}
            {pair(
              <Field label="Most one customer can add per day (₹)" value={form.recharge_daily_cap} onChangeText={set('recharge_daily_cap')} keyboardType="decimal-pad" />,
              <Field label="Payment attempts per customer per hour" value={form.recharge_attempts} onChangeText={set('recharge_attempts')} keyboardType="number-pad" />,
            )}
          </Card>
          <Card>
            <H2>Consultations</H2>
            {pair(
              <Field label="Minimum balance (minutes)" value={form.min_balance_minutes} onChangeText={set('min_balance_minutes')} keyboardType="number-pad"
                hint="Wallet must cover this to start" />,
              <Field label="Request timeout (seconds)" value={form.request_timeout_seconds} onChangeText={set('request_timeout_seconds')} keyboardType="number-pad"
                hint="Unanswered requests are marked missed" />,
            )}
            {pair(
              <Field label="Welcome offer: free minutes on a new customer's first chat" value={form.free_first_minutes}
                onChangeText={set('free_first_minutes')} keyboardType="number-pad"
                hint="0 = off. Astrologers aren't paid for free minutes" />,
              <Field label="End free of charge if the astrologer hasn't replied within (minutes)" value={form.no_reply_minutes}
                onChangeText={set('no_reply_minutes')} keyboardType="number-pad" hint="The customer isn't charged at all" />,
            )}
            <Field label="Morning horoscope notification hour (India time, 5–11)" value={form.horoscope_push_hour}
              onChangeText={set('horoscope_push_hour')} keyboardType="number-pad" hint="Only for customers who turned on the daily reminder" />
          </Card>
          <Card>
            <H2>Login messages</H2>
            <Field label="SMS cost per OTP (₹)" value={form.sms_cost} onChangeText={set('sms_cost')} keyboardType="decimal-pad"
              hint="What your SMS provider charges per text. The dashboard multiplies this by texts sent" />
          </Card>
          <Card>
            <H2>Business details for GST invoices</H2>
            <P muted>Printed on every recharge invoice. Without a GSTIN, customers get a payment receipt instead of a tax invoice.</P>
            {pair(
              <Field label="Registered business name" value={form.business_name} onChangeText={set('business_name')} />,
              <Field label="GSTIN" value={form.business_gstin} onChangeText={set('business_gstin')} autoCapitalize="characters" placeholder="22AAAAA0000A1Z5" />,
            )}
            <Field label="Registered address" value={form.business_address} onChangeText={set('business_address')} multiline />
          </Card>
        </View>

        <View style={{ gap: 16 }}>
          <Card>
            <H2>Astrologers</H2>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: C.ink }}>Accept new registrations</Text>
                <P muted>{signupOpen ? 'New astrologers can register and apply.' : 'Registration is paused for new astrologers.'}</P>
              </View>
              <Switch value={signupOpen} onValueChange={setSignupOpen} trackColor={{ true: C.gold, false: C.line }} thumbColor={C.white}
                {...({ activeThumbColor: C.white } as object)} />
            </Row>
            <Field label="Minimum payout (₹)" value={form.min_payout} onChangeText={set('min_payout')} keyboardType="number-pad"
              hint="Smallest withdrawal an astrologer can request" />
          </Card>
          <Card>
            <H2>Support contacts</H2>
            <P muted>Shown to customers and astrologers in Help and in Privacy & terms.</P>
            {pair(
              <Field label="Support email" value={form.support_email} onChangeText={set('support_email')} placeholder="support@yourdomain.com"
                keyboardType="email-address" autoCapitalize="none" />,
              <Field label="Support phone" value={form.support_phone} onChangeText={set('support_phone')} placeholder="+91 98765 43210" keyboardType="phone-pad" />,
            )}
          </Card>
          <Button title="Save settings" icon="checkmark" onPress={save} loading={saving} />

          <Card>
            <H2>Admin password</H2>
            <P muted>Signed in as {user?.email}</P>
            <Field label="Current password" value={pw.current} onChangeText={(t) => setPw((p) => ({ ...p, current: t }))} secureTextEntry />
            {pair(
              <Field label="New password" value={pw.next} onChangeText={(t) => setPw((p) => ({ ...p, next: t }))} secureTextEntry hint="At least 10 characters with letters and numbers" />,
              <Field label="Repeat new password" value={pw.again} onChangeText={(t) => setPw((p) => ({ ...p, again: t }))} secureTextEntry />,
            )}
            <Button kind="dark" title="Change password" icon="lock-closed" onPress={changePassword} loading={pwBusy}
              disabled={!pw.current || pw.next.length < 10 || !pw.again} />
          </Card>

          <TwoFactorCard />

          <Card style={{ paddingVertical: 2, gap: 0 }}>
            <ListRow first icon="sunny" title="Daily horoscopes" subtitle="Write today's or tomorrow's horoscope for each sign" tint={C.gold}
              onPress={() => router.push('/admin-horoscopes')} />
            <ListRow icon="shield-checkmark" title="Security centre" subtitle="Alarms, posture checks and the tamper-evident log" tint={C.green}
              onPress={() => router.push('/admin-security')} />
            <ListRow icon="list" title="Activity log" subtitle="Every sign-in, account, session, payment and admin action" tint={C.royal}
              onPress={() => router.push('/admin-activity')} />
            <ListRow icon="document-text" title="Privacy & terms" subtitle="What customers and astrologers agree to" tint={C.gold}
              onPress={() => router.push('/legal')} />
            <ListRow icon="log-out" title="Sign out" tint={C.red} right={<View />} onPress={signOut} />
          </Card>
        </View>
      </Columns>
    </Screen>
  );
}

/** Two-step sign-in: password plus a 6-digit code from an authenticator app on the admin's phone. */
function TwoFactorCard() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  useSensitiveScreen('admin-2fa', !!setup);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [showKey, setShowKey] = useState(false);

  useEffect(() => { api<{ enabled: boolean }>('/admin/2fa').then((r) => setEnabled(r.enabled)).catch(() => {}); }, []);
  const reset = () => { setSetup(null); setPassword(''); setCode(''); setShowKey(false); };

  const start = async () => {
    try { setSetup(await api('/admin/2fa/setup', { method: 'POST' })); } catch (e: any) { notify('Could not start', e.message); }
  };
  const confirmOn = async () => {
    setBusy(true);
    try {
      const r = await api<{ token: string }>('/admin/2fa/enable', { body: { password, secret: setup!.secret, code } });
      await saveToken(r.token);
      setEnabled(true);
      reset();
      notify('Two-step sign-in is on', 'From now on you will enter a code from your authenticator app after your password. Other devices were signed out.');
    } catch (e: any) { notify('Not turned on', e.message); } finally { setBusy(false); }
  };
  const turnOff = async () => {
    setBusy(true);
    try {
      await api('/admin/2fa/disable', { body: { password, code } });
      setEnabled(false);
      reset();
    } catch (e: any) { notify('Not turned off', e.message); } finally { setBusy(false); }
  };

  if (enabled === null) return null;
  const codeField = <Field label="6-digit code" value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" />;
  const pwField = <Field label="Your password" value={password} onChangeText={setPassword} secureTextEntry />;

  return (
    <Card>
      <Row style={{ justifyContent: 'space-between' }}>
        <H2>Two-step sign-in</H2>
        <Badge text={enabled ? 'On' : 'Off'} color={enabled ? C.green : C.red} />
      </Row>
      {enabled ? (
        <>
          <P muted>Signing in needs your password and a code from your authenticator app. To turn it off, confirm both.</P>
          <Row style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, minWidth: 150 }}>{pwField}</View>
            <View style={{ flex: 1, minWidth: 150 }}>{codeField}</View>
          </Row>
          <Button kind="outline" title="Turn off two-step sign-in" onPress={turnOff} loading={busy} disabled={!password || code.length < 6} />
        </>
      ) : setup ? (
        <>
          <P>1. Open Google Authenticator, Microsoft Authenticator or 1Password, tap + and scan this code:</P>
          <View style={{ alignItems: 'center', gap: 10, backgroundColor: C.fill, borderRadius: 12, padding: 16 }}>
            <QrCode value={setup.uri} size={200} />
            {Platform.OS !== 'web' && (
              <Button small kind="ghost" icon="open-outline" title="On this phone? Open in authenticator app" onPress={() => Linking.openURL(setup.uri)} />
            )}
            <Pressable onPress={() => setShowKey((v) => !v)} hitSlop={8}>
              <Text style={{ color: C.royal, fontSize: 13, fontWeight: '600' }}>{showKey ? 'Hide key' : "Can't scan? Type a key instead"}</Text>
            </Pressable>
            {showKey && (
              <Text selectable style={{ fontSize: 16, fontWeight: '700', letterSpacing: 2, color: C.ink, textAlign: 'center' }}>
                {setup.secret.match(/.{1,4}/g)?.join(' ')}
              </Text>
            )}
          </View>
          <P>2. Enter the code the app shows, and your password:</P>
          <Row style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, minWidth: 150 }}>{codeField}</View>
            <View style={{ flex: 1, minWidth: 150 }}>{pwField}</View>
          </Row>
          <Button kind="dark" icon="shield-checkmark" title="Turn on" onPress={confirmOn} loading={busy} disabled={!password || code.length < 6} />
          <Button small kind="ghost" title="Cancel" onPress={reset} />
        </>
      ) : (
        <>
          <Row gap={8} style={{ alignItems: 'flex-start', backgroundColor: 'rgba(217,58,43,0.07)', padding: 12, borderRadius: 12 }}>
            <Ionicons name="warning" size={16} color={C.red} />
            <Text style={{ flex: 1, color: C.red, fontSize: 13 }}>Strongly recommended. The admin account controls payouts, refunds and wallets.</Text>
          </Row>
          <Button kind="dark" icon="shield-checkmark" title="Set up two-step sign-in" onPress={start} />
        </>
      )}
    </Card>
  );
}
