import { useEffect, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { Text } from './text';
import { Button, Card, H2, notify, Row } from './ui';
import { api } from '@/lib/api';
import { pushState, registerForPush, disablePush, type PushState } from '@/lib/push';
import { C } from '@/constants/theme';

export function NotificationSettings() {
  const [state, setState] = useState<PushState>({ enabled: false, message: 'Checking notification settings…' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { pushState().then(setState).catch(() => setState({ enabled: false, message: 'Could not check notifications.' })); }, []);
  useEffect(() => {
    const listener = AppState.addEventListener('change', next => {
      if (next === 'active') registerForPush().then(setState).catch(() => {});
    });
    return () => listener.remove();
  }, []);
  const toggle = async () => {
    setBusy(true);
    try {
      if (state.enabled) { await disablePush(); setState(await pushState()); }
      else setState(await registerForPush(true));
    } catch (e: any) { notify('Notification settings', e.message); }
    finally { setBusy(false); }
  };
  const test = async () => {
    setBusy(true);
    try { await api('/me/notifications/test', { method: 'POST' }); notify('Test notification sent', 'Look for an AstroPower24 notification on your registered devices.'); }
    catch (e: any) { notify('Could not send test', e.message); }
    finally { setBusy(false); }
  };
  return <Card>
    <H2>Notifications</H2>
    <Text style={{ color: C.muted, fontSize: 13, lineHeight: 18 }}>{state.message}</Text>
    <Row>
      <Button small kind="outline" title={state.blocked && Platform.OS !== 'web' ? 'Open phone settings' : state.enabled ? 'Turn off on this device' : 'Enable notifications'}
        onPress={state.blocked && Platform.OS !== 'web' ? () => { void Linking.openSettings(); } : toggle} disabled={busy} />
      {state.enabled && <Button small title="Send test" onPress={test} disabled={busy} />}
    </Row>
  </Card>;
}
