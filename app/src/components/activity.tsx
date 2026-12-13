import { Fragment } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Text } from './text';

import { IconName, Ionicons, Label } from './ui';
import { C } from '@/constants/theme';
import { rupees } from '@/lib/api';

/** One line of the admin activity log, shared by the Activity screen and the Overview's "latest" card. */

export interface Person { id: number; name: string; role: string; astrologer_id?: number | null }
export interface Entry {
  id: number; action: string; group: string; detail: Record<string, any>; created_at: string;
  actor: Person; user: Person | null; customer: Person | null; astrologer: { id: number; name: string; user_id: number } | null;
}
export interface Feed { days: number; group: string; total: number; counts: Record<string, number>; series: { date: string; value: number }[]; rows: Entry[]; next: number | null }

// Icon and colour for each kind of event.
export const LOOK: Record<string, [IconName, string]> = {
  'account.created': ['person-add', C.green], 'account.deleted': ['trash', C.muted], 'profile.updated': ['create', C.muted],
  'auth.login': ['log-in', C.royal], 'auth.logout': ['log-out', C.faint], 'auth.otp_sent': ['key', C.faint],
  'admin.login': ['shield-checkmark', C.royal], 'admin.login_failed': ['warning', C.red],
  'consultation.requested': ['hand-right', C.gold], 'consultation.accepted': ['checkmark-circle', C.green], 'consultation.started': ['call', C.green],
  'consultation.ended': ['flag', C.ink], 'consultation.missed': ['alert-circle', C.orange], 'consultation.rejected': ['close-circle', C.red],
  'consultation.cancelled': ['remove-circle', C.muted], 'consultation.review': ['star', C.gold], 'consultation.refund': ['return-down-back', C.orange],
  'consultation.force_end': ['stop-circle', C.red],
  'wallet.recharge_started': ['card', C.faint], 'wallet.recharged': ['wallet', C.green], 'wallet.adjust': ['wallet', C.orange],
  'payout.requested': ['cash', C.gold], 'payout.paid': ['cash', C.green], 'payout.rejected': ['cash', C.red], 'payout.blocked': ['hand-left', C.orange],
  'payment.failed': ['card', C.red], 'payment.reconciled': ['checkmark-done', C.green], 'payment.limit_blocked': ['shield', C.orange],
  'payment.webhook_rejected': ['shield-half', C.red], 'payment.mismatch': ['alert', C.red], 'payments.check': ['shield-checkmark', C.royal],
  'admin.reauth': ['key', C.royal], 'admin.reauth_failed': ['warning', C.red], 'security.alarm': ['alert-circle', C.red],
  'security.alarm_resolved': ['checkmark-circle', C.green], 'security.check': ['shield-checkmark', C.royal], 'kyc.number_viewed': ['eye', C.orange],
  'wallet.bonus': ['gift', C.green], 'wallet.referral': ['people', C.green], 'referral.applied': ['ticket', C.royal],
  'bank.changed': ['business', C.orange], 'bank.added': ['business', C.green], 'bank.viewed': ['eye', C.orange],
  'astrologer.online': ['radio-button-on', C.green], 'astrologer.profile': ['document-text', C.royal], 'astrologer.status': ['ribbon', C.royal],
  'astrologer.edit': ['create', C.royal], 'kyc.uploaded': ['id-card', C.royal], 'kyc.viewed': ['eye', C.orange],
  'ticket.created': ['help-buoy', C.orange], 'ticket.reply': ['chatbubble-ellipses', C.royal],
  'settings.update': ['settings', C.gold], 'horoscope.update': ['sunny', C.gold], 'admin.password_changed': ['lock-closed', C.gold],
  'admin.2fa_enabled': ['shield-checkmark', C.green], 'admin.2fa_disabled': ['shield-outline', C.red],
  'analytics.export': ['download', C.muted], 'payments.export': ['download', C.muted], 'activity.export': ['download', C.muted],
  'user.block': ['ban', C.red], 'app.crash': ['bug', C.red],
};

