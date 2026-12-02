/** HTTP/SSE transport; host plugins can supply the same contract without HTTP. */
export function createHttpAdapter({ baseUrl = '', fetch: fetchImpl = globalThis.fetch, EventSource: Source = globalThis.EventSource, sessionStorage: storage, crypto: cryptoImpl = globalThis.crypto } = {}) {
  if (storage === undefined) { try { storage = globalThis.sessionStorage; } catch {} }
  let sessionId;
  function getSessionId() {
    if (sessionId) return sessionId;
    try { sessionId = storage?.getItem('zzz-session-id'); } catch {}
    if (!sessionId) {
      sessionId = cryptoImpl?.randomUUID?.() ?? Array.from(cryptoImpl.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2,'0')).join('');
      try { storage?.setItem('zzz-session-id', sessionId); } catch {}
    }
    return sessionId;
  }
  async function json(path, options) {
    const response = await fetchImpl(baseUrl + path, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.message ?? `HTTP ${response.status}`);
    return data;
  }
  return {
    start({ signal } = {}) { return json('/api/start', { method: 'POST', signal, headers: { 'x-zzz-session': getSessionId() } }); },
    subscribe(runId, onEvent, onConnection) {
      const stream = new Source(baseUrl + '/api/events?runId=' + encodeURIComponent(runId));
      const handlers = [];
      for (const type of ['stage','log','qr','account','done','error','cancelled']) {
        const handle = event => {
          if (!event.data) { if (type === 'error') onConnection?.('reconnecting'); return; }
          let data;
          try { data = JSON.parse(event.data); }
          catch { onConnection?.('invalid-event'); return; }
          onEvent({ type, data });
        };
        stream.addEventListener(type, handle); handlers.push([type, handle]);
      }
      const opened = () => onConnection?.('connected');
      stream.addEventListener('open', opened);
      return () => { for (const [type, handler] of handlers) stream.removeEventListener(type, handler); stream.removeEventListener('open', opened); stream.close(); };
    },
    async getReport(runId, { signal } = {}) {
      const data = await json('/api/report?runId=' + encodeURIComponent(runId), { signal });
      return data.report;
    },
  };
}
