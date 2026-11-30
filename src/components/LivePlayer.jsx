import React, { useEffect, useRef, useState } from 'react';
import mpegts from 'mpegts.js';
import './LivePlayer.css';

const API = 'https://jokstream-api.abdonarjah.workers.dev';

/**
 * Dedicated live-TV player for the current Tuliprox MPEG-TS endpoint.
 * Do not pass a .ts URL to hls.js: HLS requires a real .m3u8 manifest.
 */
export default function LivePlayer({ channel, onStatus }) {
  const videoRef = useRef(null);
  const engineRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('Preparing live stream…');

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel?.id) return undefined;
    let disposed = false;
    const url = API + '/stream/live/' + encodeURIComponent(channel.id) + '.ts';

    const report = message => {
      if (disposed) return;
      setStatus(message);
      onStatus?.(message);
    };
    const cleanup = () => {
      const engine = engineRef.current;
      engineRef.current = null;
      if (!engine) return;
      try { engine.pause(); } catch {}
      try { engine.unload(); } catch {}
      try { engine.detachMediaElement(); } catch {}
      try { engine.destroy(); } catch {}
    };
    const onPlaying = () => report('Playing live');
    const onWaiting = () => report('Buffering live stream…');
    const onStalled = () => report('Stream stalled while waiting for data.');
    const onVideoError = () => {
      const e = video.error;
      report('Browser video error' + (e ? ' (code ' + e.code + ')' : '') + '.');
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('stalled', onStalled);
    video.addEventListener('error', onVideoError);

    cleanup();
    video.removeAttribute('src');
    video.load();

    if (!mpegts.isSupported()) {
      report('This browser does not support Media Source Extensions required for MPEG-TS.');
    } else {
      report('Connecting to ' + channel.name + ' via MPEG-TS…');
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
        const parts = [type, detail, info?.code, info?.msg].filter(Boolean).map(String);
        report('MPEG-TS error: ' + (parts.join(' / ') || 'unknown error') +
          '. No HLS fallback was attempted because this channel URL is .ts, not .m3u8.');
      });
      engine.on(mpegts.Events.LOADING_COMPLETE, () => {
        if (!disposed) report('The stream ended or the server closed the connection.');
      });
      engine.on(mpegts.Events.MEDIA_INFO, info => {
        if (!disposed) {
          const tracks = [info?.videoCodec, info?.audioCodec].filter(Boolean).join(' + ');
          report(tracks ? 'Stream data received (' + tracks + '); waiting for playback…' : 'Stream data received; waiting for playback…');
        }
      });
      try {
        engine.attachMediaElement(video);
        engine.load();
        engine.play().catch(err => {
          if (!disposed) report('Playback could not start: ' + (err?.message || 'tap Play on the video controls.'));
        });
      } catch (err) {
        report('Could not initialize MPEG-TS: ' + (err?.message || 'unknown error') + '.');
      }
    }

    return () => {
      disposed = true;
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('stalled', onStalled);
      video.removeEventListener('error', onVideoError);
      cleanup();
      video.removeAttribute('src');
      video.load();
    };
  }, [channel?.id, attempt, channel?.name, onStatus]);

  return (
    <div className="jok-live-player">
      <video ref={videoRef} controls playsInline autoPlay preload="none" />
      <div className="jok-live-player-actions">
        <span role="status">{status}</span>
        <button type="button" onClick={() => setAttempt(value => value + 1)}>
          <span aria-hidden="true">↻</span> Retry channel
        </button>
      </div>
    </div>
  );
}