type Piece = string | { t: string; to?: string };
const mins = (n: number) => `${n} min`;

/** The event as one sentence; names are tappable pieces that open the person or the session. */
export function sentence(e: Entry): Piece[] {
  const d = e.detail || {};
  const who: Piece = e.actor.role === 'astrologer' && e.actor.astrologer_id
    ? { t: e.actor.name, to: `/admin-expert/${e.actor.astrologer_id}` }
    : e.actor.role === 'customer' ? { t: e.actor.name, to: `/admin-user/${e.actor.id}` } : { t: e.actor.name };
  const user: Piece = e.user ? (e.user.role === 'astrologer' && e.user.astrologer_id ? { t: e.user.name, to: `/admin-expert/${e.user.astrologer_id}` }
    : { t: e.user.name, to: `/admin-user/${e.user.id}` }) : who;
  const cust: Piece = e.customer ? { t: e.customer.name, to: `/admin-user/${e.customer.id}` } : d.customer_id ? { t: `customer #${d.customer_id}` } : { t: 'a customer' };
  const exp: Piece = e.astrologer ? { t: e.astrologer.name, to: `/admin-expert/${e.astrologer.id}` } : d.astrologer_id ? { t: `expert #${d.astrologer_id}` } : { t: 'an expert' };
  const session: Piece = d.consultation_id ? { t: `#${d.consultation_id}`, to: `/consult/${d.consultation_id}` } : '';
  const kind = d.kind === 'call' ? 'call' : 'chat';
  switch (e.action) {
    case 'account.created': return [user, ` created a new ${d.role === 'astrologer' ? 'expert' : 'customer'} account`, d.method === 'google' ? ' with Google' : d.method === 'demo' ? '' : ' with a login code'];
    case 'auth.login': return [user, ' signed in', d.method === 'google' ? ' with Google' : d.method === 'demo' ? ' (demo account)' : ''];
    case 'auth.logout': return [user, d.everywhere ? ' signed out of every device' : ' signed out'];
    case 'auth.otp_sent': return [`Login code sent by ${d.channel === 'email' ? 'email' : 'SMS'} to ${d.contact || 'someone'}`, d.purpose === 'register' ? ' to register' : ''];
    case 'admin.login': return [user, ' signed in to the admin panel', d.new_network ? ' from a new network' : ''];
    case 'admin.login_failed': return [`Failed admin sign-in for ${d.email || 'unknown'}`];
    case 'consultation.requested': return [cust, ` requested a ${kind} `, session, ' with ', exp, ` at ${rupees(d.rate_paise || 0)}/min`, d.free_minutes ? ` (${d.free_minutes} free min)` : ''];
    case 'consultation.accepted': return [exp, ` accepted ${kind} `, session, ' from ', cust, d.waited_seconds != null ? ` after ${d.waited_seconds}s` : '', d.connecting ? ' · connecting the call' : ''];
    case 'consultation.started': return ['Call ', session, ' connected: ', cust, ' with ', exp];
    case 'consultation.ended': return [`${kind[0].toUpperCase()}${kind.slice(1)} `, session, ' ended', d.reason ? ` (${d.reason})` : '', ` · ${mins(d.minutes || 0)} billed · ${rupees(d.amount_paise || 0)}`, d.no_reply ? ' · not charged, expert never replied' : ''];
    case 'consultation.missed': return [exp, ` did not answer ${kind} `, session, ' from ', cust];
    case 'consultation.rejected': return [exp, ` declined ${kind} `, session, ' from ', cust];
    case 'consultation.cancelled': return [`${kind[0].toUpperCase()}${kind.slice(1)} `, session, ' cancelled', d.reason ? ` (${d.reason})` : '', ' · ', cust, ' with ', exp];
    case 'consultation.review': return [cust, ` rated `, exp, ` ${d.rating}/5 for `, session];
    case 'consultation.refund': return [who, ` refunded ${rupees(d.amount_paise || 0)} for `, session, d.note ? ` · ${d.note}` : ''];
    case 'consultation.force_end': return [who, ' force-ended ', session];
    case 'wallet.recharge_started': return [user, ` started a recharge of ${rupees(d.amount_paise || 0)}`];
    case 'wallet.recharged': return [user, ` recharged ${rupees(d.amount_paise || 0)}`, d.payable_paise ? ` (paid ${rupees(d.payable_paise)} incl. GST)` : ''];
    case 'wallet.adjust': return [who, ' adjusted ', user, `'s wallet by ${d.amount_paise > 0 ? '+' : '−'}${rupees(Math.abs(d.amount_paise || 0))}`, d.reason ? ` · ${d.reason}` : ''];
    case 'payout.requested': return [exp, ` requested a payout of ${rupees(d.amount_paise || 0)}`];
    case 'payout.paid': return [who, ` marked payout #${d.payout_id} paid · ${rupees(d.amount_paise || 0)}`];
    case 'payout.rejected': return [who, ` rejected payout #${d.payout_id} · ${rupees(d.amount_paise || 0)}`];
    case 'astrologer.online': return [exp, d.online ? ' went online' : ' went offline', d.reason ? ` (${d.reason})` : ''];
    case 'astrologer.profile': return [exp, d.resubmitted ? ' resubmitted their profile for approval' : ' updated their expert profile'];
    case 'astrologer.status': return [who, ' set ', exp, ` to ${d.status}`, d.note ? ` · ${d.note}` : ''];
    case 'astrologer.edit': return [who, ' edited ', exp, `: ${(d.fields || []).join(', ').replace(/_/g, ' ')}`];
    case 'kyc.uploaded': return [exp, d.replaced ? ' replaced their ID document' : ' uploaded their ID document'];
    case 'kyc.viewed': return [who, ' viewed the ID document of ', exp];
    case 'ticket.created': return [user, d.refund_requested ? ' asked for a refund' : ' opened a support ticket', d.subject ? `: ${d.subject}` : ''];
    case 'ticket.reply': return [who, ` answered ticket #${d.ticket_id}`, d.resolved ? ' and resolved it' : ''];
    case 'user.block': return [who, d.blocked ? ' blocked ' : ' unblocked ', user];
    case 'account.deleted': return [user, ' deleted their account'];
    case 'profile.updated': return [user, ` updated their profile: ${(d.fields || []).join(', ').replace(/_/g, ' ')}`];
    case 'settings.update': return [who, ` changed settings: ${Object.keys(d).map((k) => k.replace(/_/g, ' ')).join(', ')}`];
    case 'horoscope.update': return [who, ` wrote the horoscope for ${d.day}`, d.signs?.length ? ` (${d.signs.join(', ')})` : ''];
    case 'admin.password_changed': return [who, ' changed the admin password'];
    case 'admin.2fa_enabled': return [who, ' turned on two-step sign-in'];
    case 'admin.2fa_disabled': return [who, ' turned off two-step sign-in'];
    case 'analytics.export': return [who, ` exported analytics (${d.days} days)`];
    case 'payments.export': return [who, ` exported payments (${d.days} days)`];
    case 'activity.export': return [who, ` exported this log (${d.rows} rows)`];
    case 'app.crash': return [`App crashed on ${d.platform || 'a device'}`, d.message ? `: ${String(d.message).slice(0, 80)}` : ''];
    case 'payment.failed': return [`Payment of ${rupees(d.amount_paise || 0)} failed for `, user, d.reason ? `: ${d.reason}` : ''];
    case 'payment.reconciled': return [user, `'s recharge of ${rupees(d.amount_paise || 0)} was credited by the automatic check`];
    case 'payment.limit_blocked': return [user, `'s recharge of ${rupees(d.amount_paise || 0)} was refused`, d.rule === 'attempts' ? ' (too many attempts)' : d.rule === 'daily_cap' ? ' (daily limit)' : ' (outside the allowed amount)'];
    case 'payment.webhook_rejected': return [`Payment webhook rejected from ${d.ip || 'unknown'}: ${d.reason || ''}`];
    case 'payment.mismatch': return [`Payment ${d.payment_id || ''} did not match its order: ${d.reason || ''}`];
    case 'payments.check': return [who, ` ran the payment safety check: ${d.credited || 0} credited, ${d.problems || 0} problem${d.problems === 1 ? '' : 's'}`];
    case 'admin.reauth': return [who, ' confirmed their password for a sensitive action'];
    case 'admin.reauth_failed': return [who, ' failed to confirm their password for a sensitive action'];
    case 'security.alarm': return [`Security alarm opened: ${d.title || d.kind} (${d.count} in ${d.window_minutes} min)`];
    case 'security.alarm_resolved': return [`Security alarm resolved: ${d.title || d.kind}`, e.actor.role !== 'system' ? ' by ' : '', e.actor.role !== 'system' ? who : ''];
    case 'security.check': return [who, ` ran the security checks: ${d.sealed || 0} log entries sealed, chain ${d.chain_ok ? 'intact' : 'BROKEN'}`];
    case 'kyc.number_viewed': return [who, ' viewed the ID number of ', exp];
    case 'wallet.bonus': return [user, ` got a ${d.percent ?? 0}% recharge bonus of ${rupees(d.amount_paise || 0)}`];
    case 'wallet.referral': return [user, ` got an invite reward of ${rupees(d.amount_paise || 0)}`];
    case 'referral.applied': return [user, " entered a friend's invite code"];
    case 'bank.changed': return [exp, ` changed payout bank details to an account ending ${d.ending || '????'}`];
    case 'bank.added': return [exp, ` added payout bank details (account ending ${d.ending || '????'})`];
    case 'bank.viewed': return [who, ' viewed the bank account of ', exp];
    case 'payout.blocked': return [exp, `'s payout of ${rupees(d.amount_paise || 0)} was refused`, d.reason ? `: ${d.reason}` : ''];
    default: return [who, ' · ', e.action.replace(/[._]/g, ' ')];
  }
}


