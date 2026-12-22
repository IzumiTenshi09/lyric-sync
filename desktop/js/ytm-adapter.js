/* ==========================================================================
   Matrix Lyrics Sync v4.1 — Resilient YouTube Music Adapter Layer
   Fixes the broken v4.0 demo-loop YTM sync (which reset lyrics every 15s!).
   Provides 3 resilient sync tiers with honest status badges & drift correction:
   1. Embedded YouTube IFrame API (live elapsed-time, play/pause/seek control,
      detects embed-restricted videos honestly)
   2. Companion / Extension Bridge (BroadcastChannel + window.postMessage +
      URL query params for live music.youtube.com MediaSession sync)
   3. Drift-Corrected Manual Clock (true song duration, play/pause/seek/resync,
      never loops prematurely at 15 seconds)
   ========================================================================== */
(function (global) {
  'use strict';

  const CHANNEL_NAME = 'mls_ytm_bridge';

  function extractYouTubeId(input) {
    if (!input) return '';
    const str = String(input).trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(str)) return str;
    try {
      const url = new URL(str);
      if (url.hostname.includes('youtu.be')) {
        const id = url.pathname.replace(/^\//, '').split('/')[0];
        if (/^[a-zA-Z0-9_-]{11}$/.test(id)) return id;
      }
      if (url.searchParams.has('v')) {
        const id = url.searchParams.get('v');
        if (/^[a-zA-Z0-9_-]{11}$/.test(id)) return id;
      }
      const embedMatch = url.pathname.match(/\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})/);
      if (embedMatch) return embedMatch[1];
    } catch (_) {
      const m = str.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/);
      if (m) return m[1];
    }
    return '';
  }

  function loadYouTubeIframeApi() {
    if (global.YT && global.YT.Player) return Promise.resolve(global.YT);
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
      const prevReady = global.onYouTubeIframeAPIReady;
      const timer = setTimeout(() => reject(new Error('YouTube API load timeout')), 9000);

      global.onYouTubeIframeAPIReady = function () {
        clearTimeout(timer);
        if (typeof prevReady === 'function') prevReady();
        resolve(global.YT);
      };

      if (!existing) {
        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        tag.async = true;
        tag.onerror = () => {
          clearTimeout(timer);
          reject(new Error('Blocked loading YouTube IFrame API'));
        };
        document.head.appendChild(tag);
      }
    });
  }

  function createAdapter(callbacks = {}) {
    const state = {
      active: false,
      tier: 'idle', // 'iframe' | 'bridge' | 'manual' | 'idle'
      title: '',
      artist: '',
      coverUrl: '',
      videoId: '',
      durationSec: 240,
      currentSec: 0,
      lastSyncPerf: performance.now(),
      isPlaying: false,
      canControlTransport: true,
      canSeek: true,
      blockedReason: '',
      lastBridgeHeartbeat: 0
    };

    let ytPlayer = null;
    let pollTimer = null;
    let bridgeChannel = null;
    let containerId = 'ytmIframeMount';

    function emitState() {
      if (typeof callbacks.onState === 'function') {
        callbacks.onState(Object.assign({}, state, { currentSec: getCurrentTimeSec() }));
      }
    }

    function emitTrackChange(meta) {
      if (typeof callbacks.onTrackChange === 'function') {
        callbacks.onTrackChange(meta);
      }
    }

    function emitBadge(label, level) {
      if (typeof callbacks.onBadge === 'function') {
        callbacks.onBadge(label, level);
      }
    }

    function getCurrentTimeSec() {
      if (!state.active) return 0;
      if (state.tier === 'iframe' && ytPlayer && typeof ytPlayer.getCurrentTime === 'function') {
        try {
          const ytTime = Number(ytPlayer.getCurrentTime());
          if (!Number.isNaN(ytTime) && ytTime >= 0) {
            // Smooth interpolation between polls when playing
            if (state.isPlaying && Math.abs(ytTime - state.currentSec) < 1.2) {
              const interp = state.currentSec + (performance.now() - state.lastSyncPerf) / 1000;
              return Math.min(state.durationSec || 9999, Math.max(0, (interp + ytTime) * 0.5));
            }
            return ytTime;
          }
        } catch (_) {}
      }
      if (!state.isPlaying) return state.currentSec;
      const elapsed = state.currentSec + (performance.now() - state.lastSyncPerf) / 1000;
      return state.durationSec > 0 ? Math.min(state.durationSec, Math.max(0, elapsed)) : Math.max(0, elapsed);
    }

    function syncClock(posSec, playing) {
      state.currentSec = Math.max(0, Number(posSec) || 0);
      if (typeof playing === 'boolean') state.isPlaying = playing;
      state.lastSyncPerf = performance.now();
    }

    function startPolling() {
      stopPolling();
      pollTimer = setInterval(() => {
        if (!state.active) return;

        if (state.tier === 'iframe' && ytPlayer && typeof ytPlayer.getCurrentTime === 'function') {
          try {
            const dur = Number(ytPlayer.getDuration());
            if (dur > 0) state.durationSec = dur;
            const pos = Number(ytPlayer.getCurrentTime());
            const pState = ytPlayer.getPlayerState();
            const playing = pState === 1; // PLAYING
            const drift = Math.abs(pos - getCurrentTimeSec());
            if (drift > 0.35 || playing !== state.isPlaying) {
              syncClock(pos, playing);
            }
            if (pState === 0) {
              state.isPlaying = false;
              state.currentSec = state.durationSec;
            }
            emitState();
          } catch (_) {}
        } else if (state.tier === 'bridge') {
          // Warn honestly if companion heartbeat went stale (> 6s)
          if (state.lastBridgeHeartbeat && Date.now() - state.lastBridgeHeartbeat > 6000) {
            emitBadge('Bridge stale — waiting for YT tab', 'warn');
          }
          emitState();
        } else if (state.tier === 'manual') {
          if (state.isPlaying && state.durationSec > 0 && getCurrentTimeSec() >= state.durationSec) {
            state.currentSec = state.durationSec;
            state.isPlaying = false;
          }
          emitState();
        }
      }, 450);
    }

    function stopPolling() {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }

    async function loadVideoEmbed(urlOrId, mountId = 'ytmIframeMount', fallbackTitle = '') {
      containerId = mountId;
      const vid = extractYouTubeId(urlOrId);
      if (!vid) {
        return { ok: false, reason: 'No valid YouTube video ID found in URL' };
      }

      state.active = true;
      state.tier = 'iframe';
      state.videoId = vid;
      state.blockedReason = '';
      state.canControlTransport = true;
      state.canSeek = true;
      state.coverUrl = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
      syncClock(0, false);
      emitBadge('Loading YouTube embed...', 'info');

      try {
        const YT = await loadYouTubeIframeApi();
        const box = document.getElementById('ytmPlayerBox');
        if (box) box.classList.add('active');

        if (ytPlayer && typeof ytPlayer.loadVideoById === 'function') {
          ytPlayer.loadVideoById(vid);
          startPolling();
          return { ok: true, videoId: vid };
        }

        ytPlayer = new YT.Player(containerId, {
          videoId: vid,
          playerVars: {
            autoplay: 1,
            controls: 1,
            rel: 0,
            modestbranding: 1,
            origin: window.location.origin !== 'null' ? window.location.origin : undefined
          },
          events: {
            onReady: (ev) => {
              try {
                const vData = ev.target.getVideoData ? ev.target.getVideoData() : {};
                const dur = ev.target.getDuration ? ev.target.getDuration() : 0;
                if (dur > 0) state.durationSec = dur;
                const title = vData.title || fallbackTitle || `YouTube Track (${vid})`;
                const artist = (vData.author || '').replace(/\s*-\s*Topic$/i, '');
                state.title = title;
                state.artist = artist;
                emitBadge('YT Embed Live', 'live');
                emitTrackChange({
                  title: state.title,
                  artist: state.artist,
                  durationSec: state.durationSec,
                  coverUrl: state.coverUrl,
                  tier: 'iframe'
                });
                startPolling();
              } catch (_) {}
            },
            onStateChange: (ev) => {
              const pState = ev.data;
              const pos = ev.target.getCurrentTime ? ev.target.getCurrentTime() : state.currentSec;
              const dur = ev.target.getDuration ? ev.target.getDuration() : state.durationSec;
              if (dur > 0) state.durationSec = dur;
              if (pState === 1) {
                syncClock(pos, true);
                emitBadge('YT Embed Playing', 'live');
              } else if (pState === 2) {
                syncClock(pos, false);
                emitBadge('YT Embed Paused', 'info');
              } else if (pState === 3) {
                syncClock(pos, false);
                emitBadge('Buffering...', 'info');
              } else if (pState === 0) {
                syncClock(state.durationSec, false);
                emitBadge('Track Ended', 'warn');
              }
              emitState();
            },
            onError: (ev) => {
              // 101 / 150 = owner disabled embedding
              const code = ev.data;
              const blocked = code === 101 || code === 150;
              state.blockedReason = blocked
                ? 'Embedding disabled by owner — switched to Manual Sync'
                : `YouTube embed error (${code}) — switched to Manual Sync`;
              state.tier = 'manual';
              state.canControlTransport = true;
              state.canSeek = true;
              emitBadge(blocked ? 'Embed Blocked — Manual Clock' : `Embed Error (${code})`, 'error');
              emitTrackChange({
                title: fallbackTitle || state.title || `YouTube Track`,
                artist: state.artist || '',
                durationSec: state.durationSec || 240,
                coverUrl: state.coverUrl,
                tier: 'manual',
                blockedReason: state.blockedReason
              });
              startPolling();
            }
          }
        });
        return { ok: true, videoId: vid };
      } catch (err) {
        state.tier = 'manual';
        state.blockedReason = err.message || 'YouTube IFrame API unavailable';
        emitBadge('Embed Unavailable — Manual Clock', 'warn');
        startPolling();
        return { ok: false, reason: state.blockedReason };
      }
    }

    function startManualSync(query, durationSec = 240) {
      const split = global.LyricsEngine ? global.LyricsEngine.splitCombinedTrackArtist(query) : { track: query, artist: '' };
      state.active = true;
      state.tier = 'manual';
      state.title = split.track || query;
      state.artist = split.artist || '';
      state.durationSec = durationSec > 0 ? durationSec : 240;
      state.canControlTransport = true;
      state.canSeek = true;
      state.blockedReason = '';
      state.coverUrl = '';
      syncClock(0, true);
      emitBadge('Manual Sync Clock (Active)', 'warn');
      emitTrackChange({
        title: state.title,
        artist: state.artist,
        durationSec: state.durationSec,
        coverUrl: '',
        tier: 'manual'
      });
      startPolling();
    }

    function handleBridgePayload(payload) {
      if (!payload || typeof payload !== 'object') return;
      if (payload.type && !String(payload.type).startsWith('MLS_YTM')) return;

      const title = payload.title || payload.track || '';
      if (!title) return;
      const artist = (payload.artist || '').replace(/\s*-\s*Topic$/i, '');
      const trackChanged = title !== state.title || artist !== state.artist || state.tier !== 'bridge';

      state.active = true;
      state.tier = 'bridge';
      state.title = title;
      state.artist = artist;
      state.coverUrl = payload.artwork || payload.coverUrl || state.coverUrl || '';
      if (payload.duration > 0) state.durationSec = Number(payload.duration);
      state.canControlTransport = Boolean(payload.canControl);
      state.canSeek = Boolean(payload.canControl);
      state.blockedReason = payload.canControl ? '' : 'Companion read-only (control YT Music tab directly or use offset/resync)';
      state.lastBridgeHeartbeat = Date.now();

      const incomingPos = Number(payload.position ?? payload.currentTime ?? 0);
      const playing = payload.isPlaying !== undefined ? Boolean(payload.isPlaying) : true;
      const drift = Math.abs(incomingPos - getCurrentTimeSec());
      if (trackChanged || drift > 0.45 || playing !== state.isPlaying) {
        syncClock(incomingPos, playing);
      }

      emitBadge(playing ? 'Companion Bridge Live' : 'Companion Bridge Paused', playing ? 'live' : 'info');
      if (trackChanged) {
        emitTrackChange({
          title: state.title,
          artist: state.artist,
          durationSec: state.durationSec,
          coverUrl: state.coverUrl,
          tier: 'bridge'
        });
      }
      startPolling();
      emitState();
    }

    function sendBridgeCommand(cmd, extra = {}) {
      if (!bridgeChannel) return false;
      try {
        bridgeChannel.postMessage(Object.assign({ type: 'MLS_YTM_CMD', command: cmd }, extra));
        return true;
      } catch (_) {
        return false;
      }
    }

    function initListeners() {
      // 1) BroadcastChannel (same-origin tabs / companion extension relay)
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          bridgeChannel = new BroadcastChannel(CHANNEL_NAME);
          bridgeChannel.onmessage = (ev) => handleBridgePayload(ev.data);
        } catch (_) {}
      }

      // 2) window.postMessage (userscript / companion popup / iframe)
      window.addEventListener('message', (ev) => {
        if (!ev.data || typeof ev.data !== 'object') return;
        if (ev.data.type === 'MLS_YTM_STATE' || ev.data.source === 'mls-ytm-bridge') {
          handleBridgePayload(ev.data);
        }
      });

      // 3) URL query parameters (?ytm_url=... or ?ytm_title=...&ytm_artist=...&ytm_pos=...)
      try {
        const params = new URLSearchParams(window.location.search);
        const ytmUrl = params.get('ytm_url') || params.get('yt');
        const ytmTitle = params.get('ytm_title');
        if (ytmUrl) {
          setTimeout(() => loadVideoEmbed(ytmUrl, 'ytmIframeMount', ytmTitle || ''), 450);
        } else if (ytmTitle) {
          setTimeout(() => {
            handleBridgePayload({
              type: 'MLS_YTM_STATE',
              title: ytmTitle,
              artist: params.get('ytm_artist') || '',
              position: Number(params.get('ytm_pos') || 0),
              duration: Number(params.get('ytm_dur') || 240),
              isPlaying: true,
              canControl: false
            });
          }, 450);
        }
      } catch (_) {}
    }

    function togglePlayPause() {
      if (!state.active) return false;
      if (state.tier === 'iframe' && ytPlayer) {
        try {
          if (state.isPlaying) ytPlayer.pauseVideo();
          else ytPlayer.playVideo();
          return true;
        } catch (_) {}
      }
      if (state.tier === 'bridge' && !state.canControlTransport) {
        // Still allow toggling local lyric clock so user can pause/resync honestly
        syncClock(getCurrentTimeSec(), !state.isPlaying);
        sendBridgeCommand(state.isPlaying ? 'play' : 'pause');
        emitState();
        return true;
      }
      syncClock(getCurrentTimeSec(), !state.isPlaying);
      if (state.tier === 'bridge') sendBridgeCommand(state.isPlaying ? 'play' : 'pause');
      emitBadge(state.isPlaying ? 'Manual Clock Playing' : 'Manual Clock Paused', state.isPlaying ? 'warn' : 'info');
      emitState();
      return true;
    }

    function seekTo(targetSec) {
      const clamped = Math.max(0, Math.min(state.durationSec || 9999, Number(targetSec) || 0));
      syncClock(clamped, state.isPlaying);
      if (state.tier === 'iframe' && ytPlayer && typeof ytPlayer.seekTo === 'function') {
        try { ytPlayer.seekTo(clamped, true); } catch (_) {}
      } else if (state.tier === 'bridge') {
        sendBridgeCommand('seek', { position: clamped });
      }
      emitState();
    }

    function resyncToZero() {
      seekTo(0);
      emitBadge('Resynced to 00:00', 'live');
    }

    function setDuration(durSec) {
      if (durSec > 0) {
        state.durationSec = durSec;
        emitState();
      }
    }

    function stop() {
      state.active = false;
      state.tier = 'idle';
      state.isPlaying = false;
      stopPolling();
      if (ytPlayer && typeof ytPlayer.pauseVideo === 'function') {
        try { ytPlayer.pauseVideo(); } catch (_) {}
      }
      emitState();
    }

    function getBridgeSnippet() {
      const appUrl = window.location.origin + window.location.pathname;
      return `// Run in DevTools Console on music.youtube.com (syncs to Matrix Lyrics Sync)\n(function(){const w=window.open('${appUrl}','mls_win');setInterval(()=>{const m=navigator.mediaSession&&navigator.mediaSession.metadata;const v=document.querySelector('video');if(!m||!v||!w)return;w.postMessage({type:'MLS_YTM_STATE',title:m.title,artist:m.artist,artwork:(m.artwork&&m.artwork[0]&&m.artwork[0].src)||'',position:v.currentTime,duration:v.duration||0,isPlaying:!v.paused,canControl:true},'*');},600);})();`;
    }

    initListeners();

    return {
      state,
      extractYouTubeId,
      loadVideoEmbed,
      startManualSync,
      handleBridgePayload,
      togglePlayPause,
      seekTo,
      resyncToZero,
      setDuration,
      getCurrentTimeSec,
      getBridgeSnippet,
      stop
    };
  }

  global.YtmAdapter = {
    createAdapter,
    extractYouTubeId
  };
})(window);
