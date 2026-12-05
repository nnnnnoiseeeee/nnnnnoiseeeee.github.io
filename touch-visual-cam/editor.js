/* 편집실 (실험): 앱에서 찍은 사진·영상을 이 화면 안에서 편집하고, 템플릿으로 박자대로 자동 편집한다.
   - 모든 템플릿·전환·효과·글자 스타일은 이 프로젝트에서 직접 만든 것이다.
   - 음악은 외부 파일을 쓰지 않고 Web Audio 신시사이저로 이 코드가 직접 연주해서 만든다 (저작권 걱정 없음).
   - 메인 카메라 코드와 따로 떨어져 있어서, 지울 때는 이 파일과 index.html 의 EDK 줄만 지우면 된다. */
(() => {
'use strict';
const PHONE = document.querySelector('.phone') || document.body;
const q = (s, r = document) => r.querySelector(s);
const qa = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const fmt = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); return m + ':' + (s % 60).toFixed(1).padStart(4, '0'); };
const ease = (x) => x * x * (3 - 2 * x);
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ============ 1. 보관함 (IndexedDB): 앱에서 찍은 것 + 휴대폰에서 가져온 것 ============
const DB = { db: null };
function dbOpen() {
  if (DB.p) return DB.p;
  DB.p = new Promise((res) => {
    try {
      const r = indexedDB.open('touchVisualEdit', 1);
      r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('media')) d.createObjectStore('media', { keyPath: 'id' }); };
      r.onsuccess = () => { DB.db = r.result; res(DB.db); };
      r.onerror = () => res(null);
    } catch (e) { res(null); }
  });
  return DB.p;
}
const dbTx = async (mode, fn) => { const d = await dbOpen(); if (!d) return null; return new Promise((res) => { try { const tx = d.transaction('media', mode), st = tx.objectStore('media'); const out = fn(st); tx.oncomplete = () => res(out && out.result !== undefined ? out.result : true); tx.onerror = () => res(null); tx.onabort = () => res(null); } catch (e) { res(null); } }); };
const dbPut = (rec) => dbTx('readwrite', (st) => st.put(rec));
const dbDel = (id) => dbTx('readwrite', (st) => st.delete(id));
const dbAll = () => dbTx('readonly', (st) => st.getAll());

const LIB = new Map(); // id -> record {id, kind, blob, name, from, added, thumb, dur, w, h}
const MEM = new Map(); // id -> runtime {url, el, grab, ready, w, h, dur}
let libLoaded = null;
function loadLib() { if (!libLoaded) libLoaded = dbAll().then((all) => { (all || []).forEach((r) => { if (!LIB.has(r.id)) LIB.set(r.id, r); }); }); return libLoaded; }
function thumbOf(src, w, h, max = 160) { const k = max / Math.max(w, h), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); try { return c.toDataURL('image/jpeg', 0.7); } catch (e) { return ''; } }
async function addMedia(blob, kind, from, name) {
  const rec = { id: uid(), kind, blob, from, name: name || '', added: Date.now(), thumb: '', dur: 0, w: 0, h: 0 };
  LIB.set(rec.id, rec);
  const m = await media(rec.id);
  rec.thumb = m.thumb || ''; rec.dur = m.dur; rec.w = m.w; rec.h = m.h;
  const ok = await dbPut(rec); if (!ok) rec.memOnly = true;
  // 앱에서 찍은 것은 최근 40개만 남긴다 (휴대폰 저장 공간 보호)
  const cams = [...LIB.values()].filter((r) => r.from === 'cam').sort((a, b) => b.added - a.added);
  cams.slice(40).forEach((r) => { if (!usedIds().has(r.id)) { LIB.delete(r.id); dbDel(r.id); } });
  return rec;
}
// 화면에 그릴 미디어: 영상은 재생용 + 프레임 뽑기용 두 개
const HOLD = document.createElement('div'); HOLD.style.cssText = 'position:absolute;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none';
function mkVideo(url) { const v = document.createElement('video'); v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto'; v.crossOrigin = 'anonymous'; v.src = url; v.style.cssText = 'width:2px;height:2px'; HOLD.appendChild(v); return v; }
function media(id) {
  if (MEM.has(id)) return MEM.get(id).ready;
  const rec = LIB.get(id); const m = { id, w: 0, h: 0, dur: 0 }; MEM.set(id, m);
  if (!rec) { m.missing = true; m.ready = Promise.resolve(m); return m.ready; }
  m.url = URL.createObjectURL(rec.blob); m.kind = rec.kind;
  m.ready = new Promise((res) => {
    if (rec.kind === 'image') {
      const im = new Image(); im.onload = () => { m.el = im; m.w = im.naturalWidth; m.h = im.naturalHeight; m.dur = 0; m.thumb = rec.thumb || thumbOf(im, m.w, m.h); res(m); }; im.onerror = () => { m.missing = true; res(m); }; im.src = m.url;
    } else {
      const v = mkVideo(m.url); m.el = v; let done = false;
      const fin = () => { if (done) return; done = true; m.w = v.videoWidth || 720; m.h = v.videoHeight || 1280; m.dur = isFinite(v.duration) ? v.duration : (rec.dur || 3); res(m); };
      v.addEventListener('loadedmetadata', () => {
        if (!isFinite(v.duration)) { v.currentTime = 1e6; v.addEventListener('timeupdate', function f() { v.removeEventListener('timeupdate', f); v.currentTime = 0.05; }, { once: false }); }
        else v.currentTime = Math.min(0.3, v.duration / 3);
      });
      v.addEventListener('seeked', function f() { if (v.readyState >= 2 && isFinite(v.duration)) { v.removeEventListener('seeked', f); if (!rec.thumb) { try { m.thumb = thumbOf(v, v.videoWidth, v.videoHeight); } catch (e) {} } else m.thumb = rec.thumb; fin(); } });
      v.addEventListener('error', () => { m.missing = true; fin(); });
      setTimeout(fin, 6000);
      v.load();
    }
  });
  return m.ready;
}

// ============ 2. 우리가 직접 만든 음악 (Web Audio 합성) ============
const mtof = (n) => 440 * Math.pow(2, (n - 69) / 12);
function kit(ctx, out, seed) {
  const R = rng(seed);
  const nb = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = R() * 2 - 1;
  const verb = ctx.createConvolver(); { const L = ctx.sampleRate * 2.2, ir = ctx.createBuffer(2, L, ctx.sampleRate); for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < L; i++) d[i] = (R() * 2 - 1) * Math.pow(1 - i / L, 3.2); } verb.buffer = ir; }
  const vg = ctx.createGain(); vg.gain.value = 0.32; verb.connect(vg).connect(out);
  const env = (g, t, v, a, d) => { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); };
  const noise = (t, type, f, qq, v, d, dest = out) => { const s = ctx.createBufferSource(); s.buffer = nb; s.loop = true; s.playbackRate.value = 0.8 + R() * 0.4; const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = qq; const g = ctx.createGain(); env(g, t, v, 0.002, d); s.connect(fl).connect(g).connect(dest); s.start(t, R() * 0.5); s.stop(t + d + 0.05); };
  const K = {
    verb,
    kick(t, v = 0.9, low = 44) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(165, t); o.frequency.exponentialRampToValueAtTime(low, t + 0.12); env(g, t, v, 0.003, 0.4); o.connect(g).connect(out); o.start(t); o.stop(t + 0.5); noise(t, 'highpass', 3000, 0.7, v * 0.08, 0.01); },
    snare(t, v = 0.45) { noise(t, 'bandpass', 1800, 0.7, v, 0.17); noise(t, 'bandpass', 1800, 0.7, v * 0.25, 0.25, verb); const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(150, t + 0.08); env(g, t, v * 0.5, 0.002, 0.1); o.connect(g).connect(out); o.start(t); o.stop(t + 0.15); },
    clap(t, v = 0.45) { for (let k = 0; k < 3; k++) noise(t + k * 0.012, 'bandpass', 1300, 1.1, v * 0.7, 0.025); noise(t + 0.03, 'bandpass', 1300, 0.9, v, 0.16); noise(t + 0.03, 'bandpass', 1300, 0.9, v * 0.4, 0.3, verb); },
    hat(t, v = 0.12, open = false) { noise(t, 'highpass', 7600, 0.8, v, open ? 0.24 : 0.045); },
    rim(t, v = 0.25) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'square'; o.frequency.value = 1750; env(g, t, v, 0.001, 0.03); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800; o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + 0.06); },
    shaker(t, v = 0.05) { noise(t, 'highpass', 5000, 0.6, v, 0.07); },
    crackle(t0, len, v = 0.03) { const n = Math.floor(len * 6); for (let i = 0; i < n; i++) noise(t0 + R() * len, 'highpass', 2500 + R() * 4000, 2, v * (0.3 + R()), 0.006); },
    voice(t, f, dur, o = {}) {
      const g = ctx.createGain(), fl = ctx.createBiquadFilter(); fl.type = 'lowpass'; fl.Q.value = o.q || 0.8;
      const c0 = o.cut || 2400; fl.frequency.setValueAtTime(o.cutFrom || c0, t); if (o.cutTo) fl.frequency.exponentialRampToValueAtTime(o.cutTo, t + (o.cutTime || dur));
      const a = o.att || 0.005, r = o.rel || 0.12, v = o.vol || 0.15;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + a);
      if (o.dec) g.gain.setTargetAtTime(v * (o.sus == null ? 0.3 : o.sus), t + a, o.dec / 3);
      g.gain.setTargetAtTime(0.0001, t + dur, r / 3);
      const n = o.voices || 1;
      for (let i = 0; i < n; i++) { const os = ctx.createOscillator(); os.type = o.type || 'sawtooth'; os.frequency.setValueAtTime(f, t); if (o.slide) os.frequency.exponentialRampToValueAtTime(o.slide, t + (o.slideT || 0.12)); os.detune.value = n > 1 ? (i / (n - 1) - 0.5) * (o.spread || 18) : 0; if (o.vib) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = o.vib; lg.gain.value = 6; l.connect(lg).connect(os.detune); l.start(t); l.stop(t + dur + r + 0.1); } os.connect(fl); os.start(t); os.stop(t + dur + r + 0.1); }
      fl.connect(g); g.connect(o.bus || out); if (o.wet) { const w = ctx.createGain(); w.gain.value = o.wet; g.connect(w).connect(verb); }
    },
  };
  return K;
}
// 곡마다 박자(BPM)와 마디 수. gen 이 실제로 연주한다. 모두 이 프로젝트에서 직접 작곡한 짧은 반복 곡이다.
const TRACKS = [
  { id: 'neon', name: '네온 펄스', mood: '신나는 하우스 · 120 BPM', bpm: 120, bars: 16, gen(ctx, K, out, b, T) {
    const duck = ctx.createGain(); duck.connect(out);
    const prog = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 52, 55, 59], [55, 59, 62, 65]];
    for (let bar = 0; bar < this.bars; bar++) {
      const t0 = bar * 4 * b, ch = prog[bar % 4];
      for (let k = 0; k < 4; k++) { const t = t0 + k * b; K.kick(t); duck.gain.setValueAtTime(0.25, t); duck.gain.linearRampToValueAtTime(1, t + b * 0.6); K.hat(t + b / 2, 0.11); if (k % 2) K.clap(t, 0.4); if (bar % 2) K.hat(t + b * 0.75, 0.05); }
      K.hat(t0 + 3.5 * b, 0.08, true);
      for (let k = 0; k < 8; k++) K.voice(t0 + k * b / 2 + b / 4, mtof(ch[0] - 24), b * 0.2, { type: 'sawtooth', cut: 700, cutFrom: 1400, cutTo: 300, vol: 0.13, dec: 0.1, sus: 0.4, bus: duck });
      ch.forEach((n) => K.voice(t0, mtof(n), 4 * b - 0.05, { type: 'sawtooth', voices: 2, spread: 22, cut: 1600, att: 0.08, rel: 0.3, vol: 0.035, bus: duck, wet: 0.5 }));
      if (bar >= 8) for (let s = 0; s < 16; s++) K.voice(t0 + s * b / 4, mtof(ch[s % 4] + 12), b * 0.18, { type: 'square', cut: 3200, cutTo: 900, cutTime: 0.12, vol: 0.028, dec: 0.08, sus: 0.1, wet: 0.35 });
      if (bar % 8 === 7) for (let s = 0; s < 4; s++) K.snare(t0 + 3 * b + s * b / 4, 0.15 + s * 0.07);
    } } },
  { id: 'lofi', name: '느린 산책', mood: '잔잔한 로파이 · 84 BPM', bpm: 84, bars: 8, gen(ctx, K, out, b, T) {
    const prog = [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]], sw = b * 0.58;
    for (let bar = 0; bar < this.bars; bar++) {
      const t0 = bar * 4 * b, ch = prog[bar % 4];
      K.kick(t0, 0.7); K.kick(t0 + 2.5 * b, 0.55); K.snare(t0 + b, 0.28); K.snare(t0 + 3 * b, 0.28);
      for (let k = 0; k < 4; k++) { K.hat(t0 + k * b, 0.05); K.hat(t0 + k * b + sw, 0.035); }
      ch.forEach((n, i) => K.voice(t0 + i * 0.018, mtof(n), 3.7 * b, { type: 'triangle', cut: 1500, att: 0.01, dec: 1.2, sus: 0.35, rel: 0.5, vol: 0.06, vib: 4.5, wet: 0.45 }));
      K.voice(t0, mtof(ch[0] - 24), 1.8 * b, { type: 'sine', vol: 0.22, att: 0.01, rel: 0.2 }); K.voice(t0 + 2.5 * b, mtof(ch[2] - 24), 1.3 * b, { type: 'sine', vol: 0.18, rel: 0.2 });
      const mel = [ch[3] + 12, ch[2] + 12, ch[1] + 12]; if (bar % 2) mel.forEach((n, i) => K.voice(t0 + (1.5 + i) * b, mtof(n), b * 0.7, { type: 'sine', vol: 0.05, att: 0.01, dec: 0.4, sus: 0.2, wet: 0.6 }));
    }
    K.crackle(0, T, 0.02); } },
  { id: 'rush', name: '질주', mood: '빠른 트랩 · 140 BPM', bpm: 140, bars: 16, gen(ctx, K, out, b, T) {
    const roots = [48, 48, 51, 46], pent = [60, 63, 65, 67, 70, 72]; const R = rng(7);
    for (let bar = 0; bar < this.bars; bar++) {
      const t0 = bar * 4 * b, r = roots[(bar >> 1) % 4];
      K.kick(t0, 0.9, 38); K.kick(t0 + 1.75 * b, 0.7, 38); if (bar % 2) K.kick(t0 + 3.25 * b, 0.6, 38); K.clap(t0 + 2 * b, 0.5); K.snare(t0 + 2 * b, 0.2);
      for (let s = 0; s < 8; s++) K.hat(t0 + s * b / 2, s % 2 ? 0.06 : 0.1);
      if (bar % 2) for (let s = 0; s < 6; s++) K.hat(t0 + 3 * b + s * b / 6, 0.05 + s * 0.012);
      K.voice(t0, mtof(r - 12), 1.6 * b, { type: 'sine', vol: 0.32, att: 0.005, rel: 0.25 }); K.voice(t0 + 1.75 * b, mtof(r - 12), 2 * b, { type: 'sine', vol: 0.3, slide: mtof(r - 7), slideT: 0.18, rel: 0.25 });
      if (bar >= 4) for (let s = 0; s < 4; s++) if (R() < 0.6) K.voice(t0 + s * b + (R() < 0.3 ? b / 2 : 0), mtof(pent[Math.floor(R() * pent.length)]), b * 0.4, { type: 'square', cut: 2600, cutTo: 700, vol: 0.035, dec: 0.15, sus: 0.15, wet: 0.5 });
      if (bar % 4 === 0) [r + 12, r + 15, r + 19].forEach((n) => K.voice(t0, mtof(n), 16 * b, { type: 'sawtooth', voices: 2, cut: 900, att: 0.5, rel: 1, vol: 0.022, wet: 0.6 }));
    } } },
  { id: 'dawn', name: '새벽 공기', mood: '몽환적인 앰비언트 · 72 BPM', bpm: 72, bars: 8, gen(ctx, K, out, b, T) {
    const chords = [[50, 57, 62, 64, 69], [47, 54, 59, 62, 66], [43, 50, 55, 59, 62], [45, 52, 57, 61, 64]], scale = [62, 64, 66, 69, 71, 74, 76, 78]; const R = rng(11);
    for (let bar = 0; bar < this.bars; bar += 2) { const t0 = bar * 4 * b, ch = chords[(bar / 2) % 4]; ch.forEach((n) => K.voice(t0, mtof(n), 8 * b, { type: 'sawtooth', voices: 3, spread: 16, cut: 1100, att: 1.6, rel: 1.8, vol: 0.022, wet: 0.9 })); K.voice(t0, mtof(ch[0] - 12), 8 * b, { type: 'sine', vol: 0.14, att: 1, rel: 1.5 }); }
    for (let k = 0; k < this.bars * 4; k++) { K.shaker(k * b, 0.025); if (R() < 0.45) K.voice(k * b + (R() < 0.5 ? b / 2 : 0), mtof(scale[Math.floor(R() * scale.length)] + 12), 0.6, { type: 'sine', vol: 0.045, att: 0.004, dec: 0.5, sus: 0.05, rel: 1.2, wet: 1 }); }
  } },
  { id: 'pop', name: '통통 팝', mood: '밝은 팝 · 110 BPM', bpm: 110, bars: 8, gen(ctx, K, out, b, T) {
    const prog = [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]];
    for (let bar = 0; bar < this.bars; bar++) {
      const t0 = bar * 4 * b, ch = prog[bar % 4];
      K.kick(t0, 0.85); K.kick(t0 + 2 * b, 0.85); K.kick(t0 + 2.5 * b, 0.5); K.clap(t0 + b, 0.4); K.clap(t0 + 3 * b, 0.4);
      for (let s = 0; s < 8; s++) K.hat(t0 + s * b / 2, s % 2 ? 0.09 : 0.05);
      for (let s = 0; s < 8; s++) K.voice(t0 + s * b / 2, mtof(ch[[0, 1, 2, 1, 0, 2, 1, 2][s]] + 12), b * 0.35, { type: 'triangle', cut: 4000, cutTo: 1200, vol: 0.07, dec: 0.15, sus: 0.2, wet: 0.3 });
      for (let s = 0; s < 4; s++) K.voice(t0 + s * b, mtof(ch[0] - (s % 2 ? 12 : 24)), b * 0.8, { type: 'square', cut: 600, vol: 0.09, dec: 0.2, sus: 0.5 });
      if (bar % 4 === 3) K.voice(t0 + 3 * b, mtof(ch[2] + 24), b, { type: 'sine', vol: 0.06, slide: mtof(ch[2] + 12), slideT: 0.5, wet: 0.5 });
    } } },
  { id: 'tick', name: '박자만', mood: '드럼만 · 100 BPM', bpm: 100, bars: 4, gen(ctx, K, out, b, T) {
    for (let bar = 0; bar < this.bars; bar++) { const t0 = bar * 4 * b; for (let k = 0; k < 4; k++) { K.kick(t0 + k * b, k === 0 ? 0.9 : 0.6); K.hat(t0 + k * b + b / 2, 0.08); if (k % 2) K.rim(t0 + k * b, 0.22); } }
  } },
];
const TRACK = (id) => TRACKS.find((t) => t.id === id);
const BUF = new Map();
async function trackBuffer(id) {
  if (BUF.has(id)) return BUF.get(id);
  const tr = TRACK(id); if (!tr) return null;
  const p = (async () => {
    const b = 60 / tr.bpm, T = tr.bars * 4 * b, sr = 44100;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext; if (!OAC) return null;
    const ctx = new OAC(2, Math.ceil(sr * T), sr);
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    const mg = ctx.createGain(); mg.gain.value = 0.85; comp.connect(mg).connect(ctx.destination);
    const K = kit(ctx, comp, tr.bpm * 31 + tr.bars);
    tr.gen(ctx, K, comp, b, T);
    try { return await ctx.startRendering(); } catch (e) { console.warn(e); return null; }
  })();
  BUF.set(id, p); return p;
}

