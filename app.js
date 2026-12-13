// Classic script (not a module) so index.html also works when opened straight from disk.
const loadEncoder = () => import('https://cdn.jsdelivr.net/npm/mediabunny@1.61.6/dist/bundles/mediabunny.min.mjs');

const maplibregl = window.maplibregl;
const $ = (s, r = document) => r.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeSine = (u) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(u, 0, 1));
const easeOut = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
const smooth = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const easeOutBack = (u) => { u = clamp(u, 0, 1); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); };
const uid = () => Math.random().toString(36).slice(2, 10);

const FONT_DISPLAY = '"Big Shoulders Display", "Arial Narrow", sans-serif';
const FONT_BODY = 'Figtree, system-ui, sans-serif';
const FONT_MONO = '"JetBrains Mono", ui-monospace, Menlo, monospace';

/* ------------------------------------------------------------------ data */

const MODES = {
  plane: 'Plane', train: 'Train', car: 'Car', bus: 'Bus', boat: 'Boat', bike: 'Bike', walk: 'On foot',
};
const MODE_KEYS = Object.keys(MODES);
const FORMATS = { '16:9': [960, 540], '9:16': [540, 960], '1:1': [720, 720] };
const ACCENTS = ['#FFB627', '#FF5D73', '#3DDC97', '#4CC9F0', '#FFFFFF', '#C59BFF'];
const DEFAULT_SETTINGS = {
  style: 'satellite', terrain: true, globe: true, format: '16:9', res: 1080, fps: 30, length: 20, units: 'km',
  accent: '#FFB627', showTitle: true, showDistance: true, showFlags: true, showLabels: true, showUpcoming: false,
};
const SAMPLE = {
  title: 'Summer in Europe',
  home: { name: 'Amsterdam', lng: 4.9041, lat: 52.3676 },
  stops: [
    { name: 'Amsterdam', country: 'Netherlands', cc: 'nl', lng: 4.9041, lat: 52.3676 },
    { name: 'Berlin', country: 'Germany', cc: 'de', lng: 13.405, lat: 52.52, mode: 'train' },
    { name: 'Prague', country: 'Czechia', cc: 'cz', lng: 14.4378, lat: 50.0755, mode: 'train' },
    { name: 'Vienna', country: 'Austria', cc: 'at', lng: 16.3738, lat: 48.2082, mode: 'train' },
    { name: 'Budapest', country: 'Hungary', cc: 'hu', lng: 19.0402, lat: 47.4979, mode: 'boat' },
    { name: 'Rome', country: 'Italy', cc: 'it', lng: 12.4964, lat: 41.9028, mode: 'plane' },
    { name: 'Florence', country: 'Italy', cc: 'it', lng: 11.2558, lat: 43.7696, mode: 'car' },
    { name: 'Nice', country: 'France', cc: 'fr', lng: 7.262, lat: 43.7102, mode: 'car' },
    { name: 'Amsterdam', country: 'Netherlands', cc: 'nl', lng: 4.9041, lat: 52.3676, mode: 'plane' },
  ],
};

const STORE = 'routereel:v3';
function freshSample() {
  return { title: SAMPLE.title, home: { ...SAMPLE.home }, stops: SAMPLE.stops.map((s) => ({ ...s, id: uid() })) };
}
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE));
    if (s && Array.isArray(s.stops)) {
      return { title: s.title ?? '', home: s.home ?? null, stops: s.stops.map((x) => ({ ...x, id: x.id || uid() })), settings: { ...DEFAULT_SETTINGS, ...s.settings } };
    }
  } catch { /* storage unavailable */ }
  return { ...freshSample(), settings: { ...DEFAULT_SETTINGS } };
}
const state = loadState();
function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* ignore */ } }

/* ------------------------------------------------------------------ geo */

const R = 6371.0088;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
function hav(a, b) {
  const dφ = rad(b[1] - a[1]), dλ = rad(b[0] - a[0]);
  const h = Math.sin(dφ / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dλ / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function unwrap(c) {
  for (let i = 1; i < c.length; i++) {
    while (c[i][0] - c[i - 1][0] > 180) c[i][0] -= 360;
    while (c[i][0] - c[i - 1][0] < -180) c[i][0] += 360;
  }
  return c;
}
function gcPoints(a, b, n) {
  const φ1 = rad(a[1]), λ1 = rad(a[0]), φ2 = rad(b[1]), λ2 = rad(b[0]);
  const d = hav(a, b) / R;
  if (d < 1e-7) return [a.slice(), b.slice()];
  const out = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
    const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
    const z = A * Math.sin(φ1) + B * Math.sin(φ2);
    out.push([deg(Math.atan2(y, x)), deg(Math.atan2(z, Math.hypot(x, y)))]);
  }
  return unwrap(out);
}
// Gentle bow between two points (trains, ferries, fallback roads)
function curvePoints(a, b, bend, n) {
  const B0 = unwrap([a.slice(), b.slice()])[1];
  const k = Math.cos(rad((a[1] + B0[1]) / 2));
  const ax = a[0] * k, ay = a[1], bx = B0[0] * k, by = B0[1];
  const mx = (ax + bx) / 2, my = (ay + by) / 2;
  const cx = mx - (by - ay) * bend, cy = my + (bx - ax) * bend;
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, it = 1 - t;
    const x = it * it * ax + 2 * it * t * cx + t * t * bx;
    const y = it * it * ay + 2 * it * t * cy + t * t * by;
    out.push([x / k, y]);
  }
  return out;
}
function measure(coords) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + hav(coords[i - 1], coords[i]));
  return cum;
}
function along(leg, f) {
  const d = clamp(f, 0, 1) * leg.km, c = leg.cum;
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= d) lo = m; else hi = m; }
  const span = c[hi] - c[lo] || 1, u = clamp((d - c[lo]) / span, 0, 1);
  const p = leg.coords[lo], q = leg.coords[hi];
  return { pt: [lerp(p[0], q[0], u), lerp(p[1], q[1], u)], idx: lo };
}
function partial(leg, f) {
  if (f <= 0) return null;
  if (f >= 1) return leg.coords;
  const { pt, idx } = along(leg, f);
  return [...leg.coords.slice(0, idx + 1), pt];
}
const samePlace = (a, b) => hav([a.lng, a.lat], [b.lng, b.lat]) < 2;
// Home is a place, not a stop: every visit to it in the list counts as being home
const atHome = (stop) => !!state.home && samePlace(stop, state.home);
const isHome = (j) => atHome(state.stops[j]);
const placeCount = () => state.stops.filter((s, i, all) => all.findIndex((o) => samePlace(o, s)) === i).length;
const guessMode = (a, b) => (hav([a.lng, a.lat], [b.lng, b.lat]) > 650 ? 'plane' : 'car');

/* ------------------------------------------------------------------ services */

async function geocode(q, limit = 6, signal) {
  const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=${limit}&lang=en`, { signal });
  if (!r.ok) throw new Error('search failed');
  const j = await r.json();
  return j.features.map((f) => {
    const p = f.properties;
    const name = p.name || p.city || q;
    return {
      name,
      country: p.country || '',
      cc: (p.countrycode || '').toLowerCase(),
      lng: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
      detail: [p.city !== name ? p.city : null, p.state !== name ? p.state : null, p.country].filter(Boolean).join(', '),
    };
  });
}

const roadCache = new Map();
// The public OSRM server rate-limits bursts, so road requests go one at a time with one retry.
let roadQueue = Promise.resolve();
function roadRoute(a, b) {
  const key = `${a.lng.toFixed(4)},${a.lat.toFixed(4)};${b.lng.toFixed(4)},${b.lat.toFixed(4)}`;
  if (roadCache.has(key)) return roadCache.get(key);
  const once = async () => {
    try {
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 9000);
      const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`, { signal: ctl.signal });
      clearTimeout(to);
      const j = await r.json();
      const c = j.routes?.[0]?.geometry?.coordinates;
      if (!c || c.length < 2) return null;
      const step = Math.ceil(c.length / 700);
      const out = c.filter((_, i) => i % step === 0);
      out.unshift([a.lng, a.lat]);
      out.push([b.lng, b.lat]);
      return out;
    } catch { return null; }
  };
  const p = roadQueue.then(async () => {
    const r = (await once()) || (await new Promise((res) => setTimeout(res, 1200)), await once());
    if (!r) roadCache.delete(key);
    return r;
  });
  roadQueue = p.catch(() => null);
  roadCache.set(key, p);
  return p;
}

async function pathFor(a, b, mode) {
  const A = [a.lng, a.lat], B = [b.lng, b.lat], km = hav(A, B);
  if (mode === 'plane') return gcPoints(A, B, clamp(Math.round(km / 12), 24, 300));
  if (mode === 'train') return curvePoints(A, B, 0.05, 64);
  if (mode === 'boat') return curvePoints(A, B, 0.14, 72);
  if (km < 3000) {
    const road = await roadRoute(a, b);
    if (road) {
      const len = measure(road).at(-1);
      if (len < km * 3.5 + 5) return road;
    }
  }
  return Object.assign(curvePoints(A, B, 0.03, 48), { approx: true });
}

/* ------------------------------------------------------------------ flags & icons */

const FLAG_URL = (cc) => `https://cdn.jsdelivr.net/npm/flag-icons@7.6.0/flags/4x3/${cc}.svg`;
const flagCache = new Map();
function loadFlag(cc) {
  if (!cc) return Promise.resolve(null);
  let e = flagCache.get(cc);
  if (e) return e.promise;
  e = { img: null };
  e.promise = fetch(FLAG_URL(cc))
    .then((r) => { if (!r.ok) throw new Error('no flag'); return r.text(); })
    .then((txt) => {
      const head = txt.slice(0, txt.indexOf('>'));
      if (!/\swidth=/.test(head)) txt = txt.replace('<svg', '<svg width="640" height="480"');
      const img = new Image();
      img.src = URL.createObjectURL(new Blob([txt], { type: 'image/svg+xml' }));
      return img.decode().then(() => { e.img = img; requestOverlay(); return img; });
    })
    .catch(() => null);
  flagCache.set(cc, e);
  return e.promise;
}
const flagImg = (cc) => { if (!cc) return null; const e = flagCache.get(cc); if (!e) { loadFlag(cc); return null; } return e.img; };

