import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

/* parser.js is a browser script; give it the DOM globals it expects */
const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.DOMParser = dom.window.DOMParser;

const require = createRequire(import.meta.url);
const CKML = require('../parser.js');

const here = import.meta.dirname;
const read = (f) => fs.readFileSync(path.join(here, f), 'utf8');

test('KML sample: features, folders, colors and stats', () => {
  const parsed = CKML.parseAny(read('sudan_airstrips.kml'), 'sudan_airstrips.kml');
  assert.equal(parsed.geojson.type, 'FeatureCollection');
  assert.equal(parsed.geojson.features.length, 78);
  assert.match(parsed.docName, /Sudan/);
  assert.deepEqual(parsed.stats, { total: 78, points: 78, lines: 0, polygons: 0, collections: 0 });

  const folders = new Set(parsed.geojson.features.map((f) => f.properties._folder));
  assert.equal(folders.size, 3);

  const colors = new Set(parsed.geojson.features.map((f) => f.properties._color));
  assert.ok(colors.has('#ff0000'));
  assert.ok(colors.has('#00aaff'));

  assert.equal(parsed.geojson.features[0].properties._index, 0);
  assert.equal(parsed.geojson.features[0].geometry.type, 'Point');
});

test('KML: polygon with hole, styles, ExtendedData, folder and hidden placemark', () => {
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Test doc</name>
<Style id="s1">
  <IconStyle><color>ff0000ff</color></IconStyle>
  <LineStyle><color>ffff0000</color><width>3</width></LineStyle>
  <PolyStyle><color>7fff0000</color></PolyStyle>
</Style>
<Folder><name>F1</name>
  <Placemark><name>Hidden</name><visibility>0</visibility><Point><coordinates>1,2</coordinates></Point></Placemark>
  <Placemark><name>Poly</name><styleUrl>#s1</styleUrl>
    <ExtendedData><Data name="foo"><value>bar</value></Data></ExtendedData>
    <Polygon>
      <outerBoundaryIs><LinearRing><coordinates>0,0 1,0 1,1 0,0</coordinates></LinearRing></outerBoundaryIs>
      <innerBoundaryIs><LinearRing><coordinates>0.2,0.2 0.6,0.2 0.6,0.6 0.2,0.2</coordinates></LinearRing></innerBoundaryIs>
    </Polygon>
  </Placemark>
</Folder></Document></kml>`;
  const parsed = CKML.parseAny(kml, 'inline.kml');
  assert.equal(parsed.geojson.features.length, 1);
  assert.equal(parsed.skipped, 1);
  const f = parsed.geojson.features[0];
  assert.equal(f.properties.name, 'Poly');
  assert.equal(f.properties.foo, 'bar');
  assert.equal(f.properties._folder, 'F1');
  assert.equal(f.geometry.type, 'Polygon');
  assert.equal(f.geometry.coordinates.length, 2);
  assert.equal(f.properties._color, '#ff0000');
  assert.equal(f.properties._lineColor, '#0000ff');
  assert.equal(f.properties._fillColor, '#0000ff');
  assert.equal(f.properties._strokeWidth, 3);
});

test('KML: root element is validated', () => {
  assert.throws(() => CKML.parseAny('<html><body>x</body></html>', 'x.kml'), /does not look like a KML/);
  assert.throws(() => CKML.parseAny('<kml><broken>', 'x.kml'), /Could not parse KML/);
});

test('GeoJSON: FeatureCollection with invalid geometry and GeometryCollection', () => {
  const gj = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { title: 'Ankara' }, geometry: { type: 'Point', coordinates: [32.8, 39.9] } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [200, 100] } },
      {
        type: 'Feature', properties: { name: 'Multi' },
        geometry: { type: 'GeometryCollection', geometries: [
          { type: 'Point', coordinates: [1, 2] },
          { type: 'LineString', coordinates: [[0, 0], [1, 1]] }
        ] }
      }
    ]
  };
  const parsed = CKML.normalizeGeoJSON(gj, 'x.geojson');
  assert.equal(parsed.geojson.features.length, 3);
  assert.equal(parsed.skipped, 1);
  assert.deepEqual(parsed.geojson.features.map((f) => f.properties.name), ['Ankara', 'Multi', 'Multi']);
  assert.deepEqual(parsed.stats, { total: 3, points: 2, lines: 1, polygons: 0, collections: 0 });
  assert.deepEqual(parsed.geojson.features.map((f) => f.properties._index), [0, 1, 2]);
});

test('GeoJSON: bare geometry and array input', () => {
  const bare = CKML.normalizeGeoJSON({ type: 'Point', coordinates: [10, 20] }, 'bare.geojson');
  assert.equal(bare.geojson.features.length, 1);
  assert.equal(bare.geojson.features[0].geometry.type, 'Point');

  const arr = CKML.normalizeGeoJSON([{ type: 'Point', coordinates: [1, 1] }], 'arr.geojson');
  assert.equal(arr.geojson.features.length, 1);

  assert.throws(() => CKML.normalizeGeoJSON({ hello: 1 }, 'bad.geojson'), /Unrecognized GeoJSON/);
});

test('parseAny: detects JSON content without a file extension', () => {
  const parsed = CKML.parseAny(JSON.stringify({ type: 'Point', coordinates: [1, 2] }), 'unknown');
  assert.equal(parsed.geojson.features.length, 1);
});

test('kmlColorToCss and parseCoordTuples', () => {
  assert.equal(CKML.kmlColorToCss('ff0000ff'), '#ff0000');
  assert.equal(CKML.kmlColorToCss('00ff00'), '#00ff00');
  assert.equal(CKML.kmlColorToCss('not-a-color'), null);
  assert.equal(CKML.kmlColorToCss(''), null);

  assert.deepEqual(CKML.parseCoordTuples('1,2 3,4,5 bad 6,7'), [[1, 2], [3, 4, 5], [6, 7]]);
  assert.deepEqual(CKML.parseCoordTuples(''), []);
});

test('KMZ: extracts the KML from the sample archive', async () => {
  const buf = fs.readFileSync(path.join(here, 'sudan_airstrips.kmz'));
  const text = await CKML.unzipKmz(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.match(text, /<kml/);
  assert.ok(text.length > 1000);
});

test('KMZ: rejects data that is not a zip', async () => {
  const junk = new Uint8Array(100).fill(7);
  await assert.rejects(() => CKML.unzipKmz(junk.buffer), /Could not open KMZ/);
});
