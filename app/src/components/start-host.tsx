import { useEffect, useState } from 'react';

import { useAuth } from '@/lib/auth';
import { closeStart, resumeStart, StartRequest, subscribeStart } from '@/lib/start';

import { StartSheet } from './start-sheet';

/** Mounted once in the root layout: renders the start-consultation sheet requested via startConsult(). */
export function StartHost() {
  const { user } = useAuth();
  const [req, setReq] = useState<StartRequest | null>(null);
  useEffect(() => subscribeStart(setReq), []);
  // Birth details were missing when the person tapped Chat now; once saved, carry on where they left off.
  const birth = user?.birth_date;
  useEffect(() => { if (birth) resumeStart(); }, [birth]);
  if (!req || !user) return null;
  return <StartSheet key={`${req.a.id}-${req.kind}`} a={req.a} kind={req.kind} topic={req.topic} onClose={closeStart} />;
}