// Vehicle glyphs on a 24×24 grid. I = ink, B = background (cut-outs).
const GLYPHS = {
  plane: (I) => `<path fill="${I}" d="M12 1.6c.95 0 1.7.8 1.7 1.8v5.4l7.7 4.7v2.3l-7.7-2.4v5l2.4 1.8v1.8L12 21l-4.1 1v-1.8l2.4-1.8v-5l-7.7 2.4v-2.3l7.7-4.7V3.4c0-1 .75-1.8 1.7-1.8z"/>`,
  car: (I, B) => `<path fill="${I}" d="M2.4 16.2v-3c0-.75.5-1.35 1.2-1.5l2.6-.6 2.4-3.2c.4-.5 1-.8 1.6-.8h4.6c.6 0 1.15.3 1.55.75l2.7 3.2 1.8.4c.7.18 1.2.8 1.2 1.5v3.25z"/><path fill="${B}" d="M9.7 8.4h2.4v3H7.4zM13.3 8.4h1.5c.3 0 .55.12.72.33l2.1 2.67h-4.3z"/><circle cx="7" cy="16.6" r="2.5" fill="${I}" stroke="${B}" stroke-width="1.3"/><circle cx="17" cy="16.6" r="2.5" fill="${I}" stroke="${B}" stroke-width="1.3"/>`,
  train: (I, B) => `<path fill="${I}" d="M2.5 5.5h12.6c3.5 0 6.4 2.9 6.4 6.4v5.1H2.5z"/><rect x="4.5" y="8" width="3.2" height="3" rx=".5" fill="${B}"/><rect x="9" y="8" width="3.2" height="3" rx=".5" fill="${B}"/><path fill="${B}" d="M13.6 8h1.6c1.9 0 3.5 1.3 3.9 3h-5.5z"/><rect x="2.5" y="13" width="19" height="1" fill="${B}"/><circle cx="6.5" cy="18.4" r="1.5" fill="${I}"/><circle cx="12" cy="18.4" r="1.5" fill="${I}"/><circle cx="17.5" cy="18.4" r="1.5" fill="${I}"/><rect x="1.5" y="20.3" width="21" height="1.3" rx=".6" fill="${I}"/>`,
  bus: (I, B) => `<rect x="2" y="5" width="20" height="12" rx="2.4" fill="${I}"/><rect x="4" y="7.2" width="3.6" height="4" rx=".6" fill="${B}"/><rect x="9" y="7.2" width="3.6" height="4" rx=".6" fill="${B}"/><rect x="14" y="7.2" width="3.6" height="4" rx=".6" fill="${B}"/><rect x="19" y="7.2" width="1.6" height="5.6" rx=".5" fill="${B}"/><circle cx="7" cy="17.2" r="2.4" fill="${I}" stroke="${B}" stroke-width="1.3"/><circle cx="17" cy="17.2" r="2.4" fill="${I}" stroke="${B}" stroke-width="1.3"/>`,
  boat: (I, B) => `<rect x="9" y="5.2" width="2.6" height="4" rx=".4" fill="${I}"/><path fill="${I}" d="M5.5 14v-3.3c0-.6.45-1 1-1h9.2c.4 0 .8.2 1 .55L18.8 14z"/><rect x="7.5" y="11.2" width="1.6" height="1.6" rx=".3" fill="${B}"/><rect x="10.5" y="11.2" width="1.6" height="1.6" rx=".3" fill="${B}"/><rect x="13.5" y="11.2" width="1.6" height="1.6" rx=".3" fill="${B}"/><path fill="${I}" d="M1.8 14.5h20.4l-2.4 4.4c-.3.5-.8.8-1.4.8H5.6c-.6 0-1.1-.3-1.4-.8z"/><path d="M1.5 22c1.5 0 1.5-.9 3-.9s1.5.9 3 .9 1.5-.9 3-.9 1.5.9 3 .9 1.5-.9 3-.9 1.5.9 3 .9" fill="none" stroke="${I}" stroke-width="1.3" stroke-linecap="round"/>`,
  bike: (I) => `<g fill="none" stroke="${I}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.6" cy="16" r="3.7"/><circle cx="18.4" cy="16" r="3.7"/><path d="M5.6 16l3.9-7h6.6l2.3 7M9.5 9l3.7 7H5.6M16.1 9l-1.1-2.8h-2.3M7.6 6.8h3.4"/></g>`,
  home: (I) => `<path fill="${I}" d="M12 2.8 1.8 11.4h2.9v9.8h5.6v-6h3.4v6h5.6v-9.8h2.9z"/>`,
  walk: (I) => `<circle cx="13.2" cy="3.8" r="2.1" fill="${I}"/><g fill="none" stroke="${I}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.6 7.6l-1.9 6.2 2.6 3 1 4.9M10.7 13.8l-2.3 3.4-1.2 4.5M12.4 8.3L8.9 10.5l-1 3.4M12.6 8l2.1 3.4 3.1 1.1"/></g>`,
};
const glyphInline = (m) => `<svg viewBox="0 0 24 24" aria-hidden="true">${GLYPHS[m]('currentColor', 'var(--icon-bg)')}</svg>`;
const iconCache = new Map();
function iconImg(mode, ink, bg = '#fff') {
  const key = `${mode}|${ink}|${bg}`;
  let img = iconCache.get(key);
  if (!img) {
    img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="128" height="128">${GLYPHS[mode](ink, bg)}</svg>`);
    img.onload = requestOverlay;
    iconCache.set(key, img);
  }
  return img;
}
async function preloadIcons() {
  const imgs = [];
  for (const m of MODE_KEYS) {
    imgs.push(iconImg(m, '#0a1120', '#ffffff'), iconImg(m, '#ffffff', '#0b1426'));
  }
  imgs.push(iconImg('plane', '#000000'), iconImg('home', '#0a1120'));
  await Promise.all(imgs.map((i) => i.decode().catch(() => {})));
}

/* ------------------------------------------------------------------ map */

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const carto = (name) => ['a', 'b', 'c', 'd'].map((s) => `https://${s}.basemaps.cartocdn.com/${name}/{z}/{x}/{y}@2x.png`);
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const MAP_STYLES = {
  satellite: { base: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`], hidpi: false, labels: [`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`], hill: [0.12, '#000000', '#ffffff'], credit: 'Imagery © Esri, Maxar' },
  night: { base: carto('dark_nolabels'), hidpi: true, labels: carto('dark_only_labels'), hill: [0.55, '#000000', '#55678c'], credit: '© CARTO © OpenStreetMap' },
  atlas: { base: carto('rastertiles/voyager_nolabels'), hidpi: true, labels: carto('rastertiles/voyager_only_labels'), hill: [0.4, '#4a3b28', '#ffffff'], credit: '© CARTO © OpenStreetMap' },
  topo: { base: [`${ESRI}/World_Topo_Map/MapServer/tile/{z}/{y}/{x}`], hidpi: false, labels: null, hill: [0.2, '#3a3a3a', '#ffffff'], credit: 'Map © Esri, HERE, OpenStreetMap' },
};
const EMPTY_FC = { type: 'FeatureCollection', features: [] };
let tileQuality = 1; // raised during export so imagery is fetched at the output's resolution

function buildStyle() {
  const S = state.settings, def = MAP_STYLES[S.style] || MAP_STYLES.satellite;
  const size = (hidpi) => (hidpi ? (tileQuality > 2.5 ? 128 : 256) : (tileQuality > 1.4 ? 128 : 256));
  const sources = {
    base: { type: 'raster', tiles: def.base, tileSize: size(def.hidpi), maxzoom: 19 },
    dem: { type: 'raster-dem', tiles: [TERRARIUM], encoding: 'terrarium', tileSize: 256, maxzoom: 14 },
    hs: { type: 'raster-dem', tiles: [TERRARIUM], encoding: 'terrarium', tileSize: 256, maxzoom: 14 },
    done: { type: 'geojson', data: EMPTY_FC },
    ahead: { type: 'geojson', data: EMPTY_FC },
  };
  const layers = [
    { id: 'bg', type: 'background', paint: { 'background-color': '#0b1730' } },
    { id: 'base', type: 'raster', source: 'base', paint: { 'raster-fade-duration': 0 } },
    { id: 'hill', type: 'hillshade', source: 'hs', paint: { 'hillshade-exaggeration': def.hill[0], 'hillshade-shadow-color': def.hill[1], 'hillshade-highlight-color': def.hill[2], 'hillshade-accent-color': def.hill[1] } },
  ];
  if (def.labels) {
    sources.labels = { type: 'raster', tiles: def.labels, tileSize: size(def.hidpi), maxzoom: 19 };
    layers.push({ id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-fade-duration': 0, 'raster-opacity': 0.92 } });
  }
  const A = S.accent, round = { 'line-cap': 'round', 'line-join': 'round' };
  layers.push(
    { id: 'ahead', type: 'line', source: 'ahead', layout: round, paint: { 'line-color': '#ffffff', 'line-opacity': 0.55, 'line-width': 2, 'line-dasharray': [0.2, 2.2] } },
    { id: 'done-glow', type: 'line', source: 'done', layout: round, paint: { 'line-color': A, 'line-width': 13, 'line-blur': 9, 'line-opacity': 0.45 } },
    { id: 'done-casing', type: 'line', source: 'done', layout: round, paint: { 'line-color': '#060c18', 'line-width': 8, 'line-opacity': 0.5 } },
    { id: 'done-line', type: 'line', source: 'done', layout: round, filter: ['!=', ['get', 'mode'], 'plane'], paint: { 'line-color': A, 'line-width': 4.6 } },
    { id: 'done-dash', type: 'line', source: 'done', layout: { 'line-join': 'round' }, filter: ['==', ['get', 'mode'], 'plane'], paint: { 'line-color': A, 'line-width': 4.6, 'line-dasharray': [2, 1.2] } },
  );
  const style = {
    version: 8, sources, layers,
    projection: { type: S.globe ? 'globe' : 'mercator' },
    sky: {
      'sky-color': '#0d2347', 'horizon-color': '#6fa8ec', 'fog-color': '#b7d1f2',
      'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.55, 'fog-ground-blend': 0.2,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 0.85, 8, 0],
    },
  };
  if (S.terrain) style.terrain = { source: 'dem', exaggeration: 1.5 };
  return style;
}

const map = new maplibregl.Map({
  container: 'map',
  style: buildStyle(),
  center: [4.35, 50.85], zoom: 4,
  interactive: false,
  attributionControl: false,
  maxPitch: 78,
  fadeDuration: 0,
  preserveDrawingBuffer: true,
  canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
});
map.on('render', () => drawPreviewOverlay());
map.on('style.load', () => { aheadOn = null; if (lastScene) applyScene(lastScene); });

function setMapStyle() {
  return new Promise((res) => {
    map.once('style.load', () => res());
    map.setStyle(buildStyle(), { diff: false });
  });
}
function setAccent() {
  for (const id of ['done-glow', 'done-line', 'done-dash']) if (map.getLayer(id)) map.setPaintProperty(id, 'line-color', state.settings.accent);
}

/* ------------------------------------------------------------------ legs & timeline */

let legs = [];
let legsVersion = 0;
let TL = null;
let lastScene = null;

async function rebuildLegs() {
  const v = ++legsVersion;
  const st = state.stops;
  if (st.length < 2) { legs = []; return true; }
  const res = await Promise.all(st.slice(1).map(async (b, i) => {
    const a = st[i], mode = b.mode || guessMode(a, b);
    const coords = await pathFor(a, b, mode);
    const cum = measure(coords);
    return { i, mode, coords, cum, km: cum.at(-1), approx: !!coords.approx };
  }));
  if (v !== legsVersion) return false;
  legs = res;
  return true;
}

function fitCamera(coords, padFrac, padObj) {
  const [w, h] = FORMATS[state.settings.format];
  const b = new maplibregl.LngLatBounds(coords[0], coords[0]);
  coords.forEach((c) => b.extend(c));
  let cam = null;
  try { cam = map.cameraForBounds(b, { padding: padObj || Math.round(Math.min(w, h) * padFrac), maxZoom: 11 }); } catch { /* ignore */ }
  if (!cam) {
    const c = b.getCenter();
    return { center: [c.lng, c.lat], zoom: 3 };
  }
  const c = maplibregl.LngLat.convert(cam.center);
  return { center: [c.lng, c.lat], zoom: clamp(cam.zoom, 0.6, 11) };
}

// Overlay layout per format. 9:16 is for Reels/Shorts/TikTok: the platform's own UI covers the
// top (header), the bottom (caption, username, audio) and a strip on the right (like, comment,
// share), so text stays inside a safe area and the whole overlay is drawn a bit smaller.
// Margins follow measured organic-Reels overlays (late 2026): ~13% top, ~17-22% bottom, ~8% left, ~11-12% right.
// k = overlay scale; t/b/l/r = margins in overlay units (screen px / k).
function uiFrame(W, H) {
  if (H > W * 1.4) {
    const k = 0.85;
    return { k, W: W / k, H: H / k, t: (H * 0.13) / k, b: (H * 0.22) / k, l: (W * 0.07) / k, r: (W * 0.12) / k };
  }
  return { k: 1, W, H, t: 28, b: 28, l: 28, r: 28 };
}
let projScale = 1;

// Screen area the route must stay inside, clear of the title, flags and distance card (CSS px)
function safePadding() {
  const [w, h] = FORMATS[state.settings.format];
  const f = uiFrame(w, h);
  if (f.k === 1) return { top: Math.round(h * 0.2) + 20, bottom: Math.round(h * 0.2) + 40, left: Math.round(w * 0.1), right: Math.round(w * 0.1) };
  return { top: Math.round((f.t + 70) * f.k), bottom: Math.round((f.b + 120) * f.k), left: Math.round(f.l * f.k + 10), right: Math.round(f.r * f.k + 10) };
}
const pitchFor = (z) => clamp(lerp(8, 42, (z - 3) / 5), 8, 42);

function buildTimeline() {
  const st = state.stops;
  if (st.length < 2 || legs.length !== st.length - 1) { TL = null; return; }
  const L = state.settings.length;
  const segs = [];
  let t = 0;
  const add = (type, dur, extra = {}) => { const seg = { type, t0: t, t1: t + dur, dur, ...extra }; segs.push(seg); t += dur; return seg; };

  // Split the chosen video length across legs: longer legs get more time, but not linearly
  const introDur = clamp(L * 0.06, 0.8, 2.4), moveDur = clamp(L * 0.07, 1, 2.6), endDur = clamp(L * 0.22, 4, 7);
  const weights = legs.map((l) => 1 + Math.sqrt(l.km) / 12), HOLD = 0.35;
  const unit = Math.max(0.5, L - introDur - moveDur - endDur) / weights.reduce((a, w) => a + w + HOLD, 0);

  const pad = safePadding();
  const legCams = legs.map((l) => fitCamera(l.coords, 0, pad));
  const intro = add('intro', introDur, { stop: 0 });
  const legSegs = [];
  legs.forEach((leg, i) => {
    legSegs.push(add('leg', Math.min(9.5, weights[i] * unit), { leg: i }));
    add('hold', Math.min(1.8, HOLD * unit), { stop: i + 1 });
  });
  const all = legs.flatMap((l) => l.coords);
  const [fw, fh] = FORMATS[state.settings.format];
  const fr = uiFrame(fw, fh);
  const box = summaryBox(fr, legs, st);
  const ov = fitCamera(all, 0, box.side
    ? { top: fh * 0.12, bottom: fh * 0.12, left: fw * 0.07, right: box.cw + 64 }
    : fr.k === 1
      ? { top: fh * 0.08, bottom: box.ch + 70, left: fw * 0.08, right: fw * 0.08 }
      : { top: fr.t * fr.k + 10, bottom: (fr.H - box.y + 18) * fr.k, left: fr.l * fr.k, right: fr.r * fr.k });
  const move = add('outroMove', moveDur);
  add('outro', endDur);

  // Camera keyframes: each leg is framed whole through the middle of its travel time;
  // the camera re-frames around each arrival, while the vehicle sits near the shared stop.
  const keys = [{ t0: 0, t1: intro.dur * 0.35, cam: { center: [st[0].lng, st[0].lat], zoom: Math.min(legCams[0].zoom + 1.3, 11) } }];
  legSegs.forEach((s, i) => keys.push({ t0: s.t0 + s.dur * 0.3, t1: s.t0 + s.dur * 0.7, cam: legCams[i] }));
  keys.push({ t0: move.t1, t1: t, cam: ov });
  for (let k = 0; k < keys.length - 1; k++) {
    keys[k].zBoth = fitCamera([keys[k].cam.center, keys[k + 1].cam.center], 0, pad).zoom;
  }

  const arrivals = st.map((_, j) => (j === 0 ? Math.min(0.4, introDur * 0.3) : segs.find((s) => s.type === 'hold' && s.stop === j).t0));
  const seen = new Map();
  st.forEach((s, j) => { if (s.cc && !seen.has(s.cc)) seen.set(s.cc, { cc: s.cc, country: s.country, t: arrivals[j] }); });
  const modeKm = {};
  legs.forEach((l) => { modeKm[l.mode] = (modeKm[l.mode] || 0) + l.km; });
  TL = {
    segs, dur: t, ov, keys, arrivals, countries: [...seen.values()], modeKm,
    totalKm: legs.reduce((a, l) => a + l.km, 0),
    cumKm: legs.reduce((acc, l) => { acc.push(acc.at(-1) + l.km); return acc; }, [0]),
  };
}

function cameraAt(t) {
  const keys = TL.keys;
  let k = keys.findIndex((key) => t <= key.t1);
  if (k === -1) k = keys.length - 1;
  const key = keys[k];
  let center, zoom;
  if (t >= key.t0 || k === 0) {
    ({ center, zoom } = key.cam);
  } else {
    // Fly from the previous framing to this one, pulling back far enough to keep both in view
    const prev = keys[k - 1];
    const e = easeSine((t - prev.t1) / Math.max(1e-6, key.t0 - prev.t1));
    const a = prev.cam.center, b = unwrap([a.slice(), key.cam.center.slice()])[1];
    center = [lerp(a[0], b[0], e), lerp(a[1], b[1], e)];
    const dip = Math.max(0, Math.min(prev.cam.zoom, key.cam.zoom) - prev.zBoth);
    zoom = lerp(prev.cam.zoom, key.cam.zoom, e) - dip * Math.sin(Math.PI * e);
  }
  const outroE = smooth((t - TL.segs.at(-2).t0) / TL.segs.at(-2).dur);
  return { center, zoom, pitch: lerp(pitchFor(zoom), 10, outroE), bearing: 0 };
}

function sceneAt(time) {
  const t = clamp(time, 0, TL.dur);
  const s = TL.segs.find((x) => t < x.t1) || TL.segs.at(-1);
  const u = clamp((t - s.t0) / s.dur, 0, 1);
  const st = state.stops, last = st.length - 1;
  const fade = Math.min(0.35, s.dur / 3);
  const env = (x, dur) => smooth(Math.min(1, x / fade, (dur - x) / fade));
  const showCard = s.dur >= 0.9;
  const sc = { t, s, u, arrived: 0, leg: null, f: 0, pos: null, lift: 0, card: null, summary: 0, km: 0, cam: cameraAt(t) };

  if (s.type === 'intro') {
    if (showCard) sc.card = { j: 0, a: env(t - s.t0, s.dur) };
  } else if (s.type === 'leg') {
    const leg = legs[s.leg], f = easeSine(u), { pt } = along(leg, f);
    const lift = smooth(clamp(Math.sin(Math.PI * u) * 1.55, 0, 1));
    Object.assign(sc, { arrived: s.leg, leg: s.leg, f, pos: pt, lift, km: TL.cumKm[s.leg] + leg.km * f });
  } else if (s.type === 'hold') {
    sc.arrived = s.stop;
    if (showCard) sc.card = { j: s.stop, a: env(t - s.t0, s.dur) };
  } else if (s.type === 'outroMove') {
    sc.arrived = last;
    sc.summary = smooth((u - 0.4) / 0.6);
  } else {
    sc.arrived = last;
    sc.summary = 1;
  }
  if (sc.leg == null) sc.km = TL.cumKm[sc.arrived];
  return sc;
}

let aheadOn = null;
function applyScene(sc) {
  lastScene = sc;
  map.jumpTo(sc.cam);
  const done = map.getSource('done');
  if (!done) return;
  const feats = [];
  legs.forEach((leg, i) => {
    let c = null;
    if (sc.leg != null) { if (i < sc.leg) c = leg.coords; else if (i === sc.leg) c = partial(leg, sc.f); }
    else if (i < sc.arrived) c = leg.coords;
    if (c && c.length > 1) feats.push({ type: 'Feature', properties: { mode: leg.mode }, geometry: { type: 'LineString', coordinates: c } });
  });
  done.setData({ type: 'FeatureCollection', features: feats });
  const want = state.settings.showUpcoming ? legsVersion : -1;
  if (aheadOn !== want) {
    aheadOn = want;
    map.getSource('ahead').setData(want === -1 ? EMPTY_FC : {
      type: 'FeatureCollection',
      features: legs.map((l) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: l.coords } })),
    });
  }
}

/* ------------------------------------------------------------------ overlay drawing (CSS px units) */

const fmtNum = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const distVal = (km) => (state.settings.units === 'mi' ? km * 0.621371 : km);
const unitLabel = () => (state.settings.units === 'mi' ? 'mi' : 'km');
const fmtDist = (km) => `${fmtNum.format(distVal(km))} ${unitLabel()}`;

function font(ctx, weight, size, family, spacing = 0) {
  ctx.font = `${weight} ${size}px ${family}`;
  ctx.letterSpacing = `${spacing}px`;
}
function proj(ll) { const p = map.project(ll); return [p.x / projScale, p.y / projScale]; }
function frontSide(ll) {
  if (!state.settings.globe) return true;
  const c = map.getCenter();
  return hav([c.lng, c.lat], ll) / R < 1.3;
}
function panel(ctx, x, y, w, h, r = 12, alpha = 0.8) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
  ctx.fillStyle = `rgba(8,14,28,${alpha})`;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.09)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, r); ctx.stroke();
  ctx.restore();
}
function drawFlag(ctx, cc, x, y, w, h, r = 3) {
  const img = flagImg(cc);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
  ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
  ctx.fillStyle = '#2a3550'; ctx.fill();
  ctx.shadowColor = 'transparent';
  if (img) { ctx.clip(); ctx.drawImage(img, x, y, w, h); }
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, r); ctx.stroke();
  ctx.restore();
}
function fitText(ctx, text, maxW, weight, size, family, spacing = 0, min = 12) {
  let s = size;
  font(ctx, weight, s, family, spacing);
  while (s > min && ctx.measureText(text).width > maxW) { s -= 1; font(ctx, weight, s, family, spacing); }
  return s;
}

function drawOverlay(ctx, sc, screenW, screenH) {
  const fr = uiFrame(screenW, screenH);
  ctx.save();
  ctx.scale(fr.k, fr.k);
  projScale = fr.k;
  try { drawOverlayInner(ctx, sc, fr); } finally { projScale = 1; ctx.restore(); }
}
function drawOverlayInner(ctx, sc, fr) {
  const S = state.settings, st = state.stops, A = S.accent;
  const { W, H } = fr;
  ctx.textBaseline = 'alphabetic';

  // Stop markers and labels
  const placed = [];
  const cardJ = sc.card && sc.card.a > 0.05 ? sc.card.j : -1;
  const pulse = 0.5 + 0.5 * Math.sin(sc.t * 5);
  const order = st.map((_, j) => j).reverse();
  for (const j of order) {
    const ll = [st[j].lng, st[j].lat];
    const visited = j <= sc.arrived;
    const target = sc.leg != null && j === sc.leg + 1;
    if (!visited && !target) continue;
    if (!frontSide(ll)) continue;
    const [x, y] = proj(ll);
    if (x < -50 || y < -50 || x > W + 50 || y > H + 50) continue;
    ctx.save();
    if (target) {
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 6 + pulse * 4, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
    } else if (isHome(j)) {
      ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 8;
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = A; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, 10.5, 0, Math.PI * 2); ctx.stroke();
      const ic = iconImg('home', '#0a1120');
      if (ic.complete) ctx.drawImage(ic, x - 7.5, y - 8, 15, 15);
    } else {
      ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 6;
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = A; ctx.beginPath(); ctx.arc(x, y, 4.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    if (S.showLabels && visited && j !== cardJ && sc.summary < 0.5) {
      font(ctx, 700, 13, FONT_BODY);
      const label = st[j].name;
      const tw = ctx.measureText(label).width, bw = tw + 18, bh = 24;
      const bx = x - bw / 2, by = y - 14 - bh;
      const box = [bx, by, bx + bw, by + bh];
      if (placed.some((p) => !(box[2] < p[0] || box[0] > p[2] || box[3] < p[1] || box[1] > p[3]))) continue;
      placed.push(box);
      ctx.save();
      ctx.globalAlpha = 1 - sc.summary * 2;
      ctx.fillStyle = 'rgba(8,14,28,0.82)';
      ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 12); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
      ctx.fillText(label, x, by + 16.5);
      ctx.restore();
    }
  }

  // Vehicle
  if (sc.leg != null) drawVehicle(ctx, sc);

  // Arrival card, pinned above the stop
  if (sc.card && sc.card.a > 0.01) {
    const j = sc.card.j, s = st[j];
    const [x, y] = proj([s.lng, s.lat]);
    const a = sc.card.a;
    const eyebrow = (j === 0 ? (isHome(0) ? 'Home' : 'Start') : isHome(j) ? 'Back home' : j === st.length - 1 ? 'Final stop' : `Stop ${j + 1} of ${st.length}`).toUpperCase();
    const sub = [s.country, eyebrow].filter(Boolean).join('  ·  ').toUpperCase();
    const nameSize = fitText(ctx, s.name.toUpperCase(), Math.min(W - fr.l - fr.r - 90, 520), 800, 40, FONT_DISPLAY, 0.5, 20);
    const nameW = ctx.measureText(s.name.toUpperCase()).width;
    font(ctx, 600, 10.5, FONT_MONO, 1.6);
    const subW = ctx.measureText(sub).width;
    const hasFlag = !!s.cc;
    const fw = 34, fh = 25.5;
    const cw = Math.max(nameW + (hasFlag ? fw + 14 : 0), subW) + 32, ch = nameSize + 44;
    const cx = clamp(x - cw / 2, fr.k === 1 ? 12 : fr.l, W - cw - (fr.k === 1 ? 12 : fr.r));
    const cy = clamp(y - 30 - ch + (1 - a) * 12, fr.k === 1 ? 12 : fr.t, H - ch - (fr.k === 1 ? 12 : fr.b));
    ctx.save();
    ctx.globalAlpha = a;
    panel(ctx, cx, cy, cw, ch, 12, 0.84);
    // pointer
    ctx.fillStyle = 'rgba(8,14,28,0.84)';
    const px = clamp(x, cx + 18, cx + cw - 18);
    ctx.beginPath(); ctx.moveTo(px - 8, cy + ch); ctx.lineTo(px, cy + ch + 9); ctx.lineTo(px + 8, cy + ch); ctx.fill();
    let tx = cx + 16;
    const nameBase = cy + 14 + nameSize * 0.82;
    if (hasFlag) { drawFlag(ctx, s.cc, tx, nameBase - nameSize * 0.72 + (nameSize * 0.72 - fh) / 2, fw, fh); tx += fw + 14; }
    font(ctx, 800, nameSize, FONT_DISPLAY, 0.5);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'left';
    ctx.fillText(s.name.toUpperCase(), tx, nameBase);
    font(ctx, 600, 10.5, FONT_MONO, 1.6);
    ctx.fillStyle = A;
    ctx.fillText(sub, cx + 16, cy + ch - 13);
    ctx.restore();
  }

  const hudA = 1 - sc.summary;

  // Title
  if (S.showTitle && state.title.trim() && hudA > 0) {
    ctx.save();
    ctx.globalAlpha = hudA;
    const text = state.title.trim().toUpperCase();
    const size = fitText(ctx, text, W > H ? W * 0.5 : (W - fr.l - fr.r) * 0.6, 800, W > H ? 42 : 38, FONT_DISPLAY, 0.6, 18);
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#fff'; ctx.textAlign = 'left';
    ctx.fillText(text, fr.l, fr.t + size * 0.8);
    ctx.restore();
  }

  // Flags (top right)
  if (S.showFlags && hudA > 0) {
    const got = TL.countries.filter((c) => c.t <= sc.t);
    if (got.length) {
      const fw = 40, fh = 30, gap = 8;
      const perRow = Math.max(1, Math.floor(((W > H ? W * 0.42 : (W - fr.l - fr.r) * 0.38) + gap) / (fw + gap)));
      ctx.save();
      ctx.globalAlpha = hudA;
      font(ctx, 700, 10.5, FONT_MONO, 1.8);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#fff';
      ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 8;
      const label = `${got.length} ${got.length === 1 ? 'COUNTRY' : 'COUNTRIES'}`;
      ctx.fillText(label, W - fr.r, fr.t + 9);
      ctx.restore();
      got.forEach((c, i) => {
        const row = Math.floor(i / perRow), col = i % perRow;
        const x = W - fr.r - fw - col * (fw + gap), y = fr.t + 20 + row * (fh + gap);
        const k = easeOutBack((sc.t - c.t) / 0.5);
        ctx.save();
        ctx.globalAlpha = hudA * clamp((sc.t - c.t) / 0.15, 0, 1);
        ctx.translate(x + fw / 2, y + fh / 2); ctx.scale(k, k); ctx.translate(-(x + fw / 2), -(y + fh / 2));
        drawFlag(ctx, c.cc, x, y, fw, fh, 4);
        ctx.restore();
      });
    }
  }

  // Distance card (bottom left)
  if (S.showDistance && hudA > 0) {
    const value = fmtNum.format(distVal(sc.km));
    let route;
    if (sc.leg != null) route = `${st[sc.leg].name} → ${st[sc.leg + 1].name}`;
    else if (sc.arrived === 0) route = isHome(0) ? `Leaving home in ${st[0].name}` : `Starting in ${st[0].name}`;
    else route = isHome(sc.arrived) ? `Back home in ${st[sc.arrived].name}` : `Arrived in ${st[sc.arrived].name}`;
    const mode = sc.leg != null ? legs[sc.leg].mode : null;
    font(ctx, 800, 46, FONT_DISPLAY, 0.5);
    const vw = ctx.measureText(value).width;
    font(ctx, 800, 22, FONT_DISPLAY, 1);
    const uw = ctx.measureText(unitLabel().toUpperCase()).width;
    font(ctx, 600, 13, FONT_BODY);
    const maxRoute = Math.min(W * 0.55, W - fr.l - fr.r - 36 - (mode ? 24 : 0));
    let rtext = route;
    while (ctx.measureText(rtext).width > maxRoute && rtext.length > 4) rtext = rtext.slice(0, -2);
    if (rtext !== route) rtext = rtext.trimEnd() + '…';
    const rw = ctx.measureText(rtext).width + (mode ? 24 : 0);
    const cw = Math.max(vw + uw + 8, rw, 150) + 36, ch = 104;
    const x = fr.l, y = H - fr.b - ch;
    ctx.save();
    ctx.globalAlpha = hudA;
    panel(ctx, x, y, cw, ch, 14, 0.8);
    font(ctx, 700, 10.5, FONT_MONO, 1.8);
    ctx.fillStyle = A; ctx.textAlign = 'left';
    ctx.fillText('DISTANCE TRAVELLED', x + 18, y + 25);
    font(ctx, 800, 46, FONT_DISPLAY, 0.5);
    ctx.fillStyle = '#fff';
    ctx.fillText(value, x + 18, y + 67);
    font(ctx, 800, 22, FONT_DISPLAY, 1);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(unitLabel().toUpperCase(), x + 18 + vw + 8, y + 67);
    let rx = x + 18;
    if (mode) { const ic = iconImg(mode, '#ffffff', '#0b1426'); if (ic.complete) ctx.drawImage(ic, rx, y + 77, 17, 17); rx += 24; }
    font(ctx, 600, 13, FONT_BODY);
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.fillText(rtext, rx, y + 90);
    ctx.restore();
  }

  if (sc.summary > 0) drawSummary(ctx, sc, fr);

  // Credit line
  font(ctx, 500, 9, FONT_BODY);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillText(MAP_STYLES[S.style].credit, W - 10, H - 9);
  ctx.textAlign = 'left';
}

function drawVehicle(ctx, sc) {
  const leg = legs[sc.leg];
  const [x, y] = proj(sc.pos);
  const a = proj(along(leg, clamp(sc.f - 0.003, 0, 1)).pt), b = proj(along(leg, clamp(sc.f + 0.003, 0, 1)).pt);
  let ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  if (!Number.isFinite(ang) || (Math.abs(b[0] - a[0]) < 1e-6 && Math.abs(b[1] - a[1]) < 1e-6)) ang = 0;
  const appear = sc.u < 0.1 ? easeOutBack(sc.u / 0.1) : 1;
  const vanish = sc.u > 0.93 ? 1 - smooth((sc.u - 0.93) / 0.07) : 1;
  const k = appear * (0.55 + 0.45 * vanish);
  if (k <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, vanish * 1.4);
  if (leg.mode === 'plane') {
    const size = 50 * (1 + 0.22 * sc.lift) * k;
    const shadow = iconImg('plane', '#000000');
    const off = 6 + sc.lift * 22;
    ctx.save();
    ctx.translate(x + off * 0.6, y + off);
    ctx.rotate(ang + Math.PI / 2);
    ctx.globalAlpha *= 0.32;
    ctx.filter = 'blur(2px)';
    ctx.drawImage(shadow, -size * 0.45, -size * 0.45, size * 0.9, size * 0.9);
    ctx.restore();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang + Math.PI / 2);
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 5;
    ctx.drawImage(iconImg('plane', '#ffffff'), -size / 2, -size / 2, size, size);
    ctx.restore();
  } else {
    const r = 23 * k;
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = state.settings.accent; ctx.lineWidth = 3 * k;
    ctx.beginPath(); ctx.arc(x, y, r - 1.5 * k, 0, Math.PI * 2); ctx.stroke();
    const flip = Math.cos(ang) < -0.15;
    const s = r * 1.3;
    ctx.translate(x, y);
    if (flip) ctx.scale(-1, 1);
    ctx.drawImage(iconImg(leg.mode, '#0a1120', '#ffffff'), -s / 2, -s / 2, s, s);
  }
  ctx.restore();
}

const SUM_FLAG = [44, 33, 8];
function summaryBox(fr, legList, stops) {
  const { W, H } = fr;
  const side = W / H > 1.3;
  const cw = side ? Math.min(420, W * 0.44) : fr.k === 1 ? Math.min(W - 56, 560) : Math.min(W - fr.l - fr.r, 560);
  const countries = new Set(stops.map((s) => s.cc).filter(Boolean)).size;
  const modes = new Set(legList.map((l) => l.mode)).size;
  const [fw, , gap] = SUM_FLAG;
  const perRow = Math.max(1, Math.floor((cw - 48 + gap) / (fw + gap)));
  const perLine = cw > 480 ? 4 : 3;
  const flagRows = Math.ceil(countries / perRow), modeRows = Math.ceil(modes / perLine);
  const ch = 30 + 14 + 56 + 22 + 64 + 18 + modeRows * 26 + 14 + flagRows * (SUM_FLAG[1] + gap) + 18;
  const x = side ? W - cw - 32 : fr.k === 1 ? (W - cw) / 2 : fr.l + (W - fr.l - fr.r - cw) / 2;
  const y = side ? (H - ch) / 2 : fr.k === 1 ? H - ch - 36 : H - fr.b - ch;
  return { side, cw, ch, perRow, perLine, modeRows, x, y };
}

function drawSummary(ctx, sc, fr) {
  const { W, H } = fr;
  const a = sc.summary, st = state.stops, A = state.settings.accent;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = 'rgba(4,8,18,0.28)';
  ctx.fillRect(0, 0, W, H);

  const box = summaryBox(fr, legs, st);
  const { cw, ch, perRow, perLine, modeRows } = box;
  const [flagW, flagH, gap] = SUM_FLAG;
  const modes = Object.entries(TL.modeKm).sort((p, q) => q[1] - p[1]);
  const x = box.x, y = box.y + (1 - a) * 16;
  const mid = x + cw / 2;
  panel(ctx, x, y, cw, ch, 18, 0.88);

  let cy = y + 34;
  ctx.textAlign = 'center';
  font(ctx, 700, 11, FONT_MONO, 2.4);
  ctx.fillStyle = A;
  ctx.fillText('TRIP RECAP', mid, cy);
  cy += 52;
  const title = (state.title.trim() || `${st[0].name} to ${st.at(-1).name}`).toUpperCase();
  const ts = fitText(ctx, title, cw - 48, 800, 50, FONT_DISPLAY, 0.6, 20);
  ctx.fillStyle = '#fff';
  ctx.fillText(title, mid, cy - (50 - ts) * 0.4);
  cy += 26;

  // stat columns
  const stats = [
    ['DISTANCE', fmtNum.format(distVal(TL.totalKm)), unitLabel().toUpperCase()],
    [TL.countries.length === 1 ? 'COUNTRY' : 'COUNTRIES', String(TL.countries.length), ''],
    ['PLACES', String(placeCount()), ''],
  ];
  const colW = (cw - 48) / 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.1)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x + 24, cy); ctx.lineTo(x + cw - 24, cy); ctx.stroke();
  stats.forEach(([label, val, unit], i) => {
    const cx = x + 24 + colW * i + colW / 2;
    font(ctx, 600, 10, FONT_MONO, 1.8);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(label, cx, cy + 22);
    font(ctx, 800, 40, FONT_DISPLAY, 0.4);
    const vw = ctx.measureText(val).width;
    font(ctx, 800, 18, FONT_DISPLAY, 1);
    const uw = unit ? ctx.measureText(unit).width + 5 : 0;
    font(ctx, 800, 40, FONT_DISPLAY, 0.4);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'left';
    const sx = cx - (vw + uw) / 2;
    ctx.fillText(val, sx, cy + 60);
    if (unit) { font(ctx, 800, 18, FONT_DISPLAY, 1); ctx.fillStyle = 'rgba(255,255,255,0.65)'; ctx.fillText(unit, sx + vw + 5, cy + 60); }
    ctx.textAlign = 'center';
  });
  cy += 64 + 18;

  // per-vehicle breakdown
    for (let r = 0; r < modeRows; r++) {
    const items = modes.slice(r * perLine, r * perLine + perLine);
    font(ctx, 600, 12.5, FONT_MONO);
    const widths = items.map(([, km]) => 22 + ctx.measureText(fmtDist(km)).width);
    const total = widths.reduce((p, q) => p + q, 0) + (items.length - 1) * 22;
    let mx = mid - total / 2;
    items.forEach(([m, km], i) => {
      const ic = iconImg(m, '#ffffff', '#0b1426');
      if (ic.complete) ctx.drawImage(ic, mx, cy - 12, 16, 16);
      ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(fmtDist(km), mx + 22, cy + 1);
      mx += widths[i] + 22;
    });
    cy += 26;
  }
  cy += 6;

  // flags
  TL.countries.forEach((c, i) => {
    const row = Math.floor(i / perRow), col = i % perRow;
    const inRow = Math.min(perRow, TL.countries.length - row * perRow);
    const rowW = inRow * flagW + (inRow - 1) * gap;
    const fx = mid - rowW / 2 + col * (flagW + gap), fy = cy + row * (flagH + gap);
    drawFlag(ctx, c.cc, fx, fy, flagW, flagH, 4);
  });
  ctx.restore();
}

/* ------------------------------------------------------------------ background (space behind the globe) */

function drawSpace(ctx, W, H) {
  const g = ctx.createRadialGradient(W * 0.5, H * 0.35, 0, W * 0.5, H * 0.45, Math.max(W, H) * 0.8);
  g.addColorStop(0, '#13264a'); g.addColorStop(0.55, '#081227'); g.addColorStop(1, '#03070f');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 220; i++) {
    const x = rnd() * W, y = rnd() * H, r = rnd() * 1.1 + 0.2;
    ctx.fillStyle = `rgba(255,255,255,${0.15 + rnd() * 0.55})`;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
}

/* ------------------------------------------------------------------ preview stage */

const stage = $('#stage'), stageFit = $('#stageFit'), viewport = $('#viewport');
const overlay = $('#overlay'), octx = overlay.getContext('2d');
const bgCanvas = $('#bg'), bgctx = bgCanvas.getContext('2d');
let previewPR = 1;
let exporting = false;

function layoutStage() {
  const [w, h] = FORMATS[state.settings.format];
  const cs = getComputedStyle(viewport);
  const aw = viewport.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const ah = viewport.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const s = Math.max(0.1, Math.min(aw / w, ah / h));
  stageFit.style.width = `${w * s}px`;
  stageFit.style.height = `${h * s}px`;
  stage.style.width = `${w}px`;
  stage.style.height = `${h}px`;
  stage.style.transform = `scale(${s})`;
  if (exporting) return;
  previewPR = clamp((window.devicePixelRatio || 1) * s, 0.75, 2);
  map.resize();
  // Changing the pixel ratio before the first frame trips MapLibre's shader setup
  if (map.loaded()) map.setPixelRatio(previewPR);
  else map.once('load', () => map.setPixelRatio(previewPR));
  for (const [c, ctx] of [[overlay, octx], [bgCanvas, bgctx]]) {
    c.width = Math.round(w * previewPR); c.height = Math.round(h * previewPR);
    ctx.setTransform(previewPR, 0, 0, previewPR, 0, 0);
  }
  drawSpace(bgctx, w, h);
  requestOverlay();
}

let overlayQueued = false;
function requestOverlay() {
  if (overlayQueued) return;
  overlayQueued = true;
  requestAnimationFrame(() => { overlayQueued = false; drawPreviewOverlay(); });
}
function drawPreviewOverlay() {
  const [w, h] = FORMATS[state.settings.format];
  if (!TL || !lastScene) { octx.clearRect(0, 0, w, h); return; }
  octx.clearRect(0, 0, w, h);
  drawOverlay(octx, lastScene, w, h);
}

/* ------------------------------------------------------------------ playback */

let playhead = 0, playing = false, lastNow = 0;
const scrub = $('#scrub'), playBtn = $('#playBtn');
const fmtTime = (s, tenths) => { const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${(tenths ? r.toFixed(1) : Math.floor(r).toString()).padStart(tenths ? 4 : 2, '0')}`; };

function renderAt(t) {
  if (!TL) { lastScene = null; drawPreviewOverlay(); return; }
  playhead = clamp(t, 0, TL.dur);
  applyScene(sceneAt(playhead));
  scrub.value = playhead;
  $('#timeNow').textContent = fmtTime(playhead, true);
  requestOverlay();
}
function tick(now) {
  if (!playing) return;
  playhead += (now - lastNow) / 1000;
  lastNow = now;
  if (playhead >= TL.dur) { playhead = TL.dur; setPlaying(false); }
  renderAt(playhead);
  if (playing) requestAnimationFrame(tick);
}
function setPlaying(on) {
  playing = on && !!TL;
  playBtn.classList.toggle('on', playing);
  playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  if (playing) {
    if (playhead >= TL.dur - 0.05) playhead = 0;
    lastNow = performance.now();
    requestAnimationFrame(tick);
  }
}
playBtn.addEventListener('click', () => setPlaying(!playing));
scrub.addEventListener('input', () => { setPlaying(false); renderAt(parseFloat(scrub.value)); });
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.target.closest('input, textarea, button, select, dialog')) { e.preventDefault(); setPlaying(!playing); }
});

