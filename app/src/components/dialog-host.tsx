import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/text';

import { Button } from '@/components/ui';
import { C, radius } from '@/constants/theme';
import { DialogSpec, nextDialog, subscribeDialogs } from '@/lib/dialog';
import { useT } from '@/lib/i18n';

/** Renders confirm() and notify() dialogs on web. Mount once, at the root. */
export function DialogHost() {
  const { t } = useT();
  const [dialog, setDialog] = useState<DialogSpec | null>(null);
  useEffect(() => subscribeDialogs(setDialog), []);
  if (!dialog) return null;

  const close = () => nextDialog();
  const yes = () => { const fn = dialog.onYes; nextDialog(); fn?.(); };
  const isConfirm = !!dialog.onYes;
  return (
    <Modal transparent animationType="fade" visible onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close} accessibilityLabel={t('Close')} />
      <View pointerEvents="box-none" style={styles.center}>
        <View style={styles.box} accessibilityRole="alert">
          <Text style={styles.title}>{dialog.title}</Text>
          {!!dialog.message && <Text style={styles.message}>{dialog.message}</Text>}
          <View style={styles.actions}>
            {isConfirm && <Button small kind="ghost" title={t('Cancel')} onPress={close} />}
            <Button small kind={dialog.destructive ? 'danger' : 'gold'} title={dialog.yesLabel || t('OK')} onPress={isConfirm ? yes : close} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(20,12,30,0.45)' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  box: { width: '100%', maxWidth: 400, padding: 22, gap: 10, borderRadius: radius.lg, backgroundColor: C.white, borderWidth: 1, borderColor: C.edge },
  title: { fontSize: 20, fontWeight: '700', color: C.ink },
  message: { fontSize: 15, lineHeight: 22, color: C.muted },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 8 },
});
