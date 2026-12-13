import { router, useFocusEffect } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { StatePicker } from '@/components/state-picker';
import { Button, Card, Columns, Empty, Field, H1, Ionicons, notify, Row, Screen, Section } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api, API_URL, cached, rupees } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useT } from '@/lib/i18n';

interface Txn { id: number; amount_paise: number; kind: string; description: string; created_at: string }
interface PendingOrder { order_id: string; amount_paise: number; status: string }
interface WalletInfo {
  bonus?: { percent: number; min_paise: number };
  referral_bonus_paise?: number;
  limits?: { min_paise: number; max_paise: number; daily_cap_paise: number; attempts_per_hour: number }; balance_paise: number; packs_paise: number[]; gst_percent: number; transactions: Txn[]; pending_orders: PendingOrder[] }

/** Web: open Razorpay's checkout.js modal in-page. */
function payOnWeb(order: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const open = () => {
      const rzp = new (window as any).Razorpay({
        key: order.razorpay_key_id, order_id: order.order_id, amount: order.payable_paise, currency: 'INR',
        name: 'AstroPower24', description: 'Wallet recharge', prefill: order.prefill, theme: { color: C.gold },
        handler: resolve, modal: { ondismiss: () => reject(new Error('Payment cancelled')) },
      });
      rzp.open();
    };
    if ((window as any).Razorpay) return open();
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = open;
    s.onerror = () => reject(new Error('Could not load Razorpay'));
    document.body.appendChild(s);
  });
}

