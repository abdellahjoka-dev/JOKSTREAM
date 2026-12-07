import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';

export default function VodPlayer({ src, subtitles = [] }) {
  const videoRef = useRef(null);
  const engineRef = useRef(null);
  const [status, setStatus] = useState('Preparing video…');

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
      let contentType = '';
      try {
        const response = await fetch(src, { method: 'HEAD', credentials: 'same-origin', cache: 'no-store' });
        contentType = (response.headers.get('content-type') || '').toLowerCase();
        if (!response.ok) {
          report('Video source returned HTTP ' + response.status + '.');
          return;
        }
      } catch {
        report('Could not inspect the video source. Trying browser playback…');
      }
      if (disposed) return;

      const isHls = /mpegurl|\.m3u8/i.test(contentType + ' ' + src);
      const isTransportStream = /mp2t|mpegts|\.ts(?:$|\?)/i.test(contentType + ' ' + src);

      if (isHls && Hls.isSupported()) {
        report('Loading HLS stream…');
        engine = new Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 45 });
        engineRef.current = engine;
        engine.on(Hls.Events.ERROR, (_event, data) => {
          if (data?.fatal) report('HLS playback error: ' + (data.details || data.type || 'unknown error'));
        });
        engine.loadSource(src);
        engine.attachMedia(video);
      } else if (isTransportStream && mpegts.isSupported()) {
        report('Loading MPEG-TS stream…');
        engine = mpegts.createPlayer({ type: 'mpegts', isLive: false, url: src }, {
          enableWorker: true, enableStashBuffer: true, stashInitialSize: 256 * 1024,
          lazyLoad: false, autoCleanupSourceBuffer: true
        });
        engineRef.current = engine;
        engine.on(mpegts.Events.ERROR, (type, detail, info) => {
          report('MPEG-TS playback error: ' + [type, detail, info?.msg].filter(Boolean).join(' / '));
        });
        engine.attachMediaElement(video);
        engine.load();
      } else {
        if (/matroska|x-matroska/i.test(contentType) || /\.mkv(?:$|\?)/i.test(src)) {
          report('The provider returned MKV. This browser may not support this container; a compatible MP4 or HLS source is required.');
        } else {
          report('Using native browser playback…');
        }
        video.src = src;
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
    const onError = () => report('Browser could not decode this video format.');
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
  }, [src]);

  return (
    <div className="vod-player">
      <video ref={videoRef} controls playsInline preload="metadata">
        {subtitles.filter(track => track && (track.src || track.url)).map((track, index) => (
          <track key={track.id || index} kind="subtitles" src={track.src || track.url}
            srcLang={track.language || track.srclang || 'und'}
            label={track.label || track.language || 'Subtitle ' + (index + 1)}
            default={!!track.default} />
        ))}
      </video>
      <p className="vod-player-status" role="status">{status}</p>
    </div>
  );
}
