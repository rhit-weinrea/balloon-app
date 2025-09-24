// src/App.jsx
import { useEffect, useRef, useState } from "react";
import * as Tone from "tone";
import styles from "./MainPage.module.css";

const API_BASE = "/api/balloons";

// ===== Musical defaults =====
const BASE_TICK_SECONDS = 1.2;   // base tick for 1× layers
const NOTE_LENGTH = "4n";
const MAX_VOICES_PER_LAYER = 6;
const BAR_SECONDS = 4;           // chord changes (global)
const DEFAULT_LAYERS = [
  { hour: 0, preset: "warm",  volume: 0.85, ratio: 1 },
  { hour: 1, preset: "pluck", volume: 0.70, ratio: 2 },
];
const TEMPO_RATIOS = [0.25, 0.5, 1, 2, 4];
const PRESETS = [
  { id: "warm",  label: "Warm (triangle + LPF)" },
  { id: "pluck", label: "Pluck (short, bright)" },
  { id: "bell",  label: "Bell (AM shimmer)" },
];

// ===== Data utils (robust parsing) =====
function tupleToPoint(arr, fallbackTs, idPrefix, idx){
  if (!Array.isArray(arr) || arr.length < 2) return null;
  const lat = Number(arr[0]), lon = Number(arr[1]);
  const alt = arr.length > 2 ? Number(arr[2]) : null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { id: `${idPrefix}-${idx}`, lat, lon, ts: +new Date(fallbackTs), alt: Number.isFinite(alt) ? alt : null };
}
function num(x){ const n = typeof x === "string" ? parseFloat(x) : x; return Number.isFinite(n) ? n : null; }
const parsePoint = (o, fallbackTs) => {
  if (!o || typeof o !== "object") return null;
  if (o.type === "Feature" && o.geometry?.type === "Point") {
    const [lon, lat, alt] = o.geometry.coordinates || [];
    const id  = (o.id ?? o.properties?.id ?? o.properties?.name ?? "unknown") + "";
    const t   = o.properties?.timestamp ?? o.properties?.time ?? o.properties?.ts;
    const ts  = +new Date(t || fallbackTs);
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { id, lat, lon, ts, alt: Number.isFinite(alt) ? alt : null };
  }
  const loc = o.location || o.pos || o.position;
  const lat2 = num(o.lat ?? o.latitude ?? o.Lat ?? o.Latitude ?? loc?.lat ?? loc?.latitude);
  const lon2 = num(o.lon ?? o.lng ?? o.long ?? o.longitude ?? o.Lon ?? o.Longitude ?? loc?.lon ?? loc?.lng ?? loc?.longitude);
  let alt2   = num(o.alt ?? o.altitude ?? o.alt_m ?? o.elevation ?? (loc && (loc.alt || loc.altitude)));
  const id2  = (o.id ?? o.ID ?? o.name ?? o.balloon_id ?? o.device ?? o.serial ?? o.label ?? "unknown") + "";
  const t2   = o.timestamp ?? o.time ?? o.ts ?? o.t ?? o.date ?? o.ob_time;
  const ts2  = +new Date(t2 || fallbackTs);
  if (Number.isFinite(lat2) && Number.isFinite(lon2)) { if (!Number.isFinite(alt2)) alt2 = null; return { id: id2, lat: lat2, lon: lon2, ts: ts2, alt: alt2 }; }
  return null;
};
function walkInto(x, acc, fallbackTs){
  if (!x) return;
  if (Array.isArray(x)) { for (const y of x) walkInto(y, acc, fallbackTs); return; }
  if (typeof x !== "object") return;
  if (x.type === "FeatureCollection" && Array.isArray(x.features)) { for (const f of x.features) walkInto(f, acc, fallbackTs); return; }
  const p = parsePoint(x, fallbackTs);
  if (p) { acc.push(p); return; }
  for (const k in x) if (typeof x[k] === "object") walkInto(x[k], acc, fallbackTs);
}
async function fetchHour(n){
  const hour = String(n).padStart(2, "0");
  const res = await fetch(`${API_BASE}/${hour}`);
  if (!res.ok) throw new Error("fetch hour " + hour);
  const json = await res.json();
  const out = [];
  const fallbackTs = Date.now() - n*3600*1000;
  if (Array.isArray(json) && json.length && Array.isArray(json[0])) {
    for (let i = 0; i < json.length; i++){
      const p = tupleToPoint(json[i], fallbackTs, `h${hour}`, i);
      if (p) out.push(p);
    }
    return out;
  }
  walkInto(json, out, fallbackTs);
  return out;
}
function groupByBalloon(points){
  const m = new Map();
  for (const p of points){ if (!m.has(p.id)) m.set(p.id, []); m.get(p.id).push(p); }
  for (const arr of m.values()) arr.sort((a,b)=>a.ts-b.ts);
  return m;
}