export default function Wallet() {
  const { refresh, user } = useAuth();
  const { t } = useT();
  const [info, setInfo] = useState<WalletInfo | null>(() => cached('/wallet') || null);
  const [amount, setAmount] = useState(0);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const w = await api<WalletInfo>('/wallet');
      setInfo(w);
      setAmount((a) => a || w.packs_paise[1] || w.packs_paise[0]);
    } catch {}
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') load(); });
    return () => sub.remove();
  }, [load]);

  const checkPayment = async (orderId: string) => {
    setBusy(true);
    try {
      const result = await api<{ status: string }>(`/wallet/orders/${encodeURIComponent(orderId)}`);
      notify(result.status === 'paid' ? t('Money added') : 'Payment confirmation pending',
        result.status === 'paid' ? 'Your wallet has been updated.' : 'Your payment has not been confirmed yet. If money was deducted, check again shortly before paying again.');
    } catch (e: any) {
      notify('Could not check payment', e.message);
    } finally {
      setBusy(false);
      await Promise.all([load(), refresh()]);
    }
  };

  const chosen = custom ? Math.round(Number(custom) * 100) : amount;
  // Billing state decides CGST + SGST (Rajasthan) or IGST (other states); asked once, then remembered.
  const [state, setState] = useState<string | null>(user?.state || null);
  const [picking, setPicking] = useState(false);
  const rajasthan = state === 'Rajasthan';
  const gst = info ? Math.round((chosen * info.gst_percent) / 100) : 0;

  const pay = async (chosenState = state) => {
    if (!chosenState) { setPicking(true); return; }
    const min = info?.limits?.min_paise ?? 100;
    const max = info?.limits?.max_paise ?? 10000000;
    if (!chosen || chosen < min) return notify(t('Enter an amount of at least {amount}', { amount: rupees(min) }));
    if (chosen > max) return notify(t('The most you can add at once is {amount}', { amount: rupees(max) }));
    setBusy(true);
    try {
      const order = await api('/wallet/recharge', { body: { amount_paise: chosen, state: chosenState } });
      if (order.mock) {
        await api('/wallet/verify', { body: { razorpay_order_id: order.order_id, razorpay_payment_id: 'mock_pay', razorpay_signature: 'mock' } });
        notify(t('Money added'), t('{amount} is now in your wallet (test mode).', { amount: rupees(chosen) }));
      } else if (Platform.OS === 'web') {
        const r = await payOnWeb(order);
        await api('/wallet/verify', { body: r });
        notify(t('Money added'), t('{amount} is now in your wallet.', { amount: rupees(chosen) }));
      } else {
        // Native: hosted checkout page; the server credits the wallet on Razorpay's callback.
        await WebBrowser.openBrowserAsync(`${API_URL}/pay/${order.order_id}`);
        const result = await api<{ status: string }>(`/wallet/orders/${encodeURIComponent(order.order_id)}`);
        if (result.status === 'paid') notify(t('Money added'), 'Your wallet has been updated.');
      }
      setCustom('');
    } catch (e: any) {
      notify(e.status === 409 ? 'Payment confirmation pending' : t('Payment not completed'), e.message);
    } finally {
      setBusy(false);
      await Promise.all([load(), refresh()]);
    }
  };

  const popular = info?.packs_paise[1];
  // Extra credit on bigger packs, when the admin has switched the offer on.
  const bonusFor = (p: number) => (info?.bonus && info.bonus.percent > 0 && p >= info.bonus.min_paise ? Math.round((p * info.bonus.percent) / 100) : 0);

  /** GST invoice for a recharge: the server signs a 10-minute link the browser can open. */
  const invoice = async (txn: Txn) => {
    try {
      const { url } = await api<{ url: string }>(`/wallet/invoices/${txn.id}/link`, { method: 'POST' });
      if (Platform.OS === 'web') window.open(url, '_blank');
      else await WebBrowser.openBrowserAsync(url);
    } catch (e: any) {
      notify(t('Invoice not available'), e.message);
    }
  };

  return (
    <Screen onRefresh={load}>
      <H1>{t('Wallet')}</H1>
      <Columns>
        <View style={{ gap: 16 }}>
          <View style={styles.balance}>
            <Text style={styles.balanceLabel}>{t('Available balance')}</Text>
            <Text style={styles.balanceValue}>{rupees(info?.balance_paise || 0, 2)}</Text>
            <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13 }}>{t('Pay only for the minutes you use')}</Text>
          </View>

          {!!info?.referral_bonus_paise && (
            <Pressable onPress={() => router.push('/invite')}>
              <Row gap={12} style={styles.invite}>
                <View style={styles.inviteIcon}><Ionicons name="gift" size={20} color={C.white} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: C.ink, fontSize: 15 }}>{t('Invite a friend, you both get {amount}', { amount: rupees(info.referral_bonus_paise) })}</Text>
                  <Text style={{ color: C.muted, fontSize: 13 }}>{t('Credited when your friend makes a first recharge')}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={C.faint} />
              </Row>
            </Pressable>
          )}
          <Section title={t('Add money')} />
          <View style={styles.grid}>
            {info?.packs_paise.map((p) => {
              const on = amount === p && !custom;
              return (
                <Pressable key={p} onPress={() => { setAmount(p); setCustom(''); }} style={[styles.pack, on && styles.packOn]}>
                  {p === popular && <Text style={[styles.popular, on && { color: C.goldLight }]}>{t('Popular')}</Text>}
                  {bonusFor(p) > 0 && <Text style={[styles.bonusTag, on && { color: C.goldLight }]}>+{rupees(bonusFor(p))} {t('free')}</Text>}
                  <Text style={[styles.packText, on && { color: C.white }]}>{rupees(p)}</Text>
                </Pressable>
              );
            })}
          </View>
          <Field placeholder={t('Other amount (₹)')} value={custom} onChangeText={(v) => setCustom(v.replace(/[^\d]/g, ''))} keyboardType="number-pad"
            hint={info?.limits ? t('{min} to {max} per recharge', { min: rupees(info.limits.min_paise), max: rupees(info.limits.max_paise) }) : undefined} />

          <Card>
            <Row style={{ justifyContent: 'space-between' }}><Text style={styles.sumLabel}>{t('Wallet credit')}</Text><Text style={styles.sumValue}>{rupees(chosen, 2)}</Text></Row>
            {bonusFor(chosen) > 0 && <Row style={{ justifyContent: 'space-between' }}><Text style={styles.sumLabel}>{t('Bonus')}</Text><Text style={[styles.sumValue, { color: C.green }]}>+{rupees(bonusFor(chosen), 2)}</Text></Row>}
            <Pressable onPress={() => setPicking(true)} accessibilityRole="button">
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={styles.sumLabel}>{t('Billing state')}</Text>
                <Row gap={4}><Text style={[styles.sumValue, !state && { color: C.gold }]}>{state || t('Choose')}</Text><Ionicons name="chevron-down" size={14} color={C.muted} /></Row>
              </Row>
            </Pressable>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={styles.sumLabel}>{rajasthan ? `CGST ${(info?.gst_percent ?? 18) / 2}% + SGST ${(info?.gst_percent ?? 18) / 2}%` : `${state && state !== 'Outside India' ? 'IGST' : 'GST'} ${info?.gst_percent ?? 18}%`}</Text>
              <Text style={styles.sumValue}>{rupees(gst, 2)}</Text>
            </Row>
            <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: C.line }} />
            <Row style={{ justifyContent: 'space-between' }}><Text style={[styles.sumValue, { fontWeight: '700' }]}>{t('You pay')}</Text><Text style={[styles.sumValue, { fontWeight: '700', fontSize: 17 }]}>{rupees(chosen + gst, 2)}</Text></Row>
            <Button title={t('Pay {amount}', { amount: rupees(chosen + gst) })} icon="lock-closed" onPress={() => pay()} loading={busy} disabled={!chosen} />
            <StatePicker visible={picking} value={state} onClose={() => setPicking(false)}
              onPick={(s) => { setState(s); setPicking(false); }} />
            <Row gap={6} style={{ justifyContent: 'center' }}>
              <Ionicons name="shield-checkmark" size={13} color={C.muted} />
              <Text style={{ color: C.muted, fontSize: 12 }}>{t('Secured by Razorpay · UPI, cards, netbanking')}</Text>
            </Row>
          </Card>
        </View>
        <View style={{ gap: 16 }}>
          {info?.pending_orders?.length ? (
            <Card>
              <Section title="Recent payment attempts" />
              <Text style={{ color: C.muted }}>If money was deducted, check the payment before trying again.</Text>
              {info.pending_orders.map((order) => (
                <Row key={order.order_id} style={{ justifyContent: 'space-between' }}>
                  <Text>{rupees(order.amount_paise)} wallet recharge</Text>
                  <Button small kind="outline" title="Check payment" disabled={busy} onPress={() => checkPayment(order.order_id)} />
                </Row>
              ))}
            </Card>
          ) : null}
          <Section title={t('Transactions')} />
          {info?.transactions.length ? (
            <Card style={{ paddingVertical: 4, gap: 0 }}>
              {info.transactions.map((tx, i) => {
                const credit = tx.amount_paise > 0;
                return (
                  <Row key={tx.id} style={[styles.txn, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line }]}>
                    <View style={[styles.txnIcon, { backgroundColor: credit ? C.greenSoft : C.goldSoft }]}>
                      <Ionicons name={credit ? 'arrow-down' : 'chatbubble'} size={16} color={credit ? C.green : C.gold} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: C.ink, fontSize: 15 }} numberOfLines={1}>{tx.description}</Text>
                      <Text style={{ color: C.muted, fontSize: 12, marginTop: 2 }}>{new Date(tx.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 2 }}>
                      <Text style={{ fontWeight: '600', fontSize: 15, color: credit ? C.green : C.ink }}>
                        {credit ? '+' : '−'}{rupees(Math.abs(tx.amount_paise), 2)}
                      </Text>
                      {tx.kind === 'recharge' && (
                        <Pressable onPress={() => invoice(tx)} hitSlop={8}>
                          <Text style={{ color: C.gold, fontSize: 12, fontWeight: '600' }}>{t('Invoice')}</Text>
                        </Pressable>
                      )}
                    </View>
                  </Row>
                );
              })}
            </Card>
          ) : (
            <Empty icon="receipt-outline" title={t('No transactions yet')} />
          )}
        </View>
      </Columns>
    </Screen>
  );
}

