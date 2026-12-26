/* Regression tests for parser details, the map bridge (against a minimal
   Leaflet-like map) and the URL-synchronised fallback view. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const root = path.resolve(import.meta.dirname, '..');
const src = Object.fromEntries(['parser.js', 'bridge.js', 'content.js']
  .map((f) => [f, fs.readFileSync(path.join(root, f), 'utf8')]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function page(t, url = 'https://example.test/') {
  const dom = new JSDOM('<body><div class="leaflet-container"></div></body>', { url, runScripts: 'outside-only' });
  const w = dom.window;
  t.after(() => w.close());
  /* jsdom leaves event.origin empty for postMessage; browsers fill it in */
  w.postMessage = (data) => w.dispatchEvent(new w.MessageEvent('message', { data, origin: w.location.origin }));
  w.eval(src['parser.js']);
  return { w, cont: w.document.querySelector('.leaflet-container') };
}

function bridge(t) {
  const { w, cont } = page(t);
  const added = new Set();
  w.map = {
    getCenter() {}, setView() {}, getPanes() {}, on() {}, off() {}, fitBounds() {}, flyTo() {},
    getZoom: () => 5,
    getSize: () => ({ x: 800, y: 600 }),
    getContainer: () => cont,
    latLngToContainerPoint: ([lat, lng]) => ({ x: lng, y: lat }),
    hasLayer: (l) => added.has(l),
    addLayer(l) { added.add(l); l._layerAdd({ target: this }); },
    removeLayer(l) { added.delete(l); l.onRemove(this); }
  };
  w.eval(src['bridge.js']);
  const send = (type, payload) => w.postMessage({ source: 'ckml-panel-v1', type, payload });
  const render = (id, features) => send('render', { id, geojson: { type: 'FeatureCollection', features } });
  return { w, cont, send, render };
}

/* Panel in fallback mode: load a file, then report that no map was found */
async function fallback(t, features) {
  const { w, cont } = page(t, 'https://example.test/?lat=0&lng=0&zoom=3');
  Object.defineProperty(cont, 'clientWidth', { value: 800 });
  Object.defineProperty(cont, 'clientHeight', { value: 600 });
  w.chrome = { runtime: { getURL: (f) => 'about:blank#' + f, onMessage: { addListener() {} } } };
  /* closing the jsdom window mutates the body; ignore callbacks after that */
  const Observer = w.MutationObserver;
  w.MutationObserver = class extends Observer {
    constructor(cb) { super((...args) => { if (w.document) cb(...args); }); }
  };
  w.eval(src['content.js']);
  const drop = new w.Event('drop', { bubbles: true, cancelable: true });
  const text = JSON.stringify({ type: 'FeatureCollection', features });
  drop.dataTransfer = { files: [{ name: 'a.geojson', text: async () => text }] };
  w.document.body.dispatchEvent(drop);
  await sleep(20);
  w.postMessage({ source: 'ckml-bridge-v1', type: 'error', code: 'MAP_NOT_FOUND' });
  return { w, cont };
}

const point = (name, lng = 1, lat = 2, props = {}) =>
  ({ type: 'Feature', properties: { name, ...props }, geometry: { type: 'Point', coordinates: [lng, lat] } });
const square = (a, b) => [[a, a], [b, a], [b, b], [a, b], [a, a]];
const holed = { type: 'Feature', properties: { name: 'P' }, geometry: { type: 'Polygon', coordinates: [square(0, 50), square(10, 20)] } };
const kml = (body) => `<kml><Document>${body}</Document></kml>`;
const pm = (name, inner = '', coords = '1,2') =>
  `<Placemark><name>${name}</name>${inner}<Point><coordinates>${coords}</coordinates></Point></Placemark>`;

test('KML: inline style does not leak into the shared style', (t) => {
  const { w } = page(t);
  const style = (c) => `<IconStyle><color>${c}</color></IconStyle>`;
  const ref = '<styleUrl>#s</styleUrl>';
  const { geojson } = w.CKMLParser.parseAny(kml(`<Style id="s">${style('ff0000ff')}</Style>` +
    pm('A', ref) + pm('B', `${ref}<Style>${style('ff00ff00')}</Style>`) + pm('C', ref)), 'a.kml');
  assert.deepEqual(Array.from(geojson.features, (f) => f.properties._color), ['#ff0000', '#00ff00', '#ff0000']);
});

