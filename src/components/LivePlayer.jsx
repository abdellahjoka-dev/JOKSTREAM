import React, { useEffect, useRef, useState } from 'react';
import mpegts from 'mpegts.js';
import Hls from 'hls.js';
import './LivePlayer.css';

const API = 'https://jokstream-api.abdonarjah.workers.dev';

/**
 * Dedicated live-TV player. It is intentionally isolated from VOD/series playback.
 * MPEG-TS is attempted first (the current Tuliprox live path); HLS is a fallback
 * if the TS engine reports a fatal stream error.
 */
export default function LivePlayer({ channel, onStatus }) {
  const videoRef = useRef(null);
  const engineRef = useRef(null);
  const hlsRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel?.id) return undefined;
    let disposed = false;
    let hlsFallbackStarted = false;
    const url = API + '/stream/live/' + encodeURIComponent(channel.id) + '.ts';
    const report = message => {
      if (disposed) return;
      setError(message || '');
      onStatus?.(message || '');
    };
    const cleanupEngines = () => {
      try { hlsRef.current?.destroy(); } catch {}
      hlsRef.current = null;
      try {
        engineRef.current?.pause();
        engineRef.current?.unload();
        engineRef.current?.detachMediaElement();
        engineRef.current?.destroy();
      } catch {}
      engineRef.current = null;
    };
    const onPlaying = () => report('');
    const onWaiting = () => report('Buffering live stream…');
    const onVideoError = () => report('Video playback error ' + (video.error?.code || 'unknown') + '.');
    video.addEventListener('playing', onPlaying);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('error', onVideoError);

    const startHlsFallback = () => {
      if (disposed || hlsFallbackStarted) return;
      hlsFallbackStarted = true;
      cleanupEngines();
      if (Hls.isSupported()) {
        report('Trying HLS playback fallback…');
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 30,
          maxBufferLength: 30,
          manifestLoadingMaxRetry: 3,
          levelLoadingMaxRetry: 4
        });
        hlsRef.current = hls;
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (disposed || hlsRef.current !== hls || !data.fatal) return;
          report('HLS error: ' + (data.details || data.type || 'unknown') + '.');
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
          else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
          else report('HLS cannot play this stream. Check the channel source or proxy.');
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!disposed && hlsRef.current === hls) {
            video.play().catch(() => report('Tap the video play button to start the live stream.'));
          }
        });
        hls.loadSource(url);
        hls.attachMedia(video);
        return;
      }
      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = url;
        video.play().catch(() => report('Tap the video play button to start the live stream.'));
      } else {
        report('This browser cannot play HLS. MPEG-TS playback also failed for this channel.');
      }
    };

    report('Connecting to ' + channel.name + '…');
    cleanupEngines();
    video.removeAttribute('src');
    video.load();

    if (!mpegts.isSupported()) {
      startHlsFallback();
    } else {
      const engine = mpegts.createPlayer(
        { type: 'mpegts', isLive: true, url },
        {
          enableWorker: true,
          enableStashBuffer: true,
          stashInitialSize: 128,
          liveBufferLatencyChasing: true,
          liveBufferLatencyMaxLatency: 12,
          liveBufferLatencyMinRemain: 2
        }
      );
      engineRef.current = engine;
      engine.on(mpegts.Events.ERROR, (type, detail, info) => {
        if (disposed || engineRef.current !== engine) return;
        const reason = [type, detail, info?.msg, info?.code].filter(Boolean).map(String).join(' / ');
        report('MPEG-TS error: ' + (reason || 'unknown') + '. Trying HLS fallback…');
        startHlsFallback();
      });
      engine.on(mpegts.Events.LOADING_COMPLETE, () => {
        if (!disposed) report('The live stream ended. You can retry the channel.');
      });
      try {
        engine.attachMediaElement(video);
        engine.load();
        engine.play().catch(() => report('Stream connected. Tap the video play button if playback does not start.'));
      } catch (e) {
        report('Could not initialize MPEG-TS: ' + (e?.message || 'unknown') + '.');
        startHlsFallback();
      }
    }

    return () => {
      disposed = true;
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('error', onVideoError);
      cleanupEngines();
      video.removeAttribute('src');
      video.load();
    };
  }, [channel?.id, attempt, onStatus]);

  return (
    <div className="jok-live-player">
      <video ref={videoRef} controls playsInline autoPlay preload="none" />
      <div className="jok-live-player-actions">
        {error && <span role="status">{error}</span>}
        <button type="button" onClick={() => setAttempt(value => value + 1)}>
          <span aria-hidden="true">↻</span> Retry channel
        </button>
      </div>
    </div>
  );
}