function updateTimelineUI() {
  const ticks = $('#ticks');
  ticks.innerHTML = '';
  $('#empty').hidden = !!TL;
  scrub.disabled = !TL;
  $('#exportBtn').disabled = !TL;
  const stats = $('#stats');
  if (!TL) { $('#timeDur').textContent = '0:00'; stats.innerHTML = ''; return; }
  scrub.max = TL.dur;
  $('#timeDur').textContent = fmtTime(TL.dur);
  for (const s of TL.segs) {
    if (s.type !== 'hold' && s.type !== 'outroMove') continue;
    const i = document.createElement('i');
    i.className = s.type === 'hold' ? 'stop' : '';
    i.style.left = `${(s.t0 / TL.dur) * 100}%`;
    ticks.append(i);
  }
  stats.innerHTML = `<span class="stat"><b>${fmtDist(TL.totalKm)}</b></span><span class="stat"><b>${TL.countries.length}</b> ${TL.countries.length === 1 ? 'country' : 'countries'}</span><span class="stat"><b>${placeCount()}</b> places</span>`;
}

/* ------------------------------------------------------------------ rebuild pipeline */

async function rebuildAll({ keepTime = true } = {}) {
  save();
  renderList();
  state.stops.forEach((s) => loadFlag(s.cc));
  $('#routing').hidden = false;
  const ok = await rebuildLegs();
  if (!ok) return;
  $('#routing').hidden = true;
  buildTimeline();
  updateLegKm();
  updateTimelineUI(); updateExportHint();
  renderAt(keepTime && TL ? Math.min(playhead, TL.dur) : 1.2);
}
function retime() {
  buildTimeline();
  updateTimelineUI(); updateExportHint();
  renderAt(TL ? Math.min(playhead, TL.dur) : 0);
}

