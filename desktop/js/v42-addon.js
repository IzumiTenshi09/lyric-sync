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