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
  const telemetryRef = useRef({ firstPlayAt: 0, playingSince: 0, bufferingSince: 0, playingMs: 0, bufferingMs: 0, rebufferCount: 0, startupMs: null, lastState: 'idle', bufferSamples: 0, bufferSum: 0, bufferMin: null, bufferMax: 0, lowBufferSamples: 0, recoveryCount: 0, recoverySumMs: 0, recoveryMaxMs: 0, lastRecoveryMs: null });
  const [telemetry, setTelemetry] = useState({ startup: '—', playRatio: '—', bufferAhead: '—', bufferMin: '—', bufferMax: '—', bufferAvg: '—', lowBufferSamples: 0, rebuffering: 0, bufferingTime: '0s', playingTime: '0s', recoveryAvg: '—', recoveryMax: '—', lastRecovery: '—', network: 'Unknown', downlink: '—', rtt: '—', saveData: 'Unknown', session: '0s', loadTest: 'NOT RUN · viewer count not verified' });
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
  const [metrics, setMetrics] = useState({ videoCodec: '—', audioCodec: '—', speed: '—', readyState: '—', networkState: '—', elapsed: '—' });
  const [hlsDiagnostics, setHlsDiagnostics] = useState({ engine: 'Not selected', manifestStatus: '—', manifestContentType: '—', manifestElapsedMs: '—', manifestValid: '—', playlistType: '—', segmentCount: '—', firstResourceType: '—', probeError: '—', nativePlayback: '—', mediaErrorCode: '—', mediaErrorMessage: '—', lastMediaEvent: '—' });
  const [proxyHlsTest, setProxyHlsTest] = useState({ state: 'NOT RUN', result: null, error: '' });
  const [networkIntelligence, setNetworkIntelligence] = useState({ level: 'WAITING', averageBuffer: '—', advice: 'Waiting for playback samples…' });
  const [recoveryStats, setRecoveryStats] = useState({ state: 'IDLE', attempts: 0, successes: 0, failures: 0, lastReason: '—' });
  const [starvationStats, setStarvationStats] = useState({ interventions: 0, max: 2, cooldownSeconds: 60, lastTrigger: '—' });
  const [shareLink, setShareLink] = useState('');
  const [shareToken, setShareToken] = useState('');
  const networkSamplesRef = useRef([]);
  const networkCandidateRef = useRef({ level: 'WAITING', count: 0 });
  const networkLevelRef = useRef('WAITING');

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
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedChannel = params.get('channel');
    const sharedToken = params.get('share');
    if (sharedChannel && sharedToken) {
      setMode(params.get('mode') || 'ts');
      setSelected({ stream_id: sharedChannel, name: params.get('name') || 'Shared live channel', category_name: 'Shared test' });
    }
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
    telemetryRef.current = { firstPlayAt: 0, playingSince: 0, bufferingSince: 0, playingMs: 0, bufferingMs: 0, rebufferCount: 0, startupMs: null, lastState: 'loading', bufferSamples: 0, bufferSum: 0, bufferMin: null, bufferMax: 0, lowBufferSamples: 0, recoveryCount: 0, recoverySumMs: 0, recoveryMaxMs: 0, lastRecoveryMs: null };
    networkSamplesRef.current = [];
    networkCandidateRef.current = { level: 'WAITING', count: 0 };
    networkLevelRef.current = 'WAITING';
    setNetworkIntelligence({ level: 'WAITING', averageBuffer: '—', advice: 'Waiting for playback samples…' });
    let recoveryTimer = null;
    let recoveryWatchdog = null;
    let recoveryStableTimer = null;
    let recoveryNeeded = false;
    let recoveryPending = false;
    let recoveryExhausted = false;
    let consecutiveRecoveryAttempts = 0;
    let recoveryAttemptsTotal = 0;
    let recoverySuccesses = 0;
    let recoveryFailures = 0;
    let lastRecoveryReason = '—';
    let playerGeneration = 0;
    const MAX_AUTO_RECOVERIES = 5;
    const STARVATION_WAIT_MS = 15000;
    const STARVATION_COOLDOWN_MS = 60000;
    const MAX_STARVATION_INTERVENTIONS = 2;
    let starvationTimer = null;
    let lastStarvationRecoveryAt = 0;
    let starvationInterventions = 0;
    setStarvationStats({ interventions: 0, max: MAX_STARVATION_INTERVENTIONS, cooldownSeconds: STARVATION_COOLDOWN_MS / 1000, lastTrigger: '—' });
    setRecoveryStats({ state: 'IDLE', attempts: 0, successes: 0, failures: 0, lastReason: '—' });
    const net = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    setTelemetry({ startup: '—', playRatio: '—', bufferAhead: '—', bufferMin: '—', bufferMax: '—', bufferAvg: '—', lowBufferSamples: 0, rebuffering: 0, bufferingTime: '0s', playingTime: '0s', recoveryAvg: '—', recoveryMax: '—', lastRecovery: '—', network: net?.effectiveType || 'Unknown', downlink: Number.isFinite(net?.downlink) ? net.downlink + ' Mbps' : '—', rtt: Number.isFinite(net?.rtt) ? net.rtt + ' ms' : '—', saveData: net?.saveData ? 'ON' : net ? 'OFF' : 'Unavailable', session: '0s', loadTest: 'NOT RUN · viewer count not verified' });
    setEvents([]);
    setHealth({ connection: 'TESTING', firstFrame: 'WAITING', stability: 'TESTING', playingCount: 0, bufferingCount: 0, stallCount: 0, error: '' });
    setMetrics({ videoCodec: '—', audioCodec: '—', speed: '—', readyState: '0', networkState: '0', elapsed: '0s' });
    setStatus('Starting ' + (mode === 'ts' ? 'MPEG-TS' : mode === 'aac' ? 'AAC audio conversion' : 'HLS') + ' playback…');
    setHlsDiagnostics({ engine: mode === 'hls' ? (Hls.isSupported() ? 'hls.js' : 'Native HLS') : 'Not selected', manifestStatus: 'Pending', manifestContentType: '—', manifestElapsedMs: '—', manifestValid: 'Pending', playlistType: '—', segmentCount: '—', firstResourceType: '—', probeError: '—', nativePlayback: 'Waiting', mediaErrorCode: '—', mediaErrorMessage: '—', lastMediaEvent: '—' });
    const extension = mode === 'hls' ? 'm3u8' : 'ts';
    const url = mode === 'aac'
      ? 'https://jokstream-live-test-audio.onrender.com/audio/live/' + encodeURIComponent(selected.stream_id) + '.ts'
      : API + '/stream/live/' + encodeURIComponent(selected.stream_id) + '.' + extension;
    let lastRemoteError = '';
    const report = (message, detail = '') => {
      if (disposed) return;
      if (/ERROR|FAILED|LIMIT REACHED/i.test(message)) lastRemoteError = String(detail || message).slice(0, 180);
      setStatus(message);
      log(message, detail);
    };
    const shareKey = new URLSearchParams(window.location.search).get('share') || '';
    const reportSessionId = (window.crypto?.randomUUID ? window.crypto.randomUUID() : ('s' + Date.now() + Math.random().toString(36).slice(2))).replace(/[^a-zA-Z0-9_-]/g, '');
    const sendRemoteReport = event => {
      if (!shareKey) return;
      const t = telemetryRef.current, now = performance.now(), elapsed = Math.max(1, now - startedAtRef.current);
      const netInfo = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      const ua = navigator.userAgent || '';
      const device = /iPhone|iPad|iPod/i.test(ua) ? 'iPhone/iPad' : /Android/i.test(ua) ? 'Android' : /Macintosh/i.test(ua) ? 'Mac' : /Windows/i.test(ua) ? 'Windows' : 'Other';
      const browser = /CriOS/i.test(ua) ? 'Chrome iOS' : /FxiOS/i.test(ua) ? 'Firefox iOS' : /EdgiOS/i.test(ua) ? 'Edge iOS' : /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg/i.test(ua) ? 'Safari' : /Chrome|Chromium/i.test(ua) ? 'Chrome' : 'Other';
      const payload = {
        shareKey, sessionId: reportSessionId, event, channel: selected?.name || 'Shared channel', mode,
        device, browser, os: navigator.platform || '', network: netInfo?.effectiveType || 'unavailable',
        downlink: netInfo?.downlink ?? null, rtt: netInfo?.rtt ?? null, startupMs: t.startupMs,
        playRatio: t.firstPlayAt ? Math.min(100, Math.round(t.playingMs / elapsed * 100)) : 0,
        rebufferCount: t.rebufferCount, bufferAvg: t.bufferSamples ? Number((t.bufferSum / t.bufferSamples).toFixed(2)) : null,
        bufferMin: t.bufferMin, playingSeconds: Math.round(t.playingMs / 1000),
        bufferingSeconds: Math.round((t.bufferingMs + (t.lastState === 'buffering' && t.bufferingSince ? now - t.bufferingSince : 0)) / 1000),
        recoveryAttempts: recoveryAttemptsTotal, recoverySuccesses, error: lastRemoteError || (recoveryExhausted ? lastRecoveryReason : '')
      };
      fetch('https://jokstream-live-test-audio.onrender.com/diagnostics/report', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        keepalive: event === 'end'
      }).catch(() => {});
    };
    sendRemoteReport('start');
    const remoteReportTimer = window.setInterval(() => sendRemoteReport('heartbeat'), 10000);
    const onPageHide = () => sendRemoteReport('end');
    window.addEventListener('pagehide', onPageHide);
    const updateVideoMetrics = () => {
      if (disposed) return;
      const now = performance.now();
      const t = telemetryRef.current;
      if (t.lastState === 'playing' && t.playingSince) { t.playingMs += Math.max(0, now - t.playingSince); t.playingSince = now; }
      if (t.lastState === 'buffering' && t.bufferingSince) { t.bufferingMs += Math.max(0, now - t.bufferingSince); t.bufferingSince = now; }
      let ahead = 0;
      for (let i = 0; i < video.buffered.length; i++) {
        if (video.currentTime >= video.buffered.start(i) && video.currentTime <= video.buffered.end(i)) { ahead = video.buffered.end(i) - video.currentTime; break; }
      }
      const elapsed = Math.max(1, now - startedAtRef.current);
      // Measure buffer quality only after the first successful playback start.
      if (t.firstPlayAt) {
        t.bufferSamples += 1;
        t.bufferSum += ahead;
        t.bufferMin = t.bufferMin == null ? ahead : Math.min(t.bufferMin, ahead);
        t.bufferMax = Math.max(t.bufferMax, ahead);
        if (ahead < 2) t.lowBufferSamples += 1;
        const samples = networkSamplesRef.current;
        samples.push(ahead);
        if (samples.length > 12) samples.shift();
        if (samples.length >= 8) {
          const recentAverage = samples.reduce((sum, value) => sum + value, 0) / samples.length;
          const recentLow = samples.filter(value => value < 2).length;
          let candidate = 'GOOD';
          if ((t.lastState === 'buffering' && ahead < 1.5) || (recentAverage < 1.5 && recentLow >= 5)) candidate = 'CRITICAL';
          else if (recentAverage < 4 || recentLow >= 3) candidate = 'WEAK';
          else if (recentAverage < 8) candidate = 'FAIR';
          const pending = networkCandidateRef.current;
          if (pending.level === candidate) pending.count += 1;
          else networkCandidateRef.current = { level: candidate, count: 1 };
          const confirmed = networkCandidateRef.current.count >= (candidate === 'CRITICAL' ? 2 : 3);
          if (confirmed) networkLevelRef.current = candidate;
          const rollingLevel = networkLevelRef.current;
          // A healthy final 12-second window must not hide a degraded session history.
          const sessionPlayRatio = (t.playingMs / elapsed) * 100;
          const lowBufferRatio = t.lowBufferSamples / Math.max(1, t.bufferSamples);
          let sessionLevel = 'GOOD';
          const sessionMature = t.bufferSamples >= 60;
          if (sessionMature && (sessionPlayRatio < 75 || t.rebufferCount >= 15)) sessionLevel = 'CRITICAL';
          else if (sessionMature && (sessionPlayRatio < 90 || t.rebufferCount >= 8 || lowBufferRatio >= 0.2)) sessionLevel = 'WEAK';
          else if (sessionMature && (sessionPlayRatio < 96 || t.rebufferCount >= 3 || lowBufferRatio >= 0.1)) sessionLevel = 'FAIR';
          const severity = { WAITING: 0, GOOD: 1, FAIR: 2, WEAK: 3, CRITICAL: 4 };
          const level = severity[sessionLevel] > severity[rollingLevel] ? sessionLevel : rollingLevel;
          const advice = level === 'CRITICAL'
            ? 'Session health is degraded: repeated rebuffering or low playback ratio was recorded. A recent healthy buffer window does not erase earlier interruptions. Automatic restart is reserved for fatal errors, not brief waiting events.'
            : level === 'WEAK'
              ? 'The session has accumulated repeated buffering or low-buffer samples. Keep the current channel open; avoid unnecessary switches. Fixed-bitrate TS cannot be quality-switched in the browser.'
              : level === 'FAIR'
                ? 'Some session-level pressure was observed. Continue playback and monitor rebuffer count and buffer minimum, even if the latest buffer trend improves.'
                : level === 'GOOD'
                  ? 'Both recent buffer trend and session history look healthy. No playback intervention is recommended.'
                  : 'Collecting enough buffer samples to classify this connection…';
          setNetworkIntelligence({ level, averageBuffer: recentAverage.toFixed(1) + 's', advice });
        }
      }
      const totalBuffer = t.bufferingMs + (t.lastState === 'buffering' && t.bufferingSince ? now - t.bufferingSince : 0);
      const recoveryAvg = t.recoveryCount ? t.recoverySumMs / t.recoveryCount : null;
      setMetrics(prev => ({ ...prev, readyState: String(video.readyState), networkState: String(video.networkState), elapsed: Math.round(elapsed / 1000) + 's' }));
      setTelemetry(prev => ({ ...prev, startup: t.startupMs == null ? 'Waiting' : (t.startupMs / 1000).toFixed(1) + 's', playRatio: t.firstPlayAt ? Math.min(100, Math.round((t.playingMs / elapsed) * 100)) + '%' : 'Not started', bufferAhead: ahead.toFixed(1) + 's', bufferMin: t.bufferMin == null ? '—' : t.bufferMin.toFixed(1) + 's', bufferMax: t.bufferMax.toFixed(1) + 's', bufferAvg: (t.bufferSum / Math.max(1, t.bufferSamples)).toFixed(1) + 's', lowBufferSamples: t.lowBufferSamples, rebuffering: t.rebufferCount, bufferingTime: Math.round(totalBuffer / 1000) + 's', playingTime: Math.round(t.playingMs / 1000) + 's', recoveryAvg: recoveryAvg == null ? '—' : (recoveryAvg / 1000).toFixed(1) + 's', recoveryMax: t.recoveryCount ? (t.recoveryMaxMs / 1000).toFixed(1) + 's' : '—', lastRecovery: t.lastRecoveryMs == null ? '—' : (t.lastRecoveryMs / 1000).toFixed(1) + 's', session: Math.round(elapsed / 1000) + 's' }));
    };
    const destroyCurrentMpegtsPlayer = () => {
      playerGeneration += 1;
      const current = engineRef.current;
      engineRef.current = null;
      if (current) {
        try { current.pause(); } catch {}
        try { current.unload(); } catch {}
        try { current.detachMediaElement(); } catch {}
        try { current.destroy(); } catch {}
      }
    };
    const startMpegtsPlayer = (isRecovery = false) => {
      const generation = ++playerGeneration;
      const player = mpegts.createPlayer(
        { type: 'mpegts', isLive: true, url },
        { enableWorker: true, enableStashBuffer: true, stashInitialSize: 384, liveBufferLatencyChasing: true, liveBufferLatencyMaxLatency: 24, liveBufferLatencyMinRemain: 6 }
      );
      engineRef.current = player;
      player.on(mpegts.Events.ERROR, (type, detail, info) => {
        if (disposed || generation !== playerGeneration) return;
        const reason = [type, detail, info?.code, info?.msg].filter(Boolean).join(' / ');
        setHealth(prev => ({ ...prev, connection: 'FAIL', stability: 'FAIL', error: reason }));
        report('MPEG-TS ENGINE ERROR', reason);
        const recoverable = /UnrecoverableEarlyEof|NetworkError|Fetch stream|Early-EOF|timeout|timed out|connection reset|socket hang up/i.test(reason);
        if (recoverable) {
          if (recoveryPending) {
            recoveryPending = false;
            recoveryFailures += 1;
            if (recoveryWatchdog) window.clearTimeout(recoveryWatchdog);
            recoveryWatchdog = null;
          }
          scheduleAutoRecovery(reason);
        }
      });
      player.on(mpegts.Events.MEDIA_INFO, info => {
        if (disposed || generation !== playerGeneration) return;
        setMetrics(prev => ({ ...prev, videoCodec: info?.videoCodec || 'unknown', audioCodec: info?.audioCodec || 'unknown' }));
        report('Media information received', 'video=' + (info?.videoCodec || 'unknown') + ' · audio=' + (info?.audioCodec || 'unknown'));
      });
      player.on(mpegts.Events.STATISTICS_INFO, info => {
        if (disposed || generation !== playerGeneration) return;
        setMetrics(prev => ({ ...prev, speed: Number.isFinite(info?.speed) ? info.speed.toFixed(1) + ' KB/s' : prev.speed }));
      });
      player.on(mpegts.Events.LOADING_COMPLETE, () => {
        if (disposed || generation !== playerGeneration) return;
        report('STREAM ENDED / CONNECTION CLOSED');
        if (recoveryPending) {
          recoveryPending = false;
          recoveryFailures += 1;
          if (recoveryWatchdog) window.clearTimeout(recoveryWatchdog);
          recoveryWatchdog = null;
        }
        scheduleAutoRecovery('Live stream loading completed unexpectedly');
      });
      try {
        player.attachMediaElement(video);
        player.load();
        report(isRecovery ? 'SMART RECOVERY · new stream request started' : (mode === 'aac' ? 'AAC relay request started — tap Play for sound' : 'MPEG-TS request started — tap Play for sound'), url);
        if (isRecovery) {
          video.play().catch(error => report('Recovery connected — tap Play if playback stays paused', error?.message || 'Playback requires a user gesture'));
          recoveryWatchdog = window.setTimeout(() => {
            if (!disposed && recoveryPending) {
              recoveryPending = false;
              recoveryFailures += 1;
              recoveryWatchdog = null;
              report('SMART RECOVERY ATTEMPT TIMED OUT', 'No playing event within 20 seconds; scheduling the next bounded attempt.');
              scheduleAutoRecovery('Recovery attempt timed out after 20 seconds');
            }
          }, 20000);
        }
      } catch (error) {
        report('MPEG-TS INITIALIZATION ERROR', error?.message);
        if (isRecovery) scheduleAutoRecovery('Player initialization failed: ' + (error?.message || 'unknown error'));
      }
    };
    const scheduleAutoRecovery = (reason, immediate = false) => {
      recoveryNeeded = true;
      lastRecoveryReason = String(reason || 'Stream interrupted').slice(0, 300);
      if (disposed || mode === 'hls' || recoveryTimer || recoveryExhausted || (recoveryPending && recoveryWatchdog)) return;
      if (!navigator.onLine) {
        setRecoveryStats({ state: 'WAITING_FOR_NETWORK', attempts: recoveryAttemptsTotal, successes: recoverySuccesses, failures: recoveryFailures, lastReason: lastRecoveryReason });
        report('SMART RECOVERY WAITING FOR INTERNET', 'The device is offline. Recovery will resume when the browser reports that it is online.');
        return;
      }
      if (consecutiveRecoveryAttempts >= MAX_AUTO_RECOVERIES) {
        recoveryExhausted = true;
        setRecoveryStats({ state: 'LIMIT_REACHED', attempts: recoveryAttemptsTotal, successes: recoverySuccesses, failures: recoveryFailures, lastReason: lastRecoveryReason });
        setHealth(prev => ({ ...prev, connection: 'FAIL', stability: 'FAIL', error: 'Automatic recovery limit reached: ' + lastRecoveryReason }));
        report('SMART RECOVERY LIMIT REACHED', 'Five consecutive recovery attempts were used. Use Retry channel manually after checking the connection.');
        return;
      }
      consecutiveRecoveryAttempts += 1;
      recoveryAttemptsTotal += 1;
      recoveryPending = true;
      const delay = immediate ? 0 : Math.min(1000 * (2 ** (consecutiveRecoveryAttempts - 1)), 12000);
      setRecoveryStats({ state: 'RETRY_SCHEDULED', attempts: recoveryAttemptsTotal, successes: recoverySuccesses, failures: recoveryFailures, lastReason: lastRecoveryReason });
      report('SMART RECOVERY SCHEDULED', 'Attempt ' + consecutiveRecoveryAttempts + '/' + MAX_AUTO_RECOVERIES + ' in ' + Math.round(delay / 1000) + 's · ' + lastRecoveryReason);
      recoveryTimer = window.setTimeout(() => {
        recoveryTimer = null;
        if (disposed || !recoveryNeeded) return;
        if (!navigator.onLine) {
          if (recoveryPending) {
            recoveryPending = false;
            consecutiveRecoveryAttempts = Math.max(0, consecutiveRecoveryAttempts - 1);
            recoveryAttemptsTotal = Math.max(0, recoveryAttemptsTotal - 1);
          }
          setRecoveryStats({ state: 'WAITING_FOR_NETWORK', attempts: recoveryAttemptsTotal, successes: recoverySuccesses, failures: recoveryFailures, lastReason: lastRecoveryReason });
          return;
        }
        if (recoveryWatchdog) window.clearTimeout(recoveryWatchdog);
        recoveryWatchdog = null;
        destroyCurrentMpegtsPlayer();
        video.pause();
        video.removeAttribute('src');
        video.load();
        setRecoveryStats({ state: 'ATTEMPTING', attempts: recoveryAttemptsTotal, successes: recoverySuccesses, failures: recoveryFailures, lastReason: lastRecoveryReason });
        startMpegtsPlayer(true);
      }, delay);
    };
    const onNetworkOffline = () => {
      recoveryNeeded = true;
      if (recoveryTimer) {
        window.clearTimeout(recoveryTimer);
        recoveryTimer = null;
        if (recoveryPending) {
          recoveryPending = false;
          consecutiveRecoveryAttempts = Math.max(0, consecutiveRecoveryAttempts - 1);
          recoveryAttemptsTotal = Math.max(0, recoveryAttemptsTotal - 1);
        }
      }
      setRecoveryStats({ state: 'WAITING_FOR_NETWORK', attempts: recoveryAttemptsTotal, successes: recoverySuccesses, failures: recoveryFailures, lastReason: 'Browser offline event' });
      log('NETWORK OFFLINE', 'Automatic recovery is paused until connectivity returns.');
    };
    const onNetworkOnline = () => {
      log('NETWORK ONLINE', 'Internet connection restored; checking the live stream.');
      if (recoveryNeeded) scheduleAutoRecovery('Internet connection restored', true);
    };
    window.addEventListener('offline', onNetworkOffline);
    window.addEventListener('online', onNetworkOnline);

    const checkStarvation = () => {
      starvationTimer = null;
      if (disposed || video.paused || recoveryPending || recoveryTimer || recoveryExhausted) return;
      const current = telemetryRef.current;
      if (!current.firstPlayAt || current.lastState !== 'buffering' || !current.bufferingSince) return;
      const waitingForMs = performance.now() - current.bufferingSince;
      let ahead = 0;
      for (let i = 0; i < video.buffered.length; i++) {
        if (video.currentTime >= video.buffered.start(i) && video.currentTime <= video.buffered.end(i)) {
          ahead = video.buffered.end(i) - video.currentTime;
          break;
        }
      }
      if (waitingForMs < STARVATION_WAIT_MS) {
        starvationTimer = window.setTimeout(checkStarvation, Math.max(250, STARVATION_WAIT_MS - waitingForMs));
        return;
      }
      if (ahead > 0.5) {
        log('STARVATION WATCHDOG · rechecking buffer', 'Waiting=' + Math.round(waitingForMs / 1000) + 's · bufferAhead=' + ahead.toFixed(1) + 's. No reconnect while playable media remains.');
        // Keep watching the same uninterrupted wait. The original implementation
        // stopped checking here, so a buffer that drained later could go untreated.
        starvationTimer = window.setTimeout(checkStarvation, 5000);
        return;
      }
      if (starvationInterventions >= MAX_STARVATION_INTERVENTIONS) {
        log('STARVATION INTERVENTION LIMIT', 'Maximum ' + MAX_STARVATION_INTERVENTIONS + ' starvation-triggered reconnects reached for this session.');
        return;
      }
      const sinceLast = Date.now() - lastStarvationRecoveryAt;
      if (lastStarvationRecoveryAt && sinceLast < STARVATION_COOLDOWN_MS) {
        log('STARVATION COOLDOWN · no reconnect', 'A previous starvation intervention was less than ' + (STARVATION_COOLDOWN_MS / 1000) + 's ago.');
        return;
      }
      starvationInterventions += 1;
      lastStarvationRecoveryAt = Date.now();
      setStarvationStats({ interventions: starvationInterventions, max: MAX_STARVATION_INTERVENTIONS, cooldownSeconds: STARVATION_COOLDOWN_MS / 1000, lastTrigger: 'Sustained waiting ' + Math.round(waitingForMs / 1000) + 's · buffer ' + ahead.toFixed(1) + 's' });
      report('SMART STARVATION INTERVENTION', 'Sustained buffering for ' + Math.round(waitingForMs / 1000) + 's with only ' + ahead.toFixed(1) + 's buffered. Starting one cooldown-protected recovery.');
      scheduleAutoRecovery('Sustained buffer starvation: waiting ' + Math.round(waitingForMs / 1000) + 's, buffer ' + ahead.toFixed(1) + 's');
    };

    const listeners = {
      loadstart: () => { setHealth(prev => ({ ...prev, connection: 'REQUEST STARTED' })); report('Browser started loading stream'); },
      loadedmetadata: () => { setHealth(prev => ({ ...prev, connection: 'PASS' })); if (mode === 'hls') setHlsDiagnostics(prev => ({ ...prev, nativePlayback: 'Metadata loaded', lastMediaEvent: 'loadedmetadata' })); report('Metadata received', 'duration=' + video.duration + ' · dimensions=' + video.videoWidth + '×' + video.videoHeight); },
      canplay: () => { if (mode === 'hls') setHlsDiagnostics(prev => ({ ...prev, nativePlayback: 'Can play', lastMediaEvent: 'canplay' })); report('Player can start playback'); },
      playing: () => {
        if (starvationTimer) { window.clearTimeout(starvationTimer); starvationTimer = null; }
        const now = performance.now(), t = telemetryRef.current;
        const wasRebuffering = Boolean(t.firstPlayAt && t.lastState === 'buffering' && t.bufferingSince);
        if (t.lastState === 'buffering' && t.bufferingSince) {
          const recoveredMs = now - t.bufferingSince;
          t.bufferingMs += recoveredMs;
          if (wasRebuffering) { t.recoveryCount += 1; t.recoverySumMs += recoveredMs; t.recoveryMaxMs = Math.max(t.recoveryMaxMs, recoveredMs); t.lastRecoveryMs = recoveredMs; }
        }
        if (!t.firstPlayAt) { t.firstPlayAt = now; t.startupMs = now - startedAtRef.current; }
        t.playingSince = now; t.bufferingSince = 0; t.lastState = 'playing';
        if (recoveryPending) {
          recoveryPending = false;
          recoveryNeeded = false;
          recoverySuccesses += 1;
          if (recoveryWatchdog) window.clearTimeout(recoveryWatchdog);
          recoveryWatchdog = null;
          if (recoveryStableTimer) window.clearTimeout(recoveryStableTimer);
          setRecoveryStats({ state: 'RECOVERED', attempts: recoveryAttemptsTotal, successes: recoverySuccesses, failures: recoveryFailures, lastReason: lastRecoveryReason });
          report('SMART RECOVERY SUCCEEDED', 'Playback resumed after an automatic reconnect.');
          recoveryStableTimer = window.setTimeout(() => {
            consecutiveRecoveryAttempts = 0;
            recoveryExhausted = false;
            setRecoveryStats({ state: 'STABLE', attempts: recoveryAttemptsTotal, successes: recoverySuccesses, failures: recoveryFailures, lastReason: lastRecoveryReason });
          }, 20000);
        }
        setHealth(prev => ({ ...prev, connection: 'PASS', firstFrame: 'PASS', stability: t.rebufferCount > 0 ? 'WARNING' : 'PASS', playingCount: prev.playingCount + 1, error: '' }));
        if (mode === 'hls') setHlsDiagnostics(prev => ({ ...prev, nativePlayback: 'PLAYING', lastMediaEvent: 'playing', mediaErrorCode: '—', mediaErrorMessage: '—' }));
        report('PLAYING — video frames are being presented');
      },
      waiting: () => {
        const now = performance.now(), t = telemetryRef.current;
        if (t.lastState === 'playing' && t.playingSince) t.playingMs += now - t.playingSince;
        if (t.lastState !== 'buffering') {
          t.bufferingSince = now;
          if (t.firstPlayAt) t.rebufferCount += 1;
        }
        t.playingSince = 0; t.lastState = 'buffering';
        setHealth(prev => ({ ...prev, bufferingCount: prev.bufferingCount + 1, stability: 'WARNING' }));
        if (mode === 'hls') setHlsDiagnostics(prev => ({ ...prev, nativePlayback: 'BUFFERING', lastMediaEvent: 'waiting' }));
        report('BUFFERING — waiting for media data', 'Playback buffer is temporarily empty; check buffer depth and transfer speed.');
        if (t.firstPlayAt && !video.paused && !starvationTimer && !recoveryPending) {
          starvationTimer = window.setTimeout(checkStarvation, STARVATION_WAIT_MS);
        }
      },
      stalled: () => { setHealth(prev => ({ ...prev, stallCount: prev.stallCount + 1, stability: 'WARNING' })); report('NETWORK STALLED — browser is waiting for data', 'Possible upstream/network delay; compare with transfer speed and buffer metrics.'); },
      suspend: () => log('Browser suspended loading'),
      emptied: () => log('Media element emptied'),
      error: () => {
        const e = video.error;
        const mediaErrorNames = { 1: 'MEDIA_ERR_ABORTED', 2: 'MEDIA_ERR_NETWORK', 3: 'MEDIA_ERR_DECODE', 4: 'MEDIA_ERR_SRC_NOT_SUPPORTED' };
        const reason = e ? 'code=' + e.code + ' (' + (mediaErrorNames[e.code] || 'UNKNOWN') + ') · message=' + (e.message || 'not provided by browser') : 'No MediaError details';
        if (mode === 'hls') setHlsDiagnostics(prev => ({ ...prev, nativePlayback: 'FAILED', mediaErrorCode: e ? e.code + ' · ' + (mediaErrorNames[e.code] || 'UNKNOWN') : 'Unavailable', mediaErrorMessage: e?.message || 'Safari did not expose a detailed message', lastMediaEvent: 'error' }));
        setHealth(prev => ({ ...prev, connection: 'FAIL', stability: 'FAIL', error: reason }));
        report('BROWSER MEDIA ERROR', reason);
        if (e?.code === 2 || e?.code === 4) scheduleAutoRecovery('Browser media network error: ' + reason);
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

    if (mode === 'hls') {
      (async () => {
        const probeStarted = performance.now();
        try {
          const response = await fetch(url, { method: 'GET', headers: { Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, */*' }, cache: 'no-store' });
          const body = await response.text();
          const elapsed = Math.round(performance.now() - probeStarted);
          const lines = body.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
          const valid = lines[0] === '#EXTM3U';
          const resources = lines.filter(line => !line.startsWith('#'));
          const segmentCount = lines.filter(line => !line.startsWith('#') && /\.(ts|m4s|aac|mp4)(?:[?#]|$)/i.test(line)).length;
          const firstResource = resources[0] || '';
          const firstResourceType = !firstResource ? 'No media URI found' : /\.m3u8(?:[?#]|$)/i.test(firstResource) ? 'Variant playlist (.m3u8)' : /\.(ts|m4s|aac|mp4)(?:[?#]|$)/i.test(firstResource) ? 'Media segment' : 'Unrecognized URI';
          const playlistType = lines.some(line => line.startsWith('#EXT-X-STREAM-INF')) ? 'Master / variant playlist' : lines.some(line => line.startsWith('#EXTINF')) ? 'Media playlist' : 'Unknown / invalid playlist';
          setHlsDiagnostics(prev => ({ ...prev, manifestStatus: 'HTTP ' + response.status, manifestContentType: response.headers.get('content-type') || 'not provided', manifestElapsedMs: elapsed + ' ms', manifestValid: valid ? 'YES' : 'NO', playlistType, segmentCount, firstResourceType, probeError: !response.ok ? 'Manifest request returned HTTP ' + response.status : !valid ? 'Response body does not start with #EXTM3U; likely wrong route or upstream error.' : '—' }));
          log('HLS manifest preflight', 'HTTP ' + response.status + ' · ' + (response.headers.get('content-type') || 'no content-type') + ' · ' + elapsed + ' ms · valid=' + valid + ' · ' + playlistType);
          if (!response.ok || !valid) report('HLS MANIFEST CHECK FAILED', 'HTTP ' + response.status + ' · valid M3U8=' + valid + ' · content-type=' + (response.headers.get('content-type') || 'missing'));
          else if (!resources.length) report('HLS MANIFEST HAS NO MEDIA URI', 'The playlist is valid text but contains no variant or media segment URI.');
        } catch (error) {
          const message = error?.message || String(error);
          setHlsDiagnostics(prev => ({ ...prev, manifestStatus: 'No response', manifestElapsedMs: Math.round(performance.now() - probeStarted) + ' ms', manifestValid: 'UNKNOWN', probeError: message + ' (possible CORS/network/TLS failure in JavaScript preflight)' }));
          log('HLS manifest preflight failed', message + ' · JavaScript fetch cannot distinguish CORS from all network/TLS failures.');
        }
      })();
    }

    if (mode !== 'hls') {
      if (!mpegts.isSupported()) {
        report('MPEG-TS NOT SUPPORTED', 'This browser does not expose the Media Source Extensions required by mpegts.js.');
      } else {
        startMpegtsPlayer(false);
      }
    } else if (Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, lowLatencyMode: true, backBufferLength: 30 });
      hlsRef.current = hls;
      hls.on(Hls.Events.MEDIA_ATTACHED, () => report('HLS media element attached'));
      hls.on(Hls.Events.MANIFEST_LOADING, (_, data) => report('HLS manifest request started', data?.url || url));
      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => report('HLS MANIFEST PARSED', 'levels=' + (data?.levels?.length || 0)));
      hls.on(Hls.Events.LEVEL_LOADED, (_, data) => report('HLS playlist loaded', 'details=' + (data?.details?.fragments?.length || 0) + ' segments'));
      hls.on(Hls.Events.ERROR, (_, data) => { const reason = 'type=' + data.type + ' · details=' + data.details + ' · fatal=' + data.fatal + ' · response=' + (data.response?.code || 'n/a') + ' · ' + (data.reason || ''); setHlsDiagnostics(prev => ({ ...prev, lastMediaEvent: 'hls.js error: ' + data.details, manifestStatus: data.response?.code ? String(data.response.code) : prev.manifestStatus, probeError: data.fatal ? reason : prev.probeError })); if (data.fatal) setHealth(prev => ({ ...prev, connection: 'FAIL', stability: 'FAIL', error: reason })); report('HLS ENGINE ERROR', reason); });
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
      sendRemoteReport('end');
      window.clearInterval(remoteReportTimer);
      window.removeEventListener('pagehide', onPageHide);
      disposed = true;
      window.clearInterval(metricTimer);
      if (recoveryTimer) window.clearTimeout(recoveryTimer);
      if (starvationTimer) window.clearTimeout(starvationTimer);
      if (recoveryWatchdog) window.clearTimeout(recoveryWatchdog);
      if (recoveryStableTimer) window.clearTimeout(recoveryStableTimer);
      window.removeEventListener('offline', onNetworkOffline);
      window.removeEventListener('online', onNetworkOnline);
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
  const getSessionAssessment = () => {
    const seconds = Number.parseInt(telemetry.session, 10) || 0;
    const ratio = Number.parseInt(telemetry.playRatio, 10);
    const recovery = Number.parseFloat(telemetry.recoveryAvg);
    if (!selected || health.firstFrame !== 'PASS') {
      return { level: 'WAITING', title: 'Waiting for playback', detail: 'Start a channel and let it play before copying the final report.' };
    }
    if (health.error || health.connection === 'FAIL' || health.stability === 'FAIL') {
      return { level: 'FAIL', title: 'Playback failure detected', detail: health.error || 'A fatal connection or stability check failed.' };
    }
    if (Number.isFinite(ratio) && ratio < 85) {
      return { level: 'CHECK', title: 'Needs review', detail: 'Playback ratio is below 85%. Check the event timeline and buffering duration.' };
    }
    if ((Number.isFinite(recovery) && recovery > 2) || health.stallCount > 0 || (Number.isFinite(ratio) && ratio < 95)) {
      return { level: 'CHECK', title: 'Playable, but interruptions need review', detail: 'Playback recovered, but there were longer recovery periods, stalls, or a lower playback ratio.' };
    }
    return {
      level: 'GOOD',
      title: 'Good playback · rapid recovery',
      detail: health.bufferingCount > 1
        ? 'Playback is healthy overall. Short buffering events were observed; compare their count and recovery time in the report.'
        : 'No meaningful playback interruption has been detected in this session.'
    };
  };

  const runHlsProxyTest = async () => {
    if (!selected?.stream_id) return;
    setProxyHlsTest({ state: 'RUNNING', result: null, error: '' });
    const testUrl = 'https://jokstream-live-test-audio.onrender.com/diagnostics/hls/' + encodeURIComponent(selected.stream_id);
    try {
      const response = await fetch(testUrl, { headers: { Accept: 'application/json' }, cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok && !payload?.diagnostic) throw new Error(payload?.error || ('Proxy test HTTP ' + response.status));
      setProxyHlsTest({ state: 'COMPLETE', result: payload, error: '' });
      log('HLS proxy test completed', 'HTTP ' + response.status + ' · manifest=' + (payload.manifest?.status ?? 'n/a') + ' · segment=' + (payload.segment?.status ?? 'not tested'));
    } catch (error) {
      const message = error?.message || String(error);
      setProxyHlsTest({ state: 'FAILED', result: null, error: message });
      log('HLS proxy test request failed', message + ' · Check Render relay availability, CORS, or network access.');
    }
  };

  const createShareLink = async () => {
    if (!selected?.stream_id) return;
    const token = (window.crypto?.randomUUID ? window.crypto.randomUUID() : ('share' + Date.now() + Math.random().toString(36).slice(2))).replace(/[^a-zA-Z0-9_-]/g, '');
    const url = new URL(window.location.href);
    url.searchParams.set('share', token);
    url.searchParams.set('channel', String(selected.stream_id));
    url.searchParams.set('name', selected.name || 'Live channel');
    url.searchParams.set('mode', 'hls');
    setShareToken(token);
    setShareLink(url.toString());
    try { await navigator.clipboard.writeText(url.toString()); setStatus('Private iPhone test link copied — send it to your friend'); }
    catch { setStatus('Test link created — copy it from the link box below'); }
  };

  const copyDiagnostics = async () => {
    const assessment = getSessionAssessment();
    const report = {
      testPurpose: 'Smart Recovery validation. Record whether this run is one-viewer or a shared multi-viewer test separately.',
      reportScope: 'This report covers this browser/device only. Other viewers must share their own report; no remote device telemetry is collected automatically.',
      assessment,
      channel: selected ? { name: selected.name, stream_id: selected.stream_id, category: selected.category_name || selected.category_id } : null,
      mode, status, metrics, health, telemetry, networkIntelligence, recovery: recoveryStats, starvation: starvationStats, hlsProxyTest: proxyHlsTest, hlsDiagnostics: mode === 'hls' ? { ...hlsDiagnostics, note: 'On native iOS Safari, JavaScript cannot reliably read the HTTP status of each internally fetched media segment. Manifest preflight and native media events are reported separately.' } : null, events,
      browser: navigator.userAgent,
      timestamp: new Date().toISOString(),
      note: 'Copy this report while playback is running or just after the test. Closing the page after copying is expected and must not be counted as a playback failure.'
    };
    const text = JSON.stringify(report, null, 2);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const copied = document.execCommand('copy');
        area.remove();
        if (!copied) throw new Error('Clipboard unavailable');
      }
      setStatus('Full diagnostics copied — ready to send');
    } catch {
      setStatus('Could not copy automatically — try again or select the report manually');
    }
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
            <button onClick={runHlsProxyTest} disabled={!selected || proxyHlsTest.state === 'RUNNING'}>{proxyHlsTest.state === 'RUNNING' ? 'Testing proxy…' : 'Run HLS Proxy Test'}</button>
          </div>
        </div>
        <video ref={videoRef} controls playsInline preload="none" />
        <div className="lab-status"><span className={status.startsWith('PLAYING') ? 'live-dot ok' : 'live-dot'} />{status}</div>
        <div className="lab-player-foot"><span>Sound enabled · tap the video Play button to start audio playback</span><button onClick={() => selected && setRetryKey(value => value + 1)}>Retry channel</button></div>
        <div className="lab-share-box">
          <div><strong>Private iPhone test</strong><small>One link for your friend. Playback reports are sent automatically to your private report dashboard; no copy/paste is needed.</small></div>
          <button onClick={createShareLink} disabled={!selected}>Create & copy iPhone HLS link</button>
          {shareLink && <input readOnly value={shareLink} onFocus={e => e.currentTarget.select()} aria-label="Private test link" />}
          {shareToken && <small>Share token created. Keep the report dashboard link private.</small>}
        </div>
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
          <div className="lab-panel-head"><div><span className="lab-eyebrow">LIVE ANALYSIS</span><h2>Diagnostics</h2></div><button onClick={copyDiagnostics} disabled={!selected}>Copy all report</button></div>
          <div className={'lab-assessment ' + getSessionAssessment().level.toLowerCase()}><div><small>AUTOMATIC SESSION ASSESSMENT</small><strong>{getSessionAssessment().title}</strong></div><p>{getSessionAssessment().detail}</p></div>
          <div className="lab-event-title">HLS proxy path test <span>Catalog ID → test relay → test Worker manifest → first media resource</span></div>
          <div className="lab-health-grid">
            <div><small>PROXY TEST</small><strong>{proxyHlsTest.state}</strong></div>
            <div><small>MANIFEST HTTP</small><strong>{proxyHlsTest.result?.manifest?.status ?? '—'}</strong></div>
            <div><small>MANIFEST TYPE</small><strong>{proxyHlsTest.result?.manifest?.contentType ?? '—'}</strong></div>
            <div><small>MANIFEST VALID</small><strong>{proxyHlsTest.result?.manifest?.valid == null ? '—' : (proxyHlsTest.result.manifest.valid ? 'YES' : 'NO')}</strong></div>
            <div><small>PLAYLIST URI COUNT</small><strong>{proxyHlsTest.result?.manifest?.resourceCount ?? '—'}</strong></div>
            <div><small>FIRST RESOURCE HTTP</small><strong>{proxyHlsTest.result?.segment?.status ?? '—'}</strong></div>
            <div><small>FIRST RESOURCE TYPE</small><strong>{proxyHlsTest.result?.segment?.contentType ?? '—'}</strong></div>
            <div><small>FIRST RESOURCE BYTES</small><strong>{proxyHlsTest.result?.segment?.bytesRead ?? '—'}</strong></div>
            <div className="wide"><small>PROXY TEST DETAIL</small><strong>{proxyHlsTest.error || proxyHlsTest.result?.summary || 'Choose a channel and press Run HLS Proxy Test.'}</strong></div>
          </div>
          {mode === 'hls' && <><div className="lab-event-title">HLS compatibility diagnostics <span>Manifest probe + browser media events</span></div><div className="lab-health-grid"><div><small>PLAYBACK ENGINE</small><strong>{hlsDiagnostics.engine}</strong></div><div><small>MANIFEST HTTP</small><strong>{hlsDiagnostics.manifestStatus}</strong></div><div><small>MANIFEST CONTENT TYPE</small><strong>{hlsDiagnostics.manifestContentType}</strong></div><div><small>MANIFEST RESPONSE TIME</small><strong>{hlsDiagnostics.manifestElapsedMs}</strong></div><div><small>VALID M3U8 PLAYLIST</small><strong>{hlsDiagnostics.manifestValid}</strong></div><div><small>PLAYLIST TYPE</small><strong>{hlsDiagnostics.playlistType}</strong></div><div><small>MEDIA SEGMENTS FOUND</small><strong>{hlsDiagnostics.segmentCount}</strong></div><div><small>FIRST RESOURCE TYPE</small><strong>{hlsDiagnostics.firstResourceType}</strong></div><div><small>NATIVE PLAYBACK STATE</small><strong>{hlsDiagnostics.nativePlayback}</strong></div><div><small>LAST MEDIA EVENT</small><strong>{hlsDiagnostics.lastMediaEvent}</strong></div><div><small>BROWSER MEDIA ERROR</small><strong>{hlsDiagnostics.mediaErrorCode}</strong></div><div className="wide"><small>MEDIA ERROR DETAIL / PREFLIGHT ERROR</small><strong>{hlsDiagnostics.mediaErrorMessage} · {hlsDiagnostics.probeError}</strong></div></div></>}
          <div className="lab-metrics">
            {Object.entries(metrics).map(([key, value]) => <div key={key}><small>{key.replace(/[A-Z]/g, x => ' ' + x).toUpperCase()}</small><strong>{value}</strong></div>)}
          </div>
          <div className="lab-event-title">Smart recovery <span>Automatic reconnect diagnostics</span></div>
          <div className="lab-health-grid">
            <div><small>RECOVERY STATE</small><strong>{recoveryStats.state}</strong></div>
            <div><small>AUTO RETRY ATTEMPTS</small><strong>{recoveryStats.attempts}</strong></div>
            <div><small>SUCCESSFUL RECOVERIES</small><strong>{recoveryStats.successes}</strong></div>
            <div><small>FAILED RECOVERY ATTEMPTS</small><strong>{recoveryStats.failures}</strong></div>
            <div className="wide"><small>LAST RECOVERY REASON</small><strong>{recoveryStats.lastReason}</strong></div>
          </div>
          <div className="lab-event-title">Smart starvation guard <span>Stage 3C · bounded intervention</span></div>
          <div className="lab-health-grid">
            <div><small>STARVATION RECONNECTS</small><strong>{starvationStats.interventions} / {starvationStats.max}</strong></div>
            <div><small>COOLDOWN</small><strong>{starvationStats.cooldownSeconds}s</strong></div>
            <div className="wide"><small>LAST TRIGGER</small><strong>{starvationStats.lastTrigger}</strong></div>
          </div>
          <div className="lab-event-title">Session performance <span>Live measurements</span></div>
          <div className="lab-health-grid">
            <div><small>STARTUP TIME</small><strong>{telemetry.startup}</strong></div>
            <div><small>PLAYBACK RATIO</small><strong>{telemetry.playRatio}</strong></div>
            <div><small>BUFFER AHEAD · CURRENT</small><strong>{telemetry.bufferAhead}</strong></div>
            <div><small>BUFFER AHEAD · MIN / AVG / MAX</small><strong>{telemetry.bufferMin} / {telemetry.bufferAvg} / {telemetry.bufferMax}</strong></div>
            <div><small>LOW BUFFER SAMPLES · UNDER 2S</small><strong>{telemetry.lowBufferSamples}</strong></div>
            <div><small>REBUFFER EVENTS</small><strong>{telemetry.rebuffering}</strong></div>
            <div><small>PLAYING TIME</small><strong>{telemetry.playingTime}</strong></div>
            <div><small>BUFFERING TIME</small><strong>{telemetry.bufferingTime}</strong></div>
            <div><small>RECOVERY AVG / MAX</small><strong>{telemetry.recoveryAvg} / {telemetry.recoveryMax}</strong></div>
            <div><small>LAST RECOVERY</small><strong>{telemetry.lastRecovery}</strong></div>
            <div><small>NETWORK TYPE</small><strong>{telemetry.network}</strong></div>
            <div><small>DOWNLINK / RTT</small><strong>{telemetry.downlink} / {telemetry.rtt}</strong></div>
            <div><small>DATA SAVER</small><strong>{telemetry.saveData}</strong></div>
            <div><small>LOAD TEST</small><strong>{telemetry.loadTest}</strong></div>
          </div>
          <div className="lab-event-title">Weak Network Intelligence <span>Stage 2 · adaptive analysis</span></div>
          <div className="lab-health-grid"><div><small>NETWORK CLASS</small><strong>{networkIntelligence.level}</strong></div><div><small>RECENT BUFFER AVG</small><strong>{networkIntelligence.averageBuffer}</strong></div><div><small>QUALITY ADAPTATION</small><strong>{mode === 'hls' ? 'HLS mode · levels checked in manifest' : 'Not available for fixed-bitrate TS'}</strong></div><div><small>RECOMMENDATION</small><strong>{networkIntelligence.advice}</strong></div></div>
          <div className="lab-event-title">Automatic checks <span>Single-viewer session</span></div>
          <div className="lab-health-grid"><div><small>STAGE 1 · CONNECTION</small><strong>{health.connection}</strong></div><div><small>STAGE 2 · FIRST FRAME</small><strong>{health.firstFrame}</strong></div><div><small>STAGE 3 · STABILITY</small><strong>{health.stability}</strong></div><div><small>PLAY / BUFFER / STALL</small><strong>{health.playingCount} / {health.bufferingCount} / {health.stallCount}</strong></div></div>
          {health.error && <div className="lab-error">Failure reason: {health.error}</div>}
          <div className="lab-event-title">Event timeline <span>{events.length} events</span></div>
          <div className="lab-event-list">{events.map((event, i) => <div className="lab-event" key={i}><time>{event.time}</time><strong>{event.message}</strong>{event.detail && <small>{event.detail}</small>}</div>)}{!events.length && <div className="lab-empty">Player events will appear here.</div>}</div>
          <p className="lab-note">Stage 2 currently classifies sustained buffer conditions with a rolling 12-second window and confirmation hysteresis; it does not restart the player, alter source requests, or change stream quality. Session metrics describe this browser only. One viewer validates playback quality, not multi-viewer capacity. Network API fields may be unavailable on some browsers. Reports omit provider credentials and raw upstream stream URLs.</p>
        </div>
      </section>
      <footer className="lab-footer">Separate test page · Main JOKSTREAM pages are unchanged</footer>
    </main>
  );
}
