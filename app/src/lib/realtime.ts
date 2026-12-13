import { useEffect, useLayoutEffect, useRef } from 'react';

import { getToken, WS_URL } from './api';

/**
 * Keep a WebSocket open to `path`, reconnecting with backoff.
 * `onEvent` always sees the latest closure; returns a sender.
 */
export function useSocket(path: string | null, onEvent: (data: any) => void) {
  const handler = useRef(onEvent);
  useLayoutEffect(() => {
    handler.current = onEvent;
  });
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!path) return;
    let closed = false;
    let retry = 0;
    let ping: ReturnType<typeof setInterval>;
    let timer: ReturnType<typeof setTimeout>;

    const connect = () => {
      const ws = new WebSocket(`${WS_URL}${path}?token=${encodeURIComponent(getToken() || '')}`);
      wsRef.current = ws;
      ws.onopen = () => {
        retry = 0;
        handler.current({ type: 'open' });
        ping = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ type: 'ping' })), 25000);
      };
      ws.onmessage = (e) => {
        try {
          handler.current(JSON.parse(e.data));
        } catch {}
      };
      ws.onclose = () => {
        clearInterval(ping);
        if (!closed) timer = setTimeout(connect, Math.min(10000, 1000 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      closed = true;
      clearInterval(ping);
      clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [path]);

  return (data: any) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(data));
      return true;
    }
    return false;
  };
}
