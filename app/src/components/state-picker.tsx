import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/text';

import { Ionicons, Row } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { INDIAN_STATES, OUTSIDE_INDIA } from '@/lib/states';

/** Full-screen list to choose the billing state (or "Outside India"); used once, before the first recharge. */
export function StatePicker({ visible, value, onPick, onClose }: { visible: boolean; value?: string | null; onPick: (s: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const rows = useMemo(() => [OUTSIDE_INDIA, ...INDIAN_STATES].filter((s) => s.toLowerCase().includes(q.trim().toLowerCase())), [q]);
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={styles.title}>Your state</Text>
            <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close"><Ionicons name="close" size={22} color={C.ink} /></Pressable>
          </Row>
          <Text style={styles.sub}>Needed for the correct GST on your invoice. You choose it once.</Text>
          <TextInput value={q} onChangeText={setQ} placeholder="Search" placeholderTextColor={C.faint} style={styles.search} autoCorrect={false} />
          <FlatList data={rows} keyExtractor={(s) => s} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}
            renderItem={({ item }) => (
              <Pressable onPress={() => { onPick(item); setQ(''); }} style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.fill }]}>
                <Text style={[styles.rowText, item === OUTSIDE_INDIA && { color: C.muted }]}>{item}</Text>
                {item === value && <Ionicons name="checkmark" size={18} color={C.maroon} />}
              </Pressable>
            )} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: { maxHeight: '82%', backgroundColor: C.white, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: 18, gap: 10, width: '100%', maxWidth: 560, alignSelf: 'center' },
  title: { fontSize: 18, fontWeight: '700', color: C.ink },
  sub: { fontSize: 13, color: C.muted },
  search: { borderWidth: 1, borderColor: C.line, borderRadius: radius.sm, paddingHorizontal: 14, paddingVertical: 11, fontSize: 15, color: C.ink },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 13, paddingHorizontal: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  rowText: { fontSize: 15, color: C.ink },
});
