import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';

export default function VodPlayer({ src, format = '', subtitles = [] }) {
  const videoRef = useRef(null);
  const engineRef = useRef(null);
  const [status, setStatus] = useState('Preparing video…');
  const [subtitleChoice, setSubtitleChoice] = useState('off');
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
      const isHls = ext === 'm3u8' || /\\.m3u8(?:$|[?#])/.test(source);
      const isTransportStream = ext === 'ts' || /\\.ts(?:$|[?#])/.test(source) || /_ts(?:$|[?#])/.test(source) || /mpegts/.test(source);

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

  useEffect(() => {
    const video = videoRef.current;
    if (!video?.textTracks) return;
    Array.from(video.textTracks).forEach((track, index) => {
      track.mode = subtitleChoice !== 'off' && index === Number(subtitleChoice) ? 'showing' : 'disabled';
    });
  }, [subtitleChoice, tracks.length, src]);

  return (
    <div className="vod-player">
      <video ref={videoRef} controls playsInline preload="metadata">
        {tracks.map((track, index) => (
          <track key={track.id || index} kind="subtitles" src={track.src || track.url}
            srcLang={track.language || track.srclang || 'und'}
            label={track.label || track.language || 'Subtitle ' + (index + 1)}
            default={!!track.default} />
        ))}
      </video>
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
      <p className="vod-player-status" role="status">{status}</p>
    </div>
  );
}
