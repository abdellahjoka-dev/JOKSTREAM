import React, { useCallback, useEffect, useRef, useState } from 'react';
import mpegts from 'mpegts.js';
import Hls from 'hls.js';
import './LiveLabPlayer.css';

const API = 'https://jokstream-api.abdonarjah.workers.dev';
const AAC_RELAY = 'https://jokstream-audio-relay.onrender.com';

export default function LiveLabPlayer({ channel }) {
  const videoRef = useRef(null);
  const engineRef = useRef(null);
  const hlsRef = useRef(null);
  const startedAtRef = useRef(0);
  const [mode, setMode] = useState('ts');
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState('Choose a stream mode.');
  const [events, setEvents] = useState([]);
  const [metrics, setMetrics] = useState({ videoCodec:'—', audioCodec:'—', speed:'—', buffered:'—', readyState:'—', networkState:'—', elapsed:'—' });

  const log = useCallback((message, detail = '') => {
    const time = new Date().toLocaleTimeString();
    setEvents(prev => [{ time, message, detail: String(detail || '').slice(0, 500) }, ...prev].slice(0, 35));
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel?.id) return undefined;
    let disposed = false;
    startedAtRef.current = performance.now();
    setEvents([]);
    setMetrics({ videoCodec:'—', audioCodec:'—', speed:'—', buffered:'0s', readyState:'0', networkState:'0', elapsed:'0s' });
    const extension = mode === 'hls' ? 'm3u8' : 'ts';
    const url = mode === 'aac'
      ? AAC_RELAY + '/audio/live/' + encodeURIComponent(channel.id) + '.ts'
      : API + '/stream/live/' + encodeURIComponent(channel.id) + '.' + extension;
    const report = (message, detail = '') => {
      if (disposed) return;
      setStatus(message);
      log(message, detail);
    };
    const updateMetrics = () => {
      if (disposed) return;
      const ranges = [];
      for (let i = 0; i < video.buffered.length; i++) ranges.push(video.buffered.end(i).toFixed(1) + 's');
      setMetrics(prev => ({ ...prev, buffered:ranges.length ? ranges.join(', ') : '0s', readyState:String(video.readyState), networkState:String(video.networkState), elapsed:Math.round((performance.now() - startedAtRef.current) / 1000) + 's' }));
    };
    const listeners = {
      loadstart:() => report('Browser started loading'),
      loadedmetadata:() => report('Metadata received', video.videoWidth + '×' + video.videoHeight + ' · duration=' + video.duration),
      canplay:() => report('Player can start playback'),
      playing:() => report('Video element entered playing state'),
      waiting:() => report('BUFFERING — waiting for media data'),
      stalled:() => report('NETWORK STALLED'),
      error:() => report('BROWSER MEDIA ERROR', video.error ? 'code=' + video.error.code + ' · ' + video.error.message : 'No MediaError details')
    };
    Object.entries(listeners).forEach(([name, fn]) => video.addEventListener(name, fn));
    const metricTimer = window.setInterval(updateMetrics, 1000);
    try { engineRef.current?.destroy(); } catch {}
    engineRef.current = null;
    try { hlsRef.current?.destroy(); } catch {}
    hlsRef.current = null;
    video.pause();
    video.removeAttribute('src');
    video.muted = false;
    video.volume = 1;
    video.playsInline = true;
    video.load();
    report('Starting ' + (mode === 'ts' ? 'Direct MPEG-TS' : mode === 'aac' ? 'AAC relay' : 'HLS') + ' · channel ' + channel.id, url);

    if (mode === 'hls') {
      if (Hls.isSupported()) {
        const hls = new Hls({ enableWorker:true, lowLatencyMode:true, backBufferLength:30 });
        hlsRef.current = hls;
        hls.on(Hls.Events.MEDIA_ATTACHED, () => report('HLS media element attached'));
        hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => report('HLS manifest parsed', 'levels=' + (data?.levels?.length || 0)));
        hls.on(Hls.Events.ERROR, (_, data) => report('HLS ENGINE ERROR', 'type=' + data.type + ' · details=' + data.details + ' · fatal=' + data.fatal + ' · HTTP ' + (data.response?.code || 'n/a')));
        hls.loadSource(url);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = url;
        video.load();
        video.play().catch(() => report('Tap Play to start HLS'));
      } else {
        report('HLS NOT SUPPORTED', 'Neither hls.js nor native HLS is available.');
      }
    } else if (mpegts.isSupported()) {
      const engine = mpegts.createPlayer(
        { type:'mpegts', isLive:true, url },
        { enableWorker:true, enableStashBuffer:true, stashInitialSize:128, liveBufferLatencyChasing:true, liveBufferLatencyMaxLatency:12, liveBufferLatencyMinRemain:2 }
      );
      engineRef.current = engine;
      engine.on(mpegts.Events.ERROR, (type, detail, info) => report('MPEG-TS ENGINE ERROR', [type, detail, info?.code, info?.msg].filter(Boolean).join(' / ')));
      engine.on(mpegts.Events.MEDIA_INFO, info => {
        setMetrics(prev => ({ ...prev, videoCodec:info?.videoCodec || 'unknown', audioCodec:info?.audioCodec || 'unknown' }));
        report('Media information received', 'video=' + (info?.videoCodec || 'unknown') + ' · audio=' + (info?.audioCodec || 'unknown'));
      });
      engine.on(mpegts.Events.STATISTICS_INFO, info => setMetrics(prev => ({ ...prev, speed:Number.isFinite(info?.speed) ? info.speed.toFixed(1) + ' KB/s' : prev.speed })));
      engine.on(mpegts.Events.LOADING_COMPLETE, () => report('STREAM ENDED / CONNECTION CLOSED'));
      try {
        engine.attachMediaElement(video);
        engine.load();
        report(mode === 'aac' ? 'AAC relay loaded — tap Play for sound' : 'MPEG-TS loaded — tap Play for sound', url);
      } catch (error) {
        report('MPEG-TS INITIALIZATION ERROR', error?.message);
      }
    } else {
      report('MPEG-TS NOT SUPPORTED', 'Media Source Extensions are unavailable.');
    }

    return () => {
      disposed = true;
      window.clearInterval(metricTimer);
      Object.entries(listeners).forEach(([name, fn]) => video.removeEventListener(name, fn));
      try { engineRef.current?.pause(); } catch {}
      try { engineRef.current?.unload(); } catch {}
      try { engineRef.current?.detachMediaElement(); } catch {}
      try { engineRef.current?.destroy(); } catch {}
      engineRef.current = null;
      try { hlsRef.current?.destroy(); } catch {}
      hlsRef.current = null;
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch {}
    };
  }, [channel?.id, mode, retry, log]);

  const copyReport = () => {
    const report = { channel:{ name:channel?.name, stream_id:channel?.id, category:channel?.categoryName }, mode, status, metrics, events, browser:navigator.userAgent, timestamp:new Date().toISOString() };
    navigator.clipboard?.writeText(JSON.stringify(report, null, 2)).then(() => setStatus('Diagnostics copied')).catch(() => setStatus('Could not copy diagnostics'));
  };

  return <div className="live-lab">
    <div className="live-screen live-lab-screen"><video ref={videoRef} controls playsInline preload="none" /></div>
    <div className="live-lab-tools">
      <div className="live-lab-modes" aria-label="Test stream mode">
        <button className={mode==='ts'?'active':''} onClick={() => setMode('ts')}>Direct TS</button>
        <button className={mode==='aac'?'active':''} onClick={() => setMode('aac')}>AAC audio</button>
        <button className={mode==='hls'?'active':''} onClick={() => setMode('hls')}>HLS</button>
      </div>
      <button className="live-lab-retry" onClick={() => setRetry(value => value + 1)}>Retry</button>
    </div>
    <div className="live-lab-status"><span className="live-dot" />{status}</div>
    <div className="live-lab-metrics">{Object.entries(metrics).map(([key,value]) => <div key={key}><small>{key.replace(/[A-Z]/g,x=>' '+x).toUpperCase()}</small><strong>{value}</strong></div>)}</div>
    <div className="live-lab-events-head"><strong>Playback diagnostics</strong><button onClick={copyReport} disabled={!events.length}>Copy report</button></div>
    <div className="live-lab-events">{events.map((event,index) => <div className="live-lab-event" key={index}><time>{event.time}</time><strong>{event.message}</strong>{event.detail && <small>{event.detail}</small>}</div>)}{!events.length && <span>Player events will appear here.</span>}</div>
  </div>;
}
