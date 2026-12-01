import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import mpegts from 'mpegts.js';
import Hls from 'hls.js';
import './LiveDiagnostic.css';

const API = 'https://jokstream-live-test-api.abdonarjah.workers.dev';
const PAGE_SIZE = 100;

export default function LiveDiagnostic() {
  const videoRef = useRef(null);
  const engineRef = useRef(null);
  const hlsRef = useRef(null);
  const startedAtRef = useRef(0);
  const [channels, setChannels] = useState([]);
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
  const [health, setHealth] = useState({ connection: 'WAITING', firstFrame: 'WAITING', stability: 'WAITING', playingCount: 0, bufferingCount: 0, stallCount: 0, error: '' });
  const [metrics, setMetrics] = useState({ videoCodec: '—', audioCodec: '—', speed: '—', buffered: '—', readyState: '—', networkState: '—', elapsed: '—' });

  const log = useCallback((message, detail = '') => {
    const time = new Date().toLocaleTimeString();
    setEvents(prev => [{ time, message, detail: String(detail || '').slice(0, 700) }, ...prev].slice(0, 80));
  }, []);

  const loadPage = useCallback(async (nextPage = 1, nextCategory = category, nextQuery = query) => {
    setLoading(true);
    setCatalogError('');
    try {
      const url = new URL(API + '/api/catalog');
      url.searchParams.set('kind', 'live');
      url.searchParams.set('page', String(nextPage));
      url.searchParams.set('limit', String(PAGE_SIZE));
      if (nextCategory) url.searchParams.set('category_id', nextCategory);
      if (nextQuery.trim()) url.searchParams.set('q', nextQuery.trim());
      const started = performance.now();
      const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
      const elapsed = Math.round(performance.now() - started);
      const data = await response.json();
      log('Catalog request', 'HTTP ' + response.status + ' · ' + elapsed + ' ms · page ' + nextPage);
      if (!response.ok || data.ok === false || !Array.isArray(data.items)) throw new Error(data.error || 'Invalid catalog response');
      setChannels(data.items);
      setCategories(Array.isArray(data.categories) ? data.categories : []);
      setPage(Number(data.page || nextPage));
      setTotal(Number(data.total || 0));
      if (!data.items.length) setCatalogError('No channels returned for this filter.');
    } catch (error) {
      setCatalogError(error?.message || 'Catalog request failed');
      log('Catalog error', error?.message || error);
    } finally {
      setLoading(false);
    }
  }, [category, query, log]);

  useEffect(() => {
    document.title = 'JOKSTREAM · Live Player Lab';
    loadPage(1, '', '');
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
    if (!video || !selected?.stream_id) return undefined;
    let disposed = false;
    startedAtRef.current = performance.now();
    setEvents([]);
    setHealth({ connection: 'TESTING', firstFrame: 'WAITING', stability: 'TESTING', playingCount: 0, bufferingCount: 0, stallCount: 0, error: '' });
    setMetrics({ videoCodec: '—', audioCodec: '—', speed: '—', buffered: '—', readyState: '0', networkState: '0', elapsed: '0s' });
    setStatus('Starting ' + (mode === 'ts' ? 'MPEG-TS' : mode === 'aac' ? 'AAC audio conversion' : 'HLS') + ' playback…');
    const extension = mode === 'hls' ? 'm3u8' : 'ts';
    const url = mode === 'aac'
      ? 'https://jokstream-live-test-audio.onrender.com/audio/live/' + encodeURIComponent(selected.stream_id) + '.ts'
      : API + '/stream/live/' + encodeURIComponent(selected.stream_id) + '.' + extension;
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
      loadstart: () => { setHealth(prev => ({ ...prev, connection: 'REQUEST STARTED' })); report('Browser started loading stream'); },
      loadedmetadata: () => { setHealth(prev => ({ ...prev, connection: 'PASS' })); report('Metadata received', 'duration=' + video.duration + ' · dimensions=' + video.videoWidth + '×' + video.videoHeight); },
      canplay: () => report('Player can start playback'),
      playing: () => { setHealth(prev => ({ ...prev, connection: 'PASS', firstFrame: 'PASS', playingCount: prev.playingCount + 1, stability: prev.bufferingCount > 0 ? 'WARNING' : 'PASS' })); report('PLAYING — video frames are being presented'); },
      waiting: () => { setHealth(prev => ({ ...prev, bufferingCount: prev.bufferingCount + 1, stability: 'WARNING' })); report('BUFFERING — waiting for media data', 'Playback buffer is temporarily empty; check buffer depth and transfer speed.'); },
      stalled: () => { setHealth(prev => ({ ...prev, stallCount: prev.stallCount + 1, stability: 'WARNING' })); report('NETWORK STALLED — browser is waiting for data', 'Possible upstream/network delay; compare with transfer speed and buffer metrics.'); },
      suspend: () => log('Browser suspended loading'),
      emptied: () => log('Media element emptied'),
      error: () => {
        const e = video.error;
        const reason = e ? 'code=' + e.code + ' · message=' + e.message : 'No MediaError details';
        setHealth(prev => ({ ...prev, connection: 'FAIL', stability: 'FAIL', error: reason }));
        report('BROWSER MEDIA ERROR', reason);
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

    if (mode !== 'hls') {
      if (!mpegts.isSupported()) {
        report('MPEG-TS NOT SUPPORTED', 'This browser does not expose the Media Source Extensions required by mpegts.js.');
      } else {
        const player = mpegts.createPlayer(
          { type: 'mpegts', isLive: true, url },
          { enableWorker: true, enableStashBuffer: true, stashInitialSize: 128, liveBufferLatencyChasing: true, liveBufferLatencyMaxLatency: 12, liveBufferLatencyMinRemain: 2 }
        );
        engineRef.current = player;
        player.on(mpegts.Events.ERROR, (type, detail, info) => { const reason = [type, detail, info?.code, info?.msg].filter(Boolean).join(' / '); setHealth(prev => ({ ...prev, connection: 'FAIL', stability: 'FAIL', error: reason })); report('MPEG-TS ENGINE ERROR', reason); });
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
          report(mode === 'aac' ? 'AAC relay request started — tap Play for sound' : 'MPEG-TS request started — tap Play for sound', url);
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
      hls.on(Hls.Events.ERROR, (_, data) => { const reason = 'type=' + data.type + ' · details=' + data.details + ' · fatal=' + data.fatal + ' · response=' + (data.response?.code || 'n/a') + ' · ' + (data.reason || ''); if (data.fatal) setHealth(prev => ({ ...prev, connection: 'FAIL', stability: 'FAIL', error: reason })); report('HLS ENGINE ERROR', reason); });
      hls.loadSource(url);
      hls.attachMedia(video);
      report('HLS request started', url);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url;
      video.play().catch(error => report('Autoplay blocked — tap Play', error?.message));
      report('Using native HLS playback', url);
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
    log('Channel selected', 'M3U stream_id=' + channel.stream_id + ' · category=' + (channel.category_name || channel.category_id || '—'));
  };
  const copyDiagnostics = () => {
    const report = {
      channel: selected ? { name: selected.name, stream_id: selected.stream_id, category: selected.category_name || selected.category_id } : null,
      mode, status, metrics, health, events,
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
          <div><span className="lab-eyebrow">LIVE DIAGNOSTIC PLAYER</span><h1>{selected?.name || 'Select a channel'}</h1><p>{selected ? 'M3U ID: ' + selected.stream_id + ' · ' + (selected.category_name || 'Live') : 'The original M3U channel IDs are used for playback.'}</p></div>
          <div className="lab-mode">
            <button className={mode === 'ts' ? 'active' : ''} onClick={() => setMode('ts')}>Direct TS</button>
            <button className={mode === 'aac' ? 'active' : ''} onClick={() => setMode('aac')}>AAC audio</button>
            <button className={mode === 'hls' ? 'active' : ''} onClick={() => setMode('hls')}>HLS</button>
          </div>
        </div>
        <video ref={videoRef} controls playsInline preload="none" />
        <div className="lab-status"><span className={status.startsWith('PLAYING') ? 'live-dot ok' : 'live-dot'} />{status}</div>
        <div className="lab-player-foot"><span>Sound enabled · tap the video Play button to start audio playback</span><button onClick={() => selected && setRetryKey(value => value + 1)}>Retry channel</button></div>
      </section>
      <section className="lab-grid">
        <div className="lab-panel">
          <div className="lab-panel-head"><div><span className="lab-eyebrow">M3U CHANNEL LIST</span><h2>Channels <small>{total.toLocaleString()}</small></h2></div><button onClick={() => loadPage(1, category, query)} disabled={loading}>↻ Refresh</button></div>
          <div className="lab-filters">
            <input value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && loadPage(1, category, query)} placeholder="Search channel name…" />
            <select value={category} onChange={e => { setCategory(e.target.value); loadPage(1, e.target.value, query); }}><option value="">All playlists / groups</option>{categories.map((c, i) => <option key={c.category_id || i} value={c.category_id}>{c.category_name || c.name}</option>)}</select>
            <button onClick={() => loadPage(1, category, query)} disabled={loading}>Search</button>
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
          <div className="lab-health-grid"><div><small>STAGE 1 · CONNECTION</small><strong>{health.connection}</strong></div><div><small>STAGE 2 · FIRST FRAME</small><strong>{health.firstFrame}</strong></div><div><small>STAGE 3 · STABILITY</small><strong>{health.stability}</strong></div><div><small>PLAY / BUFFER / STALL</small><strong>{health.playingCount} / {health.bufferingCount} / {health.stallCount}</strong></div></div>
          {health.error && <div className="lab-error">Failure reason: {health.error}</div>}
          <div className="lab-event-title">Event timeline <span>{events.length} events</span></div>
          <div className="lab-event-list">{events.map((event, i) => <div className="lab-event" key={i}><time>{event.time}</time><strong>{event.message}</strong>{event.detail && <small>{event.detail}</small>}</div>)}{!events.length && <div className="lab-empty">Player events will appear here.</div>}</div>
          <p className="lab-note">Automatic staged checks: connection → first decoded playback → continuity. Buffering is a warning until it crosses the session threshold. Reports omit provider credentials and raw upstream stream URLs.</p>
        </div>
      </section>
      <footer className="lab-footer">Separate test page · Main JOKSTREAM pages are unchanged</footer>
    </main>
  );
}