// ============ 3. 전환·효과·움직임·글자 스타일 (모두 직접 만든 것) ============
const TRS = [['cut', '바로'], ['fade', '스르륵'], ['flash', '번쩍'], ['zoom', '줌 인'], ['whip', '휙 밀기'], ['glitch', '지지직'], ['circle', '동그라미'], ['spin', '회전'], ['dip', '암전']];
const FXS = [['none', '원본'], ['warm', '따뜻'], ['cool', '차갑게'], ['mono', '흑백'], ['film', '필름'], ['vivid', '선명'], ['glow', '빛 번짐'], ['rgb', '색 갈라짐'], ['vhs', '비디오테이프'], ['dream', '꿈결'], ['neon', '네온 선']];
const MOS = [['none', '그대로'], ['zin', '천천히 다가가기'], ['zout', '천천히 물러나기'], ['pan', '옆으로 훑기'], ['punch', '박자마다 쿵'], ['shake', '박자마다 흔들'], ['drift', '살짝 기울기']];
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3];
const TSTY = [['clean', '기본'], ['label', '라벨'], ['neon', '네온'], ['type', '타자기'], ['big', '큰 글씨'], ['serif', '명조'], ['caption', '자막']];
const RATIOS = { '9:16': [720, 1280], '4:5': [864, 1080], '1:1': [960, 960], '16:9': [1280, 720] };
const idx = (list, id) => Math.max(0, list.findIndex((x) => x[0] === id));

// ============ 4. 템플릿 (우리가 직접 만든 컷 순서·박자·전환) ============
// b = 박자 수, tr = 이 컷으로 들어올 때 전환, mo = 움직임, fx = 효과, hint = 따라 찍기 안내
const TPL = [
  { id: 'beatcut', name: '쿵짝 비트 컷', desc: '쿵 할 때마다 컷이 넘어가고 화면이 튀어요', track: 'neon', color: ['#ff3d8b', '#ffb03b'],
    slots: [{ b: 4, hint: '넓은 풍경으로 시작', tr: 'fade', mo: 'zin', fx: 'vivid' }, { b: 2, hint: '가까이 한 컷', tr: 'flash', mo: 'punch', fx: 'vivid' }, { b: 2, hint: '움직이는 것', tr: 'zoom', mo: 'punch', fx: 'vivid' }, { b: 2, hint: '사람 또는 손', tr: 'flash', mo: 'punch', fx: 'rgb' }, { b: 2, hint: '하늘이나 불빛', tr: 'whip', mo: 'punch', fx: 'vivid' }, { b: 2, hint: '발걸음', tr: 'glitch', mo: 'shake', fx: 'rgb' }, { b: 2, hint: '재밌는 표정', tr: 'flash', mo: 'punch', fx: 'vivid' }, { b: 4, hint: '마지막 풍경', tr: 'zoom', mo: 'zout', fx: 'glow' }],
    texts: [{ text: 'TODAY', style: 'big', b0: 0, b1: 4, y: 0.42 }, { text: '{date}', style: 'label', b0: 16, b1: 20, y: 0.82 }] },
  { id: 'daylog', name: '하루 기록', desc: '느긋한 음악에 하루를 차곡차곡', track: 'lofi', color: ['#f2c38b', '#8b6f5a'],
    slots: [{ b: 4, hint: '아침 창문이나 하늘', tr: 'fade', mo: 'zin', fx: 'film' }, { b: 4, hint: '마신 것 · 먹은 것', tr: 'fade', mo: 'pan', fx: 'film' }, { b: 4, hint: '걷는 길', tr: 'fade', mo: 'zin', fx: 'film' }, { b: 4, hint: '오늘 본 것', tr: 'dip', mo: 'zout', fx: 'film' }, { b: 4, hint: '사람이나 반려동물', tr: 'fade', mo: 'drift', fx: 'film' }, { b: 8, hint: '저녁 불빛', tr: 'fade', mo: 'zout', fx: 'warm' }],
    texts: [{ text: '오늘의 기록', style: 'serif', b0: 0, b1: 6, y: 0.5 }, { text: '{date}', style: 'type', b0: 1, b1: 6, y: 0.6 }, { text: '좋은 하루', style: 'caption', b0: 22, b1: 28, y: 0.86 }] },
  { id: 'montage', name: '빠른 몽타주', desc: '한 박자마다 휙휙, 짧고 강하게', track: 'rush', color: ['#3bd6ff', '#7a3bff'],
    slots: [{ b: 2, hint: '첫 장면', tr: 'glitch', mo: 'punch', fx: 'rgb' }, ...Array.from({ length: 10 }, (_, i) => ({ b: 1, hint: ['손', '발', '눈', '하늘', '길', '불빛', '친구', '물건', '그림자', '창문'][i], tr: ['whip', 'glitch', 'flash', 'spin', 'whip'][i % 5], mo: i % 2 ? 'shake' : 'punch', fx: i % 3 === 0 ? 'rgb' : 'vivid' })), { b: 4, hint: '마지막 컷', tr: 'zoom', mo: 'zout', fx: 'glow' }],
    texts: [{ text: 'GO', style: 'big', b0: 0, b1: 2, y: 0.5 }] },
  { id: 'mood', name: '잔잔한 무드', desc: '길게 스르륵, 꿈처럼 흐릿하게', track: 'dawn', color: ['#a7b8ff', '#ffc4e1'],
    slots: [{ b: 8, hint: '하늘이나 바다', tr: 'fade', mo: 'zin', fx: 'dream' }, { b: 8, hint: '천천히 움직이는 것', tr: 'fade', mo: 'pan', fx: 'dream' }, { b: 8, hint: '빛이 비치는 곳', tr: 'fade', mo: 'drift', fx: 'glow' }, { b: 8, hint: '멀어지는 풍경', tr: 'dip', mo: 'zout', fx: 'dream' }],
    texts: [{ text: '천천히', style: 'serif', b0: 1, b1: 8, y: 0.45 }, { text: '숨 고르기', style: 'serif', b0: 25, b1: 32, y: 0.55 }] },
  { id: 'count', name: '3·2·1 공개', desc: '숫자 카운트다운 뒤에 짠 하고 공개', track: 'pop', color: ['#ffe03b', '#ff6a3b'],
    slots: [{ b: 2, hint: '살짝 가린 장면', tr: 'cut', mo: 'punch', fx: 'mono' }, { b: 2, hint: '조금 더 보이게', tr: 'flash', mo: 'punch', fx: 'mono' }, { b: 2, hint: '거의 다 보이게', tr: 'flash', mo: 'punch', fx: 'mono' }, { b: 4, hint: '짠! 공개', tr: 'circle', mo: 'zout', fx: 'vivid' }, { b: 4, hint: '다른 각도', tr: 'whip', mo: 'zin', fx: 'vivid' }, { b: 4, hint: '마지막 모습', tr: 'zoom', mo: 'punch', fx: 'glow' }],
    texts: [{ text: '3', style: 'big', b0: 0, b1: 2, y: 0.5 }, { text: '2', style: 'big', b0: 2, b1: 4, y: 0.5 }, { text: '1', style: 'big', b0: 4, b1: 6, y: 0.5 }, { text: '짠!', style: 'label', b0: 6, b1: 10, y: 0.78 }] },
  { id: 'night', name: '네온 밤', desc: '밤 불빛에 네온 선과 빛 번짐', track: 'neon', color: ['#ff3dd8', '#3b6bff'],
    slots: [{ b: 4, hint: '밤거리 불빛', tr: 'fade', mo: 'zin', fx: 'glow' }, { b: 4, hint: '간판이나 가로등', tr: 'whip', mo: 'punch', fx: 'neon' }, { b: 4, hint: '지나가는 차', tr: 'glitch', mo: 'pan', fx: 'glow' }, { b: 4, hint: '사람 실루엣', tr: 'spin', mo: 'punch', fx: 'neon' }, { b: 4, hint: '반짝이는 것', tr: 'flash', mo: 'shake', fx: 'rgb' }, { b: 4, hint: '마지막 불빛', tr: 'zoom', mo: 'zout', fx: 'glow' }],
    texts: [{ text: 'NIGHT', style: 'neon', b0: 0, b1: 8, y: 0.3 }, { text: '{date}', style: 'neon', b0: 20, b1: 24, y: 0.75 }] },
];
const today = () => { const d = new Date(); return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0'); };
const tplText = (t) => t.replace('{date}', today());
// 따라 찍기·미리보기에 쓰는 자리표시 화면 (번호 + 안내)
const PH = new Map();
function placeholder(n, hint, c0, c1) {
  const key = n + hint + c0; if (PH.has(key)) return PH.get(key);
  const c = document.createElement('canvas'); c.width = 720; c.height = 1280; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 720, 1280); g.addColorStop(0, c0); g.addColorStop(1, c1); x.fillStyle = g; x.fillRect(0, 0, 720, 1280);
  x.globalAlpha = 0.18; for (let i = 0; i < 9; i++) { x.beginPath(); x.arc(360, 640, 120 + i * 90, 0, 7); x.lineWidth = 2; x.strokeStyle = '#fff'; x.stroke(); } x.globalAlpha = 1;
  x.fillStyle = 'rgba(0,0,0,.25)'; x.font = '700 360px "Red Hat Display",system-ui,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(n), 366, 606);
  x.fillStyle = '#fff'; x.fillText(String(n), 360, 600);
  x.font = '600 46px system-ui,sans-serif'; x.fillText(hint, 360, 860); x.font = '500 30px system-ui,sans-serif'; x.globalAlpha = 0.8; x.fillText('사진·영상을 넣으면 이 자리에 들어가요', 360, 930);
  PH.set(key, c); return c;
}

