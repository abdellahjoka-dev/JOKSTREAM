import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import mpegts from 'mpegts.js';
import Hls from 'hls.js';
import './LiveDiagnostic.css';

const PAGE_SIZE = 100;

export default function LiveDiagnostic() {
  const videoRef = useRef(null);
  const engineRef = useRef(null);
  const hlsRef = useRef(null);
  const startedAtRef = useRef(0);
  const [channels, setChannels] = useState([]);
  const [allEntries, setAllEntries] = useState([]);
  const [sourceUrl, setSourceUrl] = useState('');
  const [m3uUrl, setM3uUrl] = useState('');
  const [categories, setCategories] = useState([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);
  const [mode, setMode] = useState('ts');
  const [retryKey, setRetryKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [status, setStatus] = useState('Choose a channel to begin.');
  const [events, setEvents] = useState([]);
  const [metrics, setMetrics] = useState({ videoCodec: '—', audioCodec: '—', speed: '—', buffered: '—', readyState: '—', networkState: '—', elapsed: '—' });

  const log = useCallback((message, detail = '') => {
    const time = new Date().toLocaleTimeString();
    setEvents(prev => [{ time, message, detail: String(detail || '').slice(0, 700) }, ...prev].slice(0, 80));
  }, []);

  const parseM3U = useCallback((text) => {
    const lines = text.replace(/^\\uFEFF/, '').split(/\\r?\\n/);
    const entries = [];
    let pending = null;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF')) {
        const attrs = {};
        for (const match of line.matchAll(/([\\w-]+)=("([^"]*)"|'([^']*)'|([^\\s,]*))/g)) {
          attrs[match[1].toLowerCase()] = match[3] ?? match[4] ?? match[5] ?? '';
        }
        const comma = line.indexOf(',');
        const name = comma >= 0 ? line.slice(comma + 1).trim() : (attrs['tvg-name'] || 'Channel');
        pending = { name: attrs['tvg-name'] || name || 'Channel', stream_icon: attrs['tvg-logo'] || '', tvg_id: attrs['tvg-id'] || '', category_name: attrs['group-title'] || 'Other', url: '' };
      } else if (pending && !line.startsWith('#')) {
        if (/^https?:\\/\\//i.test(line)) {
          pending.url = line;
          pending.stream_id = pending.tvg_id || 'm3u-' + entries.length;
          entries.push(pending);
        }
        pending = null;
      }
    }
    return entries;
  }, []);

  const loadPage = useCallback(async (nextPage = 1, nextCategory = category, nextQuery = query, forceReload = false) => {
    setLoading(true);
    setCatalogError('');
    try {
      let entries = allEntries;
      if (forceReload || !entries.length || sourceUrl !== m3uUrl) {
        if (!m3uUrl.trim()) throw new Error('Paste your subscription M3U URL first.');
        const started = performance.now();
        const response = await fetch(m3uUrl.trim(), { method: 'GET', mode: 'cors', headers: { Accept: 'application/vnd.apple.mpegurl, audio/x-mpegurl, text/plain, */*' }, cache: 'no-store' });
        const elapsed = Math.round(performance.now() - started);
        if (!response.ok) throw new Error('M3U request failed: HTTP ' + response.status);
        const playlist = await response.text();
        entries = parseM3U(playlist);
        log('Direct M3U request', 'HTTP ' + response.status + ' · ' + elapsed + ' ms · ' + playlist.length.toLocaleString() + ' characters · ' + entries.length.toLocaleString() + ' channels');
        if (!entries.length) throw new Error('The M3U response contains no readable #EXTINF channel entries.');
        setAllEntries(entries);
        setSourceUrl(m3uUrl);
      }
      const normalizedQuery = nextQuery.trim().toLowerCase();
      const filtered = entries.filter(item =>
        (!nextCategory || item.category_name === nextCategory) &&
        (!normalizedQuery || item.name.toLowerCase().includes(normalizedQuery))
      );
      const nextTotal = filtered.length;
      const start = (nextPage - 1) * PAGE_SIZE;
      setChannels(filtered.slice(start, start + PAGE_SIZE));
      setCategories([...new Set(entries.map(item => item.category_name).filter(Boolean))].sort().map((name, index) => ({ category_id: name, category_name: name })));
      setPage(nextPage);
      setTotal(nextTotal);
      if (!filtered.length) setCatalogError('No channels returned for this filter.');
    } catch (error) {
      setCatalogError(error?.message || 'Direct M3U request failed');
      log('Direct M3U error', error?.message || error);
    } finally {
      setLoading(false);
    }
  }, [category, query, log, allEntries, sourceUrl, m3uUrl, parseM3U]);

  useEffect(() => {
    document.title = 'JOKSTREAM · Live Player Lab';
    // The user supplies the subscription URL directly in this isolated test page.
  }, []);

  const stopPlayer = useCallback(() => {
    if (engineRef.current) {
      try { engineRef.current.pause(); } catch {}
      try { engineRef.current.unload(); } catch {}
      try { engineRef.current.detachMediaElement(); } catch {}
      try { engineRef.current.destroy(); } catch {}
      engineRef.current = null;
    }
    if (hlsRef.current) {
      try { hlsRef.current.destroy(); } catch {}
      hlsRef.current = null;
    }
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !selected?.url) return undefined;
    let disposed = false;
    startedAtRef.current = performance.now();
    setEvents([]);
    setMetrics({ videoCodec: '—', audioCodec: '—', speed: '—', buffered: '—', readyState: '0', networkState: '0', elapsed: '0s' });
    setStatus('Starting direct provider ' + (mode === 'ts' ? 'MPEG-TS' : 'HLS') + ' playback…');
    const url = selected.url;
    const report = (message, detail = '') => {
      if (disposed) return;
      setStatus(message);
      log(message, detail);
    };
    const updateVideoMetrics = () => {
      if (disposed) return;
      const ranges = [];
      for (let i = 0; i < video.buffered.length; i++) ranges.push(video.buffered.end(i).toFixed(1) + 's');
      setMetrics(prev => ({
        ...prev,
        buffered: ranges.length ? ranges.join(', ') : '0s',
        readyState: String(video.readyState),
        networkState: String(video.networkState),
        elapsed: Math.max(0, Math.round((performance.now() - startedAtRef.current) / 1000)) + 's'
      }));
    };
    const listeners = {
      loadstart: () => report('Browser started loading stream'),
      loadedmetadata: () => report('Metadata received', 'duration=' + video.duration + ' · dimensions=' + video.videoWidth + '×' + video.videoHeight),
      canplay: () => report('Player can start playback'),
      playing: () => report('PLAYING — video frames are being presented'),
      waiting: () => report('BUFFERING — waiting for media data'),
      stalled: () => report('NETWORK STALLED — browser is waiting for data'),
      suspend: () => log('Browser suspended loading'),
      emptied: () => log('Media element emptied'),
      error: () => {
        const e = video.error;
        report('BROWSER MEDIA ERROR', e ? 'code=' + e.code + ' · message=' + e.message : 'No MediaError details');
      }
    };
    Object.entries(listeners).forEach(([name, fn]) => video.addEventListener(name, fn));
    const metricTimer = window.setInterval(updateVideoMetrics, 1000);
    stopPlayer();
    video.pause();
    video.removeAttribute('src');
    video.muted = false;
    video.volume = 1;
    video.playsInline = true;
    video.autoplay = false;
    video.load();

    if (mode === 'ts') {
      if (!mpegts.isSupported()) {
        report('MPEG-TS NOT SUPPORTED', 'This browser does not expose the Media Source Extensions required by mpegts.js.');
      } else {
        const player = mpegts.createPlayer(
          { type: 'mpegts', isLive: true, url },
          { enableWorker: true, enableStashBuffer: true, stashInitialSize: 128, liveBufferLatencyChasing: true, liveBufferLatencyMaxLatency: 12, liveBufferLatencyMinRemain: 2 }
        );
        engineRef.current = player;
        player.on(mpegts.Events.ERROR, (type, detail, info) => report('MPEG-TS ENGINE ERROR', [type, detail, info?.code, info?.msg].filter(Boolean).join(' / ')));
        player.on(mpegts.Events.MEDIA_INFO, info => {
          setMetrics(prev => ({ ...prev, videoCodec: info?.videoCodec || 'unknown', audioCodec: info?.audioCodec || 'unknown' }));
          report('Media information received', 'video=' + (info?.videoCodec || 'unknown') + ' · audio=' + (info?.audioCodec || 'unknown'));
        });
        player.on(mpegts.Events.STATISTICS_INFO, info => {
          setMetrics(prev => ({ ...prev, speed: Number.isFinite(info?.speed) ? info.speed.toFixed(1) + ' KB/s' : prev.speed }));
        });
        player.on(mpegts.Events.LOADING_COMPLETE, () => report('STREAM ENDED / CONNECTION CLOSED'));
        try {
          player.attachMediaElement(video);
          player.load();
          report('Direct provider MPEG-TS request started — tap Play for sound');
        } catch (error) {
          report('MPEG-TS INITIALIZATION ERROR', error?.message);
        }
      }
    } else if (Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, lowLatencyMode: true, backBufferLength: 30 });
      hlsRef.current = hls;
      hls.on(Hls.Events.MEDIA_ATTACHED, () => report('HLS media element attached'));
      hls.on(Hls.Events.MANIFEST_LOADING, (_, data) => report('HLS manifest request started', data?.url || url));
      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => report('HLS MANIFEST PARSED', 'levels=' + (data?.levels?.length || 0)));
      hls.on(Hls.Events.LEVEL_LOADED, (_, data) => report('HLS playlist loaded', 'details=' + (data?.details?.fragments?.length || 0) + ' segments'));
      hls.on(Hls.Events.ERROR, (_, data) => report('HLS ENGINE ERROR', 'type=' + data.type + ' · details=' + data.details + ' · fatal=' + data.fatal + ' · response=' + (data.response?.code || 'n/a') + ' · ' + (data.reason || '')));
      hls.loadSource(url);
      hls.attachMedia(video);
      report('Direct provider HLS request started');
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url;
      video.play().catch(error => report('Autoplay blocked — tap Play', error?.message));
      report('Using native provider HLS playback');
    } else {
      report('HLS NOT SUPPORTED', 'Neither hls.js nor native HLS is available in this browser.');
    }

    return () => {
      disposed = true;
      window.clearInterval(metricTimer);
      Object.entries(listeners).forEach(([name, fn]) => video.removeEventListener(name, fn));
      stopPlayer();
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [selected?.stream_id, mode, retryKey, stopPlayer, log]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const shown = useMemo(() => channels, [channels]);
  const chooseChannel = channel => {
    setSelected(channel);
    setStatus('Selected ' + (channel.name || channel.title || 'channel'));
    log('Channel selected', 'M3U entry=' + channel.stream_id + ' · category=' + (channel.category_name || '—'));
  };
  const copyDiagnostics = () => {
    const report = {
      channel: selected ? { name: selected.name, stream_id: selected.stream_id, category: selected.category_name || selected.category_id } : null,
      mode, status, metrics, events,
      browser: navigator.userAgent,
      timestamp: new Date().toISOString()
    };
    navigator.clipboard?.writeText(JSON.stringify(report, null, 2)).then(() => setStatus('Diagnostics copied')).catch(() => setStatus('Could not copy diagnostics'));
  };

  return (
    <main className="lab-shell">
      <header className="lab-header">
        <div><div className="lab-brand">JOKSTREAM <span>LIVE LAB</span></div><p>Isolated live-stream player test · M3U catalogue IDs</p></div>
        <a href="/" className="lab-back">Back to site</a>
      </header>
      <section className="lab-player-card">
        <div className="lab-player-top">
          <div><span className="lab-eyebrow">LIVE DIAGNOSTIC PLAYER</span><h1>{selected?.name || 'Select a channel'}</h1><p>{selected ? 'M3U ID: ' + selected.stream_id + ' · ' + (selected.category_name || 'Live') : 'The selected channel is played using its original URL from your M3U playlist.'}</p></div>
          <div className="lab-mode">
            <button className={mode === 'ts' ? 'active' : ''} onClick={() => setMode('ts')}>Direct TS</button>
            <button className={mode === 'hls' ? 'active' : ''} onClick={() => setMode('hls')}>HLS</button>
          </div>
        </div>
        <video ref={videoRef} controls playsInline preload="none" />
        <div className="lab-status"><span className={status.startsWith('PLAYING') ? 'live-dot ok' : 'live-dot'} />{status}</div>
        <div className="lab-player-foot"><span>Sound enabled · tap the video Play button to start audio playback</span><button onClick={() => selected && setRetryKey(value => value + 1)}>Retry channel</button></div>
      </section>
      <section className="lab-grid">
        <div className="lab-panel">
          <div className="lab-panel-head"><div><span className="lab-eyebrow">DIRECT M3U CHANNEL LIST</span><h2>Channels <small>{total.toLocaleString()}</small></h2></div><button onClick={() => loadPage(1, category, query)} disabled={loading}>↻ Refresh</button></div>
          <form className="lab-source-form" onSubmit={e => { e.preventDefault(); setAllEntries([]); setSourceUrl(''); loadPage(1, '', '', true); }}>
            <label htmlFor="direct-m3u-url">Your subscription M3U URL</label>
            <div className="lab-source-row"><input id="direct-m3u-url" type="url" inputMode="url" autoComplete="off" value={m3uUrl} onChange={e => setM3uUrl(e.target.value)} placeholder="https://provider.example/get.php?..." required /><button type="submit" disabled={loading || !m3uUrl.trim()}>{loading ? 'Connecting…' : 'Connect directly'}</button></div>
            <small>Fetched by this browser only. The URL is not sent to JOKSTREAM servers or saved in this project.</small>
          </form>
          <div className="lab-filters">
            <input value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && loadPage(1, category, query)} placeholder="Search channel name…" />
            <select value={category} onChange={e => { setCategory(e.target.value); loadPage(1, e.target.value, query); }}><option value="">All playlists / groups</option>{categories.map((c, i) => <option key={c.category_id || i} value={c.category_id}>{c.category_name || c.name}</option>)}</select>
            <button onClick={() => loadPage(1, category, query)} disabled={loading || !allEntries.length}>Search</button>
          </div>
          {catalogError && <div className="lab-error">{catalogError}</div>}
          <div className="lab-channel-list">
            {shown.map((channel, i) => <button key={channel.stream_id || i} className={'lab-channel ' + (selected?.stream_id === channel.stream_id ? 'selected' : '')} onClick={() => chooseChannel(channel)}>
              <span className="lab-channel-logo">{channel.stream_icon ? <img src={channel.stream_icon} alt="" loading="lazy" onError={e => { e.currentTarget.style.display = 'none'; }} /> : 'TV'}</span>
              <span className="lab-channel-copy"><strong>{channel.name || channel.title || 'Channel'}</strong><small>{channel.category_name || 'Live'} · ID {channel.stream_id}</small></span><span className="lab-play">▶</span>
            </button>)}
            {!shown.length && !loading && <div className="lab-empty">No channels on this page.</div>}
            {loading && <div className="lab-empty">Loading M3U channels…</div>}
          </div>
          <div className="lab-pagination"><button disabled={loading || page <= 1} onClick={() => loadPage(page - 1, category, query)}>Previous</button><span>Page {page} / {pages}</span><button disabled={loading || page >= pages} onClick={() => loadPage(page + 1, category, query)}>Next</button></div>
        </div>
        <div className="lab-panel lab-diagnostics">
          <div className="lab-panel-head"><div><span className="lab-eyebrow">LIVE ANALYSIS</span><h2>Diagnostics</h2></div><button onClick={copyDiagnostics} disabled={!events.length}>Copy report</button></div>
          <div className="lab-metrics">
            {Object.entries(metrics).map(([key, value]) => <div key={key}><small>{key.replace(/[A-Z]/g, x => ' ' + x).toUpperCase()}</small><strong>{value}</strong></div>)}
          </div>
          <div className="lab-event-title">Event timeline <span>{events.length} events</span></div>
          <div className="lab-event-list">{events.map((event, i) => <div className="lab-event" key={i}><time>{event.time}</time><strong>{event.message}</strong>{event.detail && <small>{event.detail}</small>}</div>)}{!events.length && <div className="lab-empty">Player events will appear here.</div>}</div>
          <p className="lab-note">Direct browser test: the M3U playlist and channel streams are requested from your provider without the JOKSTREAM API or AAC relay. The provider must allow browser CORS requests. Your M3U URL and stream links are not included in diagnostics.</p>
        </div>
      </section>
      <footer className="lab-footer">Separate test page · Main JOKSTREAM pages are unchanged</footer>
    </main>
  );
}
