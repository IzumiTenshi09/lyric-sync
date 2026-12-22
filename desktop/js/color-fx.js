/* ==========================================================================
   Matrix Lyrics Sync v4.1 — Dynamic Color Extraction & Fairy Tail FX
   - Vibrant primary + secondary hue extraction from album art
   - FPS / Quality density profiles (low / balanced / high)
   - Subtle Fairy Tail celestial spark burst particles
   ========================================================================== */
(function (global) {
  'use strict';

  const QUALITY_PROFILES = {
    low: {
      maxBokeh: 6,
      maxFireflies: 12,
      maxPetals: 10,
      maxSparks: 14,
      targetFrameMs: 33, // ~30 FPS cap for battery mode
      rainDensity: 0.45,
      glyphStep: 8
    },
    balanced: {
      maxBokeh: 14,
      maxFireflies: 24,
      maxPetals: 20,
      maxSparks: 28,
      targetFrameMs: 16, // ~60 FPS
      rainDensity: 0.85,
      glyphStep: 6
    },
    high: {
      maxBokeh: 26,
      maxFireflies: 48,
      maxPetals: 36,
      maxSparks: 56,
      targetFrameMs: 0, // uncapped / monitor refresh
      rainDensity: 1.0,
      glyphStep: 5
    }
  };

  function rgbToHex(r, g, b) {
    return (
      '#' +
      [r, g, b]
        .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
        .join('')
    );
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        case b: h = (r - g) / d + 4; break;
      }
      h /= 6;
    }
    return { h, s, l };
  }

  function boostColor(r, g, b) {
    const hsl = rgbToHsl(r, g, b);
    // Keep vibrant luminance so text/glow stays high contrast on #070913
    const boost = hsl.l < 0.45 ? 1.45 : (hsl.l > 0.78 ? 0.9 : 1.15);
    return rgbToHex(r * boost, g * boost, b * boost);
  }

  /**
   * Extracts a vibrant primary + complementary secondary palette from a canvas.
   */
  function extractPaletteFromCanvas(canvasEl) {
    try {
      const w = canvasEl.width;
      const h = canvasEl.height;
      const data = canvasEl.getContext('2d').getImageData(0, 0, w, h).data;
      const buckets = new Map();

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
        if (a < 180) continue;
        const { h: hue, s, l } = rgbToHsl(r, g, b);
        if (l < 0.14 || l > 0.9 || s < 0.18) continue;
        const bin = Math.floor(hue * 12) % 12;
        const cur = buckets.get(bin) || { weight: 0, r: 0, g: 0, b: 0 };
        const wt = 1 + s * 2.5;
        cur.weight += wt;
        cur.r += r * wt;
        cur.g += g * wt;
        cur.b += b * wt;
        buckets.set(bin, cur);
      }

      if (!buckets.size) return null;
      const sorted = Array.from(buckets.entries()).sort((a, b) => b[1].weight - a[1].weight);
      const top = sorted[0][1];
      const primary = boostColor(top.r / top.weight, top.g / top.weight, top.b / top.weight);

      let secondary = '#38bdf8';
      const distinct = sorted.find(([bin]) => {
        const diff = Math.abs(bin - sorted[0][0]);
        return Math.min(diff, 12 - diff) >= 2;
      });
      if (distinct) {
        const sec = distinct[1];
        secondary = boostColor(sec.r / sec.weight, sec.g / sec.weight, sec.b / sec.weight);
      }

      return { primary, secondary };
    } catch (_) {
      return null;
    }
  }

  function extractPaletteFromUrl(url) {
    return new Promise((resolve) => {
      if (!url) return resolve(null);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = 36;
        c.height = 36;
        c.getContext('2d').drawImage(img, 0, 0, 36, 36);
        resolve(extractPaletteFromCanvas(c));
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  // Subtle Fairy Tail Magic Spark particle pool
  const magicSparks = [];

  function spawnMagicBurst(cx, cy, count = 14, maxSparks = 40) {
    if (magicSparks.length > maxSparks) return;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 1.2 + Math.random() * 2.8;
      magicSparks.push({
        x: cx + (Math.random() - 0.5) * 140,
        y: cy + (Math.random() - 0.5) * 40,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.5,
        size: 1.8 + Math.random() * 2.6,
        alpha: 0.95,
        decay: 0.018 + Math.random() * 0.016,
        gold: Math.random() > 0.3
      });
    }
  }

  function updateAndDrawSparks(ctx, accentHex) {
    for (let i = magicSparks.length - 1; i >= 0; i--) {
      const s = magicSparks[i];
      s.x += s.vx;
      s.y += s.vy;
      s.vx *= 0.97;
      s.vy *= 0.97;
      s.alpha -= s.decay;
      if (s.alpha <= 0.02) {
        magicSparks.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = s.alpha;
      ctx.fillStyle = s.gold ? '#ffe49e' : (accentHex || '#38bdf8');
      ctx.shadowColor = s.gold ? '#f5b942' : (accentHex || '#38bdf8');
      ctx.shadowBlur = 12;
      ctx.translate(s.x, s.y);
      ctx.beginPath();
      // 4-point celestial star spark
      for (let p = 0; p < 8; p++) {
        const r = p % 2 === 0 ? s.size * 1.9 : s.size * 0.55;
        const a = (Math.PI / 4) * p;
        if (p === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  global.ColorFx = {
    QUALITY_PROFILES,
    extractPaletteFromCanvas,
    extractPaletteFromUrl,
    spawnMagicBurst,
    updateAndDrawSparks
  };
})(window);