// ============ 5. 프로젝트 상태 + 되돌리기 ============
const KEY = 'touchVisual.edit.project';
const blank = () => ({ ratio: '9:16', clips: [], texts: [], music: { track: null, vol: 0.8 }, orig: 1, tpl: null });
let P = (() => { try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j && Array.isArray(j.clips)) return Object.assign(blank(), j); } catch (e) {} return blank(); })();
const HIST = [], REDO = [];
function snapshot() { HIST.push(JSON.stringify(P)); if (HIST.length > 60) HIST.shift(); REDO.length = 0; syncUndo(); }
function persist() { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (e) {} }
function prefetch() { P.clips.forEach((c, i) => { if (!i || c.tr === 'cut') return; const pc = P.clips[i - 1]; if (pc.kind === 'video') frameAt(pc, Math.max(pc.in, pc.out - 0.05)); if (c.kind === 'video') frameAt(c, c.in); }); }
function changed(full = true) { layout(); persist(); prefetch(); if (full) renderTL(); renderTools(); dirty = true; }
function undo() { if (!HIST.length) return; REDO.push(JSON.stringify(P)); P = JSON.parse(HIST.pop()); sel = null; changed(); syncUndo(); }
function redo() { if (!REDO.length) return; HIST.push(JSON.stringify(P)); P = JSON.parse(REDO.pop()); sel = null; changed(); syncUndo(); }
function usedIds() { return new Set(P.clips.map((c) => c.media)); }
const beatLen = () => { const tr = TRACK(P.music.track); return tr ? 60 / tr.bpm : 0; };
const clipDur = (c) => c.kind === 'image' || c.kind === 'ph' ? c.dur : Math.max(0.1, (c.out - c.in) / c.speed);
let STARTS = [], DUR = 0;
function layout() { let t = 0; STARTS = P.clips.map((c) => { const s = t; t += clipDur(c); return s; }); DUR = t; }
function clipAt(t) { for (let i = P.clips.length - 1; i >= 0; i--) if (t >= STARTS[i] - 1e-6) return i; return 0; }
function newClip(rec, dur) {
  const m = MEM.get(rec.id) || {};
  if (rec.kind === 'image') return { id: uid(), media: rec.id, kind: 'image', dur: dur || 3, speed: 1, in: 0, out: 0, tr: 'fade', fx: 'none', amt: 1, mo: 'zin', zoom: 1, px: 0, py: 0, mute: false };
  const d = m.dur || rec.dur || 3;
  return { id: uid(), media: rec.id, kind: 'video', in: 0, out: d, speed: 1, tr: 'fade', fx: 'none', amt: 1, mo: 'none', zoom: 1, px: 0, py: 0, mute: false };
}
// 영상을 정해진 길이(L초)에 맞춰 넣는다: 길면 앞 1/4쯤부터 L초, 짧으면 느리게 늘린다
function fitVideo(c, d, L) {
  if (d >= L) { const s = Math.min(d - L, d * 0.25); c.in = s; c.out = s + L; c.speed = 1; }
  else { c.in = 0; c.out = d; c.speed = Math.max(0.25, d / L); c.out = Math.min(d, L * c.speed); }
}

// ============ 6. 화면 만들기 (WebGL 2단계: 전환 → 효과) ============
const out = document.createElement('canvas'); out.id = 'ekOut'; const ox = out.getContext('2d');
const glc = document.createElement('canvas'); const gl = glc.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
const VS = 'attribute vec2 p;varying vec2 vUv;void main(){vUv=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
const FS1 = `precision highp float;varying vec2 vUv;uniform sampler2D uS0,uS1;uniform vec4 uX0,uX1;uniform vec2 uA;uniform float uOut,uP,uTime;uniform int uTr;
float h1(float n){return fract(sin(n)*43758.5453);}
vec3 smp(sampler2D s,vec2 uv,float sa,vec4 x){vec2 p=uv-.5;p.x*=uOut;float c=cos(x.w),si=sin(x.w);p=mat2(c,-si,si,c)*p;p=(p-x.yz)/x.x;float k=max(1.,uOut/sa);vec2 t=vec2(p.x/(sa*k),p.y/k)+.5;
 float m=step(0.,t.x)*step(t.x,1.)*step(0.,t.y)*step(t.y,1.);t=clamp(t,0.,1.);return texture2D(s,t).rgb*mix(.0,1.,m);}
vec3 A(vec2 uv){return smp(uS0,uv,uA.x,uX0);}vec3 B(vec2 uv){return smp(uS1,uv,uA.y,uX1);}
void main(){vec2 uv=vUv;float p=uP;vec3 c;
 if(uTr==0){c=p<.5?A(uv):B(uv);}
 else if(uTr==1){c=mix(A(uv),B(uv),smoothstep(0.,1.,p));}
 else if(uTr==2){c=p<.5?A(uv):B(uv);c=mix(c,vec3(1.),pow(1.-abs(p*2.-1.),1.6));}
 else if(uTr==3){vec2 d=uv-.5;vec3 a=vec3(0.),b=vec3(0.);for(int i=0;i<6;i++){float f=float(i)/5.;a+=A(.5+d/(1.+p*1.4+f*.12*p));b+=B(.5+d*(1.+(1.-p)*.6+f*.12*(1.-p)));}c=mix(a,b,smoothstep(.35,.65,p))/6.;}
 else if(uTr==4){float e=p*p*(3.-2.*p);float bl=sin(p*3.1416)*.09;vec3 s=vec3(0.);for(int i=0;i<8;i++){float o=(float(i)/7.-.5)*bl;vec2 u=uv+vec2(e+o,0.);s+=u.x<1.?A(u):B(u-vec2(1.,0.));}c=s/8.;}
 else if(uTr==5){float row=floor(uv.y*28.);float r=h1(row+floor(p*14.)*7.13);float k=sin(p*3.1416);float off=(r-.5)*.25*k*step(.55,r);vec2 u=uv+vec2(off,0.);bool useB=p>.5^^(h1(row*3.1+floor(p*10.))<.25*k);
  vec3 a=useB?B(u):A(u);vec3 sh=useB?B(u+vec2(.012*k,0.)):A(u+vec2(.012*k,0.));c=vec3(sh.r,a.g,a.b);}
 else if(uTr==6){float d=length((uv-.5)*vec2(uOut,1.));float r=p*.75*max(uOut,1.)*1.6;c=mix(B(uv),A(uv),smoothstep(r-.01,r+.01,d));}
 else if(uTr==7){float an=(p<.5?p:p-1.)*2.6;vec2 d=uv-.5;d.x*=uOut;vec3 s=vec3(0.);for(int i=0;i<6;i++){float a2=an*(1.+float(i)*.05);vec2 r=mat2(cos(a2),-sin(a2),sin(a2),cos(a2))*d;r.x/=uOut;r=r*(1.+abs(an)*.25)+.5;s+=p<.5?A(r):B(r);}c=s/6.;}
 else {c=p<.5?A(uv)*(1.-p*2.):B(uv)*(p*2.-1.);}
 gl_FragColor=vec4(c,1.);}`;
const FS2 = `precision highp float;varying vec2 vUv;uniform sampler2D uS;uniform vec2 uRes;uniform float uTime,uBeat,uAmt;uniform int uFx;
float h2(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
float L(vec3 c){return dot(c,vec3(.299,.587,.114));}
vec3 S(vec2 u){return texture2D(uS,clamp(u,0.,1.)).rgb;}
void main(){vec2 uv=vUv;vec3 o=S(uv);vec3 c=o;vec2 px=1./uRes;
 if(uFx==1){c=o*vec3(1.08,1.,.86)+vec3(.03,.01,0.);c=mix(vec3(L(c)),c,1.1);}
 else if(uFx==2){c=o*vec3(.88,1.,1.12)+vec3(0.,.01,.03);}
 else if(uFx==3){float l=L(o);l=smoothstep(.02,.98,l);c=vec3(l);}
 else if(uFx==4){vec2 w=uv+vec2(sin(uTime*7.)*.0012,cos(uTime*5.)*.0015);c=S(w);float l=L(c);c=mix(vec3(l),c,.82);c=c*.86+.07;c+=vec3(.06,.02,-.03)*smoothstep(.4,1.,l);c+=(h2(uv*uRes+fract(uTime)*91.)-.5)*.09;float v=length((uv-.5)*vec2(1.,1.2));c*=1.-smoothstep(.35,.85,v)*.55;}
 else if(uFx==5){c=mix(vec3(L(o)),o,1.38);c=c*c*(3.-2.*c)*.6+c*.4;}
 else if(uFx==6){vec3 g=vec3(0.);for(int i=0;i<12;i++){float a=float(i)*.5236;for(int j=1;j<3;j++){vec2 d=vec2(cos(a),sin(a))*float(j)*14.*px*(1.+uBeat*.6);vec3 s=S(uv+d);g+=s*smoothstep(.55,.95,L(s));}}c=o+g/24.*1.9;}
 else if(uFx==7){vec2 d=(uv-.5)*(.012+uBeat*.03);c=vec3(S(uv+d).r,o.g,S(uv-d).b);}
 else if(uFx==8){float y=uv.y;float off=sin(y*45.+uTime*6.)*.0018+(h2(vec2(floor(y*60.),floor(uTime*12.)))-.5)*.006*step(.9,h2(vec2(floor(uTime*3.),1.)));vec2 u=uv+vec2(off,0.);c=vec3(S(u+vec2(.004,0.)).r,S(u).g,S(u-vec2(.004,0.)).b);c=mix(vec3(L(c)),c,.75);c*=.9+.1*sin(uv.y*uRes.y*1.6);c+=(h2(uv*uRes+uTime)-.5)*.05;}
 else if(uFx==9){vec3 b=vec3(0.);for(int i=0;i<8;i++){float a=float(i)*.785;b+=S(uv+vec2(cos(a),sin(a))*10.*px);}b/=8.;c=mix(o,b,.55);c=pow(max(c,0.),vec3(.82))*vec3(1.03,.97,1.05)+vec3(.04,.02,.05);}
 else if(uFx==10){float gx=L(S(uv+vec2(px.x,0.)))-L(S(uv-vec2(px.x,0.)));float gy=L(S(uv+vec2(0.,px.y)))-L(S(uv-vec2(0.,px.y)));float e=smoothstep(.04,.25,length(vec2(gx,gy))*(1.+uBeat));
  vec3 hue=.5+.5*cos(6.2832*(uv.y*.6+uTime*.15+vec3(0.,.33,.67)));c=o*.28+hue*e*1.4;}
 gl_FragColor=vec4(mix(o,c,uAmt),1.);}`;
function prog(fs) { const p = gl.createProgram(); [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]].forEach(([t, s]) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(sh)); gl.attachShader(p, sh); }); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); } return { p, u }; }
let G = null;
function glInit() {
  if (G || !gl) return G;
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255])); return t; };
  G = { p1: prog(FS1), p2: prog(FS2), t0: tex(), t1: tex(), ts: tex(), fb: gl.createFramebuffer(), src: [null, null], w: 0, h: 0 };
  return G;
}
function glSize(w, h) { if (G.w === w && G.h === h) return; G.w = w; G.h = h; glc.width = w; glc.height = h; gl.bindTexture(gl.TEXTURE_2D, G.ts); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindFramebuffer(gl.FRAMEBUFFER, G.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, G.ts, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
function upload(slot, src, live) {
  const t = slot ? G.t1 : G.t0; gl.bindTexture(gl.TEXTURE_2D, t);
  if (!live && G.src[slot] === src) return;
  G.src[slot] = src; gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); } catch (e) {}
}
// 클립의 지금 시점 움직임: [줌, x이동, y이동, 회전]
function xform(c, lt, d, t) {
  const k = d > 0 ? clamp(lt / d) : 0, beat = beatEnv(t); let z = c.zoom || 1, x = c.px || 0, y = c.py || 0, r = 0;
  if (c.mo === 'zin') z *= 1 + 0.14 * ease(k); else if (c.mo === 'zout') z *= 1.14 - 0.14 * ease(k);
  else if (c.mo === 'pan') { z *= 1.14; x += (k - 0.5) * 0.12; }
  else if (c.mo === 'punch') z *= 1 + 0.09 * beat;
  else if (c.mo === 'shake') { z *= 1.06 + 0.03 * beat; const n = Math.floor(t * 18); x += (Math.sin(n * 12.9) * 0.5) * 0.03 * beat; y += (Math.sin(n * 78.2) * 0.5) * 0.03 * beat; r = Math.sin(n * 3.7) * 0.02 * beat; }
  else if (c.mo === 'drift') { z *= 1.08; r = (k - 0.5) * 0.05; }
  return [z, x, y, r];
}
function beatEnv(t) { const b = beatLen(); if (!b) return 0; const ph = (t / b) % 1; return Math.exp(-ph * 7); }
// 전환에 쓰는 "앞 컷 마지막 장면 / 뒤 컷 첫 장면" 프레임 캐시
const FR = new Map(); const FRQ = []; let frBusy = false;
function srcOfClip(c) { if (c.kind === 'ph') return placeholder(c.n, c.hint, c.c0, c.c1); const m = MEM.get(c.media); if (!m || m.missing) return placeholder('?', '파일 없음', '#333', '#111'); return m.el; }
function frameAt(c, time) {
  if (c.kind !== 'video') return srcOfClip(c);
  const key = c.media + '@' + time.toFixed(2); if (FR.has(key)) return FR.get(key);
  if (!FRQ.some((x) => x.key === key)) { FRQ.push({ key, media: c.media, time }); pumpFR(); }
  return null;
}
function pumpFR() {
  if (frBusy || !FRQ.length) return; const job = FRQ.shift(); const m = MEM.get(job.media); if (!m || !m.url) { pumpFR(); return; }
  frBusy = true; if (!m.grab) m.grab = mkVideo(m.url); const v = m.grab;
  const go = () => {
    const done = () => { v.removeEventListener('seeked', done); try { const k = Math.min(1, 540 / Math.max(v.videoWidth, v.videoHeight)); const cv = document.createElement('canvas'); cv.width = Math.round(v.videoWidth * k); cv.height = Math.round(v.videoHeight * k); cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height); cv.vw = v.videoWidth; cv.vh = v.videoHeight; FR.set(job.key, cv); dirty = true; } catch (e) {} frBusy = false; pumpFR(); };
    v.addEventListener('seeked', done); v.currentTime = Math.max(0, Math.min(job.time, (v.duration || job.time) - 0.04));
    setTimeout(() => { if (frBusy) done(); }, 2500);
  };
  if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true });
}
const aspectOf = (src) => { if (!src) return 1; const w = src.videoWidth || src.naturalWidth || src.vw || src.width, h = src.videoHeight || src.naturalHeight || src.vh || src.height; return w && h ? w / h : 1; };

