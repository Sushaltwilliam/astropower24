import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { Text } from '@/components/text';
import { Button, Card, Checkbox, confirm, Field, H2, Label, notify, P, Row } from '@/components/ui';
import { C } from '@/constants/theme';
import { api } from '@/lib/api';
import { Testimonial } from '@/lib/types';

/**
 * Admin-only: testimonials an astrologer brings from clients outside AstroPower24. They show on the profile under
 * their own heading with the source, never as reviews and never in the rating. Only add ones the client agreed to share.
 */
export function AdminTestimonialsCard({ astrologerId }: { astrologerId: number }) {
  const [rows, setRows] = useState<Testimonial[]>([]);
  const [adding, setAdding] = useState(false);
  const [author, setAuthor] = useState('');
  const [place, setPlace] = useState('');
  const [text, setText] = useState('');
  const [source, setSource] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Testimonial[]>(`/admin/astrologers/${astrologerId}/testimonials`).then(setRows).catch(() => {});
  }, [astrologerId]);
  useEffect(() => { load(); }, [load]);

  const reset = () => { setAdding(false); setAuthor(''); setPlace(''); setText(''); setSource(''); setConsent(false); };
  const save = async () => {
    setBusy(true);
    try {
      await api(`/admin/astrologers/${astrologerId}/testimonials`, { body: { author, place, text, source, consent } });
      reset();
      load();
    } catch (e: any) { notify('Not added', e.message); } finally { setBusy(false); }
  };
  const remove = (x: Testimonial) => confirm('Remove this testimonial?', `From ${x.author}. It disappears from the profile.`, async () => {
    await api(`/admin/testimonials/${x.id}`, { method: 'DELETE' }).catch((e) => notify(e.message));
    load();
  }, 'Remove');

  const ready = author.trim() && text.trim().length >= 10 && source.trim().length >= 2 && consent;
  return (
    <Card>
      <H2>Testimonials from previous clients</H2>
      <Label>Shown on the profile under their own heading, with the source. Not reviews, not part of the rating.</Label>
      {rows.map((x) => (
        <View key={x.id} style={{ gap: 4, paddingTop: 10, borderTopWidth: 1, borderTopColor: C.line }}>
          <P>{x.text}</P>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ color: C.muted, fontSize: 13, flex: 1 }}>{x.author}{x.place ? `, ${x.place}` : ''} · via {x.source}</Text>
            <Text style={{ color: C.red, fontWeight: '600', fontSize: 13 }} onPress={() => remove(x)}>Remove</Text>
          </Row>
        </View>
      ))}
      {!rows.length && !adding ? <P muted>None yet.</P> : null}
      {adding ? (
        <View style={{ gap: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: C.line }}>
          <Row style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, minWidth: 150 }}><Field label="Client's first name or initials" value={author} onChangeText={setAuthor} maxLength={60} /></View>
            <View style={{ flex: 1, minWidth: 150 }}><Field label="City (optional)" value={place} onChangeText={setPlace} maxLength={80} /></View>
          </Row>
          <Field label="What the client wrote" value={text} onChangeText={setText} multiline maxLength={1000}
            hint="Paste their words as written. Phone numbers and handles are hidden automatically." />
          <Field label="Where it came from" value={source} onChangeText={setSource} maxLength={80} placeholder="e.g. WhatsApp message, Google review, email" />
          <Checkbox checked={consent} onChange={setConsent}>
            <Text style={{ color: C.ink, fontSize: 14, flex: 1 }}>The astrologer confirms this is a real client message and the client agreed to it being shared.</Text>
          </Checkbox>
          <Row gap={8}>
            <View style={{ flex: 1 }}><Button kind="ghost" title="Cancel" onPress={reset} /></View>
            <View style={{ flex: 1 }}><Button title="Add" icon="checkmark" onPress={save} loading={busy} disabled={!ready} /></View>
          </Row>
        </View>
      ) : (
        <Button small kind="outline" icon="add" title="Add a testimonial" onPress={() => setAdding(true)} />
      )}
    </Card>
  );
}
