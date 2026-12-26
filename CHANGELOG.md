# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.1] - 2026-12-26

### Added

- Feature descriptions are shown in the popup, as plain text.
- Automated tests for the map bridge and the fallback view.

### Fixed

- A placemark's inline style no longer changes the colour of other placemarks that
  share the same style.
- "Show labels" now applies to every layer, not just the first one.
- Files with more than 2,000 points are now drawn as simple circles; the limit was
  only applied inside a single MultiPoint.
- Popups no longer close by themselves in the fallback view.
- Polygon holes are no longer filled.
- Removing a layer closes its open popup.
- Placemarks inside hidden KML folders are no longer shown.
- Features with out-of-range (KML) or non-numeric (GeoJSON) coordinates are skipped.

## [1.0.0] - 2026-12-16

### Added

- KML / KMZ / GeoJSON panel on the Copernicus Browser map (KML button docked next to
  the search bar, panel styled like the site's download dialog).
- KML support: Point, LineString, Polygon (with holes), MultiGeometry, folders,
  Style / StyleMap colors, ExtendedData, visibility handling.
- KMZ support: in-browser zip extraction (stored and deflate-raw entries).
- GeoJSON support: FeatureCollection, Feature, bare geometry, GeometryCollection.
- Marker popup with feature name, folder and properties; "Select Point" + **Go** to
  fly to a feature; per-layer remove and **Clear**.
- "Show labels" toggle.
- Map bridge for Leaflet, MapLibre and OpenLayers with React-fiber / globals /
  DOM-expando discovery; URL-synchronised overlay fallback when the map cannot be
  captured.
- Marker layer sits above the satellite imagery (`z-index: 401`) while the site's own
  map buttons stay on top (`z-index: 402`).
- English UI, localized extension name/description (`en`, `tr`).
- Node-based parser tests (jsdom), packaging and test-sync scripts, GitHub Actions
  CI with automatic zip artifact and tagged releases.

### Fixed

- Markers drifting on pan/zoom (marker layer no longer lives inside a transformed
  Leaflet pane).
- Markers being hidden under the satellite imagery pane.
- Panel not being aligned under the KML button.

[Unreleased]: https://github.com/RetWitwy/copernicus-kml-viewer/compare/v1.0.1...HEAD
[1.0.1]: https://github.com/RetWitwy/copernicus-kml-viewer/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/RetWitwy/copernicus-kml-viewer/releases/tag/v1.0.0