let W = 720, H = 1280;
function setRes(scale = 1) { const r = RATIOS[P.ratio] || RATIOS['9:16']; W = Math.round(r[0] * scale / 2) * 2; H = Math.round(r[1] * scale / 2) * 2; out.width = W; out.height = H; fitStage(); dirty = true; }
// 지금 시점 t 의 한 장면을 그린다
function render(t) {
  if (!glInit()) return;
  glSize(W, H); gl.viewport(0, 0, W, H);
  if (!P.clips.length) { ox.fillStyle = '#0b0b0f'; ox.fillRect(0, 0, W, H); return; }
  const i = clipAt(t), c = P.clips[i], st = STARTS[i], d = clipDur(c), lt = t - st;
  let from = null, to = null, fromC, toC, fromLt, toLt, p = 0, tr = 0, liveSlot = 0;
  const td = c.tr === 'cut' ? 0 : Math.min(0.5, d * 0.4), nx = P.clips[i + 1];
  const tdN = nx && nx.tr !== 'cut' ? Math.min(0.5, clipDur(nx) * 0.4, d * 0.4) : 0;
  const live = liveSrc(c, lt);
  if (i > 0 && td > 0 && lt < td / 2) { // 뒤쪽 절반: 앞 클립 마지막 장면 → 지금 클립
    const pc = P.clips[i - 1], pd = clipDur(pc);
    from = frameAt(pc, pc.kind === 'video' ? Math.max(pc.in, pc.out - 0.05) : 0); fromC = pc; fromLt = pd; to = live; toC = c; toLt = lt; p = 0.5 + lt / td; tr = idx(TRS, c.tr); liveSlot = 1;
    if (!from) { tr = 0; p = 1; }
  } else if (nx && tdN > 0 && d - lt < tdN / 2) { // 앞쪽 절반: 지금 클립 → 다음 클립 첫 장면
    to = frameAt(nx, nx.kind === 'video' ? nx.in : 0); toC = nx; toLt = 0; from = live; fromC = c; fromLt = lt; p = 0.5 - (d - lt) / tdN; tr = idx(TRS, nx.tr); liveSlot = 0;
    if (!to) { tr = 0; p = 0; }
  } else { from = live; fromC = c; fromLt = lt; to = live; toC = c; toLt = lt; p = 0; tr = 0; }
  const g1 = G.p1; gl.bindFramebuffer(gl.FRAMEBUFFER, G.fb); gl.useProgram(g1.p);
  gl.activeTexture(gl.TEXTURE0); if (from) upload(0, from, from === live && liveIsVideo(c));
  gl.activeTexture(gl.TEXTURE1); if (to === from) gl.bindTexture(gl.TEXTURE_2D, G.t0); else if (to) upload(1, to, to === live && liveIsVideo(c));
  gl.uniform1i(g1.u.uS0, 0); gl.uniform1i(g1.u.uS1, 1);
  gl.uniform4fv(g1.u.uX0, xform(fromC, fromLt, clipDur(fromC), t)); gl.uniform4fv(g1.u.uX1, xform(toC, toLt, clipDur(toC), t));
  gl.uniform2f(g1.u.uA, aspectOf(from), aspectOf(to)); gl.uniform1f(g1.u.uOut, W / H); gl.uniform1f(g1.u.uP, clamp(p)); gl.uniform1i(g1.u.uTr, tr); gl.uniform1f(g1.u.uTime, t);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const g2 = G.p2; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.useProgram(g2.p);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, G.ts); gl.uniform1i(g2.u.uS, 2);
  const fc = liveSlot && p < 0.5 ? fromC : (p >= 0.5 ? toC : fromC);
  gl.uniform2f(g2.u.uRes, W, H); gl.uniform1f(g2.u.uTime, t); gl.uniform1f(g2.u.uBeat, beatEnv(t)); gl.uniform1f(g2.u.uAmt, fc.amt == null ? 1 : fc.amt); gl.uniform1i(g2.u.uFx, idx(FXS, fc.fx));
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  ox.drawImage(glc, 0, 0, W, H);
  drawTexts(t);
}
function liveIsVideo(c) { return c.kind === 'video' && MEM.get(c.media) && !MEM.get(c.media).missing; }
function liveSrc(c, lt) {
  if (!liveIsVideo(c)) return srcOfClip(c);
  const v = MEM.get(c.media).el;
  if (v.readyState >= 2 && !v.seeking) return v;
  return frameAt(c, c.in + lt * c.speed) || frameAt(c, c.in) || v;
}

// ============ 7. 글자 ============
const FONTS_URL = 'https://fonts.googleapis.com/css2?family=Black+Han+Sans&family=Nanum+Myeongjo:wght@700&family=Nanum+Gothic+Coding:wght@700&display=swap';
let fontsP = null;
function loadFonts() { if (fontsP) return fontsP; const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = FONTS_URL; document.head.appendChild(l); fontsP = new Promise((r) => { l.onload = () => { Promise.all(['40px "Black Han Sans"', '700 40px "Nanum Myeongjo"', '700 40px "Nanum Gothic Coding"'].map((f) => document.fonts && document.fonts.load(f, '가A').catch(() => {}))).then(() => { dirty = true; r(); }); }; l.onerror = r; }); return fontsP; }
const BOX = new Map();
function rr(x, X, Y, w, h, r) { x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); }
function drawTexts(t) {
  BOX.clear(); const x = ox, beat = beatEnv(t);
  for (const tx of P.texts) {
    let lt = t - tx.start, rt = tx.end - t; if (lt < 0 || rt < 0) continue;
    if (!playing && !exporting) { lt = Math.max(lt, 2); rt = Math.max(rt, 1); } // 멈춰 있을 때는 글자를 다 보여준다
    const st = tx.style, base = H * 0.055 * (tx.size || 1), a = clamp(lt / 0.3) * clamp(rt / 0.25);
    let txt = tx.text || ' ';
    if (st === 'type') txt = txt.slice(0, Math.floor(lt * 14)) + (Math.floor(t * 2.5) % 2 ? '|' : ' ');
    const lines = txt.split('\n');
    let font, fs = base;
    if (st === 'big') { fs = base * 2.6; font = `${fs}px "Black Han Sans","Red Hat Display",sans-serif`; }
    else if (st === 'serif') font = `700 ${fs}px "Nanum Myeongjo",serif`;
    else if (st === 'type') font = `700 ${fs * 0.8}px "Nanum Gothic Coding",ui-monospace,monospace`;
    else if (st === 'caption') font = `600 ${fs * 0.72}px "Red Hat Text",system-ui,sans-serif`;
    else font = `700 ${fs}px "Red Hat Display",system-ui,sans-serif`;
    x.save(); x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle';
    const lh = (st === 'big' ? fs * 0.95 : fs * (st === 'type' ? 1.05 : 1.25)) * (st === 'caption' ? 0.72 : 1);
    const wMax = Math.max(...lines.map((l) => x.measureText(l).width)), hT = lh * lines.length;
    const cx = tx.x * W, cy = tx.y * H; x.translate(cx, cy);
    const fit = Math.min(1, (W * 0.9) / Math.max(1, wMax + fs * 0.7)); // 화면보다 길면 줄여서 맞춘다
    let sc = fit;
    if (st === 'big') { sc = fit * (1 + 0.5 * Math.pow(1 - clamp(lt / 0.25), 2)) * (1 + 0.06 * beat); x.rotate(-0.03); }
    if (st === 'label') sc = fit * (0.7 + 0.3 * ease(clamp(lt / 0.2)));
    if (st === 'clean' || st === 'serif') x.translate(0, (1 - clamp(lt / 0.5)) * H * 0.02);
    x.scale(sc, sc); x.globalAlpha = st === 'neon' ? a * (lt < 0.4 ? (Math.sin(lt * 80) > 0 ? 1 : 0.3) : 1) : a;
    const pad = fs * 0.35;
    if (st === 'label') { x.fillStyle = '#fff'; rr(x, -wMax / 2 - pad, -hT / 2 - pad * 0.6, wMax + pad * 2, hT + pad * 1.2, pad * 0.6); x.fill(); }
    if (st === 'caption') { x.fillStyle = 'rgba(0,0,0,.55)'; rr(x, -wMax / 2 - pad, -hT / 2 - pad * 0.5, wMax + pad * 2, hT + pad, pad * 0.4); x.fill(); }
    lines.forEach((l, k) => {
      const y = (k - (lines.length - 1) / 2) * lh;
      if (st === 'neon') { x.shadowColor = tx.color || '#ff3d8b'; x.shadowBlur = fs * 0.5; x.lineWidth = fs * 0.06; x.strokeStyle = tx.color || '#ff3d8b'; x.strokeText(l, 0, y); x.shadowBlur = fs * 0.25; x.fillStyle = '#fff'; x.fillText(l, 0, y); }
      else if (st === 'label') { x.fillStyle = '#111'; x.fillText(l, 0, y); }
      else if (st === 'big') { x.fillStyle = 'rgba(0,0,0,.35)'; x.fillText(l, fs * 0.04, y + fs * 0.05); x.fillStyle = tx.color || '#fff'; x.fillText(l, 0, y); }
      else { x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = fs * 0.25; x.shadowOffsetY = fs * 0.04; x.fillStyle = tx.color || '#fff'; x.fillText(l, 0, y); }
    });
    x.restore();
    BOX.set(tx.id, [cx - (wMax / 2 + pad) * sc, cy - (hT / 2 + pad) * sc, (wMax + pad * 2) * sc, (hT + pad * 2) * sc]);
    if (sel && sel.type === 'text' && sel.id === tx.id && !exporting) { const b = BOX.get(tx.id); x.save(); x.strokeStyle = '#ff3d8b'; x.lineWidth = 3; x.setLineDash([10, 8]); x.strokeRect(b[0], b[1], b[2], b[3]); x.restore(); }
  }
}

// ============ 8. 소리 (원래 소리 + 우리 음악) ============
let AC = null, master = null, recDest = null, musicGain = null, musicSrc = null;
function ensureAC() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return AC; }
  try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; }
  master = AC.createGain(); master.connect(AC.destination);
  try { recDest = AC.createMediaStreamDestination(); master.connect(recDest); } catch (e) {}
  musicGain = AC.createGain(); musicGain.connect(master);
  return AC;
}
function routeVideo(m) {
  if (m.gain || !AC) return; try { const s = AC.createMediaElementSource(m.el); m.gain = AC.createGain(); s.connect(m.gain).connect(master); } catch (e) { m.gain = null; }
}
async function startMusic(t) {
  stopMusic(); if (!P.music.track || !AC) return;
  const buf = await trackBuffer(P.music.track); if (!buf || !playing) return;
  const s = AC.createBufferSource(); s.buffer = buf; s.loop = true; s.connect(musicGain);
  const now = AC.currentTime, rem = DUR - t, v = P.music.vol;
  musicGain.gain.cancelScheduledValues(now); musicGain.gain.setValueAtTime(v, now);
  if (rem > 1.6) { musicGain.gain.setValueAtTime(v, now + rem - 1.5); musicGain.gain.linearRampToValueAtTime(0.0001, now + rem); }
  const off = (t + (AC.currentTime - now)) % buf.duration; s.start(now, off); musicSrc = s;
}
function stopMusic() { if (musicSrc) { try { musicSrc.stop(); } catch (e) {} musicSrc = null; } }

// ============ 9. 재생 ============
let playing = false, T = 0, clock0 = 0, t0 = 0, activeClip = -1, dirty = true, exporting = false, previewTpl = null;
const now = () => (AC ? AC.currentTime : performance.now() / 1000);
function play() {
  if (!P.clips.length) return; ensureAC(); if (T >= DUR - 0.05) T = 0;
  playing = true; clock0 = now(); t0 = T; activeClip = -1; startMusic(T); q('#ekPlay').textContent = '❚❚'; q('#ekPlay').setAttribute('aria-label', '일시정지');
}
function pause() { playing = false; stopMusic(); for (const m of MEM.values()) if (m.el && m.el.pause) m.el.pause(); q('#ekPlay').textContent = '▶'; q('#ekPlay').setAttribute('aria-label', '재생'); activeClip = -1; dirty = true; }
function seek(t) { T = clamp(t, 0, Math.max(0, DUR - 0.001)); if (playing) { clock0 = now(); t0 = T; activeClip = -1; startMusic(T); } dirty = true; }
function syncVideos(t) {
  const i = clipAt(t), c = P.clips[i]; if (!c) return;
  const lt = t - STARTS[i], want = c.in + lt * c.speed;
  for (const m of MEM.values()) if (m.el && m.el.pause && (c.kind !== 'video' || m.id !== c.media) && !m.el.paused) m.el.pause();
  if (c.kind !== 'video') return;
  const m = MEM.get(c.media); if (!m || !m.el || m.missing) return; const v = m.el;
  if (playing) {
    if (activeClip !== i) { activeClip = i; routeVideo(m); if (m.gain) m.gain.gain.value = c.mute ? 0 : P.orig; else { v.muted = c.mute || P.orig === 0; v.volume = clamp(P.orig); } v.playbackRate = c.speed; try { v.preservesPitch = true; } catch (e) {} v.currentTime = want; const pp = v.play(); if (pp) pp.catch(() => {}); }
    else if (!v.seeking && Math.abs(v.currentTime - want) > 0.35) v.currentTime = want;
    else if (v.paused && !v.seeking) { const pp = v.play(); if (pp) pp.catch(() => {}); }
    // 다음 클립이 다른 영상이면 미리 그 자리로 옮겨 둔다 (끊김 줄이기)
    const nx = P.clips[i + 1]; if (nx && nx.kind === 'video' && nx.media !== c.media && STARTS[i + 1] - t < 1) { const nm = MEM.get(nx.media); if (nm && nm.el && nm.el.paused && !nm.el.seeking && Math.abs(nm.el.currentTime - nx.in) > 0.05) nm.el.currentTime = nx.in; }
  } else if (!v.seeking && Math.abs(v.currentTime - want) > 0.03) { v.currentTime = want; v.addEventListener('seeked', () => { dirty = true; }, { once: true }); }
}
let raf = 0;
function loop() {
  raf = requestAnimationFrame(loop);
  if (previewTpl) { tplTick(); return; }
  if (playing) { T = t0 + (now() - clock0); if (T >= DUR) { T = DUR - 0.001; if (exporting) finishExport(); pause(); } }
  if (playing || dirty || FRQ.length || frBusy) { syncVideos(T); render(T); dirty = false; if (!exporting) { followTL(); syncTime(); } }
}

