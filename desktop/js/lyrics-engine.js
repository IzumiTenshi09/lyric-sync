/* ==========================================================================
   Matrix Lyrics Sync v4.1 — Unified Lyrics Engine
   Used identically by Spotify, YouTube Music, Local Audio, and Demo modes.
   Supports:
   - Track/artist normalization (strips Official Video, Topic, ft., brackets)
   - LRCLIB search with duration scoring & persistent localStorage cache
   - Standard LRC ([mm:ss.xx]) and Enhanced word-level LRC (<mm:ss.xx>word)
   - Optional Dual / Translation lyrics lookup with caching
   - LRC serializer for the built-in timestamp editor
   ========================================================================== */
(function (global) {
  'use strict';

  const CACHE_KEY = 'mls_lyrics_cache_v1';
  const CACHE_MAX = 40;
  const TRANS_CACHE_KEY = 'mls_trans_cache_v1';
  const memCache = new Map();
  const transMemCache = new Map();

  function loadJsonStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function saveJsonStorage(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (_) {
      // Storage full — ignore gracefully
    }
  }

  function normalizeQueryPart(str) {
    if (!str) return '';
    return String(str)
      .replace(/\s*[-–—]\s*Topic$/i, '')
      .replace(/\s*\((?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|lyrics?|visualizer|audio|hd|4k|hq|remastered(?:\s*\d{4})?|explicit|clean|live.*?)\)/gi, '')
      .replace(/\s*\[(?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|lyrics?|visualizer|audio|hd|4k|hq|remastered.*?|explicit|clean|mv|pv)\]/gi, '')
      .replace(/\s*(?:feat\.?|ft\.?)\s+[^([\]]+/gi, '')
      .replace(/\s*\|\s*.*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function splitCombinedTrackArtist(raw) {
    const clean = normalizeQueryPart(raw);
    const m = clean.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (m) {
      return { artist: normalizeQueryPart(m[1]), track: normalizeQueryPart(m[2]) };
    }
    return { artist: '', track: clean };
  }

  function makeCacheKey(track, artist) {
    return `${normalizeQueryPart(track).toLowerCase()}||${normalizeQueryPart(artist).toLowerCase()}`;
  }

  function getCachedLyrics(key) {
    if (memCache.has(key)) return memCache.get(key);
    const store = loadJsonStorage(CACHE_KEY, {});
    if (store[key]) {
      memCache.set(key, store[key]);
      return store[key];
    }
    return null;
  }

  function setCachedLyrics(key, entry) {
    memCache.set(key, entry);
    const store = loadJsonStorage(CACHE_KEY, {});
    store[key] = Object.assign({ cachedAt: Date.now() }, entry);
    const keys = Object.keys(store);
    if (keys.length > CACHE_MAX) {
      keys.sort((a, b) => (store[a].cachedAt || 0) - (store[b].cachedAt || 0));
      while (keys.length > CACHE_MAX) {
        delete store[keys.shift()];
      }
    }
    saveJsonStorage(CACHE_KEY, store);
  }

  /**
   * Parse LRC including optional enhanced word-by-word timestamps:
   *   [00:12.34]<00:12.34>Hello <00:12.78>world <00:13.20>tonight
   * Also supports standard line tags including multiple timestamps per line.
   */
  function parseLRC(lrcText) {
    if (!lrcText || typeof lrcText !== 'string') return [];
    const results = [];
    const lineTagRegex = /\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\]/g;
    const wordTagRegex = /<(\d{1,2}):(\d{2}(?:\.\d{1,3})?)>([^<]*)/g;

    for (const rawLine of lrcText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;

      const tags = [];
      let match;
      lineTagRegex.lastIndex = 0;
      while ((match = lineTagRegex.exec(line)) !== null) {
        tags.push(parseInt(match[1], 10) * 60 + parseFloat(match[2]));
      }
      if (!tags.length) continue;

      const body = line.replace(lineTagRegex, '').trim();
      if (!body) continue;

      let words = null;
      if (wordTagRegex.test(body)) {
        wordTagRegex.lastIndex = 0;
        const parsedWords = [];
        let wm;
        while ((wm = wordTagRegex.exec(body)) !== null) {
          const wt = parseInt(wm[1], 10) * 60 + parseFloat(wm[2]);
          const txt = wm[3].trim();
          if (txt) {
            parsedWords.push({ time: wt, text: txt });
          }
        }
        if (parsedWords.length) words = parsedWords;
      }

      const plainText = words ? words.map((w) => w.text).join(' ') : body.replace(/<\d{1,2}:\d{2}(?:\.\d{1,3})?>/g, '').trim();
      if (!plainText) continue;

      for (const time of tags) {
        results.push({
          time,
          text: plainText,
          words: words ? words.map((w) => ({ time: w.time, text: w.text })) : null
        });
      }
    }

    results.sort((a, b) => a.time - b.time);

    // Annotate end times for enhanced words so highlight sweep is buttery smooth
    for (let i = 0; i < results.length; i++) {
      const entry = results[i];
      const nextTime = results[i + 1] ? results[i + 1].time : entry.time + 4;
      entry.endTime = nextTime;
      if (entry.words && entry.words.length) {
        for (let j = 0; j < entry.words.length; j++) {
          const w = entry.words[j];
          w.endTime = entry.words[j + 1] ? entry.words[j + 1].time : nextTime;
        }
      }
    }

    return results;
  }

  function formatLRCTime(sec) {
    const safe = Math.max(0, Number(sec) || 0);
    const m = Math.floor(safe / 60);
    const s = Math.floor(safe % 60);
    const cs = Math.floor((safe - Math.floor(safe)) * 100);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  function serializeLRC(entries, meta = {}) {
    const header = [];
    if (meta.title) header.push(`[ti:${meta.title}]`);
    if (meta.artist) header.push(`[ar:${meta.artist}]`);
    header.push('[by:Matrix Lyrics Sync v4.1]');
    const lines = (entries || [])
      .filter((e) => e && e.text)
      .map((e) => `[${formatLRCTime(e.time)}]${e.text}`);
    return [...header, ...lines].join('\n');
  }

  function scoreCandidate(item, normTrack, normArtist, durationSec) {
    let score = 0;
    const iTrack = normalizeQueryPart(item.trackName || item.name || '').toLowerCase();
    const iArtist = normalizeQueryPart(item.artistName || '').toLowerCase();
    const tLow = normTrack.toLowerCase();
    const aLow = normArtist.toLowerCase();

    if (item.syncedLyrics) score += 45;
    else if (item.plainLyrics) score += 15;

    if (tLow && iTrack === tLow) score += 40;
    else if (tLow && (iTrack.includes(tLow) || tLow.includes(iTrack))) score += 22;

    if (aLow && iArtist === aLow) score += 25;
    else if (aLow && (iArtist.includes(aLow) || aLow.includes(iArtist))) score += 14;

    if (durationSec > 0 && item.duration) {
      const diff = Math.abs(item.duration - durationSec);
      if (diff <= 2) score += 20;
      else if (diff <= 5) score += 12;
      else if (diff <= 10) score += 5;
      else if (diff > 25) score -= 18;
    }

    return score;
  }

  /**
   * Fetch synced or plain lyrics from LRCLIB with normalization, caching,
   * exact-match fast path, and honest status metadata.
   * Returns: { status: 'synced'|'plain'|'none'|'error', source, lyrics, hasWordTiming, rawLrc, matchedTitle, matchedArtist, duration }
   */
  async function fetchLyrics(rawTrack, rawArtist = '', durationSec = 0) {
    let normTrack = normalizeQueryPart(rawTrack);
    let normArtist = normalizeQueryPart(rawArtist);

    if (!normArtist && /\s[-–—]\s/.test(normTrack)) {
      const split = splitCombinedTrackArtist(normTrack);
      normTrack = split.track;
      normArtist = split.artist;
    }

    const customV42 = window.mlsV42?.getCustom?.();
  if (customV42?.entries?.length) {
    return {
      status: customV42.synced ? 'synced' : 'plain',
      source: 'custom-v42',
      lyrics: customV42.entries.map((e, i) => ({
        time: e.time ?? i * 3,
        text: e.text,
      })),
      hasWordTiming: false,
      rawLrc: '',
      fromCache: false,
    };
  }
    const cacheKey = makeCacheKey(normTrack, normArtist);
    const cached = getCachedLyrics(cacheKey);
    if (cached && cached.lyrics && cached.lyrics.length) {
      return Object.assign({}, cached, { fromCache: true });
    }

    const query = `${normTrack} ${normArtist}`.trim();
    if (!query) {
      return {
        status: 'none',
        source: 'none',
        lyrics: [],
        hasWordTiming: false,
        matchedTitle: '',
        matchedArtist: ''
      };
    }

    const tryJson = async (url) => {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 7500);
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return null;
        return await res.json();
      } catch (_) {
        return null;
      } finally {
        clearTimeout(tid);
      }
    };

    try {
      let best = null;

      // Fast path: exact LRCLIB get endpoint when artist + track are known
      if (normTrack && normArtist) {
        const exactUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(normTrack)}&artist_name=${encodeURIComponent(normArtist)}${durationSec > 0 ? `&duration=${Math.round(durationSec)}` : ''}`;
        const exact = await tryJson(exactUrl);
        if (exact && (exact.syncedLyrics || exact.plainLyrics)) {
          best = exact;
        }
      }

      // Fallback search path
      if (!best || !best.syncedLyrics) {
        const list = await tryJson(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`);
        if (Array.isArray(list) && list.length) {
          list.sort((a, b) => scoreCandidate(b, normTrack, normArtist, durationSec) - scoreCandidate(a, normTrack, normArtist, durationSec));
          if (!best || scoreCandidate(list[0], normTrack, normArtist, durationSec) > scoreCandidate(best, normTrack, normArtist, durationSec)) {
            best = list[0];
          }
        }
      }

      // Retry with track name only if combined search missed
      if ((!best || (!best.syncedLyrics && !best.plainLyrics)) && normArtist && normTrack) {
        const list2 = await tryJson(`https://lrclib.net/api/search?q=${encodeURIComponent(normTrack)}`);
        if (Array.isArray(list2) && list2.length) {
          list2.sort((a, b) => scoreCandidate(b, normTrack, '', durationSec) - scoreCandidate(a, normTrack, '', durationSec));
          best = list2[0];
        }
      }

      if (best && best.syncedLyrics) {
        const parsed = parseLRC(best.syncedLyrics);
        if (parsed.length) {
          const result = {
            status: 'synced',
            source: 'LRCLIB',
            lyrics: parsed,
            hasWordTiming: parsed.some((l) => Array.isArray(l.words) && l.words.length > 0),
            rawLrc: best.syncedLyrics,
            matchedTitle: best.trackName || normTrack,
            matchedArtist: best.artistName || normArtist,
            duration: best.duration || durationSec || 0
          };
          setCachedLyrics(cacheKey, result);
          return result;
        }
      }

      if (best && best.plainLyrics) {
        const plainLines = best.plainLyrics.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        const totalDur = durationSec > 0 ? durationSec : (best.duration || plainLines.length * 3.8);
        const step = Math.max(2.2, totalDur / Math.max(1, plainLines.length));
        const parsed = plainLines.map((t, i) => ({
          time: i * step,
          endTime: (i + 1) * step,
          text: t,
          words: null
        }));
        const result = {
          status: 'plain',
          source: 'LRCLIB (Estimated Timing)',
          lyrics: parsed,
          hasWordTiming: false,
          rawLrc: '',
          matchedTitle: best.trackName || normTrack,
          matchedArtist: best.artistName || normArtist,
          duration: totalDur
        };
        setCachedLyrics(cacheKey, result);
        return result;
      }

      return {
        status: 'none',
        source: 'none',
        lyrics: [{ time: 0, endTime: 999, text: normArtist ? `${normTrack} — ${normArtist}` : normTrack, words: null }],
        hasWordTiming: false,
        matchedTitle: normTrack,
        matchedArtist: normArtist,
        duration: durationSec || 0
      };
    } catch (_) {
      return {
        status: 'error',
        source: 'offline',
        lyrics: [{ time: 0, endTime: 999, text: normTrack || 'Lyrics Offline', words: null }],
        hasWordTiming: false,
        matchedTitle: normTrack,
        matchedArtist: normArtist,
        duration: durationSec || 0
      };
    }
  }

  /**
   * Lightweight translation lookup for Dual / Translation lyrics toggle.
   * Uses MyMemory public endpoint (free, no key) with localStorage caching.
   */
  async function translateLine(text, targetLang = 'en') {
    const clean = (text || '').trim();
    if (!clean || clean === '♪' || clean.length < 2) return '';
    const key = `${targetLang}::${clean.toLowerCase()}`;
    if (transMemCache.has(key)) return transMemCache.get(key);
    const store = loadJsonStorage(TRANS_CACHE_KEY, {});
    if (store[key]) {
      transMemCache.set(key, store[key]);
      return store[key];
    }

    try {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean)}&langpair=autodetect|${encodeURIComponent(targetLang)}`;
      const res = await fetch(url);
      if (!res.ok) return '';
      const data = await res.json();
      const translated = (data && data.responseData && data.responseData.translatedText) ? data.responseData.translatedText.trim() : '';
      if (!translated || translated.toLowerCase() === clean.toLowerCase() || /MYMEMORY WARNING/i.test(translated)) {
        return '';
      }
      transMemCache.set(key, translated);
      store[key] = translated;
      const keys = Object.keys(store);
      if (keys.length > 160) delete store[keys[0]];
      saveJsonStorage(TRANS_CACHE_KEY, store);
      return translated;
    } catch (_) {
      return '';
    }
  }

  function clearCache() {
    memCache.clear();
    transMemCache.clear();
    try {
      localStorage.removeItem(CACHE_KEY);
      localStorage.removeItem(TRANS_CACHE_KEY);
    } catch (_) {}
  }

  global.LyricsEngine = {
    normalizeQueryPart,
    splitCombinedTrackArtist,
    parseLRC,
    formatLRCTime,
    serializeLRC,
    fetchLyrics,
    translateLine,
    clearCache
  };
})(window);