const styles = StyleSheet.create({
  bonusTag: { fontSize: 11, fontWeight: '700', color: C.green },
  invite: { backgroundColor: C.white, borderRadius: radius.lg, padding: 14, borderWidth: 1, borderColor: C.goldLine },
  inviteIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.maroon, alignItems: 'center', justifyContent: 'center' },
  // Wallet balance: brand red with gold figures.
  balance: { borderRadius: radius.lg, padding: 22, gap: 4, backgroundColor: C.maroon, borderWidth: 1, borderColor: 'rgba(242,208,138,0.35)' },
  balanceLabel: { color: 'rgba(242,208,138,0.85)', fontSize: 13, fontWeight: '600' },
  balanceValue: { color: C.goldLight, fontSize: 40, fontWeight: '700', letterSpacing: -1, marginTop: 2, fontVariant: ['tabular-nums', 'lining-nums'] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  pack: { flexGrow: 1, flexBasis: '30%', height: 64, borderRadius: radius.md, backgroundColor: C.white, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: C.edge },
  packOn: { backgroundColor: C.royal, borderColor: C.goldLight },
  packText: { fontWeight: '700', color: C.ink, fontSize: 17 },
  popular: { fontSize: 11, fontWeight: '700', color: C.gold },
  sumLabel: { color: C.muted, fontSize: 15 },
  sumValue: { color: C.ink, fontSize: 15 },
  txn: { paddingVertical: 12 },
  txnIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
