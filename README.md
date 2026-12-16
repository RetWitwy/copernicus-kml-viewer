# Copernicus KML / GeoJSON Viewer

[![CI](https://github.com/RetWitwy/copernicus-kml-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/RetWitwy/copernicus-kml-viewer/actions/workflows/ci.yml)

A browser extension that adds your own **KML, KMZ and GeoJSON** files as layers on the
[Copernicus Browser](https://browser.dataspace.copernicus.eu/) map. Everything is parsed
locally in your browser — no file ever leaves your machine.

![Panel and markers on the Copernicus Browser map](docs/panel.png)

## Features

- **KML / KMZ / GeoJSON** files via the file picker or drag & drop onto the page.
- Points, lines and polygons rendered on top of the satellite imagery.
- Marker popups with feature name, folder and `ExtendedData` properties.
- Layer list in the panel with per-layer remove (**×**) and **Clear**.
- **Show labels** toggle to print feature names next to the markers.
- **Select Point** + **Go** to fly to a feature.
- Works with the site's Leaflet map; a URL-synchronised fallback view keeps showing
  your data even if the site's map internals change.
- Automatic `fitBounds` after loading so all features are visible.
- English UI; the extension name and description are localised (`en`, `tr`).

![Marker popup](docs/popup.png)

## Install

> Not yet published on the Chrome Web Store. Install it unpacked:

1. Download the latest `copernicus-kml-viewer-*.zip` from
   [Releases](https://github.com/RetWitwy/copernicus-kml-viewer/releases) (or clone this repo).
2. Extract the zip to a folder (it must contain `manifest.json` at its root).
3. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
4. Click **Load unpacked** and select the extracted folder.
5. Open the Copernicus Browser and refresh the tab.

**Supported browsers:** Chrome and Edge (Chromium-based). Firefox is not officially
supported because it hasn't been tested.

## Usage

1. Log in to the Copernicus Browser and wait for the map to load.
2. Click the **KML / GeoJSON** button next to the search bar (or drop a file onto the page).
3. Pick a `.kml`, `.kmz`, `.geojson` or `.json` file.
4. Click a marker to see its name and properties.
5. Use the panel to toggle labels, jump to a point, or remove layers.

The panel only appears on map pages of `browser.dataspace.copernicus.eu` and
`apps.sentinel-hub.com`.

## Supported formats

| Format  | What is supported |
| ------- | ----------------- |
| KML     | Point, LineString, Polygon (with holes), MultiGeometry, folders, Style / StyleMap colours, ExtendedData, visibility handling |
| KMZ     | First `.kml` file inside the zip (stored and deflate-raw entries, via `DecompressionStream`) |
| GeoJSON | FeatureCollection, Feature, bare geometry, GeometryCollection |

KML colours (`aabbggrr`) are converted to CSS colours. For large files, features above
2,000 markers are drawn as simple circles (not clickable).

## Architecture

```
manifest.json      MV3 manifest (content scripts + web accessible bridge)
popup.html/.js     toolbar popup
parser.js          KML / KMZ / GeoJSON parser (dependency-free)
content.js         panel UI, file handling, drag & drop (isolated world)
bridge.js          map bridge injected into the page world
styles.css         panel, marker and popup styles
_locales/          en / tr extension name + description
```

- **parser.js** turns KML, KMZ and GeoJSON into one normalised feature model.
  KMZ extraction uses the browser's `DecompressionStream`.
- **content.js** runs in the isolated content-script world: it renders the panel,
  reads files and forwards them to the bridge.
- **bridge.js** runs in the page world. It discovers the map instance (Leaflet,
  MapLibre or OpenLayers) through React fibers, globals and DOM expando properties,
  adds the layer, and manages popups. The marker layer is attached to the map
  container (not a transformed pane) at `z-index: 401`, above the imagery pane
  (`400`); the site's own map buttons are pushed to `402` so they stay clickable.
- If the map cannot be captured, a **fallback overlay** projects the features from
  the `lat/lng/zoom` values in the page URL, so the data still appears.

## Development

Requirements: Node.js 20+.

```bash
npm install        # install dev dependencies (jsdom for tests)
npm run check      # syntax check all extension JS
npm test           # parser test suite (node --test + jsdom)
npm run package    # build output/copernicus-kml-viewer-<version>.zip
npm run sync-test  # copy source files into test/ for the manual test pages
npm run version:check -- v1.0.0   # tag / manifest / CHANGELOG consistency
```

Manual test pages live in `test/`: `mock.html` (Leaflet + React-fiber mock for the
bridge) and `panel.html` (end-to-end panel test with a fake `chrome` API). After
changing `parser.js`, `bridge.js`, `content.js` or `styles.css`, run `npm run sync-test`.

GitHub Actions (`.github/workflows/ci.yml`) runs the checks and tests on every push,
builds the zip and uploads it as an artifact. Pushing a `v*` tag creates a GitHub
release with the zip attached.

## Known limitations

- Firefox is not supported (untested).
- The bridge depends on the Copernicus Browser's internal map structure; a site
  update can break map discovery (the fallback view keeps working).
- Only the first KML file inside a KMZ is opened.
- Very large datasets (>2,000 markers) degrade to non-clickable circles.

## Privacy

No data is collected or sent anywhere: files are parsed in your browser and nothing
is stored. See [PRIVACY.md](PRIVACY.md).

## License

[MIT](LICENSE) © 2026 Copernicus KML/GeoJSON Viewer contributors