const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** A single event: icon, the sentence with tappable names, time. Tapping the row opens the session or person it is about. */
export function ActivityLine({ e, first, compact }: { e: Entry; first?: boolean; compact?: boolean }) {
  const [icon, color] = e.action === 'astrologer.online' && !e.detail?.online ? ['radio-button-off', C.faint] as [IconName, string]
    : LOOK[e.action] || ['ellipse', C.muted];
  const pieces = sentence(e);
  const target = (pieces.find((p) => typeof p !== 'string' && p.to && p.to.startsWith('/consult/')) as any)?.to
    || (pieces.find((p) => typeof p !== 'string' && p.to) as any)?.to;
  return (
    <Pressable onPress={target ? () => router.push(target) : undefined}
      style={({ pressed }) => [styles.line, compact && { paddingVertical: 8 }, !first && styles.border, pressed && target && { opacity: 0.6 }]}>
      <View style={[styles.icon, compact && { width: 30, height: 30 }, { backgroundColor: color + '1A' }]}><Ionicons name={icon} size={compact ? 15 : 17} color={color} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.title} numberOfLines={compact ? 2 : undefined}>
          {pieces.map((p, k) => typeof p === 'string'
            ? <Fragment key={k}>{p}</Fragment>
            : <Text key={k} style={[styles.name, p.to && styles.link]} onPress={p.to ? () => router.push(p.to as any) : undefined}>{p.t}</Text>)}
        </Text>
        <Label>{compact ? new Date(e.created_at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : timeOf(e.created_at)}{!compact && e.detail?.ip ? ` · ${e.detail.ip}` : ''}{e.actor.role === 'system' ? ' · automatic' : ''}</Label>
      </View>
      {target ? <Ionicons name="chevron-forward" size={16} color={C.faint} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, color: C.ink, lineHeight: 20 },
  name: { fontWeight: '600', color: C.ink },
  link: { color: C.royal },
});