/* ------------------------------------------------------------------ sidebar: stops list */

const stopsEl = $('#stops');
const HANDLE = '<svg viewBox="0 0 12 18" aria-hidden="true"><g fill="currentColor"><circle cx="3" cy="3" r="1.4"/><circle cx="9" cy="3" r="1.4"/><circle cx="3" cy="9" r="1.4"/><circle cx="9" cy="9" r="1.4"/><circle cx="3" cy="15" r="1.4"/><circle cx="9" cy="15" r="1.4"/></g></svg>';
const HOUSE = `<svg viewBox="0 0 24 24" aria-hidden="true">${GLYPHS.home('currentColor')}</svg>`;
const CROSS = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function renderList() {
  const st = state.stops;
  if (!st.length) {
    stopsEl.innerHTML = '<li class="empty-list">No destinations yet. Search for your first stop below, or paste a whole list.</li>';
    return;
  }
  stopsEl.innerHTML = st.map((s, j) => {
    let leg = '';
    if (j > 0) {
      const mode = s.mode || guessMode(st[j - 1], s);
      leg = `<li class="leg" data-id="${s.id}"><span class="rail"></span><div class="modes" role="group" aria-label="How you travelled to ${esc(s.name)}">${MODE_KEYS.map((m) => `<button type="button" class="mode" data-mode="${m}" aria-pressed="${m === mode}" title="${MODES[m]}" aria-label="${MODES[m]}">${glyphInline(m)}</button>`).join('')}</div><span class="km" data-km="${j - 1}"></span></li>`;
    }
    return `${leg}<li class="stop" data-id="${s.id}">
      <span class="handle" title="Drag to reorder">${HANDLE}</span>
      ${s.cc ? `<img class="flag" src="${FLAG_URL(s.cc)}" alt="">` : '<span class="flag"></span>'}
      <div class="names"><input class="name" type="text" value="${esc(s.name)}" aria-label="Name shown in the video"><span class="country"><span class="num">${String(j + 1).padStart(2, '0')}</span>${esc(s.country || '—')}</span></div>
      <button type="button" class="icon-btn home-btn" aria-pressed="${atHome(s)}" aria-label="${atHome(s) ? 'Unmark' : 'Mark'} ${esc(s.name)} as home" title="${atHome(s) ? 'Home' : 'Mark as home'}">${HOUSE}</button>
      <button type="button" class="icon-btn del" aria-label="Remove ${esc(s.name)}">${CROSS}</button>
    </li>`;
  }).join('');
  updateLegKm();
}
function updateLegKm() {
  stopsEl.querySelectorAll('.km').forEach((el) => {
    const leg = legs[+el.dataset.km];
    el.textContent = leg ? `${leg.approx ? '≈ ' : ''}${fmtDist(leg.km)}` : '';
    el.title = leg?.approx ? 'Road route unavailable, showing a straight line. Change the vehicle and back to retry.' : '';
  });
}
const stopById = (id) => state.stops.find((s) => s.id === id);

