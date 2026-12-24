async function translateChunk(lines, { apiKey, lang, title, style, rom, offset }) {
    const prompt = [
      'You are a lyrics translation engine.',
      `Target language: ${lang}. Style: ${style}.`,
      style === 'natural'
        ? 'Prioritize accurate everyday meaning and idioms over word-for-word phrasing.'
        : 'Preserve imagery, metaphors, and emotional cadence without skipping or summarizing any line.',
      rom
        ? 'Also provide accurate romanization for non-Latin lyrics in field "r".'
        : 'Set field "r" to "".',
      'Pick one mood from: sakura, rain, embers, aurora, neon.',
      `Track: ${title || 'Unknown'}`,
      'Return STRICT JSON ONLY in this exact shape:',
      '{"mood":"neon","items":[{"i":0,"t":"translated line","r":"optional romanized"}]}',
      'Rules: Keep exact item count and index order. Never merge or drop lines.',
      `Lines: ${JSON.stringify(lines.map((text, idx) => ({ i: offset + idx, text })))}`,
    ].join('\n');

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: style === 'natural' ? 0.2 : 0.65,
          },
        }),
      }
    );

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(rawText);

    const byIndex = new Map();
    if (Array.isArray(parsed.items)) {
      for (const item of parsed.items) {
        if (item && typeof item.i === 'number') byIndex.set(item.i, item);
      }
    }

    const outLines = lines.map((orig, idx) => {
      const hit = byIndex.get(offset + idx) || parsed.items?.[idx];
      return typeof hit?.t === 'string' && hit.t.trim() ? hit.t.trim() : orig;
    });

    const outRom = rom
      ? lines.map((_, idx) => {
          const hit = byIndex.get(offset + idx) || parsed.items?.[idx];
          return typeof hit?.r === 'string' ? hit.r.trim() : '';
        })
      : null;

    return {
      lines: outLines,
      romanized: outRom,
      mood: MOODS[parsed.mood] ? parsed.mood : null,
    };
  }

  async function batchTranslate(lines, { force = false } = {}) {
    const ck = cacheKey();
    if (!force) {
      try {
        const hit = JSON.parse(localStorage.getItem(ck) || 'null');
        if (hit && Array.isArray(hit.lines)) {
          applyMood(hit.mood);
          setPill('Cached');
          return hit;
        }
      } catch (_) {}
    }

    const apiKey = (localStorage.getItem(K.key) || '').trim();
    if (!apiKey || !Array.isArray(lines) || !lines.length) {
      setPill('Basic');
      return null;
    }

    const lang = document.getElementById('transLangSelect')?.value || window.transLang || 'en';
    const title = (document.getElementById('trackInfo')?.textContent || '').trim();
    const chunkSize = 25;

    try {
      const mergedLines = [];
      const mergedRom = [];
      let mood = 'neon';

      for (let i = 0; i < lines.length; i += chunkSize) {
        const slice = lines.slice(i, i + chunkSize);
        const part = await translateChunk(slice, {
          apiKey,
          lang,
          title,
          style: st.style,
          rom: st.rom,
          offset: i,
        });
        mergedLines.push(...part.lines);
        if (st.rom && part.romanized) mergedRom.push(...part.romanized);
        if (i === 0 && part.mood) mood = part.mood;
      }

      const out = {
        lines: mergedLines,
        mood,
        ...(st.rom ? { romanized: mergedRom } : {}),
      };

      localStorage.setItem(ck, JSON.stringify(out));
      applyMood(out.mood);
      setPill('AI');
      return out;
    } catch (_) {
      setPill('Basic');
      return null;
    }
  }
  (() => {
    const MOTIF_LOCK_KEY = 'mls_v42_motif_lock';
    const MOTIF_SPEED_KEY = 'mls_v42_motif_speed_sync';
    const STYLE_ID = 'mls-v42-motif-styles';
    const UI_ID = 'mls-v42-motif-controls';

    const MOTIF_META = {
      vinyl: { label: 'Vinyl', speed: '16s', direction: 'normal' },
      moon: { label: 'Crescent Moon', speed: '44s', direction: 'normal' },
      sakura: { label: 'Sakura Mandala', speed: '38s', direction: 'normal' },
      solar: { label: 'Solar Orbit', speed: '28s', direction: 'normal' },
      wave: { label: 'Soundwave Halo', speed: '14s', direction: 'normal' },
    };

    const MOOD_TO_MOTIF = {
      neon: 'vinyl',
      rain: 'moon',
      sakura: 'sakura',
      aurora: 'solar',
      embers: 'wave',
    };

    const MOTIF_SVGS = {
      vinyl: `<svg viewBox="0 0 200 200" width="100%" height="100%" fill="none" aria-hidden="true">
        <circle cx="100" cy="100" r="92" stroke="currentColor" stroke-opacity="0.28" stroke-width="1.5" stroke-dasharray="4 6"/>
        <circle cx="100" cy="100" r="80" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.2"/>
        <path d="M38 100 A62 62 0 0 1 100 38" stroke="currentColor" stroke-opacity="0.7" stroke-width="2" stroke-linecap="round"/>
        <path d="M162 100 A62 62 0 0 1 100 162" stroke="currentColor" stroke-opacity="0.7" stroke-width="2" stroke-linecap="round"/>
        <circle cx="100" cy="100" r="24" stroke="currentColor" stroke-opacity="0.82" stroke-width="1.6"/>
        <circle cx="100" cy="100" r="5" fill="currentColor" fill-opacity="0.9"/>
      </svg>`,

      moon: `<svg viewBox="0 0 200 200" width="100%" height="100%" fill="none" aria-hidden="true">
        <circle cx="100" cy="100" r="88" stroke="currentColor" stroke-opacity="0.22" stroke-width="1.2" stroke-dasharray="2 8"/>
        <path d="M118 54 A44 44 0 1 0 144 136 A36 36 0 1 1 118 54 Z" stroke="currentColor" stroke-width="1.8" fill="currentColor" fill-opacity="0.16"/>
        <g class="mls-twinkle">
          <path d="M100 16 L102 24 L110 26 L102 28 L100 36 L98 28 L90 26 L98 24 Z" fill="currentColor" fill-opacity="0.85"/>
          <circle cx="152" cy="64" r="2.2" fill="currentColor" fill-opacity="0.75"/>
          <circle cx="48" cy="138" r="1.8" fill="currentColor" fill-opacity="0.65"/>
        </g>
      </svg>`,

      sakura: `<svg viewBox="0 0 200 200" width="100%" height="100%" fill="none" aria-hidden="true">
        <circle cx="100" cy="100" r="86" stroke="currentColor" stroke-opacity="0.25" stroke-width="1.2"/>
        <g transform="translate(100,100)">
          <path d="M0-14 C18-42 36-64 0-82 C-36-64-18-42 0-14Z" stroke="currentColor" stroke-width="1.5" fill="currentColor" fill-opacity="0.12" transform="rotate(0)"/>
          <path d="M0-14 C18-42 36-64 0-82 C-36-64-18-42 0-14Z" stroke="currentColor" stroke-width="1.5" fill="currentColor" fill-opacity="0.12" transform="rotate(72)"/>
          <path d="M0-14 C18-42 36-64 0-82 C-36-64-18-42 0-14Z" stroke="currentColor" stroke-width="1.5" fill="currentColor" fill-opacity="0.12" transform="rotate(144)"/>
          <path d="M0-14 C18-42 36-64 0-82 C-36-64-18-42 0-14Z" stroke="currentColor" stroke-width="1.5" fill="currentColor" fill-opacity="0.12" transform="rotate(216)"/>
          <path d="M0-14 C18-42 36-64 0-82 C-36-64-18-42 0-14Z" stroke="currentColor" stroke-width="1.5" fill="currentColor" fill-opacity="0.12" transform="rotate(288)"/>
          <circle cx="0" cy="0" r="14" stroke="currentColor" stroke-width="1.6"/>
        </g>
      </svg>`,

      solar: `<svg viewBox="0 0 200 200" width="100%" height="100%" fill="none" aria-hidden="true">
        <circle cx="100" cy="100" r="15" fill="currentColor" fill-opacity="0.34" stroke="currentColor" stroke-width="1.6"/>
        <ellipse cx="100" cy="100" rx="42" ry="22" transform="rotate(-18 100 100)" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.2"/>
        <ellipse cx="100" cy="100" rx="68" ry="36" transform="rotate(16 100 100)" stroke="currentColor" stroke-opacity="0.35" stroke-width="1.2"/>
        <ellipse cx="100" cy="100" rx="90" ry="48" transform="rotate(-8 100 100)" stroke="currentColor" stroke-opacity="0.24" stroke-width="1.1" stroke-dasharray="3 5"/>
        <g class="mls-orbit-inner" style="transform-origin:100px 100px">
          <circle cx="142" cy="100" r="4.5" fill="currentColor"/>
        </g>
        <g class="mls-orbit-mid" style="transform-origin:100px 100px">
          <g transform="translate(168,100)">
            <circle cx="0" cy="0" r="6" fill="currentColor" fill-opacity="0.88"/>
            <ellipse cx="0" cy="0" rx="11" ry="3" transform="rotate(-22)" stroke="currentColor" stroke-width="1.2"/>
          </g>
        </g>
        <g class="mls-orbit-outer" style="transform-origin:100px 100px">
          <circle cx="190" cy="100" r="3.5" fill="currentColor" fill-opacity="0.78"/>
        </g>
      </svg>`,

      wave: `<svg viewBox="0 0 200 200" width="100%" height="100%" fill="none" aria-hidden="true">
        <circle cx="100" cy="100" r="88" stroke="currentColor" stroke-opacity="0.24" stroke-width="1.3" stroke-dasharray="8 5"/>
        <circle cx="100" cy="100" r="62" stroke="currentColor" stroke-opacity="0.42" stroke-width="1.4" stroke-dasharray="14 8"/>
        <path d="M45 100 Q62 72 80 100 T115 100 T155 100" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        <circle cx="100" cy="100" r="10" fill="currentColor" fill-opacity="0.78"/>
      </svg>`,
    };

    function ensureMotifStyles() {
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = `
        #fairyTailCircle {
          animation: mlsMotifSpin var(--motif-spin-duration, 24s) linear infinite;
        }
        #fairyTailCircle[data-active-motif="solar"] {
          animation: none;
        }
        @keyframes mlsMotifSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes mlsOrbitCw {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        #fairyTailCircle[data-active-motif="solar"] .mls-orbit-inner {
          animation: mlsOrbitCw 7s linear infinite;
        }
        #fairyTailCircle[data-active-motif="solar"] .mls-orbit-mid {
          animation: mlsOrbitCw 13s linear infinite;
        }
        #fairyTailCircle[data-active-motif="solar"] .mls-orbit-outer {
          animation: mlsOrbitCw 21s linear infinite;
        }
        @keyframes mlsTwinkle {
          0%, 100% { opacity: 0.65; }
          50% { opacity: 1; }
        }
        #fairyTailCircle[data-active-motif="moon"] .mls-twinkle {
          animation: mlsTwinkle 3.4s ease-in-out infinite;
        }
        #${UI_ID} {
          position: fixed;
          right: 16px;
          bottom: 16px;
          z-index: 9999;
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 6px 10px;
          border-radius: 999px;
          background: rgba(12, 14, 22, 0.78);
          border: 1px solid rgba(255, 255, 255, 0.14);
          backdrop-filter: blur(8px);
          color: #e8ecf8;
          font-size: 12px;
        }
        #${UI_ID} select, #${UI_ID} button {
          background: rgba(255, 255, 255, 0.08);
          color: inherit;
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 999px;
          padding: 3px 8px;
          font-size: 11px;
          cursor: pointer;
        }
      `;
      document.head.appendChild(style);
    }

    function applyMotifForMood(mood) {
      ensureMotifStyles();
      const el = document.getElementById('fairyTailCircle');
      if (!el) return;

      const resolvedMood = mood || window.__mlsLastMood || 'neon';
      window.__mlsLastMood = resolvedMood;

      const locked = localStorage.getItem(MOTIF_LOCK_KEY);
      const key = locked && MOTIF_SVGS[locked] ? locked : (MOOD_TO_MOTIF[resolvedMood] || 'vinyl');

      if (el.dataset.activeMotif !== key) {
        el.dataset.activeMotif = key;
        el.innerHTML = MOTIF_SVGS[key];
      }

      const syncSpeed = localStorage.getItem(MOTIF_SPEED_KEY) !== '0';
      const meta = MOTIF_META[key] || MOTIF_META.vinyl;
      el.style.setProperty('--motif-spin-duration', syncSpeed ? meta.speed : '24s');

      syncControlsUI();
    }

    function syncControlsUI() {
      const box = document.getElementById(UI_ID);
      if (!box) return;
      const sel = box.querySelector('select');
      const btn = box.querySelector('button');
      const locked = localStorage.getItem(MOTIF_LOCK_KEY) || 'auto';
      const syncSpeed = localStorage.getItem(MOTIF_SPEED_KEY) !== '0';
      if (sel) sel.value = locked;
      if (btn) btn.textContent = syncSpeed ? 'Sync: ON' : 'Sync: OFF';
    }

    function mountControlsUI() {
      if (document.getElementById(UI_ID) || !document.body) return;
      const box = document.createElement('div');
      box.id = UI_ID;

      const sel = document.createElement('select');
      sel.title = 'Motif selector';
      const options = [
        ['auto', 'Auto (Mood)'],
        ['vinyl', 'Vinyl'],
        ['moon', 'Moon'],
        ['sakura', 'Sakura'],
        ['solar', 'Solar Orbit'],
        ['wave', 'Wave'],
      ];
      for (const [val, label] of options) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', () => {
        window.mlsV42Motif.setLock(sel.value);
      });

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = 'Toggle mood-based spin speed sync';
      btn.addEventListener('click', () => {
        const next = localStorage.getItem(MOTIF_SPEED_KEY) === '0';
        window.mlsV42Motif.setSpeedSync(next);
      });

      box.append(sel, btn);
      document.body.appendChild(box);
      syncControlsUI();
    }

    window.mlsV42Motif = {
      setLock(mode) {
        if (!mode || mode === 'auto') localStorage.removeItem(MOTIF_LOCK_KEY);
        else localStorage.setItem(MOTIF_LOCK_KEY, mode);
        applyMotifForMood(window.__mlsLastMood || 'neon');
      },
      setSpeedSync(enabled) {
        localStorage.setItem(MOTIF_SPEED_KEY, enabled ? '1' : '0');
        applyMotifForMood(window.__mlsLastMood || 'neon');
      },
      apply: applyMotifForMood,
    };

    const origApplyMood = typeof window.applyMood === 'function' ? window.applyMood : null;
    if (origApplyMood) {
      window.applyMood = function (mood) {
        const res = origApplyMood.apply(this, arguments);
        applyMotifForMood(mood);
        return res;
      };
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        mountControlsUI();
        applyMotifForMood(window.__mlsLastMood || 'neon');
      });
    } else {
      mountControlsUI();
      applyMotifForMood(window.__mlsLastMood || 'neon');
    }
  })();