test('KML: folder visibility applies to everything inside', (t) => {
  const { w } = page(t);
  const parsed = w.CKMLParser.parseAny(kml(pm('A') +
    `<Folder><visibility>0</visibility>${pm('B')}<Folder><visibility>1</visibility>${pm('C')}</Folder></Folder>` + pm('D')), 'a.kml');
  assert.deepEqual(Array.from(parsed.geojson.features, (f) => f.properties.name), ['A', 'D']);
  assert.equal(parsed.skipped, 2);
});

test('invalid coordinates are skipped', (t) => {
  const P = page(t).w.CKMLParser;
  const parsed = P.parseAny(kml(pm('bad', '', '10,500') + pm('ok') + pm('dateline', '', '181,2')), 'a.kml');
  assert.deepEqual(Array.from(parsed.geojson.features, (f) => f.properties.name), ['ok', 'dateline']);
  assert.equal(parsed.skipped, 1);
  assert.equal(P.normalizeGeoJSON({ type: 'Point', coordinates: [null, null] }).skipped, 1);
});

test('descriptions become plain text', (t) => {
  const P = page(t).w.CKMLParser;
  const desc = (d) => P.parseAny(kml(pm('A', `<description>${d}</description>`)), 'a.kml').geojson.features[0].properties.description;
  assert.equal(desc('<![CDATA[<b>Runway</b><br>1200 m &amp; gravel<script>x()</script><img src="x">]]>'), 'Runway\n1200 m & gravel');
  assert.equal(desc('a &lt; b'), 'a < b');
  assert.equal(desc('<b>nested</b> markup'), 'nested markup');
  const p = P.normalizeGeoJSON(point('G', 1, 2, { desc: '<i>hi</i>' })).geojson.features[0].properties;
  assert.equal(p.description, 'hi');
  assert.equal('desc' in p, false);
});

test('bridge: labels toggle on every layer', (t) => {
  const { cont, send, render } = bridge(t);
  render('a', [point('a')]);
  render('b', [point('b')]);
  const states = () => [...cont.querySelectorAll('.ckml-leaflet-layer')].map((e) => e.classList.contains('ckml-labels-on'));
  send('setLabels', { show: true });
  assert.deepEqual(states(), [true, true]);
  send('setLabels', { show: false });
  assert.deepEqual(states(), [false, false]);
});

test('bridge: more than 2,000 points are drawn as circles', (t) => {
  const { cont, send, render } = bridge(t);
  const many = (n) => Array.from({ length: n }, (_, i) => point('p' + i, i % 180, i % 80));
  render('a', many(2000));
  assert.equal(cont.querySelectorAll('.ckml-marker').length, 2000);
  send('clear');
  render('b', many(2001));
  assert.equal(cont.querySelectorAll('.ckml-marker').length, 0);
  assert.equal(cont.querySelectorAll('circle').length, 2001);
});

test('bridge: popup shows the escaped description and closes with its own layer', (t) => {
  const { cont, send, render } = bridge(t);
  render('a', [point('a', 1, 2, { description: '1 <b> 2' })]);
  render('b', [point('b')]);
  cont.querySelector('.ckml-marker').click();
  const popup = cont.querySelector('.ckml-popup');
  assert.equal(popup.querySelector('.ckml-popup-desc').textContent, '1 <b> 2');
  send('remove', { id: 'b' });
  assert.equal(popup.style.display, 'block');
  send('remove', { id: 'a' });
  assert.equal(popup.style.display, 'none');
});

test('bridge: polygon holes are cut out', (t) => {
  const { cont, render } = bridge(t);
  render('a', [holed]);
  const paths = cont.querySelectorAll('svg path');
  assert.equal(paths.length, 1);
  assert.equal(paths[0].getAttribute('fill-rule'), 'evenodd');
  assert.equal(paths[0].getAttribute('d').match(/M[^MZ]+Z/g).length, 2);
});

test('fallback view: popup stays open, follows the map and closes with its layer', async (t) => {
  const { w, cont } = await fallback(t, [point('a', 1, 2, { description: 'hello' }), holed]);
  assert.match(cont.querySelector('svg path').getAttribute('d'), /^M[^MZ]+ZM[^MZ]+Z$/);
  cont.querySelector('.ckml-marker').click();
  const popup = () => cont.querySelector('.ckml-popup');
  assert.equal(popup().querySelector('.ckml-popup-desc').textContent, 'hello');
  const left = popup().style.left;
  await sleep(450);
  assert.ok(popup(), 'popup survives the redraw timer');
  w.history.replaceState({}, '', '?lat=0&lng=5&zoom=3');
  await sleep(450);
  assert.notEqual(popup().style.left, left);
  w.document.querySelector('.ckml-layer-remove').click();
  assert.equal(popup(), null);
});