stopsEl.addEventListener('click', (e) => {
  const modeBtn = e.target.closest('.mode');
  if (modeBtn) {
    const s = stopById(modeBtn.closest('.leg').dataset.id);
    s.mode = modeBtn.dataset.mode;
    rebuildAll();
    return;
  }
  const homeBtn = e.target.closest('.home-btn');
  if (homeBtn) {
    const s = stopById(homeBtn.closest('.stop').dataset.id);
    state.home = atHome(s) ? null : { name: s.name, lng: s.lng, lat: s.lat };
    save();
    renderList();
    requestOverlay();
    return;
  }
  const del = e.target.closest('.del');
  if (del) {
    const id = del.closest('.stop').dataset.id;
    state.stops = state.stops.filter((s) => s.id !== id);
    rebuildAll();
  }
});
stopsEl.addEventListener('input', (e) => {
  if (!e.target.classList.contains('name')) return;
  stopById(e.target.closest('.stop').dataset.id).name = e.target.value;
  save();
  requestOverlay();
});
stopsEl.addEventListener('change', (e) => {
  if (e.target.classList.contains('name')) { if (!e.target.value.trim()) e.target.value = 'Unnamed'; stopById(e.target.closest('.stop').dataset.id).name = e.target.value.trim(); save(); renderList(); requestOverlay(); }
});

