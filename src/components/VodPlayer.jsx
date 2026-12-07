import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';

export default function VodPlayer({ src, format = '', subtitles = [] }) {
  const videoRef = useRef(null);
  const engineRef = useRef(null);
  const [status, setStatus] = useState('Preparing video…');
  const [subtitleChoice, setSubtitleChoice] = useState('off');
  const [diagnostic, setDiagnostic] = useState(null);
  const [diagnosticBusy, setDiagnosticBusy] = useState(false);
  const [copyState, setCopyState] = useState('');
  const tracks = Array.isArray(subtitles)
    ? subtitles.filter(track => track && (track.src || track.url))
    : [];

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return undefined;
    let disposed = false;
    let engine = null;
    const cleanup = () => {
      if (!engine) return;
      try { engine.destroy?.(); } catch {}
      try { engine.pause?.(); } catch {}
      try { engine.unload?.(); } catch {}
      try { engine.detachMediaElement?.(); } catch {}
      engine = null;
      engineRef.current = null;
    };
    const report = value => { if (!disposed) setStatus(value); };

    const start = async () => {
      if (disposed) return;
      const absoluteSrc = new URL(String(src), window.location.href).toString();
      const source = absoluteSrc.toLowerCase();
      const ext = String(format || '').toLowerCase();
      const isHls = ext === 'm3u8' || /\.m3u8(?:$|[?#])/.test(source);
      const isTransportStream = ext === 'ts' || /\.ts(?:$|[?#])/.test(source) || /_ts(?:$|[?#])/.test(source) || /mpegts/.test(source);

      if (isHls && Hls.isSupported()) {
        report('Loading HLS stream…');
        engine = new Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 45 });
        engineRef.current = engine;
        engine.on(Hls.Events.ERROR, (_event, data) => {
          if (data?.fatal) report('HLS playback error: ' + (data.details || data.type || 'unknown error'));
        });
        engine.loadSource(absoluteSrc);
        engine.attachMedia(video);
      } else if (isTransportStream && mpegts.isSupported()) {
        report('Loading MPEG-TS stream…');
        engine = mpegts.createPlayer({ type: 'mpegts', isLive: false, url: absoluteSrc }, {
          enableWorker: true, enableStashBuffer: true, stashInitialSize: 256 * 1024,
          lazyLoad: false, autoCleanupSourceBuffer: true
        });
        engineRef.current = engine;
        engine.on(mpegts.Events.ERROR, (type, detail, info) => {
          const statusCode = info?.code || info?.status || info?.response?.code;
          report('MPEG-TS playback error: ' + [type, detail, statusCode ? 'HTTP ' + statusCode : '', info?.msg].filter(Boolean).join(' / '));
        });
        engine.attachMediaElement(video);
        engine.load();
      } else {
        report(['avi','mkv','wmv','flv'].includes(ext)
          ? 'Trying native playback for .' + ext + '…'
          : 'Using native browser playback…');
        video.src = absoluteSrc;
        video.load();
      }

      try {
        await video.play();
        report('Playing');
      } catch {
        report('Ready. Tap Play to start video and sound.');
      }
    };

    const onPlaying = () => report('Playing');
    const onWaiting = () => report('Buffering…');
    const onError = () => {
      const ext = String(format || '').toLowerCase();
      const code = video.error?.code;
      const detail = code === 3 ? 'decoder rejected the video/audio codec' : code === 4 ? 'source format or MIME type is unsupported' : 'media request failed';
      report(['avi','mkv','wmv','flv'].includes(ext)
        ? 'Native playback could not decode .' + ext + ' (' + detail + '). A browser-side demux/decode fallback is not installed yet.'
        : 'Browser could not play this source (' + detail + ').');
    };
    video.addEventListener('playing', onPlaying);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('error', onError);
    start();

    return () => {
      disposed = true;
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('error', onError);
      cleanup();
      video.removeAttribute('src');
      video.load();
    };
  }, [src, format]);


  const runDiagnostics = async () => {
    if (!src || diagnosticBusy) return;
    setDiagnosticBusy(true);
    setCopyState('');
    const startedAt = new Date().toISOString();
    const absolute = new URL(String(src), window.location.href);
    const video = videoRef.current;
    const result = {
      test: 'VISTORA VOD player diagnostics',
      startedAt,
      sourcePath: absolute.pathname,
      declaredFormat: String(format || '').toLowerCase() || 'not supplied',
      browser: {
        userAgent: navigator.userAgent,
        mediaSource: typeof window.MediaSource !== 'undefined',
        webCodecsVideoDecoder: typeof window.VideoDecoder !== 'undefined',
        webCodecsAudioDecoder: typeof window.AudioDecoder !== 'undefined',
        audioWorklet: typeof window.AudioWorkletNode !== 'undefined',
        canPlayMp4H264Aac: video ? video.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"') : 'unknown',
        canPlayWebmVp9Opus: video ? video.canPlayType('video/webm; codecs="vp9, opus"') : 'unknown',
        mediaSourceMp4H264Aac: !!window.MediaSource?.isTypeSupported?.('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')
      },
      subtitles: tracks.map(track => ({
        label: track.label || track.language || 'unnamed',
        language: track.language || track.srclang || 'unknown',
        hasSource: !!(track.src || track.url)
      })),
      playerAtTest: {
        paused: video?.paused ?? null,
        readyState: video?.readyState ?? null,
        networkState: video?.networkState ?? null,
        mediaErrorCode: video?.error?.code ?? null,
        mediaErrorMessage: video?.error?.message || null
      },
      requests: {}
    };
    try {
      const head = await fetch(absolute.href, {
        method: 'HEAD',
        cache: 'no-store',
        credentials: 'same-origin',
        signal: AbortSignal.timeout(12000)
      });
      result.requests.head = {
        status: head.status,
        ok: head.ok,
        contentType: head.headers.get('content-type'),
        contentLength: head.headers.get('content-length'),
        acceptRanges: head.headers.get('accept-ranges'),
        contentRange: head.headers.get('content-range'),
        finalPath: (() => { try { return new URL(head.url).pathname; } catch { return null; } })(),
        redirected: head.redirected
      };
    } catch (error) {
      result.requests.head = { error: error?.name + ': ' + (error?.message || String(error)) };
    }
    try {
      const response = await fetch(absolute.href, {
        method: 'GET',
        headers: { Range: 'bytes=0-63' },
        cache: 'no-store',
        credentials: 'same-origin',
        signal: AbortSignal.timeout(15000)
      });
      const reader = response.body?.getReader();
      let bytes = new Uint8Array();
      if (reader) {
        const first = await reader.read();
        if (first.value) bytes = first.value.slice(0, 256);
        await reader.cancel().catch(() => {});
      }
      const ascii = Array.from(bytes.slice(0, 16)).map(value => value >= 32 && value <= 126 ? String.fromCharCode(value) : '.').join('');
      let signature = 'unknown / not enough bytes';
      if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'AVI ') signature = 'AVI (RIFF)';
      else if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) signature = 'Matroska / WebM (EBML)';
      else if (bytes.length >= 8 && String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp') signature = 'ISO Base Media (MP4/MOV family)';
      else if (bytes.length >= 189 && bytes[0] === 0x47 && bytes[188] === 0x47) signature = 'MPEG Transport Stream';
      result.requests.range = {
        status: response.status,
        ok: response.ok,
        isPartialContent: response.status === 206,
        contentType: response.headers.get('content-type'),
        contentLength: response.headers.get('content-length'),
        acceptRanges: response.headers.get('accept-ranges'),
        contentRange: response.headers.get('content-range'),
        finalPath: (() => { try { return new URL(response.url).pathname; } catch { return null; } })(),
        redirected: response.redirected,
        bytesRead: bytes.length,
        signature,
        firstBytesAscii: ascii,
        errorPreview: !response.ok ? new TextDecoder().decode(bytes).slice(0, 1000) : null
      };
    } catch (error) {
      result.requests.range = { error: error?.name + ': ' + (error?.message || String(error)) };
    }
    const headStatus = result.requests.head?.status;
    const rangeStatus = result.requests.range?.status;
    result.assessment = [];
    if (headStatus && headStatus >= 400) result.assessment.push('The media URL or gateway returned an HTTP error before playback.');
    if (rangeStatus && rangeStatus >= 400) result.assessment.push('The byte-range request failed at the gateway/provider layer; this is not a codec diagnosis.');
    if (rangeStatus === 200) result.assessment.push('The server ignored the Range request and returned HTTP 200; large-file seeking may be inefficient.');
    if (rangeStatus === 206) result.assessment.push('HTTP byte-range access works for this source.');
    if (result.requests.range?.signature?.startsWith('AVI') || result.requests.range?.signature?.startsWith('Matroska')) result.assessment.push('The source container is AVI/MKV-family. This browser player currently has no demux/decode fallback, so native playback depends on the codecs and browser support.');
    if (result.subtitles.length === 0) result.assessment.push('The application did not pass any subtitle tracks to the player for this title.');
    result.note = 'Container signature does not reveal the internal video/audio codecs. A successful HTTP test does not guarantee that the browser can decode the file.';
    result.durationMs = Date.now() - new Date(startedAt).getTime();
    setDiagnostic(result);
    setDiagnosticBusy(false);
  };

  const copyDiagnostics = async () => {
    if (!diagnostic) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(diagnostic, null, 2));
      setCopyState('Report copied');
    } catch {
      setCopyState('Copy unavailable in this browser');
    }
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video?.textTracks) return;
    Array.from(video.textTracks).forEach((track, index) => {
      track.mode = subtitleChoice !== 'off' && index === Number(subtitleChoice) ? 'showing' : 'disabled';
    });
  }, [subtitleChoice, tracks.length, src]);

  return (
    <div className="vod-player">
      <div className="vod-video-frame">
        <video ref={videoRef} controls playsInline preload="metadata">
          {tracks.map((track, index) => (
            <track key={track.id || index} kind="subtitles" src={track.src || track.url}
              srcLang={track.language || track.srclang || 'und'}
              label={track.label || track.language || 'Subtitle ' + (index + 1)}
              default={!!track.default} />
          ))}
        </video>
        <p className="vod-player-status" role="status">{status}</p>
      </div>
      {tracks.length > 0 ? (
        <label className="vod-subtitle-picker">
          <span>Subtitles</span>
          <select value={subtitleChoice} onChange={event => setSubtitleChoice(event.target.value)} aria-label="Subtitle language">
            <option value="off">Off</option>
            {tracks.map((track, index) => (
              <option key={track.id || index} value={String(index)}>
                {track.label || track.language || 'Subtitle ' + (index + 1)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="vod-subtitle-empty">No subtitle tracks were supplied for this title.</p>
      )}
      <section className="vod-diagnostic-panel" style={{ marginTop: 12, padding: 12, border: '1px solid #66501c', borderRadius: 10, background: '#11100c', color: '#e8dfc7' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 13 }}>Player test</strong>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="outline-button" disabled={diagnosticBusy} onClick={runDiagnostics}>
              {diagnosticBusy ? 'Testing…' : 'Run test'}
            </button>
            {diagnostic && <button type="button" className="outline-button" onClick={copyDiagnostics}>Copy report</button>}
          </div>
        </div>
        {diagnostic && (
          <div style={{ marginTop: 10 }}>
            {diagnostic.assessment.map((line, index) => <p key={index} style={{ margin: '5px 0', fontSize: 12 }}>{line}</p>)}
            <pre style={{ marginTop: 8, maxHeight: 260, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 10, lineHeight: 1.45, color: '#d8d0bc' }}>{JSON.stringify(diagnostic, null, 2)}</pre>
            {copyState && <p style={{ fontSize: 11, margin: '6px 0 0' }}>{copyState}</p>}
          </div>
        )}
      </section>
    </div>
  );
}