// ===== Harmony (single global key) =====
const NOTE_NAMES = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
const MAJOR_DEGREES = [0,2,4,5,7,9,11];
const MINOR_DEGREES = [0,2,3,5,7,8,10];
const PROGRESSIONS = [
  ["I","V","vi","IV"],
  ["I","vi","IV","V"],
  ["ii","V","I","I"],
  ["I","IV","V","IV"],
];
function chordDegrees(roman, isMinor) {
  const maj = { "I":[0,4,7], "ii":[2,5,9], "iii":[4,7,11], "IV":[5,9,12], "V":[7,11,14], "vi":[9,12,16] };
  const min = { "i":[0,3,7], "ii":[2,5,8], "III":[3,7,10], "iv":[5,8,12], "v":[7,10,14], "VI":[8,12,15] };
  return isMinor ? (min[roman] || min.i) : (maj[roman] || maj.I);
}
function chordNoteForLat(lat, key, chordIndex) {
  const { tonicIndex, isMinor, prog } = key;
  const chord = chordDegrees(prog[chordIndex], isMinor);
  if (!chord || chord.length === 0) return `${NOTE_NAMES[tonicIndex]}4`;
  const clamp = Math.max(-60, Math.min(60, lat));
  const norm = (clamp + 60) / 120;
  const totalSteps = chord.length * 4;
  const step = Math.floor(norm * totalSteps);
  const chordTone = chord[step % chord.length];
  const octave = 3 + Math.floor(step / chord.length);
  const semitone = (tonicIndex + (chordTone % 12) + 12) % 12;
  const name = NOTE_NAMES[semitone];
  return `${name}${octave}`;
}
const panFromLon = (lon)=> Math.max(-1, Math.min(1, lon/180));

// ===== Mix bus (hum-proofed) =====
let mixBus = null;
function ensureFXBus(){
  if (mixBus) return mixBus;

  const input    = new Tone.Gain();                               // engines feed here
  const hpfIn    = new Tone.Filter({ type:"highpass", frequency: 60, Q: 0.2 });
  const comp     = new Tone.Compressor({ threshold: -18, ratio: 3, attack: 0.01, release: 0.2 });
  const chorus   = new Tone.Chorus({ frequency: 0.6, delayTime: 3.2, depth: 0.25, wet: 0.12 }).start();
  const reverb   = new Tone.Reverb({ decay: 3.6, wet: 0.22 });
  const hpfOut   = new Tone.Filter({ type:"highpass", frequency: 25, Q: 0.1 }); // shave DC/infra
  const limiter  = new Tone.Limiter(-1);                                     // catch slow build-ups

  input.connect(hpfIn);
  hpfIn.connect(comp);
  comp.connect(chorus);
  chorus.connect(reverb);
  reverb.connect(hpfOut);
  hpfOut.connect(limiter);
  limiter.toDestination();

  mixBus = { input, hpfIn, comp, chorus, reverb, hpfOut, limiter };
  return mixBus;
}

// ===== Voice presets =====
function buildVoice(presetId, targetNode){
  const panner = new Tone.Panner(0).connect(targetNode);
  let source;
  if (presetId === "pluck") {
    const filter = new Tone.Filter({ frequency: 2200, type: "lowpass", Q: 0.7 }).connect(panner);
    source = new Tone.Synth({
      oscillator:{ type:"triangle" },
      envelope:{ attack:0.005, decay:0.12, sustain:0.4, release:0.15 }
    }).connect(filter);
  } else if (presetId === "bell") {
    const am = new Tone.AMSynth({
      harmonicity: 2,
      modulationType: "sine",
      envelope: { attack: 0.01, decay: 0.3, sustain: 0.1, release: 1.0 },
      modulationEnvelope: { attack: 0.02, decay: 0.35, sustain: 0.1, release: 0.8 }
    });
    const filter = new Tone.Filter({ frequency: 2500, type: "lowpass", Q: 0.8 }).connect(panner);
    source = am.connect(filter);
  } else {
    const filter = new Tone.Filter({ frequency: 1600, type: "lowpass", Q: 0.7 }).connect(panner);
    source = new Tone.Synth({
      oscillator:{ type:"triangle" },
      envelope:{ attack:0.02, decay:0.12, sustain:0.55, release:0.35 } // shorter release to prevent build
    }).connect(filter);
  }
  source.volume.value = -6;
  return { synth: source, panner };
}