// Drag to reorder (handle only)
let dragId = null;
stopsEl.addEventListener('pointerdown', (e) => {
  const h = e.target.closest('.handle');
  if (h) h.closest('.stop').draggable = true;
});
stopsEl.addEventListener('dragstart', (e) => {
  const li = e.target.closest('.stop');
  if (!li) return;
  dragId = li.dataset.id;
  li.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragId);
});
const clearDrop = () => stopsEl.querySelectorAll('.drop-before, .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after'));
stopsEl.addEventListener('dragover', (e) => {
  if (!dragId) return;
  const li = e.target.closest('.stop');
  if (!li) return;
  e.preventDefault();
  clearDrop();
  const r = li.getBoundingClientRect();
  li.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
});
stopsEl.addEventListener('drop', (e) => {
  const li = e.target.closest('.stop');
  if (!li || !dragId) return;
  e.preventDefault();
  const before = li.classList.contains('drop-before');
  const moving = stopById(dragId);
  const rest = state.stops.filter((s) => s.id !== dragId);
  let idx = rest.findIndex((s) => s.id === li.dataset.id);
  if (!before) idx += 1;
  rest.splice(idx, 0, moving);
  state.stops = rest;
  dragId = null;
  rebuildAll();
});
stopsEl.addEventListener('dragend', () => {
  dragId = null;
  clearDrop();
  stopsEl.querySelectorAll('.stop').forEach((n) => { n.draggable = false; n.classList.remove('dragging'); });
});