// ============ 10. 화면(UI) ============
const css = `
#edk{position:absolute;inset:0;z-index:30;background:#0b0b0f;display:flex;flex-direction:column;color:#fff;font:14px/1.4 "Red Hat Text",system-ui,sans-serif;padding-top:env(safe-area-inset-top,0px);-webkit-user-select:none;user-select:none}
#edk[hidden],#edk [hidden],#ekGuide[hidden]{display:none!important}
:where(#edk) button{font:inherit;color:inherit;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);border-radius:999px;padding:8px 12px;min-height:36px;cursor:pointer;-webkit-tap-highlight-color:transparent}
:where(#edk) button:active{transform:scale(.96)}
:where(#edk) button.go{background:#ff3d8b;border-color:#ff3d8b;font-weight:700}
:where(#edk) button[aria-pressed=true]{background:#ff3d8b;border-color:#ff3d8b}
:where(#edk) button:disabled{opacity:.35}
.ek-top{display:flex;align-items:center;gap:6px;padding:8px 10px}
.ek-top b{font:700 16px "Red Hat Display",system-ui,sans-serif;margin-left:4px}.ek-top b small{font:600 10px "Red Hat Text",sans-serif;color:#ffd23f;margin-left:6px;vertical-align:2px}
.ek-sp{flex:1}
.ek-stage{flex:1;min-height:120px;display:flex;align-items:center;justify-content:center;position:relative;padding:4px 12px;overflow:hidden}
#ekOut{border-radius:10px;background:#000;touch-action:none;box-shadow:0 0 0 1px rgba(255,255,255,.08)}
.ek-empty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;padding:24px;color:rgba(255,255,255,.7)}
.ek-empty b{font:700 18px "Red Hat Display",system-ui,sans-serif;color:#fff}
.ek-bar{display:flex;align-items:center;gap:8px;padding:4px 12px}
#ekTime{font:500 12px ui-monospace,monospace;color:rgba(255,255,255,.75);min-width:118px}
#ekPlay{width:46px;height:46px;border-radius:50%!important;font-size:16px!important;padding:0!important}
.ek-tl{position:relative;height:118px;overflow-x:auto;overflow-y:hidden;-webkit-overflow-scrolling:touch;scrollbar-width:none;touch-action:pan-x}
.ek-tl::-webkit-scrollbar{display:none}
.ek-track{position:relative;height:100%}
.ek-row{position:absolute;left:0;right:0}
.ek-row.cl{top:10px;height:56px}.ek-row.tx{top:72px;height:20px}.ek-row.mu{top:96px;height:16px}
.ek-clip{position:absolute;top:0;height:56px;border-radius:8px;background:#222 center/auto 100% repeat-x;box-shadow:inset 0 0 0 1px rgba(255,255,255,.18);overflow:hidden}
.ek-clip span{position:absolute;left:4px;bottom:3px;font:700 10px "Red Hat Text",sans-serif;background:rgba(0,0,0,.6);padding:1px 5px;border-radius:6px;white-space:nowrap}
.ek-clip.sel{box-shadow:inset 0 0 0 3px #ff3d8b;overflow:visible;z-index:2}
.ek-h{position:absolute;top:0;width:22px;height:56px;background:#ff3d8b;touch-action:none;display:flex;align-items:center;justify-content:center}
.ek-h::after{content:"";width:3px;height:20px;border-radius:2px;background:#fff}
.ek-h.l{left:-12px;border-radius:8px 0 0 8px}.ek-h.r{right:-12px;border-radius:0 8px 8px 0}
.ek-trb{position:absolute;top:16px;width:24px;height:24px;margin-left:-12px;border-radius:7px;background:#fff;color:#000;font:700 12px sans-serif;display:flex;align-items:center;justify-content:center;z-index:3;box-shadow:0 1px 4px rgba(0,0,0,.5)}
.ek-trb.cut{background:#ddd;opacity:.7}
.ek-add{position:absolute;top:8px;width:40px;height:40px;border-radius:10px;background:#fff;color:#000;font:700 22px sans-serif;display:flex;align-items:center;justify-content:center}
.ek-txt{position:absolute;top:0;height:20px;border-radius:6px;background:#7a5cff;font:600 11px/20px "Red Hat Text",sans-serif;padding:0 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ek-txt.sel{box-shadow:inset 0 0 0 2px #fff}
.ek-mus{position:absolute;top:0;height:16px;border-radius:5px;background:repeating-linear-gradient(90deg,rgba(255,210,63,.55) 0 2px,rgba(255,210,63,.18) 2px var(--bw,20px));font:600 10px/16px "Red Hat Text",sans-serif;padding:0 6px;color:#111;white-space:nowrap}
.ek-head{position:absolute;top:0;bottom:0;left:50%;width:2px;margin-left:-1px;background:#fff;pointer-events:none;z-index:4;box-shadow:0 0 6px rgba(0,0,0,.6)}
.ek-tlwrap{position:relative}
.ek-tools{display:flex;gap:6px;overflow-x:auto;padding:8px 10px calc(env(safe-area-inset-bottom,0px) + 10px);scrollbar-width:none}
.ek-tools::-webkit-scrollbar{display:none}
.ek-tools button{flex:none;display:flex;flex-direction:column;align-items:center;gap:2px;border-radius:14px!important;min-width:58px;padding:8px 8px!important;font-size:12px!important}
.ek-tools button i{font-style:normal;font-size:18px;line-height:1}
.ek-sheet{position:absolute;left:0;right:0;bottom:0;z-index:5;background:rgba(18,18,24,.97);border-top:1px solid rgba(255,255,255,.14);border-radius:18px 18px 0 0;padding:12px 12px calc(env(safe-area-inset-bottom,0px) + 14px);max-height:52%;overflow-y:auto}
.ek-sh{display:flex;align-items:center;gap:8px;margin-bottom:8px}.ek-sh b{flex:1;font:700 15px "Red Hat Display",system-ui,sans-serif}
.ek-chips{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}
.ek-lbl{font-size:12px;color:rgba(255,255,255,.65);margin:8px 0 2px}
.ek-sl{display:flex;align-items:center;gap:10px;margin:6px 0}.ek-sl input{flex:1;accent-color:#ff3d8b}.ek-sl span{min-width:44px;text-align:right;font:500 12px ui-monospace,monospace}
.ek-in{width:100%;box-sizing:border-box;background:#000;color:#fff;border:1px solid rgba(255,255,255,.25);border-radius:12px;padding:10px 12px;font:16px "Red Hat Text",system-ui,sans-serif;-webkit-user-select:text;user-select:text}
.ek-modal{position:absolute;inset:0;z-index:8;background:#0b0b0f;display:flex;flex-direction:column;padding-top:env(safe-area-inset-top,0px)}
.ek-mh{display:flex;align-items:center;gap:8px;padding:10px 12px}.ek-mh b{flex:1;font:700 17px "Red Hat Display",system-ui,sans-serif}
.ek-mb{flex:1;overflow-y:auto;padding:0 12px 12px;-webkit-overflow-scrolling:touch}
.ek-mf{padding:10px 12px calc(env(safe-area-inset-bottom,0px) + 12px);display:flex;gap:8px;align-items:center;border-top:1px solid rgba(255,255,255,.1)}
.ek-mf small{flex:1;color:rgba(255,255,255,.65);font-size:12px}
.ek-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
.ek-cell{position:relative;aspect-ratio:3/4;border-radius:8px;overflow:hidden;background:#222 center/cover;border:0;padding:0!important}
.ek-cell em{position:absolute;right:4px;bottom:4px;font:600 10px sans-serif;font-style:normal;background:rgba(0,0,0,.6);padding:1px 5px;border-radius:6px}
.ek-cell .n{position:absolute;right:5px;top:5px;width:24px;height:24px;border-radius:50%;border:2px solid #fff;background:rgba(0,0,0,.3);font:700 12px/20px sans-serif;text-align:center;box-sizing:border-box}
.ek-cell.on .n{background:#ff3d8b;border-color:#ff3d8b}
.ek-cell .f{position:absolute;left:4px;top:4px;font:600 9px sans-serif;background:rgba(0,0,0,.55);padding:1px 5px;border-radius:6px}
.ek-note{color:rgba(255,255,255,.65);font-size:12.5px;margin:8px 2px}
.ek-tpls{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.ek-tpl{border-radius:16px!important;padding:0!important;overflow:hidden;text-align:left;display:flex;flex-direction:column;background:#16161c!important}
.ek-tpl .cv{aspect-ratio:4/3;width:100%;display:block;position:relative}
.ek-tpl .meta{padding:8px 10px 10px}.ek-tpl .meta b{display:block;font:700 14px "Red Hat Display",system-ui,sans-serif}.ek-tpl .meta small{display:block;color:rgba(255,255,255,.65);font-size:11.5px;line-height:1.35;margin-top:2px}
.ek-rhy{display:flex;gap:2px;height:8px;margin-top:6px}.ek-rhy i{display:block;border-radius:2px;background:rgba(255,255,255,.75)}
.ek-prog{height:6px;border-radius:3px;background:rgba(255,255,255,.15);overflow:hidden;margin:10px 0}.ek-prog i{display:block;height:100%;width:0;background:#ff3d8b}
.ek-musl{display:flex;flex-direction:column;gap:6px}.ek-musl button{display:flex;justify-content:space-between;border-radius:12px!important;text-align:left}.ek-musl small{color:rgba(255,255,255,.65)}
#ekGuide{position:absolute;left:10px;right:10px;top:calc(env(safe-area-inset-top,0px) + 58px);z-index:9;background:rgba(14,14,18,.9);border:1px solid rgba(255,255,255,.16);border-radius:16px;padding:10px 12px;color:#fff;font:14px/1.35 "Red Hat Text",system-ui,sans-serif;-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
#ekGuide .gt{display:flex;align-items:center;gap:8px}#ekGuide .gt b{flex:1;font:700 15px "Red Hat Display",system-ui,sans-serif}
#ekGuide button{font:600 12px "Red Hat Text",sans-serif;color:#fff;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:6px 10px}
#ekGuide .gs{display:flex;gap:3px;margin-top:8px}#ekGuide .gs i{flex:1;height:5px;border-radius:3px;background:rgba(255,255,255,.2)}#ekGuide .gs i.d{background:#ff3d8b}#ekGuide .gs i.c{background:#fff}
#ekGuide p{margin:6px 0 0;color:rgba(255,255,255,.8);font-size:12.5px}
`;
const root = document.createElement('div'); root.id = 'edk'; root.hidden = true;
root.innerHTML = `
<div class="ek-top"><button id="ekClose" aria-label="편집기 닫기">닫기</button><b>편집기<small>실험</small></b><span class="ek-sp"></span><button id="ekUndo" aria-label="되돌리기" disabled>↶</button><button id="ekRedo" aria-label="다시 하기" disabled>↷</button><button class="go" id="ekExport">내보내기</button></div>
<div class="ek-stage" id="ekStage"><div class="ek-empty" id="ekEmpty"><b>무엇으로 만들까요?</b><span>앱에서 찍은 사진·영상이나 휴대폰 앨범의 것을 넣어 편집해요.<br>템플릿을 고르면 넣기만 해도 박자대로 편집돼요.</span><button class="go" id="ekEmptyAdd">＋ 사진·영상 넣기</button><button id="ekEmptyTpl">템플릿 고르기</button></div></div>
<div class="ek-bar"><span id="ekTime">0:00.0 / 0:00.0</span><span class="ek-sp"></span><button id="ekPlay" aria-label="재생">▶</button><span class="ek-sp"></span><button id="ekZo" aria-label="타임라인 좁게">－</button><button id="ekZi" aria-label="타임라인 넓게">＋</button></div>
<div class="ek-tlwrap"><div class="ek-tl" id="ekTl"><div class="ek-track" id="ekTrack"><div class="ek-row cl" id="ekRowC"></div><div class="ek-row tx" id="ekRowT"></div><div class="ek-row mu" id="ekRowM"></div></div></div><div class="ek-head"></div></div>
<div class="ek-tools" id="ekTools"></div>
<div class="ek-sheet" id="ekSheet" hidden></div>
<div class="ek-modal" id="ekModal" hidden></div>
<input type="file" id="ekFile" accept="image/*,video/*" multiple hidden>`;
const guide = document.createElement('div'); guide.id = 'ekGuide'; guide.hidden = true;
function mount() {
  if (root.isConnected) return;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  PHONE.appendChild(root); PHONE.appendChild(guide); root.appendChild(HOLD); q('#ekStage').appendChild(out);
  wire();
}
let sel = null, pps = 60, trimEat = false;
// 자르는 중에는 화면을 다시 만들지 않고 위치만 옮긴다 (손잡이를 놓치지 않게)
function posTL() { const half = q('#ekTl').clientWidth / 2; qa('#ekRowC [data-ci]').forEach((el) => { const i = +el.dataset.ci, c = P.clips[i]; if (!c) return; el.style.left = (half + STARTS[i] * pps) + 'px'; el.style.width = Math.max(8, clipDur(c) * pps - 2) + 'px'; const sp = el.querySelector('span'); if (sp) sp.textContent = (c.speed !== 1 ? c.speed + '× ' : '') + clipDur(c).toFixed(1) + '초'; }); qa('#ekRowC [data-tr]').forEach((el) => { el.style.left = (half + STARTS[+el.dataset.tr] * pps) + 'px'; }); const a = q('#ekAddEnd'); if (a) a.style.left = (half + DUR * pps + 10) + 'px'; q('#ekTrack').style.width = (DUR * pps + q('#ekTl').clientWidth + 60) + 'px'; }
const stage = () => q('#ekStage');
function fitStage() {
  if (!root.isConnected) return; const s = stage(), r = s.getBoundingClientRect(); const aw = Math.max(50, r.width - 24), ah = Math.max(50, r.height - 8);
  const k = Math.min(aw / W, ah / H); out.style.width = Math.floor(W * k) + 'px'; out.style.height = Math.floor(H * k) + 'px';
}
function syncUndo() { if (!root.isConnected) return; q('#ekUndo').disabled = !HIST.length; q('#ekRedo').disabled = !REDO.length; }
function syncTime() { q('#ekTime').textContent = fmt(T) + ' / ' + fmt(DUR); }
let progScroll = 0;
function followTL() { const tl = q('#ekTl'); const want = Math.round(T * pps); if (Math.abs(tl.scrollLeft - want) >= 1) { progScroll = performance.now(); tl.scrollLeft = want; } }
function renderTL() {
  if (!root.isConnected) return;
  const tl = q('#ekTl'), half = tl.clientWidth / 2, trk = q('#ekTrack');
  trk.style.width = (DUR * pps + tl.clientWidth + 60) + 'px'; trk.style.marginLeft = '0';
  const rc = q('#ekRowC'), rt = q('#ekRowT'), rm = q('#ekRowM');
  q('#ekEmpty').hidden = P.clips.length > 0; out.style.visibility = P.clips.length ? 'visible' : 'hidden';
  rc.innerHTML = P.clips.map((c, i) => {
    const m = MEM.get(c.media), th = c.kind === 'ph' ? '' : (m && m.thumb) || (LIB.get(c.media) || {}).thumb || '';
    const L = half + STARTS[i] * pps, w = Math.max(8, clipDur(c) * pps - 2), on = sel && sel.type === 'clip' && sel.i === i;
    const badge = c.kind === 'ph' ? '빈 자리 ' + c.n : (c.speed !== 1 ? c.speed + '× ' : '') + clipDur(c).toFixed(1) + '초' + (c.fx !== 'none' ? ' · ' + FXS[idx(FXS, c.fx)][1] : '');
    const bg = c.kind === 'ph' ? `background:linear-gradient(135deg,${c.c0},${c.c1})` : th ? `background-image:url(${th})` : '';
    return `<div class="ek-clip${on ? ' sel' : ''}" data-ci="${i}" style="left:${L}px;width:${w}px;${bg}"><span>${esc(badge)}</span>${on ? '<div class="ek-h l" data-h="l"></div><div class="ek-h r" data-h="r"></div>' : ''}</div>`;
  }).join('') + P.clips.map((c, i) => i ? `<div class="ek-trb${c.tr === 'cut' ? ' cut' : ''}" data-tr="${i}" style="left:${half + STARTS[i] * pps}px" aria-label="전환">${c.tr === 'cut' ? '|' : '⧉'}</div>` : '').join('')
    + `<div class="ek-add" id="ekAddEnd" style="left:${half + DUR * pps + 10}px" aria-label="사진·영상 더 넣기">＋</div>`;
  rt.innerHTML = P.texts.map((tx) => `<div class="ek-txt${sel && sel.type === 'text' && sel.id === tx.id ? ' sel' : ''}" data-ti="${tx.id}" style="left:${half + tx.start * pps}px;width:${Math.max(18, (tx.end - tx.start) * pps)}px">T ${esc(tx.text.replace(/\n/g, ' '))}</div>`).join('');
  const tr = TRACK(P.music.track);
  rm.innerHTML = tr && DUR ? `<div class="ek-mus" data-mu="1" style="left:${half}px;width:${DUR * pps}px;--bw:${(60 / tr.bpm) * pps}px">♪ ${esc(tr.name)}</div>` : (DUR ? `<div class="ek-mus" data-mu="1" style="left:${half}px;width:${Math.min(DUR * pps, 160)}px;background:rgba(255,255,255,.12);color:#fff">♪ 음악 넣기</div>` : '');
  followTL(); syncTime();
}
const TOOLS = {
  none: [['add', '＋', '넣기'], ['tpl', '▦', '템플릿'], ['text', 'T', '글자'], ['music', '♪', '음악'], ['ratio', '▭', '비율'], ['snap', '♩', '박자 맞춤'], ['fxall', '✦', '전체 효과'], ['clear', '⌫', '새로 시작']],
  clip: [['split', '✂', '나누기'], ['speed', '⏩', '속도'], ['move', '↗', '움직임'], ['fx', '✦', '효과'], ['trans', '⧉', '전환'], ['frame', '⤢', '화면 맞춤'], ['swap', '⇄', '바꾸기'], ['left', '◀', '앞으로'], ['right', '▶', '뒤로'], ['dup', '⧉', '복제'], ['del', '🗑', '지우기']],
  text: [['tedit', '✎', '글자 수정'], ['tstart', '⇤', '여기서 시작'], ['tend', '⇥', '여기서 끝'], ['tdup', '⧉', '복제'], ['tdel', '🗑', '지우기']],
};
function renderTools() {
  if (!root.isConnected) return;
  const k = sel ? sel.type : 'none';
  const head = sel ? `<button data-tool="back"><i>✕</i>선택 해제</button>` : '';
  q('#ekTools').innerHTML = head + TOOLS[k].map(([id, ic, name]) => `<button data-tool="${id}"${id === 'left' && sel && sel.i === 0 ? ' disabled' : ''}${id === 'right' && sel && sel.i === P.clips.length - 1 ? ' disabled' : ''}><i>${ic}</i>${name}</button>`).join('');
}
// ---- 시트(아래에서 올라오는 칩 패널)
function sheet(title, html, onClick) {
  const s = q('#ekSheet'); s.innerHTML = `<div class="ek-sh"><b>${title}</b><button data-sx="1" class="go">완료</button></div>${html}`; s.hidden = false;
  s.onclick = (e) => { if (e.target.closest('[data-sx]')) { s.hidden = true; return; } onClick && onClick(e); };
  s.oninput = null;
  return s;
}
const chips = (list, cur, attr) => `<div class="ek-chips">${list.map(([id, n]) => `<button data-${attr}="${id}" aria-pressed="${id === cur}">${n}</button>`).join('')}</div>`;
const slider = (id, label, v, min, max, step, txt) => `<div class="ek-lbl">${label}</div><div class="ek-sl"><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${v}"><span id="${id}V">${txt}</span></div>`;
const curClip = () => (sel && sel.type === 'clip' ? P.clips[sel.i] : null);
const curText = () => (sel && sel.type === 'text' ? P.texts.find((x) => x.id === sel.id) : null);
function selectClip(i) { sel = { type: 'clip', i }; q('#ekSheet').hidden = true; renderTL(); renderTools(); }
function tool(id) {
  const c = curClip(), tx = curText();
  switch (id) {
    case 'back': sel = null; q('#ekSheet').hidden = true; renderTL(); renderTools(); dirty = true; break;
    case 'add': openPicker({ mode: 'append' }); break;
    case 'tpl': openTemplates(); break;
    case 'text': addText(); break;
    case 'music': openMusic(); break;
    case 'ratio': sheet('화면 비율', chips(Object.keys(RATIOS).map((r) => [r, { '9:16': '9:16 세로 (릴스·쇼츠)', '4:5': '4:5 피드', '1:1': '1:1 정사각', '16:9': '16:9 가로' }[r]]), P.ratio, 'ra'), (e) => { const b = e.target.closest('[data-ra]'); if (!b) return; snapshot(); P.ratio = b.dataset.ra; setRes(); changed(); qa('[data-ra]', q('#ekSheet')).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }); break;
    case 'snap': snapBeats(); break;
    case 'fxall': openFx(true); break;
    case 'clear': if (!P.clips.length && !P.texts.length) break; sheet('새로 시작할까요?', '<p class="ek-note">지금 편집 중인 내용이 지워져요. 되돌리기(↶)로 다시 살릴 수 있어요. 보관함의 사진·영상은 그대로 남아요.</p><div class="ek-chips"><button data-clr="1" class="go">새로 시작</button></div>', (e) => { if (e.target.closest('[data-clr]')) { snapshot(); const r = P.ratio; P = blank(); P.ratio = r; sel = null; T = 0; changed(); q('#ekSheet').hidden = true; } }); break;
    case 'split': if (!c) break; { const lt = T - STARTS[sel.i], d = clipDur(c); if (lt < 0.15 || d - lt < 0.15) { toast('클립 가운데쯤에 흰 줄을 두고 눌러 주세요'); break; } snapshot(); const c2 = JSON.parse(JSON.stringify(c)); c2.id = uid(); c2.tr = 'cut'; if (c.kind === 'video') { const cut = c.in + lt * c.speed; c.out = cut; c2.in = cut; } else { c.dur = lt; c2.dur = d - lt; } P.clips.splice(sel.i + 1, 0, c2); changed(); } break;
    case 'speed': if (!c) break; if (c.kind !== 'video') { toast('사진은 속도 대신 길이를 바꿔요 (분홍 손잡이를 끌어 보세요)'); break; }
      { const s = sheet('속도', chips(SPEEDS.map((v) => [String(v), v + '×']), String(c.speed), 'sp') + `<div class="ek-chips"><button data-mute="1" aria-pressed="${!c.mute}">원래 소리 ${c.mute ? '꺼짐' : '켜짐'}</button></div><p class="ek-note">속도를 바꾸면 클립 길이도 같이 바뀌어요. 0.5×는 슬로모션, 2×는 빨리 감기.</p>`, (e) => { const b = e.target.closest('[data-sp]'); const mu = e.target.closest('[data-mute]'); if (mu) { snapshot(); c.mute = !c.mute; mu.setAttribute('aria-pressed', String(!c.mute)); mu.textContent = '원래 소리 ' + (c.mute ? '꺼짐' : '켜짐'); changed(); return; } if (!b) return; snapshot(); c.speed = +b.dataset.sp; changed(); qa('[data-sp]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }); }
      break;
    case 'move': if (!c) break; { const s = sheet('움직임', chips(MOS, c.mo, 'mo') + '<p class="ek-note">‘박자마다’는 음악의 실제 박자에 맞춰 움직여요. 음악이 없으면 움직이지 않아요.</p>', (e) => { const b = e.target.closest('[data-mo]'); if (!b) return; snapshot(); c.mo = b.dataset.mo; changed(false); qa('[data-mo]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }); } break;
    case 'fx': openFx(false); break;
    case 'trans': if (!c) break; if (sel.i === 0) { toast('첫 클립 앞에는 전환이 없어요. 두 번째 클립부터 골라요'); break; } openTrans(sel.i); break;
    case 'frame': if (!c) break; { const s = sheet('화면 맞춤', slider('ekZm', '확대', c.zoom || 1, 1, 3, 0.01, (c.zoom || 1).toFixed(2) + '×') + '<p class="ek-note">위 화면을 손가락으로 끌면 위치가 바뀌고, 두 손가락으로 벌리면 확대돼요.</p><div class="ek-chips"><button data-rst="1">처음대로</button></div>', (e) => { if (e.target.closest('[data-rst]')) { snapshot(); c.zoom = 1; c.px = 0; c.py = 0; q('#ekZm').value = 1; q('#ekZmV').textContent = '1.00×'; dirty = true; persist(); } }); let snapped = false; s.oninput = (e) => { if (e.target.id !== 'ekZm') return; if (!snapped) { snapshot(); snapped = true; } c.zoom = +e.target.value; q('#ekZmV').textContent = c.zoom.toFixed(2) + '×'; dirty = true; persist(); }; } break;
    case 'swap': if (!c) break; openPicker({ mode: 'swap', i: sel.i }); break;
    case 'left': case 'right': if (!c) break; { const j = sel.i + (id === 'left' ? -1 : 1); if (j < 0 || j >= P.clips.length) break; snapshot(); [P.clips[sel.i], P.clips[j]] = [P.clips[j], P.clips[sel.i]]; sel.i = j; changed(); seek(STARTS[j] + 0.01); } break;
    case 'dup': if (!c) break; snapshot(); { const c2 = JSON.parse(JSON.stringify(c)); c2.id = uid(); P.clips.splice(sel.i + 1, 0, c2); } changed(); break;
    case 'del': if (!c) break; snapshot(); P.clips.splice(sel.i, 1); sel = null; q('#ekSheet').hidden = true; changed(); seek(T); break;
    case 'tedit': if (tx) openText(tx); break;
    case 'tstart': if (tx) { snapshot(); tx.start = Math.min(T, tx.end - 0.2); changed(); } break;
    case 'tend': if (tx) { snapshot(); tx.end = Math.max(T, tx.start + 0.2); changed(); } break;
    case 'tdup': if (tx) { snapshot(); const t2 = Object.assign({}, tx, { id: uid(), y: Math.min(0.9, tx.y + 0.08) }); P.texts.push(t2); sel = { type: 'text', id: t2.id }; changed(); } break;
    case 'tdel': if (tx) { snapshot(); P.texts = P.texts.filter((x) => x !== tx); sel = null; q('#ekSheet').hidden = true; changed(); } break;
  }
}
function openFx(all) {
  const c = curClip(); const cur = all ? (P.clips[0] && P.clips[0].fx) || 'none' : c.fx, amt = all ? (P.clips[0] && P.clips[0].amt) ?? 1 : c.amt ?? 1;
  const s = sheet(all ? '모든 클립에 효과' : '이 클립 효과', chips(FXS, cur, 'fx') + slider('ekAmt', '세기', amt, 0, 1, 0.01, Math.round(amt * 100) + '%') + (all ? '' : '<div class="ek-chips"><button data-fxall="1">이 효과를 모든 클립에</button></div>') + '<p class="ek-note">빛 번짐은 화면 속 실제로 밝은 곳에서만 번지고, 색 갈라짐·네온 선은 음악 박자에 맞춰 세져요.</p>', (e) => {
    const b = e.target.closest('[data-fx]'); if (e.target.closest('[data-fxall]')) { snapshot(); P.clips.forEach((x) => { x.fx = c.fx; x.amt = c.amt; }); changed(); toast('모든 클립에 적용했어요'); return; }
    if (!b) return; snapshot(); (all ? P.clips : [c]).forEach((x) => { x.fx = b.dataset.fx; }); changed(); qa('[data-fx]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
  let snapped = false; s.oninput = (e) => { if (e.target.id !== 'ekAmt') return; if (!snapped) { snapshot(); snapped = true; } const v = +e.target.value; (all ? P.clips : [c]).forEach((x) => { x.amt = v; }); q('#ekAmtV').textContent = Math.round(v * 100) + '%'; dirty = true; persist(); };
}
function openTrans(i) {
  sel = { type: 'clip', i }; renderTL(); renderTools(); const c = P.clips[i];
  const s = sheet(`${i}번 → ${i + 1}번 전환`, chips(TRS, c.tr, 'tr') + '<div class="ek-chips"><button data-trall="1">모든 컷에 같은 전환</button></div>', (e) => {
    if (e.target.closest('[data-trall]')) { snapshot(); P.clips.forEach((x, k) => { if (k) x.tr = c.tr; }); changed(); toast('모든 컷에 적용했어요'); return; }
    const b = e.target.closest('[data-tr]'); if (!b) return; snapshot(); c.tr = b.dataset.tr; changed(); qa('[data-tr]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); seek(Math.max(0, STARTS[i] - 0.6)); play();
  });
}
function addText() {
  if (!P.clips.length) { toast('먼저 사진·영상을 넣어 주세요'); return; }
  snapshot(); loadFonts(); const tx = { id: uid(), text: '글자를 입력하세요', style: 'clean', x: 0.5, y: 0.5, size: 1, start: T, end: Math.min(DUR, T + 3), color: '#ffffff' };
  if (tx.end - tx.start < 0.5) { tx.start = Math.max(0, DUR - 3); tx.end = DUR; }
  P.texts.push(tx); sel = { type: 'text', id: tx.id }; changed(); openText(tx, true);
}
function openText(tx, fresh) {
  loadFonts();
  const cols = ['#ffffff', '#ffd23f', '#ff3d8b', '#3bd6ff', '#7dff9a', '#111111'];
  const s = sheet('글자', `<textarea class="ek-in" id="ekTxtIn" rows="2" maxlength="80">${esc(tx.text)}</textarea>` + chips(TSTY, tx.style, 'ts') + `<div class="ek-chips">${cols.map((c) => `<button data-col="${c}" aria-pressed="${tx.color === c}" style="width:34px;padding:0;background:${c}"></button>`).join('')}</div>` + slider('ekTs', '크기', tx.size, 0.4, 2.5, 0.01, Math.round(tx.size * 100) + '%') + '<p class="ek-note">위 화면에서 글자를 끌어 위치를 옮겨요. 나오는 시간은 흰 줄을 옮긴 뒤 ‘여기서 시작/끝’으로 정해요.</p>', (e) => {
    const b = e.target.closest('[data-ts]'), cb = e.target.closest('[data-col]');
    if (b) { snapshot(); tx.style = b.dataset.ts; qa('[data-ts]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); changed(false); }
    if (cb) { snapshot(); tx.color = cb.dataset.col; qa('[data-col]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === cb))); changed(false); }
  });
  let snapped = !!fresh;
  s.oninput = (e) => { if (!snapped) { snapshot(); snapped = true; } if (e.target.id === 'ekTxtIn') { tx.text = e.target.value; renderTL(); } if (e.target.id === 'ekTs') { tx.size = +e.target.value; q('#ekTsV').textContent = Math.round(tx.size * 100) + '%'; } dirty = true; persist(); };
  const ta = q('#ekTxtIn'); if (fresh) { setTimeout(() => { ta.focus(); ta.select(); }, 60); }
}
function openMusic() {
  const html = `<div class="ek-musl">${[{ id: '', name: '음악 없음', mood: '원래 소리만' }, ...TRACKS].map((t) => `<button data-mu="${t.id}" aria-pressed="${(P.music.track || '') === t.id}"><span>${esc(t.name)}</span><small>${esc(t.mood)}</small></button>`).join('')}</div>`
    + slider('ekMv', '음악 크기', P.music.vol, 0, 1, 0.01, Math.round(P.music.vol * 100) + '%') + slider('ekOv', '원래 소리 크기', P.orig, 0, 1, 0.01, Math.round(P.orig * 100) + '%')
    + '<p class="ek-note">모든 음악은 이 앱이 직접 연주해서 만든 곡이라 저작권 걱정 없이 올릴 수 있어요. 고르면 ‘박자 맞춤’으로 컷을 박자에 딱 맞출 수 있어요.</p>';
  const s = sheet('음악', html, async (e) => {
    const b = e.target.closest('[data-mu]'); if (!b) return; snapshot(); P.music.track = b.dataset.mu || null; changed(); qa('[data-mu]', s).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    if (P.music.track) { toast('음악 만드는 중…'); await trackBuffer(P.music.track); toast(''); seek(T); if (!playing) play(); else startMusic(T); }
  });
  s.oninput = (e) => { if (e.target.id === 'ekMv') { P.music.vol = +e.target.value; q('#ekMvV').textContent = Math.round(P.music.vol * 100) + '%'; if (musicGain && playing) musicGain.gain.setValueAtTime(P.music.vol, AC.currentTime); } if (e.target.id === 'ekOv') { P.orig = +e.target.value; q('#ekOvV').textContent = Math.round(P.orig * 100) + '%'; for (const m of MEM.values()) if (m.gain) m.gain.gain.value = P.orig; } persist(); };
}
function snapBeats() {
  const b = beatLen(); if (!b) { toast('먼저 음악을 골라 주세요. 그 음악 박자에 맞춰요'); openMusic(); return; }
  if (!P.clips.length) return; snapshot();
  P.clips.forEach((c) => {
    const n = Math.max(1, Math.round(clipDur(c) / b)), L = n * b;
    if (c.kind !== 'video') c.dur = L; else { const m = MEM.get(c.media), md = (m && m.dur) || c.out; c.out = c.in + L * c.speed; if (c.out > md) { c.out = md; c.speed = Math.max(0.25, (c.out - c.in) / L); } }
  });
  changed(); toast('모든 컷을 음악 박자에 맞췄어요 ♩');
}
let toastTm = 0;
function toast(t) { let el = q('#ekToast'); if (!el) { el = document.createElement('div'); el.id = 'ekToast'; el.style.cssText = 'position:absolute;left:50%;top:calc(env(safe-area-inset-top,0px) + 58px);transform:translateX(-50%);z-index:12;background:rgba(0,0,0,.8);color:#fff;padding:8px 14px;border-radius:999px;font:600 13px "Red Hat Text",system-ui,sans-serif;max-width:86%;text-align:center;pointer-events:none'; PHONE.appendChild(el); } el.textContent = t; el.hidden = !t; clearTimeout(toastTm); if (t) toastTm = setTimeout(() => { el.hidden = true; }, 2600); }

// ---- 고르기 화면 (보관함)
let pick = [], pickOpt = null;
async function openPicker(opt) {
  pickOpt = opt; pick = []; await loadLib();
  const m = q('#ekModal'); m.hidden = false;
  const need = opt.need || 0;
  m.innerHTML = `<div class="ek-mh"><button data-mx="1">취소</button><b>${opt.mode === 'swap' ? '바꿀 것 고르기' : need ? `사진·영상 ${need}개 고르기` : '사진·영상 고르기'}</b></div>
  <div class="ek-mb"><div class="ek-chips"><button class="go" data-phone="1">휴대폰 앨범에서 가져오기</button><button data-delsel="1" hidden>고른 것 보관함에서 지우기</button></div>
  <p class="ek-note">${need ? '고른 순서대로 템플릿 자리 1번, 2번…에 들어가요. 모자라면 처음 것부터 다시 채워요.' : '고른 순서대로 들어가요. 앱에서 찍은 사진·영상은 여기에 자동으로 모여요 (최근 40개).'}</p><div class="ek-grid" id="ekGrid"></div></div>
  <div class="ek-mf"><small id="ekPickN">0개 골랐어요</small><button class="go" data-pgo="1" disabled>${opt.mode === 'swap' ? '바꾸기' : '넣기'}</button></div>`;
  renderGrid();
  m.onclick = (e) => {
    if (e.target.closest('[data-mx]')) { m.hidden = true; return; }
    if (e.target.closest('[data-phone]')) { q('#ekFile').click(); return; }
    if (e.target.closest('[data-delsel]')) { pick.forEach((id) => { if (!usedIds().has(id)) { LIB.delete(id); dbDel(id); } }); pick = []; renderGrid(); return; }
    const cell = e.target.closest('[data-id]'); if (cell) { const id = cell.dataset.id; const k = pick.indexOf(id); if (opt.mode === 'swap') pick = k >= 0 ? [] : [id]; else if (k >= 0) pick.splice(k, 1); else pick.push(id); renderGrid(); return; }
    if (e.target.closest('[data-pgo]')) { m.hidden = true; donePick(); }
  };
}
function renderGrid() {
  const g = q('#ekGrid'); if (!g) return;
  const list = [...LIB.values()].sort((a, b) => b.added - a.added);
  g.innerHTML = list.length ? list.map((r) => { const k = pick.indexOf(r.id); return `<button class="ek-cell${k >= 0 ? ' on' : ''}" data-id="${r.id}" style="background-image:url(${r.thumb || ''})"><span class="f">${r.from === 'cam' ? '앱' : r.from === 'edit' ? '편집본' : '앨범'}</span><span class="n">${k >= 0 ? k + 1 : ''}</span><em>${r.kind === 'video' ? (r.dur ? r.dur.toFixed(1) + '초' : '영상') : '사진'}</em></button>`; }).join('') : '<p class="ek-note" style="grid-column:1/-1">아직 없어요. 카메라로 찍으면 여기에 모이고, 위 버튼으로 휴대폰 앨범에서 가져올 수도 있어요.</p>';
  const n = pick.length, need = pickOpt && pickOpt.need; q('#ekPickN').textContent = need ? `${need}개 중 ${n}개 골랐어요` : `${n}개 골랐어요`;
  q('[data-pgo]').disabled = !n; const ds = q('[data-delsel]'); if (ds) ds.hidden = !n || pickOpt.mode === 'swap';
}
async function importFiles(files) {
  toast('가져오는 중…');
  for (const f of files) { const kind = f.type.startsWith('image') ? 'image' : f.type.startsWith('video') ? 'video' : null; if (!kind) continue; const r = await addMedia(f, kind, 'phone', f.name); pick.push(r.id); if (pickOpt && pickOpt.mode === 'swap') pick = [r.id]; }
  toast(''); renderGrid();
}
async function donePick() {
  const ids = pick.slice(); if (!ids.length) return; await Promise.all(ids.map((id) => media(id)));
  const o = pickOpt;
  if (o.mode === 'append') { snapshot(); ids.forEach((id) => P.clips.push(newClip(LIB.get(id)))); changed(); seek(STARTS[P.clips.length - ids.length] || 0); }
  else if (o.mode === 'swap') { const c = P.clips[o.i]; if (!c) return; snapshot(); const rec = LIB.get(ids[0]), d = clipDur(c); const nc = newClip(rec, d); Object.assign(nc, { tr: c.tr, fx: c.fx, amt: c.amt, mo: c.mo, id: c.id }); if (rec.kind === 'video') fitVideo(nc, MEM.get(rec.id).dur, d); else nc.dur = d; P.clips[o.i] = nc; changed(); seek(STARTS[o.i] + 0.01); }
  else if (o.mode === 'tpl') { buildFromTpl(o.tpl, ids); }
}

// ---- 템플릿 고르기 + 미리보기
function tplSlots(tp) { const b = 60 / TRACK(tp.track).bpm; return tp.slots.map((s) => s.b * b); }
function tplDur(tp) { return tplSlots(tp).reduce((a, b) => a + b, 0); }
function openTemplates() {
  pause(); const m = q('#ekModal'); m.hidden = false;
  m.innerHTML = `<div class="ek-mh"><button data-mx="1">닫기</button><b>템플릿</b></div><div class="ek-mb"><p class="ek-note">템플릿을 누르면 컷 순서·박자·전환을 미리 볼 수 있어요. 마음에 들면 사진·영상만 넣으면 그대로 편집돼요. 모두 이 앱에서 직접 만든 템플릿과 음악이에요.</p><div class="ek-tpls">${TPL.map((tp) => { const sl = tplSlots(tp), D = tplDur(tp); return `<button class="ek-tpl" data-tp="${tp.id}"><span class="cv" style="background:linear-gradient(160deg,${tp.color[0]},${tp.color[1]})"><span style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:${tp.texts[0].style === 'serif' ? '700 26px \'Nanum Myeongjo\',serif' : '400 34px \'Black Han Sans\',\'Red Hat Display\',sans-serif'};color:#fff;text-shadow:0 3px 12px rgba(0,0,0,.35)">${esc(tplText(tp.texts[0].text))}</span><span style="position:absolute;left:10px;bottom:8px;font:700 22px 'Red Hat Display',sans-serif;text-shadow:0 2px 8px rgba(0,0,0,.4)">${tp.slots.length}컷</span><span style="position:absolute;right:10px;top:8px;font:600 11px sans-serif;background:rgba(0,0,0,.35);padding:2px 7px;border-radius:999px">${D.toFixed(0)}초</span></span><span class="meta"><b>${esc(tp.name)}</b><small>${esc(tp.desc)}</small><small>♪ ${esc(TRACK(tp.track).name)}</small><span class="ek-rhy">${sl.map((d) => `<i style="flex:${d}"></i>`).join('')}</span></span></button>`; }).join('')}</div></div>`;
  m.onclick = (e) => { if (e.target.closest('[data-mx]')) { m.hidden = true; return; } const b = e.target.closest('[data-tp]'); if (b) openTplDetail(TPL.find((t) => t.id === b.dataset.tp)); };
}
// 템플릿 미리보기: 자리표시 화면으로 실제 편집 엔진을 그대로 돌린다
let saveP = null;
function tplProject(tp, ids) {
  const b = 60 / TRACK(tp.track).bpm, p = blank(); p.ratio = P.ratio; p.music = { track: tp.track, vol: 0.85 }; p.orig = ids ? 0.25 : 0; p.tpl = tp.id;
  tp.slots.forEach((s, i) => {
    const L = s.b * b, base = { id: uid(), tr: i ? s.tr : 'cut', fx: s.fx || 'none', amt: 1, mo: s.mo || 'none', zoom: 1, px: 0, py: 0, mute: false, speed: 1, in: 0, out: 0 };
    const id = ids && ids.length ? ids[i % ids.length] : null, rec = id && LIB.get(id);
    if (!rec) { p.clips.push(Object.assign(base, { kind: 'ph', media: null, dur: L, n: i + 1, hint: s.hint, c0: tp.color[i % 2], c1: tp.color[(i + 1) % 2] })); return; }
    if (rec.kind === 'image') p.clips.push(Object.assign(base, { kind: 'image', media: id, dur: L }));
    else { const c = Object.assign(base, { kind: 'video', media: id }); fitVideo(c, MEM.get(id).dur || rec.dur || L, L); p.clips.push(c); }
  });
  let acc = 0; const beatT = tp.slots.map((s) => { const v = acc; acc += s.b; return v; });
  (tp.texts || []).forEach((t) => p.texts.push({ id: uid(), text: tplText(t.text), style: t.style, x: 0.5, y: t.y || 0.5, size: 1, start: t.b0 * b, end: t.b1 * b, color: t.style === 'neon' ? '#ff3dd8' : '#ffffff' }));
  void beatT; return p;
}
function openTplDetail(tp) {
  const m = q('#ekModal'); loadFonts();
  m.innerHTML = `<div class="ek-mh"><button data-back="1">‹ 템플릿</button><b>${esc(tp.name)}</b></div><div class="ek-mb" style="display:flex;flex-direction:column;align-items:center"><canvas id="ekTplCv" style="border-radius:12px;max-height:46vh;max-width:100%;background:#000"></canvas>
  <p class="ek-note">${esc(tp.desc)} · ${tp.slots.length}컷 · ${tplDur(tp).toFixed(1)}초 · ♪ ${esc(TRACK(tp.track).name)} (${TRACK(tp.track).bpm} BPM)</p>
  <ol style="align-self:stretch;margin:0;padding-left:22px;color:rgba(255,255,255,.8);font-size:12.5px;line-height:1.6">${tp.slots.map((s, i) => `<li>${esc(s.hint)} · ${(tplSlots(tp)[i]).toFixed(1)}초${i ? ' · ' + TRS[idx(TRS, s.tr)][1] + ' 전환' : ''}</li>`).join('')}</ol></div>
  <div class="ek-mf"><button data-guide="1">카메라로 따라 찍기</button><span class="ek-sp"></span><button class="go" data-use="1">사진·영상 넣기</button></div>`;
  saveP = saveP || P; P = tplProject(tp); layout(); setRes(); previewTpl = { tp, cv: q('#ekTplCv') }; ensureAC(); T = 0; playing = true; clock0 = now(); t0 = 0; startMusic(0);
  const cv = previewTpl.cv; const k = Math.min(1, 300 / W); cv.width = Math.round(W * k); cv.height = Math.round(H * k);
  m.onclick = (e) => {
    if (e.target.closest('[data-back]')) { endTplPreview(); openTemplates(); return; }
    if (e.target.closest('[data-use]')) { endTplPreview(); openPicker({ mode: 'tpl', tpl: tp, need: tp.slots.length }); return; }
    if (e.target.closest('[data-guide]')) { endTplPreview(); startGuide(tp); }
  };
}
function tplTick() {
  T = t0 + (now() - clock0); if (T >= DUR) { T = 0; clock0 = now(); t0 = 0; startMusic(0); }
  syncVideos(T); render(T); const cv = previewTpl.cv; if (cv && cv.isConnected) cv.getContext('2d').drawImage(out, 0, 0, cv.width, cv.height);
}
function endTplPreview() { if (!previewTpl) return; previewTpl = null; playing = false; stopMusic(); if (saveP) { P = saveP; saveP = null; } layout(); setRes(); T = 0; dirty = true; renderTL(); renderTools(); }
function buildFromTpl(tp, ids) { snapshot(); P = tplProject(tp, ids); sel = null; T = 0; layout(); setRes(); changed(); q('#ekModal').hidden = true; toast(`‘${tp.name}’으로 편집했어요. 바로 재생해요`); setTimeout(play, 300); }

// ---- 내보내기 (영상 파일로 만들기)
let recorder = null, recChunks = [], expScale = 1;
function openExport() {
  if (!P.clips.length) { toast('먼저 사진·영상을 넣어 주세요'); return; }
  if (P.clips.some((c) => c.kind === 'ph')) { toast('빈 자리가 있어요. 빈 자리를 누르고 ‘바꾸기’로 채워 주세요'); }
  pause(); const m = q('#ekModal'); m.hidden = false;
  m.innerHTML = `<div class="ek-mh"><button data-mx="1">취소</button><b>내보내기</b></div><div class="ek-mb"><p class="ek-note">길이 ${fmt(DUR)} · 비율 ${P.ratio}. 화면에서 실제 길이만큼 재생하면서 영상으로 만들어요. 만드는 동안 화면을 끄거나 다른 앱으로 가지 마세요.</p>${chips([['1', '720p (빠름)'], ['1.5', '1080p (선명)']], String(expScale), 'xs')}<div class="ek-prog" hidden><i id="ekProg"></i></div><p class="ek-note" id="ekExpMsg"></p><video id="ekExpV" playsinline controls loop hidden style="width:100%;max-height:50vh;border-radius:12px;background:#000"></video></div><div class="ek-mf"><span class="ek-sp"></span><button data-xsave="1" hidden class="go">저장·공유</button><button class="go" data-xgo="1">만들기</button></div>`;
  m.onclick = (e) => {
    const xs = e.target.closest('[data-xs]'); if (xs) { expScale = +xs.dataset.xs; qa('[data-xs]', m).forEach((x) => x.setAttribute('aria-pressed', String(x === xs))); return; }
    if (e.target.closest('[data-mx]')) { if (exporting) cancelExport(); m.hidden = true; return; }
    if (e.target.closest('[data-xgo]')) startExport();
    if (e.target.closest('[data-xsave]')) saveExport();
  };
}
let expBlob = null, expExt = 'mp4';
const pickType = () => ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
async function startExport() {
  if (!window.MediaRecorder || !out.captureStream) { q('#ekExpMsg').textContent = '이 브라우저는 영상 만들기를 지원하지 않아요. 앱 버전에서는 됩니다.'; return; }
  ensureAC(); if (P.music.track) await trackBuffer(P.music.track);
  setRes(expScale); T = 0; render(0);
  const type = pickType(); expExt = type.includes('mp4') ? 'mp4' : 'webm';
  const tracks = [...out.captureStream(30).getVideoTracks(), ...(recDest ? recDest.stream.getAudioTracks() : [])];
  recChunks = []; recorder = new MediaRecorder(new MediaStream(tracks), type ? { mimeType: type, videoBitsPerSecond: expScale > 1 ? 12e6 : 8e6 } : undefined);
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
  recorder.onstop = () => { if (!recorder) return; expBlob = new Blob(recChunks, { type: recorder.mimeType || type || 'video/mp4' }); recorder = null; const v = q('#ekExpV'); v.hidden = false; v.src = URL.createObjectURL(expBlob); q('#ekExpMsg').textContent = '다 만들었어요! 저장·공유를 누르면 사진 앱이나 SNS로 보낼 수 있어요. 보관함에도 넣어 뒀어요.'; q('[data-xsave]').hidden = false; q('[data-xgo]').textContent = '다시 만들기'; addMedia(expBlob, 'video', 'edit', 'edit'); };
  exporting = true; sel = null; q('.ek-prog').hidden = false; q('#ekExpMsg').textContent = '만드는 중… 화면을 켜 두세요'; q('[data-xgo]').disabled = true; q('[data-xsave]').hidden = true; q('#ekExpV').hidden = true;
  recorder.start(250); play();
  const tick = () => { if (!exporting) return; q('#ekProg').style.width = (100 * T / Math.max(0.01, DUR)) + '%'; requestAnimationFrame(tick); }; tick();
}
function finishExport() { exporting = false; q('#ekProg').style.width = '100%'; setTimeout(() => { if (recorder && recorder.state !== 'inactive') recorder.stop(); q('[data-xgo]').disabled = false; setRes(1); }, 200); }
function cancelExport() { exporting = false; const r = recorder; recorder = null; if (r && r.state !== 'inactive') r.stop(); pause(); setRes(1); }
async function saveExport() {
  if (!expBlob) return; const name = 'touch-visual-edit-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.' + expExt;
  try { const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null; if (dl) { await dl.save({ filename: name, data: expBlob }); q('#ekExpMsg').textContent = '저장했어요'; return; } } catch (e) { if (e && e.code === 'declined') return; }
  const file = new File([expBlob], name, { type: expBlob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(expBlob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

// ---- 템플릿 따라 찍기: 카메라 화면 위에 안내를 띄우고, 컷 길이만큼 찍으면 자동으로 멈춘다
let GD = null;
function startGuide(tp) {
  closeEditor(); const L = tplSlots(tp); GD = { tp, L, i: 0, ids: [] };
  const vm = document.querySelector('#capMode [data-cm="video"]'); if (vm && vm.getAttribute('aria-pressed') !== 'true') vm.click();
  renderGuide();
}
function renderGuide() {
  if (!GD) { guide.hidden = true; return; } const { tp, L, i } = GD, s = tp.slots[i];
  guide.hidden = false;
  guide.innerHTML = `<div class="gt"><b>따라 찍기 ${i + 1}/${tp.slots.length} · ${esc(s.hint)}</b><button data-gskip="1">건너뛰기</button><button data-gstop="1">그만</button></div><div class="gs">${tp.slots.map((_, k) => `<i class="${k < i ? 'd' : k === i ? 'c' : ''}"></i>`).join('')}</div><p id="ekGMsg">셔터를 누르면 ${L[i].toFixed(1)}초 찍고 자동으로 멈춰요. 사진 모드로 바꿔 사진을 찍어도 돼요.</p>`;
  guide.onclick = (e) => { if (e.target.closest('[data-gskip]')) { GD.ids.push(null); next(); } if (e.target.closest('[data-gstop]')) { const g = GD; GD = null; renderGuide(); if (g.ids.some(Boolean)) finishGuide(g); } };
}
function next() { if (!GD) return; GD.i++; if (GD.i >= GD.tp.slots.length) { const g = GD; GD = null; renderGuide(); finishGuide(g); } else renderGuide(); }
async function finishGuide(g) { await openEditor(); await Promise.all(g.ids.filter(Boolean).map((id) => media(id))); snapshot(); P = tplProject(g.tp, null); g.ids.forEach((id, k) => { if (!id) return; const rec = LIB.get(id), c = P.clips[k], d = clipDur(c); const nc = newClip(rec, d); Object.assign(nc, { tr: c.tr, fx: c.fx, amt: c.amt, mo: c.mo }); if (rec.kind === 'video') fitVideo(nc, MEM.get(id).dur, d); else nc.dur = d; P.clips[k] = nc; }); P.orig = 0.25; layout(); setRes(); changed(); toast('따라 찍은 컷으로 편집했어요'); setTimeout(play, 300); }
// 셔터가 녹화를 시작하면 컷 길이만큼 뒤에 자동으로 멈춘다
let gdTm = 0;
new MutationObserver(() => {
  const shot = q('#shot'); if (!GD || !shot) return;
  if (shot.classList.contains('recording') && !gdTm) { const L = GD.L[GD.i]; const t0 = performance.now(); const msg = q('#ekGMsg'); gdTm = setInterval(() => { const e = (performance.now() - t0) / 1000; if (msg) msg.textContent = `● ${e.toFixed(1)} / ${L.toFixed(1)}초`; if (e >= L + 0.25) { clearInterval(gdTm); gdTm = 0; if (shot.classList.contains('recording')) shot.click(); } }, 100); }
  else if (!shot.classList.contains('recording') && gdTm) { clearInterval(gdTm); gdTm = 0; }
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });

// ---- 화면 터치: 글자 끌기, 화면 맞춤(끌기·두 손가락 확대), 탭 = 재생/정지
function wire() {
  q('#ekClose').onclick = closeEditor; q('#ekUndo').onclick = undo; q('#ekRedo').onclick = redo; q('#ekExport').onclick = openExport;
  q('#ekPlay').onclick = () => (playing ? pause() : play());
  q('#ekEmptyAdd').onclick = () => openPicker({ mode: 'append' }); q('#ekEmptyTpl').onclick = openTemplates;
  q('#ekZi').onclick = () => { pps = Math.min(400, pps * 1.5); renderTL(); }; q('#ekZo').onclick = () => { pps = Math.max(8, pps / 1.5); renderTL(); };
  q('#ekTools').onclick = (e) => { const b = e.target.closest('[data-tool]'); if (b && !b.disabled) tool(b.dataset.tool); };
  q('#ekFile').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) importFiles(f); };
  const tl = q('#ekTl');
  tl.addEventListener('scroll', () => { if (performance.now() - progScroll < 80) return; if (playing && !exporting) pause(); T = clamp(tl.scrollLeft / pps, 0, Math.max(0, DUR - 0.001)); dirty = true; syncTime(); }, { passive: true });
  tl.addEventListener('click', (e) => {
    if (trimEat) return;
    const tb = e.target.closest('[data-tr]'); if (tb) { openTrans(+tb.dataset.tr); return; }
    if (e.target.closest('#ekAddEnd')) { openPicker({ mode: 'append' }); return; }
    if (e.target.closest('[data-mu]')) { openMusic(); return; }
    const ti = e.target.closest('[data-ti]'); if (ti) { sel = { type: 'text', id: ti.dataset.ti }; renderTL(); renderTools(); dirty = true; return; }
    const ci = e.target.closest('[data-ci]'); if (ci && !e.target.closest('[data-h]')) { const i = +ci.dataset.ci; if (sel && sel.type === 'clip' && sel.i === i) return; selectClip(i); return; }
    if (!ci) { sel = null; q('#ekSheet').hidden = true; renderTL(); renderTools(); }
  });
  // 손잡이로 자르기
  tl.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('[data-h]'); if (!h || !sel || sel.type !== 'clip') return;
    e.preventDefault(); e.stopPropagation(); const c = P.clips[sel.i], m = MEM.get(c.media), md = (m && m.dur) || c.out || 10; snapshot();
    const x0 = e.clientX, a0 = { in: c.in, out: c.out, dur: c.dur }, side = h.dataset.h; pause();
    const mv = (ev) => { const dt = (ev.clientX - x0) / pps; if (c.kind === 'video') { if (side === 'l') c.in = clamp(a0.in + dt * c.speed, 0, c.out - 0.2); else c.out = clamp(a0.out + dt * c.speed, c.in + 0.2, md); } else { c.dur = clamp(a0.dur + (side === 'l' ? -dt : dt), 0.3, 30); } layout(); posTL(); const t = side === 'l' ? STARTS[sel.i] + 0.001 : STARTS[sel.i] + clipDur(c) - 0.02; T = t; dirty = true; syncTime(); };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); trimEat = true; setTimeout(() => { trimEat = false; }, 50); changed(); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  }, true);
  // 미리보기 화면 위 터치
  const pts = new Map(); let drag = null;
  const toOut = (e) => { const r = out.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H, r]; };
  out.addEventListener('pointerdown', (e) => {
    out.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
    const [x, y, r] = toOut(e);
    if (pts.size === 2) { const c = curClip(); if (c) { const a = [...pts.values()]; drag = { pinch: true, d0: Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]), z0: c.zoom || 1, c }; } return; }
    let hit = null; for (const [id, b] of BOX) if (x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3]) hit = id;
    if (hit) { const tx = P.texts.find((t) => t.id === hit); snapshot(); sel = { type: 'text', id: hit }; renderTL(); renderTools(); drag = { text: tx, x0: e.clientX, y0: e.clientY, tx: tx.x, ty: tx.y, r, moved: false }; dirty = true; return; }
    const c = curClip(); if (c && c === P.clips[clipAt(T)]) { snapshot(); drag = { clip: c, x0: e.clientX, y0: e.clientY, px: c.px || 0, py: c.py || 0, r, moved: false }; return; }
    drag = { tap: true, x0: e.clientX, y0: e.clientY };
  });
  out.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, [e.clientX, e.clientY]); if (!drag) return;
    if (drag.pinch && pts.size === 2) { const a = [...pts.values()]; drag.c.zoom = clamp(drag.z0 * Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]) / Math.max(10, drag.d0), 1, 3); dirty = true; return; }
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0; if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.text) { drag.text.x = clamp(drag.tx + dx / drag.r.width, 0.05, 0.95); drag.text.y = clamp(drag.ty + dy / drag.r.height, 0.05, 0.95); dirty = true; }
    else if (drag.clip) { drag.clip.px = clamp(drag.px + dx / drag.r.height, -1, 1); drag.clip.py = clamp(drag.py - dy / drag.r.height, -1, 1); dirty = true; }
  });
  const end = (e) => { pts.delete(e.pointerId); if (!drag) return; if (drag.tap && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 8) { playing ? pause() : play(); } if (drag.clip && !drag.moved) { HIST.pop(); syncUndo(); playing ? pause() : play(); } else if (drag.text || drag.clip || drag.pinch) { if (!drag.moved && !drag.pinch && drag.text) { /* 탭만 했으면 글자 수정 열기 */ openText(drag.text); HIST.pop(); syncUndo(); } persist(); } if (!pts.size) drag = null; };
  out.addEventListener('pointerup', end); out.addEventListener('pointercancel', end);
  window.addEventListener('resize', () => { fitStage(); renderTL(); });
}

// ============ 11. 열기·닫기 + 메인 카메라와 연결 ============
async function openEditor() {
  mount(); root.hidden = false; window.EDK_OPEN = true; loadFonts();
  await loadLib(); await Promise.all(P.clips.filter((c) => c.media).map((c) => media(c.media)));
  layout(); setRes(); renderTL(); renderTools(); syncUndo(); prefetch(); dirty = true;
  if (!raf) loop();
  if (P.music.track) trackBuffer(P.music.track);
}
function closeEditor() {
  if (exporting) cancelExport(); endTplPreview(); pause(); if (root.isConnected) { root.hidden = true; q('#ekSheet').hidden = true; q('#ekModal').hidden = true; }
  window.EDK_OPEN = false; cancelAnimationFrame(raf); raf = 0;
}
let lastCap = null;
window.EDK = {
  open: openEditor,
  openTemplates: async () => { await openEditor(); openTemplates(); },
  // 카메라에서 찍은 사진·영상이 생길 때마다 불린다. 따라 찍기 중이면 true 를 돌려줘서 카메라 시트를 닫게 한다.
  captured(blob, kind) {
    if (!blob || !blob.size) return false;
    const p = addMedia(blob, kind, 'cam'); lastCap = p;
    if (GD) { p.then((r) => { if (GD) { GD.ids.push(r.id); next(); } }); return true; }
    return false;
  },
  async editLast() { const r = lastCap && await lastCap; await openEditor(); if (r) { snapshot(); await media(r.id); P.clips.push(newClip(r)); changed(); seek(STARTS[P.clips.length - 1]); } },
  _debug: () => ({ P, LIB, DUR, T }),
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('#ekOpenBtn,#ekTplBtn,#ekEditLast'); if (!b) return;
  if (b.id === 'ekOpenBtn') openEditor(); else if (b.id === 'ekTplBtn') window.EDK.openTemplates(); else { const s = document.getElementById('sheet'); if (s) s.hidden = true; const rv = document.getElementById('review'); if (rv) rv.pause(); window.EDK.editLast(); }
});
// ?edit=1 로 열면 편집기부터 (테스트용)
if (/[?&]edit=1/.test(location.search)) setTimeout(openEditor, 600);
if (/[?&]edit=tpl/.test(location.search)) setTimeout(() => window.EDK.openTemplates(), 600);
})();