// ===== Layer engine =====
function createLayerEngine({ hour, preset, volume, ratio }, getGlobalKey, chordIndexRef){
  const { input: busIn } = ensureFXBus();

  const state = {
    hour, preset, ratio, volume,
    voicesPerTick: 2,
    byId: new Map(), ids: [], idx: 0,
    pad: null, loop: null, synths: [], gain: new Tone.Gain(volume).connect(busIn)
  };

  function ensurePad(){
    if (state.pad) return state.pad;
    const padFilter = new Tone.Filter({ frequency: 1200, type: "lowpass", Q: 0.7 }).connect(state.gain);
    const pad = new Tone.PolySynth(Tone.Synth, {
      oscillator:{ type:"sine" },
      envelope:{ attack:0.8, decay:0.2, sustain:0.7, release:0.9 }, // tighter
      maxPolyphony: 48
    }).connect(padFilter);
    pad.volume.value = -18;
    state.pad = pad;
    return pad;
  }

  function ensureSynthPool(n){
    while (state.synths.length < n) state.synths.push(buildVoice(state.preset, state.gain));
    while (state.synths.length > n) {
      const v = state.synths.pop();
      try { v.synth.dispose(); } catch {}
      try { v.panner.dispose?.(); } catch {}
    }
  }

  async function refreshData(){
    const pts = await fetchHour(state.hour);
    state.byId = groupByBalloon(pts);
    state.ids = Array.from(state.byId.keys());
    state.idx = 0;
    return { balloons: state.ids.length };
  }

  // --- Pad chord helper: fully release then attack new chord
  function setPadChordFromKey(){
    const key = getGlobalKey();
    const chord = chordDegrees(key.prog[chordIndexRef.current], key.isMinor) || [0,4,7];
    // choose a leaner voicing (2–3 tones) to reduce sustained energy
    const lean = chord.slice(0, 2);
    const tones = lean.map(semi => NOTE_NAMES[(key.tonicIndex + (semi%12) + 12) % 12] + "3");
    const pad = ensurePad();
    try { pad.releaseAll(); } catch {}
    pad.triggerAttack(tones, "+0.01", 0.6); // tiny offset + moderate velocity
  }

  function startTickLoop(){
    if (state.loop) return;
    const interval = BASE_TICK_SECONDS / state.ratio; // power-of-two ratio
    state.loop = new Tone.Loop((time)=>{
      const ids = state.ids, byId = state.byId;
      if (!ids || ids.length === 0) return;

      const count = Math.min(state.voicesPerTick, state.synths.length, ids.length);
      const key = getGlobalKey();
      for (let v = 0; v < count; v++) {
        const id = ids[(state.idx + v) % ids.length];
        const pts = byId.get(id);
        const last = pts && pts[pts.length-1];
        if (!last) continue;

        const note = chordNoteForLat(last.lat, key, chordIndexRef.current);
        const pan  = panFromLon(last.lon);
        const jitter = (Math.random()*0.03) - 0.015; // ±15ms
        const vel = 0.35 + Math.random()*0.55;

        const voice = state.synths[v];
        if (voice?.panner?.pan) {
          if (typeof voice.panner.pan.rampTo === "function") voice.panner.pan.rampTo(pan, 0.08);
          else voice.panner.pan.value = pan;
        }
        voice?.synth?.triggerAttackRelease(note, NOTE_LENGTH, time + jitter, vel);
      }
      state.idx = (state.idx + count) % ids.length;
    }, interval).start(0);
  }

  return {
    state,
    async start(){
      const stats = await refreshData();      // fetch first
      ensureSynthPool(state.voicesPerTick);
      setPadChordFromKey();                   // then pad
      startTickLoop();                        // then loop
      return stats;
    },
    async refresh(){ return await refreshData(); },
    setVoices(n){ state.voicesPerTick = Math.max(1, Math.min(MAX_VOICES_PER_LAYER, n|0)); ensureSynthPool(state.voicesPerTick); },
    setVolumeLinear(x){ state.gain.gain.rampTo(Math.max(0, Math.min(1, x)), 0.05); },
    setPreset(id){
      state.preset = id;
      const n = state.synths.length;
      for (const v of state.synths){ try { v.synth.dispose(); v.panner.dispose?.(); } catch {} }
      state.synths = []; ensureSynthPool(n);
    },
    setRatio(r){ state.ratio = r; try { state.loop?.stop(); } catch {} state.loop = null; startTickLoop(); },
    async setHour(h){ state.hour = h; return await refreshData(); },
    updatePadForChord(){ setPadChordFromKey(); },
    dispose(){
      try { state.loop?.stop(); } catch {}
      state.loop = null;
      try { state.pad?.releaseAll(); } catch {}
      try { state.pad?.dispose(); } catch {}
      state.pad = null;
      for (const v of state.synths) { try { v.synth.dispose(); } catch {} try { v.panner.dispose?.(); } catch {} }
      state.synths = [];
      try { state.gain.disconnect(); } catch {}
    }
  };
}