/* ------------------------------------------------------------------ sidebar: add destination */

const addInput = $('#addInput'), suggestEl = $('#suggest');
let suggestions = [], activeIdx = -1, searchCtl = null, searchTimer = 0;

function addStop(p) {
  const prev = state.stops.at(-1);
  const stop = { id: uid(), name: p.name, country: p.country, cc: p.cc, lng: p.lng, lat: p.lat };
  if (prev) stop.mode = guessMode(prev, stop);
  state.stops.push(stop);
  rebuildAll();
}
function showSuggest(list, msg) {
  suggestions = list;
  activeIdx = list.length ? 0 : -1;
  if (!list.length && !msg) { suggestEl.hidden = true; addInput.setAttribute('aria-expanded', 'false'); return; }
  suggestEl.innerHTML = list.length
    ? list.map((p, i) => `<li role="option" data-i="${i}" aria-selected="${i === activeIdx}">${p.cc ? `<img src="${FLAG_URL(p.cc)}" alt="">` : '<span></span>'}<div><b>${esc(p.name)}</b><small>${esc(p.detail || p.country)}</small></div></li>`).join('')
    : `<li class="none">${esc(msg)}</li>`;
  suggestEl.hidden = false;
  addInput.setAttribute('aria-expanded', 'true');
}
function moveActive(d) {
  if (!suggestions.length) return;
  activeIdx = (activeIdx + d + suggestions.length) % suggestions.length;
  suggestEl.querySelectorAll('li').forEach((li, i) => li.setAttribute('aria-selected', String(i === activeIdx)));
}
function pick(i) {
  const p = suggestions[i];
  if (!p) return;
  addInput.value = '';
  showSuggest([]);
  addStop(p);
}
addInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = addInput.value.trim();
  if (q.length < 2) { showSuggest([]); return; }
  searchTimer = setTimeout(async () => {
    searchCtl?.abort();
    searchCtl = new AbortController();
    try {
      const res = await geocode(q, 6, searchCtl.signal);
      if (addInput.value.trim() === q) showSuggest(res, `No place called “${q}” found.`);
    } catch (err) {
      if (err.name !== 'AbortError') showSuggest([], 'Search is unreachable right now. Check your connection.');
    }
  }, 220);
});
addInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); moveActive(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveActive(-1); }
  else if (e.key === 'Enter') { e.preventDefault(); pick(activeIdx); }
  else if (e.key === 'Escape') showSuggest([]);
});
suggestEl.addEventListener('mousedown', (e) => {
  const li = e.target.closest('li[data-i]');
  if (li) { e.preventDefault(); pick(+li.dataset.i); }
});
addInput.addEventListener('blur', () => setTimeout(() => showSuggest([]), 120));

/* ------------------------------------------------------------------ sidebar: paste list, reverse, clear, file */

const MODE_WORDS = {
  plane: 'plane', fly: 'plane', flight: 'plane', air: 'plane', airplane: 'plane', aeroplane: 'plane',
  train: 'train', rail: 'train', car: 'car', drive: 'car', driving: 'car', bus: 'bus', coach: 'bus',
  boat: 'boat', ferry: 'boat', ship: 'boat', cruise: 'boat', bike: 'bike', bicycle: 'bike', cycling: 'bike',
  walk: 'walk', foot: 'walk', walking: 'walk', hike: 'walk',
};
function parseLine(line) {
  const m = line.match(/^(.*?)[\s,–—-]*\b(?:by|via|on)\s+([a-z]+)\s*$/i);
  if (m && MODE_WORDS[m[2].toLowerCase()]) return { q: m[1].trim(), mode: MODE_WORDS[m[2].toLowerCase()] };
  return { q: line.trim(), mode: null };
}
const pasteDlg = $('#pasteDlg');
$('#pasteBtn').addEventListener('click', () => { $('#pasteStatus').textContent = ''; pasteDlg.showModal(); $('#pasteText').focus(); });
$('#pasteGo').addEventListener('click', async () => {
  const lines = $('#pasteText').value.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) { $('#pasteStatus').textContent = 'Type or paste at least one place.'; return; }
  const btn = $('#pasteGo');
  btn.disabled = true;
  const found = [], missed = [];
  for (let i = 0; i < lines.length; i++) {
    const { q, mode } = parseLine(lines[i]);
    $('#pasteStatus').textContent = `Finding ${i + 1} of ${lines.length}: ${q}`;
    try {
      const [p] = await geocode(q, 1);
      if (p) found.push({ ...p, id: uid(), mode }); else missed.push(q);
    } catch { missed.push(q); }
  }
  btn.disabled = false;
  if (!found.length) { $('#pasteStatus').textContent = `None of those places were found. Check the spelling and try again.`; return; }
  const base = $('#pasteReplace').checked ? [] : state.stops;
  const list = [...base];
  for (const p of found) {
    const prev = list.at(-1);
    const stop = { id: p.id, name: p.name, country: p.country, cc: p.cc, lng: p.lng, lat: p.lat };
    if (prev) stop.mode = p.mode || guessMode(prev, stop);
    list.push(stop);
  }
  state.stops = list;
  pasteDlg.close();
  $('#pasteText').value = '';
  toast(missed.length ? `Added ${found.length} places. Not found: ${missed.join(', ')}` : `Added ${found.length} places.`);
  rebuildAll({ keepTime: false });
});
$('#reverseBtn').addEventListener('click', () => {
  const st = state.stops, n = st.length - 1;
  const modes = st.map((s) => s.mode);
  state.stops = st.slice().reverse().map((s, k) => ({ ...s, mode: k === 0 ? undefined : modes[n - k + 1] }));
  rebuildAll({ keepTime: false });
});
$('#clearBtn').addEventListener('click', () => {
  const btn = $('#clearBtn');
  if (btn.dataset.armed) {
    state.stops = [];
    delete btn.dataset.armed; btn.textContent = 'Clear';
    rebuildAll();
  } else {
    btn.dataset.armed = '1'; btn.textContent = 'Click again to clear';
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = 'Clear'; }, 2500);
  }
});
$('#sampleBtn').addEventListener('click', () => {
  Object.assign(state, freshSample());
  $('#tripTitle').value = state.title;
  rebuildAll({ keepTime: false });
});
const slug = () => (state.title.trim() || 'my-trip').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'my-trip';
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a); a.click(); a.remove();
}
$('#saveTripBtn').addEventListener('click', () => {
  download(new Blob([JSON.stringify({ title: state.title, home: state.home, stops: state.stops, settings: state.settings }, null, 2)], { type: 'application/json' }), `${slug()}.routereel.json`);
});
$('#openTripInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const j = JSON.parse(await file.text());
    if (!Array.isArray(j.stops)) throw new Error('bad');
    state.title = j.title || '';
    state.home = j.home || null;
    state.stops = j.stops.filter((s) => Number.isFinite(s.lng) && Number.isFinite(s.lat)).map((s) => ({ ...s, id: uid() }));
    Object.assign(state.settings, j.settings || {});
    syncControls();
    await setMapStyle();
    rebuildAll({ keepTime: false });
    toast(`Opened ${file.name}`);
  } catch { toast('That file is not a Routereel trip. Pick a .routereel.json file saved from here.'); }
});

/* ------------------------------------------------------------------ settings controls */

const titleInput = $('#tripTitle');
titleInput.addEventListener('input', () => { state.title = titleInput.value; save(); requestOverlay(); });

