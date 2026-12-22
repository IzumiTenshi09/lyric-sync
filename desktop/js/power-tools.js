/* ==========================================================================
   Matrix Lyrics Sync v4.1 — Power Features & PWA Support
   - Drag-and-drop Local Audio (.mp3/.wav/.ogg/.m4a/.flac) + .lrc
   - Built-in LRC Timestamp Editor (tap-to-stamp while playing + export .lrc)
   - Export Lyric Card as downloadable PNG (dark Fairy Tail aesthetic)
   - Relative-path-safe Service Worker registration for GitHub Pages
   ========================================================================== */
(function (global) {
  'use strict';

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      return;
    }
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    });
  }

  function setupDragAndDrop({ onAudioFile, onLrcFile, onStatus }) {
    const overlay = document.getElementById('dropOverlay');
    let dragCounter = 0;

    function isFileDrag(e) {
      return e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    }

    window.addEventListener('dragenter', (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragCounter++;
      if (overlay) overlay.classList.add('active');
    });

    window.addEventListener('dragover', (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });

    window.addEventListener('dragleave', (e) => {
      if (!isFileDrag(e)) return;
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0 && overlay) overlay.classList.remove('active');
    });

    window.addEventListener('drop', async (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragCounter = 0;
      if (overlay) overlay.classList.remove('active');

      const files = Array.from(e.dataTransfer.files || []);
      const audioFile = files.find((f) => /\.(mp3|wav|ogg|m4a|flac|aac|webm)$/i.test(f.name) || f.type.startsWith('audio/'));
      const lrcFile = files.find((f) => /\.lrc$/i.test(f.name));

      if (audioFile && typeof onAudioFile === 'function') {
        await onAudioFile(audioFile, Boolean(lrcFile));
      }
      if (lrcFile && typeof onLrcFile === 'function') {
        const text = await lrcFile.text();
        onLrcFile(lrcFile.name, text);
      }
      if (!audioFile && !lrcFile && typeof onStatus === 'function') {
        onStatus('Drop an audio file (.mp3/.wav) or .lrc lyrics file');
      }
    });
  }

  function initLrcEditor({ getCurrentTimeSec, getTrackMeta, getCurrentLyrics, onApplyLyrics, onStatus }) {
    const modal = document.getElementById('lrcEditorModal');
    const textarea = document.getElementById('lrcEditorTextarea');
    const stampList = document.getElementById('lrcStampList');
    if (!modal || !textarea || !stampList) return;

    let workingLines = []; // { time: number|null, text: string }
    let stampIndex = 0;

    function renderList() {
      stampList.innerHTML = workingLines
        .map((row, idx) => {
          const timeLbl = row.time !== null ? `[${global.LyricsEngine.formatLRCTime(row.time)}]` : '[--:--.--]';
          return `<div class="lrc-stamp-row ${idx === stampIndex ? 'active-stamp' : ''}" data-idx="${idx}">
            <span class="lrc-stamp-time">${timeLbl}</span>
            <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${row.text.replace(/</g, '&lt;')}</span>
          </div>`;
        })
        .join('');

      stampList.querySelectorAll('.lrc-stamp-row').forEach((el) => {
        el.addEventListener('click', () => {
          stampIndex = parseInt(el.getAttribute('data-idx'), 10) || 0;
          renderList();
        });
      });

      const activeEl = stampList.querySelector('.active-stamp');
      if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
    }

    function loadFromTextarea() {
      const rawLines = textarea.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      workingLines = rawLines.map((line) => {
        const m = line.match(/^\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\]\s*(.*)$/);
        if (m) {
          return { time: parseInt(m[1], 10) * 60 + parseFloat(m[2]), text: m[3] };
        }
        return { time: null, text: line };
      }).filter((r) => r.text);
      stampIndex = 0;
      renderList();
    }

    function syncToTextarea() {
      textarea.value = workingLines
        .map((r) => (r.time !== null ? `[${global.LyricsEngine.formatLRCTime(r.time)}]${r.text}` : r.text))
        .join('\n');
    }

    function openEditor() {
      const current = getCurrentLyrics ? getCurrentLyrics() : [];
      if (current && current.length) {
        workingLines = current.map((l) => ({ time: l.time, text: l.text }));
        syncToTextarea();
      } else {
        textarea.value = '';
        workingLines = [];
      }
      stampIndex = 0;
      renderList();
      modal.classList.add('open');
    }

    function stampNextLine() {
      if (!workingLines.length) loadFromTextarea();
      if (!workingLines.length) return;
      if (stampIndex >= workingLines.length) return;
      workingLines[stampIndex].time = Math.max(0, getCurrentTimeSec());
      stampIndex = Math.min(workingLines.length - 1, stampIndex + 1);
      syncToTextarea();
      renderList();
      if (onStatus) onStatus(`Stamped line ${stampIndex}/${workingLines.length}`);
    }

    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', fn);
    };

    bind('btnOpenLrcEditor', openEditor);
    bind('btnQuickLrcEditor', openEditor);
    bind('btnCloseLrcEditor', () => modal.classList.remove('open'));
    bind('btnLrcParseText', loadFromTextarea);
    bind('btnLrcStampTap', stampNextLine);
    bind('btnLrcUndoStamp', () => {
      if (stampIndex > 0) stampIndex--;
      if (workingLines[stampIndex]) workingLines[stampIndex].time = null;
      syncToTextarea();
      renderList();
    });
    bind('btnLrcApplyLive', () => {
      if (!workingLines.length) loadFromTextarea();
      const parsed = workingLines
        .filter((r) => r.time !== null && r.text)
        .sort((a, b) => a.time - b.time)
        .map((r, i, arr) => ({
          time: r.time,
          endTime: arr[i + 1] ? arr[i + 1].time : r.time + 4,
          text: r.text,
          words: null
        }));
      if (!parsed.length) {
        if (onStatus) onStatus('Stamp at least one line first');
        return;
      }
      if (onApplyLyrics) onApplyLyrics(parsed);
      modal.classList.remove('open');
      if (onStatus) onStatus(`Applied ${parsed.length} custom LRC lines`);
    });
    bind('btnLrcExportFile', () => {
      if (!workingLines.length) loadFromTextarea();
      const meta = getTrackMeta ? getTrackMeta() : {};
      const stamped = workingLines.filter((r) => r.time !== null);
      const lrcText = global.LyricsEngine.serializeLRC(stamped, meta);
      const blob = new Blob([lrcText], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const safeName = (meta.title || 'matrix-lyrics').replace(/[^a-z0-9-_ ]/gi, '').trim() || 'matrix-lyrics';
      a.download = `${safeName}.lrc`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      if (onStatus) onStatus(`Exported ${safeName}.lrc`);
    });

    return { openEditor, stampNextLine };
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    const words = String(text || '').split(/\s+/);
    const lines = [];
    let current = '';
    for (const w of words) {
      const test = current ? `${current} ${w}` : w;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = w;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  function initLyricCardExporter({ getLyricLine, getTrackMeta, getPrimaryColor, getSecondaryColor, onStatus }) {
    const modal = document.getElementById('lyricCardModal');
    const preview = document.getElementById('lyricCardPreviewCanvas');
    const lineInput = document.getElementById('lyricCardTextInput');
    if (!modal || !preview || !lineInput) return;

    function drawCard() {
      const w = 1200;
      const h = 675;
      preview.width = w;
      preview.height = h;
      const c = preview.getContext('2d');
      const primary = (getPrimaryColor && getPrimaryColor()) || '#f5b942';
      const secondary = (getSecondaryColor && getSecondaryColor()) || '#38bdf8';
      const meta = (getTrackMeta && getTrackMeta()) || { title: 'Untitled Track', artist: 'Matrix Studio' };
      const text = (lineInput.value || 'Every beat ignites the starlight.').trim();

      // Deep midnight obsidian gradient background
      const bg = c.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#070913');
      bg.addColorStop(0.5, '#0d1328');
      bg.addColorStop(1, '#05070e');
      c.fillStyle = bg;
      c.fillRect(0, 0, w, h);

      // Ambient accent glows
      const g1 = c.createRadialGradient(220, 140, 20, 220, 140, 480);
      g1.addColorStop(0, secondary + '38');
      g1.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g1;
      c.fillRect(0, 0, w, h);

      const g2 = c.createRadialGradient(980, 520, 20, 980, 520, 520);
      g2.addColorStop(0, primary + '42');
      g2.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g2;
      c.fillRect(0, 0, w, h);

      // Subtle Fairy Tail magic circle motif
      c.save();
      c.translate(w - 190, h / 2);
      c.strokeStyle = primary;
      c.globalAlpha = 0.22;
      c.lineWidth = 2;
      c.beginPath(); c.arc(0, 0, 210, 0, Math.PI * 2); c.stroke();
      c.setLineDash([8, 10]);
      c.beginPath(); c.arc(0, 0, 184, 0, Math.PI * 2); c.stroke();
      c.setLineDash([]);
      c.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 2;
        const x = Math.cos(a) * 165;
        const y = Math.sin(a) * 165;
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.closePath();
      c.stroke();
      c.restore();

      // Card border frame
      c.strokeStyle = primary + '66';
      c.lineWidth = 2;
      c.beginPath();
      c.roundRect(38, 38, w - 76, h - 76, 28);
      c.stroke();

      // Tiny star sparkles
      c.fillStyle = '#ffe49e';
      [[120, 110, 3], [1080, 130, 4], [190, 560, 2.5], [920, 190, 2.5], [640, 96, 2]].forEach(([sx, sy, sr]) => {
        c.globalAlpha = 0.6;
        c.beginPath();
        c.arc(sx, sy, sr, 0, Math.PI * 2);
        c.fill();
      });
      c.globalAlpha = 1;

      // Quote mark
      c.font = 'bold 92px Georgia, serif';
      c.fillStyle = primary + '66';
      c.fillText('“', 82, 165);

      // Selected lyric line
      c.font = '800 50px "Inter", "Segoe UI", system-ui, sans-serif';
      c.fillStyle = '#ffffff';
      c.shadowColor = primary + '88';
      c.shadowBlur = 20;
      const lines = wrapCanvasText(c, text, 940).slice(0, 4);
      const startY = h / 2 - ((lines.length - 1) * 66) / 2;
      lines.forEach((ln, idx) => {
        c.fillText(ln, 96, startY + idx * 66);
      });
      c.shadowBlur = 0;

      // Metadata footer
      c.fillStyle = '#ffe49e';
      c.font = '700 24px "Inter", "Segoe UI", system-ui, sans-serif';
      c.fillText(meta.title || 'Now Playing', 96, h - 114);

      c.fillStyle = 'rgba(226, 232, 240, 0.78)';
      c.font = '500 18px "Inter", "Segoe UI", system-ui, sans-serif';
      c.fillText(meta.artist || 'Matrix Lyrics Sync v4.1', 96, h - 84);

      // Guild watermark
      c.textAlign = 'right';
      c.fillStyle = primary;
      c.font = '700 14px Consolas, monospace';
      c.fillText('✦ MATRIX LYRICS SYNC v4.1', w - 92, h - 84);
      c.textAlign = 'left';
    }

    function openCardModal() {
      lineInput.value = (getLyricLine && getLyricLine()) || '';
      drawCard();
      modal.classList.add('open');
    }

    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', fn);
    };

    bind('btnOpenLyricCard', openCardModal);
    bind('btnQuickLyricCard', openCardModal);
    bind('btnCloseLyricCard', () => modal.classList.remove('open'));
    lineInput.addEventListener('input', drawCard);
    bind('btnDownloadLyricCard', () => {
      drawCard();
      const a = document.createElement('a');
      a.download = 'matrix-lyric-card.png';
      a.href = preview.toDataURL('image/png');
      a.click();
      if (onStatus) onStatus('Downloaded Lyric Card PNG');
    });

    return { openCardModal, drawCard };
  }

  global.PowerTools = {
    registerServiceWorker,
    setupDragAndDrop,
    initLrcEditor,
    initLyricCardExporter
  };
})(window);
