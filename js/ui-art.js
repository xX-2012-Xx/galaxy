/* ==========================================================================
   Отрисовка звёзд и планет (вынесено из ui.js): спрайты, кэш, фильтры,
   fallback-рисование планеты. Модуль отдаёт window.UI_ART.create(deps).
   ========================================================================== */
(function () {
  'use strict';

  function create(deps) {
    const D = deps.D;
    const requestRender = deps.requestRender;
    const hexToRgb = deps.hexToRgb;
    const rgba = deps.rgba;
    // ---------- Звёздные спрайты и планеты ----------
    const starSpriteCache = new Map();
  
    function starSprite(color, withRays) {
      const key = color + (withRays === false ? '|n' : '|r');
      if (starSpriteCache.has(key)) return starSpriteCache.get(key);
      const SZ = 48;
      const cv = document.createElement('canvas');
      cv.width = SZ; cv.height = SZ;
      const c = cv.getContext('2d');
      const cx = SZ / 2, cy = SZ / 2;
      const col = hexToRgb(color);
  
      const g = c.createRadialGradient(cx, cy, 0, cx, cy, SZ * 0.5);
      g.addColorStop(0, rgba(col, 0.55));
      g.addColorStop(0.22, rgba(col, 0.20));
      g.addColorStop(1, rgba(col, 0));
      c.fillStyle = g;
      c.fillRect(0, 0, SZ, SZ);
  
      if (withRays !== false) {
        const ray = (dx, dy, len, w) => {
          const px = -dy, py = dx;
          c.beginPath();
          c.moveTo(cx + px * w, cy + py * w);
          c.lineTo(cx + dx * len, cy + dy * len);
          c.lineTo(cx - px * w, cy - py * w);
          c.closePath();
          c.fill();
        };
  
        c.fillStyle = rgba(col, 0.8);
        ray(0, -1, SZ * 0.47, SZ * 0.05);
        ray(0, 1, SZ * 0.47, SZ * 0.05);
        c.fillStyle = rgba(col, 0.6);
        ray(1, 0, SZ * 0.26, SZ * 0.045);
        ray(-1, 0, SZ * 0.26, SZ * 0.045);
      }
  
      c.fillStyle = '#ffffff';
      c.beginPath(); c.arc(cx, cy, SZ * 0.05, 0, 6.2832); c.fill();
  
      starSpriteCache.set(key, cv);
      return cv;
    }
  
    function planetSize(p) {
      if (p.isDwarf) return 0.45;
      switch (p.typeKey) {
        case 'gasGiant': return 1.7;
        case 'solidGiant': return 1.35;
        case 'continental': return 1.05;
        case 'ocean': return 0.98;
        case 'desert': return 0.92;
        case 'metal': return 0.82;
        default: return 1;
      }
    }
  
    function shade(col, k) {
      return 'rgb(' + Math.round(col[0] * k) + ',' + Math.round(col[1] * k) + ',' + Math.round(col[2] * k) + ')';
    }
  
    function drawPlanet(c, x, y, r, typeKey, seedNum, ringed) {
      const base = {
        desert: [217, 160, 102], continental: [111, 208, 140], ocean: [90, 168, 255],
        metal: [160, 176, 200], gasGiant: [232, 184, 120], solidGiant: [154, 143, 181]
      }[typeKey] || [150, 160, 180];
  
      if (ringed) {
        c.save();
        c.translate(x, y);
        c.rotate(-0.35);
        c.strokeStyle = 'rgba(230,220,190,0.35)';
        c.lineWidth = Math.max(1, r * 0.16);
        c.beginPath();
        c.ellipse(0, 0, r * 1.9, r * 0.55, 0, 0, 6.2832);
        c.stroke();
        c.restore();
      }
  
      const g = c.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.15, x, y, r);
      g.addColorStop(0, 'rgb(' + Math.min(255, base[0] + 55) + ',' + Math.min(255, base[1] + 55) + ',' + Math.min(255, base[2] + 55) + ')');
      g.addColorStop(0.55, 'rgb(' + base[0] + ',' + base[1] + ',' + base[2] + ')');
      g.addColorStop(1, shade(base, 0.35));
      c.fillStyle = g;
      c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.fill();
  
      if (typeKey === 'gasGiant') {
        c.save();
        c.beginPath(); c.arc(x, y, r * 0.97, 0, 6.2832); c.clip();
        c.strokeStyle = 'rgba(255,255,255,0.18)';
        c.lineWidth = Math.max(1, r * 0.14);
        for (let i = -2; i <= 2; i++) {
          c.beginPath();
          c.ellipse(x, y + i * r * 0.38, r * 0.96, r * 0.2, 0, 0, 6.2832);
          c.stroke();
        }
        c.restore();
      }
  
      c.strokeStyle = 'rgba(255,255,255,0.28)';
      c.lineWidth = Math.max(0.7, r * 0.08);
      c.beginPath(); c.arc(x, y, r * 0.99, 0, 6.2832); c.stroke();
    }
  
    // ---------- Спрайты объектов (прозрачные PNG из итоговых объектов) ----------
    const SPRITE_MAX = 40;            // ограничение кэша на слабой машине
    const sprites = new Map();
  
    function spriteEntry(path) {
      let e = sprites.get(path);
      if (!e) {
        e = { img: new Image(), ready: false };
        e.img.onload = function () { e.ready = true; requestRender(); };
        e.img.onerror = function () { e.err = true; requestRender(); };
        e.img.src = path;
        sprites.set(path, e);
        if (sprites.size > SPRITE_MAX) {
          const first = sprites.keys().next().value;
          if (first !== path) sprites.delete(first);
        }
      }
      return e;
    }
  
    // уменьшенная копия спрайта (512 не держим в памяти на каждый объект)
    function spriteCanvas(e, size) {
      const key = 'c' + size;
      if (e[key]) return e[key];
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(e.img, 0, 0, size, size);
      e[key] = c;
      return c;
    }
  
    // у звёзд ореол доходит до края карточки — плавно гасим его, чтобы не было квадрата
    function starMasked(e, size) {
      size = size || 256;
      const key = 'mask' + size;
      if (e[key]) return e[key];
      const c = spriteCanvas(e, size);
      const out = document.createElement('canvas');
      out.width = out.height = size;
      const g = out.getContext('2d');
      g.drawImage(c, 0, 0);
      const r = size / 2;
      const mask = g.createRadialGradient(r, r, r * 0.88, r, r, r);
      mask.addColorStop(0, 'rgba(0,0,0,1)');
      mask.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalCompositeOperation = 'destination-in';
      g.fillStyle = mask;
      g.fillRect(0, 0, size, size);
      e[key] = out;
      return out;
    }
  
    // вид планеты вынесен в js/planet-art.js — он же используется в тестах
    const ART = window.PLANET_ART;
    const spriteFile = ART.spriteFile;
    const planetArtType = ART.artType;
    const planetSpritePath = ART.spritePath;
  
    const STAR_ART_DIR = {
      whiteDwarf: 'white-dwarf', redDwarf: 'red-dwarf', yellowDwarf: 'yellow',
      orangeDwarf: 'orange-dwarf', giant: 'giant', subgiant: 'subgiant',
      supergiant: 'supergiant', hypergiant: 'hypergiant'
    };
  
    const STAR_SIZE_K = {
      whiteDwarf: 1, redDwarf: 0.9, yellowDwarf: 1, orangeDwarf: 1,
      giant: 1, subgiant: 1, supergiant: 1, hypergiant: 1
    };
  
    function starClassKey(st) {
      const cls = D.STAR_CLASSES[st.classIdx];
      return cls ? cls.key : 'yellowDwarf';
    }
  
    function starSpritePath(st) {
      const dir = STAR_ART_DIR[starClassKey(st)] || 'yellow';
      return 'sprites/stars/' + dir + '/' + spriteFile(dir, st.index * 11 + 5);
    }
  
    // атмосфера и температура подкрашивают готовый спрайт (правила в planet-art.js)
    const planetSpriteFilter = ART.filter;
  
    function starSpriteFilter(st) {
      const k = starClassKey(st);
      if (k === 'whiteDwarf') return 'saturate(0.2) hue-rotate(190deg) brightness(1.1)';
      if (k === 'hypergiant') return 'hue-rotate(-25deg) saturate(1.1)';
      if (k === 'supergiant') return 'hue-rotate(15deg)';
      return 'none';
    }
  
    // ширина спрайта в радиусах объекта (в карточке 512 тело занимает ~1/3)
    const PLANET_SPRITE_K = 3.05;
    const STAR_SPRITE_K = 3.2;
  
    // отфильтрованная копия (атмосфера/температура) — фильтр считается один раз
    function spriteTinted(e, filter, masked, size) {
      size = size || 256;
      const key = (masked ? 'm' + size + '|' : 'p' + size + '|') + filter;
      if (e[key]) return e[key];
      const base = masked ? starMasked(e, size) : spriteCanvas(e, size);
      const w = base.width;
      const c = document.createElement('canvas');
      c.width = c.height = w;
      const g = c.getContext('2d');
      if (filter && filter !== 'none') g.filter = filter;
      g.drawImage(base, 0, 0, w, w);
      e[key] = c;
      return c;
    }
  
    function drawPlanetArt(c, x, y, r, p, ringed, hiRes) {
      const e = spriteEntry(planetSpritePath(p));
      if (!e.ready) {
        drawPlanet(c, x, y, r, p.typeKey, p.id, ringed);
        return;
      }
      const s = r * PLANET_SPRITE_K;
      c.drawImage(spriteTinted(e, planetSpriteFilter(p), false, hiRes ? 512 : 256), x - s / 2, y - s / 2, s, s);
    }
  
    function drawStarArt(c, x, y, r, st, hiRes) {
      const e = spriteEntry(starSpritePath(st));
      if (!e.ready) return false;
      const s = r * STAR_SPRITE_K;
      c.drawImage(spriteTinted(e, starSpriteFilter(st), true, hiRes ? 512 : 256), x - s / 2, y - s / 2, s, s);
      return true;
    }
    return {
      starSprite, planetSize, shade, drawPlanet, spriteEntry, spriteCanvas, starMasked,
      starClassKey, starSpritePath, starSpriteFilter, spriteTinted, drawPlanetArt, drawStarArt,
      planetSpritePath, planetSpriteFilter, planetArtType, STAR_SIZE_K
    };
  }

  window.UI_ART = { create };
})();