function bindSeg(id, key, onChange, parse = (v) => v) {
  const el = $(id);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    state.settings[key] = parse(b.dataset.v);
    syncControls();
    save();
    onChange?.();
  });
}
bindSeg('#formatSeg', 'format', () => { layoutStage(); retime(); });
bindSeg('#styleSeg', 'style', () => setMapStyle());
bindSeg('#unitsSeg', 'units', () => { updateLegKm(); updateTimelineUI(); requestOverlay(); });
bindSeg('#resSeg', 'res', updateExportHint, Number);
bindSeg('#fpsSeg', 'fps', updateExportHint, Number);

for (const id of ['showTitle', 'showDistance', 'showFlags', 'showLabels', 'showUpcoming']) {
  $('#' + id).addEventListener('change', (e) => {
    state.settings[id] = e.target.checked; save();
    if (lastScene) applyScene(lastScene);
    requestOverlay();
  });
}
for (const id of ['terrain', 'globe']) {
  $('#' + id).addEventListener('change', async (e) => {
    state.settings[id] = e.target.checked; save();
    await setMapStyle();
    retime();
  });
}
const lengthInput = $('#length');
lengthInput.addEventListener('input', () => {
  state.settings.length = parseFloat(lengthInput.value);
  $('#lengthOut').textContent = `${state.settings.length} s`;
  save();
  retime();
});
const swatches = $('#swatches');
swatches.innerHTML = ACCENTS.map((c) => `<button type="button" class="swatch" data-c="${c}" style="background:${c}" aria-label="Route colour ${c}"></button>`).join('');
swatches.addEventListener('click', (e) => {
  const b = e.target.closest('.swatch');
  if (!b) return;
  state.settings.accent = b.dataset.c; save(); syncControls(); setAccent(); requestOverlay();
});

function syncControls() {
  const S = state.settings;
  const segs = { '#formatSeg': S.format, '#styleSeg': S.style, '#unitsSeg': S.units, '#resSeg': String(S.res), '#fpsSeg': String(S.fps) };
  for (const [id, v] of Object.entries(segs)) $(id).querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
  swatches.querySelectorAll('.swatch').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.c.toLowerCase() === S.accent.toLowerCase())));
  for (const id of ['showTitle', 'showDistance', 'showFlags', 'showLabels', 'showUpcoming', 'terrain', 'globe']) $('#' + id).checked = !!S[id];
  lengthInput.value = S.length;
  $('#lengthOut').textContent = `${S.length} s`;
  titleInput.value = state.title;
  updateExportHint();
}
function outputSize() {
  const [w, h] = FORMATS[state.settings.format];
  const k = state.settings.res / Math.min(w, h);
  return { W: Math.round((w * k) / 2) * 2, H: Math.round((h * k) / 2) * 2, k };
}
function updateExportHint() {
  const { W, H } = outputSize();
  const dur = TL ? fmtTime(TL.dur) : '0:00';
  $('#exportHint').textContent = `${W}×${H}, ${state.settings.fps} fps, ${dur} long. Rendered frame by frame in your browser: no watermark, no upload.`;
}

/* ------------------------------------------------------------------ export */

const expDlg = $('#exportDlg');
let cancelExport = false;

// Draw the map synchronously until every tile in view (imagery, labels, elevation) has arrived.
// Doesn't depend on requestAnimationFrame, so rendering keeps going in a background tab.
async function renderMapFrame(timeout = 12000) {
  const start = performance.now();
  for (;;) {
    map.redraw();
    if (map.isStyleLoaded() && map.areTilesLoaded()) break;
    if (performance.now() - start > timeout) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  map.redraw();
}

async function exportVideo() {
  if (!TL || exporting) return;
  setPlaying(false);
  const S = state.settings;
  const { W, H, k } = outputSize();
  const fps = S.fps;
  const frames = Math.ceil(TL.dur * fps);
  const bitrate = Math.round(W * H * fps * 0.14);
  let MB;
  try { MB = await loadEncoder(); } catch { toast('Could not load the video encoder. Check your connection and try again.'); return; }

  let codec = null, format = null, ext = 'mp4', mime = 'video/mp4';
  if (await MB.canEncodeVideo('avc', { width: W, height: H, bitrate })) { codec = 'avc'; format = new MB.Mp4OutputFormat({ fastStart: 'in-memory' }); }
  else if (await MB.canEncodeVideo('vp9', { width: W, height: H, bitrate })) { codec = 'vp9'; format = new MB.WebMOutputFormat(); ext = 'webm'; mime = 'video/webm'; }
  if (!codec) { toast('This browser cannot encode video. Use a recent Chrome, Edge or Safari.'); return; }

  exporting = true;
  cancelExport = false;
  const expVideo = $('#expVideo'), dl = $('#expDownload'), bar = $('#expBar'), meta = $('#expMeta');
  expVideo.hidden = true; expVideo.removeAttribute('src');
  dl.hidden = true;
  $('#expCancel').textContent = 'Cancel';
  $('#expTitle').textContent = 'Rendering your video';
  bar.style.width = '0%';
  meta.textContent = 'Loading map tiles at full resolution…';

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  canvas.style.cssText = 'width:100%;border-radius:8px;display:block;background:#000';
  const ctx = canvas.getContext('2d');
  const holder = $('#expPreviewHolder') || Object.assign(document.createElement('div'), { id: 'expPreviewHolder' });
  holder.replaceChildren(canvas);
  $('#exportDlg .bar').before(holder);
  expDlg.showModal();

  const [cw, ch] = FORMATS[S.format];
  const sky = document.createElement('canvas');
  sky.width = W; sky.height = H;
  const sctx = sky.getContext('2d');
  sctx.scale(k, k);
  drawSpace(sctx, cw, ch);

  let output;
  try {
    await Promise.all([...TL.countries.map((c) => loadFlag(c.cc)), preloadIcons(), document.fonts.ready]);
    tileQuality = k;
    map.setPixelRatio(k);
    await setMapStyle();
    applyScene(sceneAt(0));
    await renderMapFrame(20000);

    output = new MB.Output({ format, target: new MB.BufferTarget() });
    const source = new MB.CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 });
    output.addVideoTrack(source, { frameRate: fps });
    await output.start();

    const t0 = performance.now();
    for (let f = 0; f < frames; f++) {
      if (cancelExport) break;
      if (document.hidden) {
        // Browsers stop painting WebGL in hidden tabs, which would bake black frames into the video.
        meta.textContent = `Paused at frame ${f + 1} of ${frames}. Come back to this tab to keep rendering.`;
        await new Promise((r) => document.addEventListener('visibilitychange', function on() {
          if (!document.hidden || cancelExport) { document.removeEventListener('visibilitychange', on); r(); }
        }));
        if (cancelExport) break;
      }
      const t = f / fps;
      const sc = sceneAt(t);
      applyScene(sc);
      await renderMapFrame();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(sky, 0, 0);
      ctx.drawImage(map.getCanvas(), 0, 0, W, H);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      drawOverlay(ctx, sc, cw, ch);
      await source.add(t, 1 / fps);
      if (f % 3 === 0 || f === frames - 1) {
        const pct = (f + 1) / frames;
        const el = (performance.now() - t0) / 1000;
        const eta = el / pct - el;
        bar.style.width = `${(pct * 100).toFixed(1)}%`;
        meta.textContent = `Frame ${f + 1} of ${frames} · ${fmtTime(t)} of ${fmtTime(TL.dur)} · about ${Math.max(1, Math.round(eta))} s left`;
      }
    }
    if (cancelExport) {
      await output.cancel();
      expDlg.close();
      toast('Render cancelled.');
    } else {
      meta.textContent = 'Finishing file…';
      await output.finalize();
      const blob = new Blob([output.target.buffer], { type: mime });
      const url = URL.createObjectURL(blob);
      holder.replaceChildren();
      expVideo.src = url; expVideo.hidden = false;
      dl.href = url; dl.download = `${slug()}.${ext}`; dl.hidden = false;
      dl.textContent = `Download ${ext.toUpperCase()} · ${(blob.size / 1048576).toFixed(1)} MB`;
      $('#expTitle').textContent = 'Your video is ready';
      meta.textContent = `${W}×${H} · ${fps} fps · ${fmtTime(TL.dur)} · ${codec === 'avc' ? 'H.264' : 'VP9'}`;
      $('#expCancel').textContent = 'Close';
      dl.click();
    }
  } catch (err) {
    console.error(err);
    try { await output?.cancel(); } catch { /* ignore */ }
    meta.textContent = `Render failed: ${err.message || err}. Try a lower resolution.`;
    $('#expCancel').textContent = 'Close';
  } finally {
    exporting = false;
    tileQuality = 1;
    await setMapStyle();
    layoutStage();
    renderAt(playhead);
  }
}
$('#exportBtn').addEventListener('click', exportVideo);
$('#expCancel').addEventListener('click', () => {
  if (exporting) { cancelExport = true; $('#expMeta').textContent = 'Stopping…'; }
  else expDlg.close();
});
expDlg.addEventListener('cancel', (e) => { if (exporting) { e.preventDefault(); cancelExport = true; } });

/* ------------------------------------------------------------------ toast */

let toastTimer = 0;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
}

/* ------------------------------------------------------------------ boot */

syncControls();
new ResizeObserver(() => layoutStage()).observe(viewport);
layoutStage();
preloadIcons();
Promise.all([
  document.fonts.load(`800 40px ${FONT_DISPLAY}`),
  document.fonts.load(`600 13px ${FONT_BODY}`),
  document.fonts.load(`700 11px ${FONT_MONO}`),
]).then(requestOverlay).catch(() => {});
rebuildAll({ keepTime: false });
renderList();

window.routereel = { state, sceneAt: (t) => sceneAt(t), renderAt, map, drawOverlay, drawSpace, renderMapFrame, get TL() { return TL; }, get legs() { return legs; } };