// ---- Audio unlock (once)
function setupOneTimeAudioResume() {
  const resume = async () => {
    try {
      await Tone.start();
      const ctx = Tone.getContext().rawContext;
      if (ctx.state !== "running") await ctx.resume();
      console.log("[audio] context resumed");
    } catch (e) {
      console.warn("[audio] resume error:", e);
    } finally {
      window.removeEventListener("pointerdown", resume);
      window.removeEventListener("keydown", resume);
      window.removeEventListener("touchstart", resume);
    }
  };
  window.addEventListener("pointerdown", resume, { once: true });
  window.addEventListener("keydown", resume, { once: true });
  window.addEventListener("touchstart", resume, { once: true });
}

// ===== Component =====
export default function App(){
  const [isRunning, setIsRunning] = useState(false);
  const [loading, setLoading] = useState(false);

  // Global harmony selection (single key)
  const [tonic, setTonic] = useState("C");
  const [mode, setMode]   = useState("major");
  const [progIndex, setProgIndex] = useState(0);
  const chordIndexRef = useRef(0);
  const chordLoopRef  = useRef(null);

  // Layers UI state
  const [layers, setLayers] = useState(DEFAULT_LAYERS);
  const enginesRef = useRef(new Map()); // index -> engine
  const [stats, setStats] = useState(new Map()); // index -> {balloons}

  // Global setup
  useEffect(() => {
    setupOneTimeAudioResume();
    Tone.Destination.mute = false;
    Tone.Destination.volume.rampTo(-6, 0.05);
    ensureFXBus();
  }, []);

  function getGlobalKey(){
    const tonicIndex = NOTE_NAMES.indexOf(tonic);
    const isMinor = mode === "minor";
    const degrees = isMinor ? MINOR_DEGREES : MAJOR_DEGREES;
    const prog = PROGRESSIONS[progIndex % PROGRESSIONS.length];
    return { tonicIndex, isMinor, degrees, prog };
  }

  function startChordClock(){
    if (chordLoopRef.current) return;
    chordIndexRef.current = 0;
    chordLoopRef.current = new Tone.Loop(()=>{
      const len = PROGRESSIONS[progIndex].length;
      chordIndexRef.current = (chordIndexRef.current + 1) % len;
      for (const eng of enginesRef.current.values()) eng.updatePadForChord();
    }, BAR_SECONDS).start(0);
  }
  function restartChordClock(){
    try { chordLoopRef.current?.stop(); } catch {}
    chordLoopRef.current = null;
    startChordClock();
    for (const eng of enginesRef.current.values()) eng.updatePadForChord();
  }

  async function startAll(){
    if (isRunning) return; // idempotent
    await Tone.start();
    const ctx = Tone.getContext().rawContext;
    if (ctx.state !== "running") await ctx.resume();
    if (Tone.Transport.state !== "started") Tone.Transport.start();

    for (let i = 0; i < layers.length; i++){
      if (!enginesRef.current.get(i)) {
        const eng = createLayerEngine(layers[i], getGlobalKey, chordIndexRef);
        enginesRef.current.set(i, eng);
        const s = await eng.start();
        eng.setVolumeLinear(layers[i].volume);
        setStats(m => new Map(m).set(i, s));
      } else {
        const s = await enginesRef.current.get(i).refresh();
        setStats(m => new Map(m).set(i, s));
      }
    }
    startChordClock();
    setIsRunning(true);
    setLoading(false);
  }

  function stopAll(){
    if (!isRunning) return; // idempotent
    // gentle fade-out to avoid lingering tails or pops
    const fade = new Tone.Gain(1).toDestination();
    try { Tone.Destination.connect(fade); } catch {}
    fade.gain.rampTo(0, 0.25);

    setTimeout(()=>{
      for (const eng of enginesRef.current.values()) eng.dispose();
      enginesRef.current.clear();
      try { chordLoopRef.current?.stop(); } catch {}
      chordLoopRef.current = null;
      setIsRunning(false);
      try { fade.dispose(); } catch {}
    }, 280);
  }

  async function refreshAll(){
    setLoading(true);
    for (const [i, eng] of enginesRef.current.entries()){
      const s = await eng.refresh();
      setStats(m => new Map(m).set(i, s));
    }
    setLoading(false);
  }

  // Key/mode/progression changes → restart chord clock if running
  useEffect(()=>{ if (isRunning) restartChordClock(); }, [tonic, mode, progIndex, isRunning]);

  // Per-layer UI handlers
  function updateLayer(i, patch){
    const next = layers.map((L, idx) => idx === i ? { ...L, ...patch } : L);
    setLayers(next);
    const eng = enginesRef.current.get(i);
    if (!eng) return;
    if (patch.volume !== undefined) eng.setVolumeLinear(next[i].volume);
    if (patch.preset)               eng.setPreset(next[i].preset);
    if (patch.ratio)                eng.setRatio(next[i].ratio);
    if (patch.hour !== undefined)   eng.setHour(next[i].hour).then(s=>{
      setStats(m => new Map(m).set(i, s));
    });
  }
  async function addLayer(){
    const L = { hour: 0, preset: "warm", volume: 0.8, ratio: 1 };
    const idx = layers.length;
    setLayers(prev => [...prev, L]);
    if (isRunning) {
      const eng = createLayerEngine(L, getGlobalKey, chordIndexRef);
      enginesRef.current.set(idx, eng);
      const s = await eng.start();
      setStats(m => new Map(m).set(idx, s));
    }
  }
  function removeLayer(i){
    const next = layers.filter((_, idx)=> idx !== i);
    setLayers(next);
    const eng = enginesRef.current.get(i);
    if (eng) { eng.dispose(); enginesRef.current.delete(i); }
    setStats(m => { const mm = new Map(m); mm.delete(i); return mm; });
    // reindex engines to array order
    const rebuilt = new Map();
    let k = 0;
    for (const idx of [...enginesRef.current.keys()].sort((a,b)=>a-b)) {
      const e = enginesRef.current.get(idx);
      rebuilt.set(k++, e);
    }
    enginesRef.current = rebuilt;
  }

  // Toggle button handler
  async function toggleRun(){
    if (isRunning) stopAll();
    else await startAll();
  }

  return (
    <div className={styles.body}>
      <main className={styles.app}>
        <div className={styles.texture} />

        <h1 className={styles.title}>Balloon Orchestra — Layered in One Key</h1>

        {/* Global Harmony & Transport */}
        <div className={styles.stuff}>
          <div className={styles.controls}>
            <label className={styles.field}>
              Key
              <select
                className={styles.select}
                value={tonic}
                onChange={(e)=>setTonic(e.target.value)}
              >
                {NOTE_NAMES.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>

            <label className={styles.field}>
              Mode
              <select
                className={styles.select}
                value={mode}
                onChange={(e)=>setMode(e.target.value)}
              >
                <option value="major">Major</option>
                <option value="minor">Minor</option>
              </select>
            </label>

            <label className={styles.field}>
              Progression
              <select
                className={styles.select}
                value={progIndex}
                onChange={(e)=>setProgIndex(Number(e.target.value))}
              >
                {PROGRESSIONS.map((p, i)=><option key={i} value={i}>{p.join("–")}</option>)}
              </select>
            </label>

            <button className={`${styles.button} ${styles.buttonPrimary}`} onClick={toggleRun}>
              {isRunning ? "Stop" : "Start"}
            </button>

            {isRunning && (
              <button
                className={styles.button}
                onClick={refreshAll}
                disabled={loading}
              >
                {loading ? "Refreshing…" : "Refresh Data"}
              </button>
            )}

            <button className={`${styles.button} ${styles.nowrap}`} onClick={addLayer}>
              + Add Layer
            </button>
          </div>

          <h3 className={styles.sectionTitle}>Layers (all in {tonic} {mode})</h3>

          {/* Layers */}
          <section className={styles.section}>
            <div className={styles.grid}>
              {layers.map((L, i)=>{
                const s = stats.get(i);
                return (
                  <div key={i} className={styles.card}>
                    <div className={styles.cardHeader}>
                      <b>Layer {i+1}</b>
                      <button className={`${styles.buttonSmall} ${styles.buttonGhost}`} onClick={()=>removeLayer(i)}>
                        Remove
                      </button>
                    </div>

                    <label className={styles.field}>
                      Data hour
                      <select
                        className={styles.select}
                        value={L.hour}
                        onChange={(e)=>updateLayer(i, { hour: Number(e.target.value) })}
                      >
                        {Array.from({length:24}, (_,h)=><option key={h} value={h}>{String(h).padStart(2,"0")}</option>)}
                      </select>
                    </label>

                    <label className={styles.field}>
                      Preset
                      <select
                        className={styles.select}
                        value={L.preset}
                        onChange={(e)=>updateLayer(i, { preset: e.target.value })}
                      >
                        {PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                      </select>
                    </label>

                    <label className={styles.field}>
                      Tempo (factor of base)
                      <select
                        className={styles.select}
                        value={L.ratio}
                        onChange={(e)=>updateLayer(i, { ratio: Number(e.target.value) })}
                      >
                        {TEMPO_RATIOS.map(r => <option key={r} value={r}>{r}×</option>)}
                      </select>
                      <small className={styles.help}>
                        Base tick <span className={styles.code}>{BASE_TICK_SECONDS}s</span> → layer tick{" "}
                        <span className={styles.code}>{(BASE_TICK_SECONDS / L.ratio).toFixed(2)}s</span>
                      </small>
                    </label>

                    <label className={styles.field}>
                      Volume
                      <input
                        className={styles.range}
                        type="range" min={0} max={100}
                        value={Math.round(L.volume*100)}
                        onChange={(e)=>updateLayer(i, { volume: Math.max(0, Math.min(1, Number(e.target.value)/100)) })}
                      />
                    </label>

                    <div className={styles.meta}>
                      Balloons: {s?.balloons ?? "…"}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* About */}
        <section className={styles.about} aria-label="Description">
          <h3 className={styles.sectionTitle}>What is this?</h3>
          <p className={styles.meta} style={{color:"var(--ink)"}}>
            <b>Balloon Orchestra</b> turns Windborne’s global sounding balloons into a living, generative
            ensemble. Choose <b>one musical key</b> for the whole piece, then stack multiple <b>layers</b> of
            that same harmony. Each layer can listen to a different <em>data hour</em> from the constellation and
            has its own <em>sound preset</em>, <em>tempo factor</em>, and <em>volume</em>. Everything runs locally in your
            browser with <code className={styles.code}>Tone.js</code>. Headphones recommended.
          </p>

          <h4 className={styles.sectionTitle}>How to use</h4>
          <ol className={styles.olist}>
            <li>Pick a <b>Key</b> and <b>Mode</b>. Choose a 4-chord <b>Progression</b> (e.g. I–V–vi–IV).</li>
            <li>Click <b>Start</b> to unlock audio and begin the global chord clock.</li>
            <li>Add layers and adjust hour, preset, tempo factor, and volume.</li>
            <li>Use <b>Refresh Data</b> to pull the latest balloon positions.</li>
          </ol>

          <h4 className={styles.sectionTitle}>Data & pipeline</h4>
          <ul className={styles.list}>
            <li><b>Source:</b> hourly constellation snapshots via <span className={styles.code}>/api/balloons/HH</span>.</li>
            <li><b>Layer input:</b> each layer iterates balloons on a tick and maps them to notes.</li>
          </ul>

          <h4 className={styles.sectionTitle}>How notes are calculated</h4>
          <ul className={styles.list}>
            <li><b>Global harmony:</b> one key + mode drives a 4-bar chord clock shared by all layers.</li>
            <li><b>Pitch:</b> latitude → chord tone &amp; octave; <b>Pan:</b> longitude → stereo position.</li>
            <li><b>Timing:</b> layer tick = <span className={styles.code}>baseTick / tempoFactor</span> (¼×…4× keep sync).</li>
            <li><b>Humanization:</b> tiny start jitter and velocity variance.</li>
            <li><b>Pad:</b> a soft polysynth sustains the current chord for glue.</li>
          </ul>

          <h4 className={styles.sectionTitle}>Sound design</h4>
          <ul className={styles.list}>
            <li><b>Presets:</b> Warm / Pluck / Bell → per-layer fader → shared bus.</li>
            <li><b>Bus:</b> subtle compression → chorus → reverb. Headphones recommended.</li>
          </ul>
        </section>
      </main>
    </div>
  );
}
