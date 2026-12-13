import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/text';

import { Button, Ionicons, notify, Row } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { api } from '@/lib/api';

type Kind = 'sos' | 'complaint';
const OPTIONS: Record<Kind, [string, string][]> = {
  sos: [['threat', 'Threat to my life or safety'], ['abuse', 'Abusive language'], ['harassment', 'Harassment'],
    ['self_harm', 'Customer may harm themselves'], ['other', 'Something else']],
  complaint: [['abuse', 'Abusive language'], ['harassment', 'Harassment'], ['inappropriate', 'Inappropriate behaviour'],
    ['fraud', 'Fraud or scam'], ['asked_off_platform', 'Asked me to pay or talk outside the app'], ['other', 'Something else']],
};

/** SOS (astrologer) or complaint (customer) about this session: pick what happened, add a note, send. */
export function SafetySheet({ kind, consultationId, onClose }: { kind: Kind | null; consultationId: number; onClose: () => void }) {
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (!kind) return null;
  const sos = kind === 'sos';
  const close = () => { setCategory(''); setNote(''); onClose(); };

  const send = async () => {
    setBusy(true);
    try {
      const r = await api<{ created_at: string }>(`/consultations/${consultationId}/${kind}`, { body: { category, note } });
      const at = new Date(r.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      close();
      notify(sos ? 'SOS sent' : 'Complaint sent',
        sos ? `Our team has been alerted and is reviewing this session. Recorded at ${at}. If anyone is in immediate danger, call 112.`
          : `Thank you. Our team will review this session and contact you. Recorded at ${at}.`);
    } catch (e: any) {
      notify(e.message);
    } finally { setBusy(false); }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
        <View style={styles.sheet}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Row gap={8}>
              <View style={[styles.icon, sos && { backgroundColor: C.red }]}><Ionicons name={sos ? 'alert' : 'flag'} size={16} color={C.white} /></View>
              <Text style={styles.title}>{sos ? 'SOS: alert the AstroPower24 team' : 'Report this astrologer'}</Text>
            </Row>
            <Pressable onPress={close} hitSlop={8} accessibilityLabel="Close"><Ionicons name="close" size={22} color={C.ink} /></Pressable>
          </Row>
          <Text style={styles.sub}>
            {sos ? 'This creates a time-stamped record and alerts our team at once. The session is kept for review. It does not call emergency services.'
              : 'Tell us what happened. Our team reviews every report and keeps the session record.'}
          </Text>
          <View style={{ gap: 8 }}>
            {OPTIONS[kind].map(([key, label]) => (
              <Pressable key={key} onPress={() => setCategory(key)} accessibilityRole="radio" accessibilityState={{ checked: category === key }}
                style={[styles.option, category === key && (sos ? styles.optionSos : styles.optionOn)]}>
                <Ionicons name={category === key ? 'radio-button-on' : 'radio-button-off'} size={18} color={category === key ? (sos ? C.red : C.maroon) : C.faint} />
                <Text style={styles.optionText}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput value={note} onChangeText={setNote} placeholder="Add details (optional)" placeholderTextColor={C.faint}
            multiline maxLength={2000} style={styles.note} />
          <Button title={sos ? 'Send SOS now' : 'Send report'} icon={sos ? 'alert-circle' : 'send'} kind={sos ? 'dark' : undefined}
            style={sos ? { backgroundColor: C.red, borderColor: C.red } : undefined} onPress={send} loading={busy} disabled={!category} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** The header button that opens the sheet: a red SOS pill for astrologers, a flag for customers. */
export function SafetyButton({ kind, onPress }: { kind: Kind; onPress: () => void }) {
  const sos = kind === 'sos';
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={sos ? 'SOS' : 'Report this astrologer'}
      style={({ pressed }) => [sos ? styles.sosPill : styles.flagBtn, pressed && { opacity: 0.7 }]}>
      <Ionicons name={sos ? 'alert-circle' : 'flag-outline'} size={sos ? 15 : 18} color={sos ? C.white : C.muted} />
      {sos && <Text style={styles.sosText}>SOS</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.white, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: 18, gap: 12, width: '100%', maxWidth: 560, alignSelf: 'center' },
  icon: { width: 28, height: 28, borderRadius: 14, backgroundColor: C.maroon, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: '700', color: C.ink, flexShrink: 1 },
  sub: { fontSize: 13, color: C.muted, lineHeight: 19 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: C.edge, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 12 },
  optionOn: { borderColor: C.maroon, backgroundColor: 'rgba(146,10,17,0.05)' },
  optionSos: { borderColor: C.red, backgroundColor: 'rgba(217,58,43,0.07)' },
  optionText: { fontSize: 14, color: C.ink, flex: 1 },
  note: { minHeight: 70, borderWidth: 1, borderColor: C.line, borderRadius: radius.sm, padding: 12, fontSize: 14, color: C.ink, textAlignVertical: 'top' },
  sosPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.red, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6, marginRight: 8 },
  sosText: { color: C.white, fontSize: 13, fontWeight: '800', letterSpacing: 0.5 },
  flagBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
});
