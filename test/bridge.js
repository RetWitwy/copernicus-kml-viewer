/* CKML Bridge — SAYFA dünyasında (MAIN) çalışır.
   Copernicus Browser'ın React/Leaflet (ya da MapLibre) harita örneğini bulur
   ve KML/GeoJSON katmanını ona ekler. Panel (content.js) ile postMessage konuşur. */
(function () {
  'use strict';
  if (window.__ckmlBridgeInstalled) return;
  window.__ckmlBridgeInstalled = true;

  var scriptEl = (document.currentScript || document.querySelector('script[data-ckml-token]'));
  var TOKEN = scriptEl && scriptEl.dataset ? scriptEl.dataset.ckmlToken : null;

  /* ---------------- mesajlaşma ---------------- */
  function post(type, payload) {
    try {
      window.postMessage(Object.assign({ source: 'ckml-bridge-v1', token: TOKEN }, payload || {}, { type: type }),
        window.location.origin);
    } catch (e) { void e; }
  }

  /* ---------------- harita tipi tanıma (duck-typing) ---------------- */
  function safe(fn) { try { return fn(); } catch (e) { return undefined; } }
  function hasFns(obj, names) {
    return names.every(function (n) { return safe(function () { return typeof obj[n] === 'function'; }) === true; });
  }
  function classifyMap(obj) {
    if (!obj || (typeof obj !== 'object' && typeof obj !== 'function')) return null;
    /* MapLibre / Mapbox GL: addSource + getStyle/isStyleLoaded ayırt eder */
    if (hasFns(obj, ['addSource', 'addLayer', 'getCenter', 'fitBounds']) &&
        (hasFns(obj, ['isStyleLoaded']) || hasFns(obj, ['getStyle']) || hasFns(obj, ['project']))) {
      return 'maplibre';
    }
    /* Leaflet: getPanes + latLngToContainerPoint imzası */
    if (hasFns(obj, ['getCenter', 'getZoom', 'addLayer', 'setView']) &&
        (hasFns(obj, ['getPanes']) || hasFns(obj, ['latLngToContainerPoint']) || hasFns(obj, ['getSize']))) {
      return 'leaflet';
    }
    /* OpenLayers */
    if (hasFns(obj, ['getView', 'addLayer', 'getLayers'])) return 'openlayers';
    return null;
  }

  function inspectValue(val, depth, seen, cb) {
    if (!val || (typeof val !== 'object' && typeof val !== 'function')) return false;
    if (seen.has(val)) return false;
    seen.add(val);
    var t = classifyMap(val);
    if (t) { cb(val, t); return true; }
    if (depth <= 0) return false;
    var keys;
    try { keys = Object.keys(val); } catch (e) { return false; }
    if (keys.length > 60) return false;
    for (var i = 0; i < keys.length; i++) {
      var v = safe(function () { return val[keys[i]]; });
      if (v && (typeof v === 'object' || typeof v === 'function')) {
        var tt = classifyMap(v);
        if (tt) { cb(v, tt); return true; }
        if (inspectValue(v, depth - 1, seen, cb)) return true;
      }
    }
    return false;
  }

  /* ---------- strateji 1: window global'leri ---------- */
  function findInWindow() {
    var found = null;
    var names = ['map', '_map', 'leafletMap', 'mainMap', 'mapInstance', '__map', 'ckmlMap',
      'MAP', 'olMap', 'maplibreMap', 'glMap', 'theMap', 'copMap'];
    names.forEach(function (n) {
      if (found) return;
      var v = safe(function () { return window[n]; });
      var t = v && classifyMap(v);
      if (t) found = { map: v, type: t };
    });
    if (found) return found;
    /* window.L / window.maplibregl / window.ol varsa namespace içini tara */
    ['L', 'maplibregl', 'ol'].forEach(function (nsName) {
      if (found) return;
      var ns = safe(function () { return window[nsName]; });
      if (ns && (typeof ns === 'object' || typeof ns === 'function')) {
        inspectValue(ns, 1, new Set(), function (m, t) { found = { map: m, type: t }; });
      }
    });
    return found;
  }

  /* ---------- strateji 2: DOM öğesi genişletmeleri ---------- */
  function fiberKeyOf(el) {
    if (!el) return null;
    var keys = safe(function () { return Object.keys(el); }) || [];
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].indexOf('__reactFiber') === 0 || keys[i].indexOf('__reactInternalInstance') === 0) return keys[i];
    }
    return null;
  }
  function findInElementExpandos(el) {
    var keys = safe(function () { return Object.keys(el); }) || [];
    var found = null;
    keys.forEach(function (k) {
      if (found) return;
      if (/leaflet|_ol|map/i.test(k) && k.indexOf('__react') !== 0) {
        var v = safe(function () { return el[k]; });
        var t = v && classifyMap(v);
        if (t) found = { map: v, type: t };
      }
    });
    return found;
  }

  /* ---------- strateji 3: React fiber ağacı ---------- */
  function checkFiber(fiber, seen) {
    if (!fiber || typeof fiber !== 'object') return null;
    var fields = ['stateNode', 'memoizedProps', 'pendingProps'];
    var found = null;
    fields.forEach(function (f) {
      if (found) return;
      var v = safe(function () { return fiber[f]; });
      if (!v || typeof v !== 'object') return;
      if (v instanceof Element) return; /* DOM öğesi harita değildir */
      var t = classifyMap(v);
      if (t) { found = { map: v, type: t }; return; }
      var inner = null;
      inspectValue(v, 1, seen, function (m, tt) { inner = { map: m, type: tt }; });
      if (inner) found = inner;
    });
    if (found) return found;
    /* hook zinciri: memoizedState -> next -> memoizedState (ref/state olabilir) */
    var hook = safe(function () { return fiber.memoizedState; });
    var guard = 0;
    while (hook && guard++ < 60) {
      var ms = safe(function () { return hook.memoizedState; });
      if (ms && typeof ms === 'object') {
        var t2 = classifyMap(ms);
        if (t2) return { map: ms, type: t2 };
        var inner2 = null;
        inspectValue(ms, 1, seen, function (m, tt) { inner2 = { map: m, type: tt }; });
        if (inner2) return inner2;
      }
      hook = safe(function () { return hook.next; });
    }
    return null;
  }

  function findInFiberFrom(startEl) {
    var fk = fiberKeyOf(startEl);
    if (!fk) return null;
    var fiber = safe(function () { return startEl[fk]; });
    if (!fiber) return null;
    /* önce yukarı çık (MapContainer'a) */
    var cur = fiber, upGuard = 0, chain = [];
    while (cur && upGuard++ < 200) { chain.push(cur); cur = safe(function () { return cur.return; }); }
    var seen = new Set();
    var i, r;
    for (i = 0; i < chain.length; i++) {
      r = checkFiber(chain[i], seen);
      if (r) return r;
    }
    /* kökten aşağı DFS (child/sibling) */
    var root = chain.length ? chain[chain.length - 1] : fiber;
    var visited = new Set();
    var stack = [root];
    var count = 0;
    while (stack.length && count++ < 40000) {
      var f = stack.pop();
      if (!f || visited.has(f)) continue;
      visited.add(f);
      r = checkFiber(f, seen);
      if (r) return r;
      var child = safe(function () { return f.child; });
      var sib = safe(function () { return f.sibling; });
      if (sib) stack.push(sib);
      if (child) stack.push(child);
    }
    return null;
  }

  function findMap() {
    var r = findInWindow();
    if (r) return r;

    var containers = Array.prototype.slice.call(
      document.querySelectorAll('.leaflet-container, .maplibregl-map, .ol-viewport'));
    for (var i = 0; i < containers.length; i++) {
      r = findInElementExpandos(containers[i]);
      if (r) return r;
    }
    if (containers.length) {
      for (var j = 0; j < containers.length; j++) {
        r = findInFiberFrom(containers[j]);
        if (r) return r;
      }
    }
    /* #root / body fiberinden dene */
    var rootEl = document.getElementById('root') || document.body;
    r = findInFiberFrom(rootEl);
    if (r) return r;

    /* sayfadaki tüm öğelerde __reactFiber anahtarı ara (sınırlı) */
    var els = document.querySelectorAll('*');
    var lim = Math.min(els.length, 3000);
    for (var k = 0; k < lim; k++) {
      if (fiberKeyOf(els[k])) {
        r = findInFiberFrom(els[k]);
        if (r) return r;
        break; /* köke çıktık zaten; devamı aynı ağaç */
      }
    }
    return null;
  }

  /* ---------------- geometri yardımcıları ---------------- */
  function eachCoord(geom, cb) {
    if (!geom) return;
    function ring(r) { if (Array.isArray(r)) r.forEach(function (c) { if (Array.isArray(c) && c.length >= 2) cb(c[0], c[1]); }); }
    switch (geom.type) {
      case 'Point': cb(geom.coordinates[0], geom.coordinates[1]); break;
      case 'MultiPoint': case 'LineString': ring(geom.coordinates); break;
      case 'MultiLineString': case 'Polygon': (geom.coordinates || []).forEach(ring); break;
      case 'MultiPolygon': (geom.coordinates || []).forEach(function (p) { (p || []).forEach(ring); }); break;
      case 'GeometryCollection': (geom.geometries || []).forEach(function (g) { eachCoord(g, cb); }); break;
    }
  }
  function featuresBounds(features) {
    var minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity, n = 0;
    features.forEach(function (f) {
      eachCoord(f.geometry, function (lng, lat) {
        n++;
        if (lng < minLng) minLng = lng;
        if (lat < minLat) minLat = lat;
        if (lng > maxLng) maxLng = lng;
        if (lat > maxLat) maxLat = lat;
      });
    });
    return n ? { minLng: minLng, minLat: minLat, maxLng: maxLng, maxLat: maxLat } : null;
  }
  function featureBounds(f) { return featuresBounds([f]); }
  function geomAnchor(geom) {
    /* popup / uçuş için temsilî nokta (ilk koordinat; polygon'da merkez kabaca) */
    var pts = [];
    eachCoord(geom, function (lng, lat) { pts.push([lng, lat]); });
    if (!pts.length) return null;
    if (geom.type === 'Polygon' || geom.type === 'MultiPolygon') {
      var b = featuresBounds([{ geometry: geom }]);
      return [(b.minLng + b.maxLng) / 2, (b.minLat + b.maxLat) / 2];
    }
    return pts[0];
  }

  /* ---------------- popup ---------------- */
  var popupEl = null, popupState = null; /* {type, map, anchor:[lng,lat], _moveHandler} */
  function ensurePopup(container) {
    if (popupEl && popupEl.parentNode === container) return popupEl;
    closePopup();
    popupEl = document.createElement('div');
    popupEl.className = 'ckml-popup';
    popupEl.style.display = 'none';
    container.appendChild(popupEl);
    return popupEl;
  }
  function closePopup() {
    if (popupEl) { popupEl.style.display = 'none'; popupEl.innerHTML = ''; }
    if (popupState && popupState._moveHandler && popupState.map && popupState.map.off) {
      try { popupState.map.off(popupState.type === 'maplibre' ? 'move zoom' : 'move zoom zoomend', popupState._moveHandler); } catch (e) { void e; }
    }
    popupState = null;
  }
  function projectFor(type, map, lngLat) {
    if (type === 'leaflet') {
      var p = map.latLngToContainerPoint([lngLat[1], lngLat[0]]);
      return { x: p.x, y: p.y };
    }
    if (type === 'maplibre') {
      var p2 = map.project([lngLat[0], lngLat[1]]);
      return { x: p2.x, y: p2.y };
    }
    if (type === 'openlayers') {
      var view = map.getView();
      var center = view.getCenter();
      var res = view.getResolution() || 1;
      var size = map.getSize();
      var x = 111319.49 * lngLat[0], y = 111319.49 * Math.log(Math.tan(Math.PI / 4 + (lngLat[1] * Math.PI / 180) / 2));
      return { x: (x - center[0]) / res + size[0] / 2, y: size[1] / 2 - (y - center[1]) / res };
    }
    return null;
  }
  function mapContainerOf(type, map) {
    if (type === 'leaflet') return safe(function () { return map.getContainer(); });
    if (type === 'maplibre') return safe(function () { return map.getContainer(); });
    if (type === 'openlayers') return safe(function () { return map.getTarget(); }) || safe(function () { return map.getViewport(); });
    return null;
  }
  function positionPopup() {
    if (!popupState || !popupEl) return;
    var pt = projectFor(popupState.type, popupState.map, popupState.anchor);
    if (!pt) return;
    popupEl.style.left = pt.x + 'px';
    popupEl.style.top = pt.y + 'px';
  }
  function openPopup(type, map, feature, anchor, layerId) {
    var container = mapContainerOf(type, map);
    if (!container) return;
    if (!container.classList.contains('ckml-popup-host')) {
      container.classList.add('ckml-popup-host');
    }
    ensurePopup(container);
    var props = (feature && feature.properties) || {};
    var name = props.name || '(unnamed)';
    var rows = '';
    Object.keys(props).forEach(function (k) {
      if (['name', 'description', '_color', '_lineColor', '_fillColor', '_folder', '_index', '_styleUrl', '_strokeWidth', '_iconScale'].indexOf(k) !== -1) {
        return;
      }
      var v = props[k];
      if (v === '' || v == null) return;
      rows += '<tr><td><b>' + escapeHtml(k) + '</b></td><td>' + escapeHtml(String(v)) + '</td></tr>';
    });
    if (anchor) rows += '<tr><td><b>Coordinate</b></td><td>' + anchor[1].toFixed(6) + ', ' + anchor[0].toFixed(6) + '</td></tr>';
    popupEl.innerHTML =
      '<button type="button" class="ckml-popup-close" aria-label="Close">×</button>' +
      '<div class="ckml-popup-title">' + escapeHtml(name) + '</div>' +
      (props._folder ? '<div class="ckml-popup-folder">' + escapeHtml(String(props._folder)) + '</div>' : '') +
      (props.description ? '<div class="ckml-popup-desc">' + escapeHtml(String(props.description)) + '</div>' : '') +
      (rows ? '<table class="ckml-popup-table">' + rows + '</table>' : '');
    var descEl = popupEl.querySelector('.ckml-popup-desc');
    if (descEl) {
      /* uzun açıklama kaydırılırken harita yakınlaşmasın / kaymasın */
      ['wheel', 'mousedown', 'pointerdown', 'touchstart'].forEach(function (n) {
        descEl.addEventListener(n, function (ev) { ev.stopPropagation(); }, { passive: true });
      });
    }
    popupEl.style.display = 'block';
    var prevState = popupState;
    if (prevState && prevState._moveHandler && prevState.map && prevState.map.off) {
      try { prevState.map.off('move', prevState._moveHandler); } catch (e) { void e; }
    }
    popupState = { type: type, map: map, anchor: anchor, layerId: layerId };
    popupState._moveHandler = function () { positionPopup(); };
    if (map && map.on) { try { map.on(type === 'maplibre' ? 'move zoom' : 'move zoom zoomend', popupState._moveHandler); } catch (e) { void e; } }
    var closeBtn = popupEl.querySelector('.ckml-popup-close');
    if (closeBtn) closeBtn.addEventListener('click', function () { closePopup(); });
    positionPopup();
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- Leaflet katmanı (L namespace'i olmadan) ---------------- */
  var SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs) {
    var e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  /* Bu sayının üstünde nokta içeren katmanlar basit daire olarak çizilir */
  var MAX_MARKERS = 2000;
  function countPoints(features) {
    return features.reduce(function (n, f) {
      var g = f.geometry;
      return n + (g.type === 'Point' ? 1 : g.type === 'MultiPoint' ? g.coordinates.length : 0);
    }, 0);
  }
  /* Dış halka + delikler tek path'te; fill-rule=evenodd delikleri boş bırakır */
  function pathFromRings(map, rings) {
    return rings.map(function (r) { return 'M' + pathFromCoords(map, r) + 'Z'; }).join('');
  }
  function pathFromCoords(map, coords) {
    return coords.map(function (c) {
      var p = map.latLngToContainerPoint([c[1], c[0]]);
      return p.x.toFixed(1) + ',' + p.y.toFixed(1);
    }).join(' ');
  }

  function createLeafletLayer(rec) {
    var map = rec.map;
    /* ÖNEMLİ: Bu katman Leaflet'in map pane'i İÇİNE konmaz. Map pane pan/zoom
       sırasında CSS transform alır; içine çizersek konumlar iki kez kayar.
       Bunun yerine harita kapsayıcısına tam boyutlu bir katman koyarız ve
       konumları latLngToContainerPoint ile hesaplarız. */
    var container = document.createElement('div');
    container.className = 'ckml-leaflet-layer' + (rec.showLabels ? ' ckml-labels-on' : '');
    /* Uydu görüntüsü leaflet-overlay-pane içinde z-index 400'de; işaretçiler 401'de
       onun üstünde durur. Sitenin sağdaki harita düğmeleri styles.css'te 402'ye çekilir. */
    container.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:401;';

    var svg = svgEl('svg', { 'class': 'ckml-svg', style: 'position:absolute;left:0;top:0;overflow:visible;pointer-events:none;' });
    container.appendChild(svg);

    var useMarkers = countPoints(rec.features) <= MAX_MARKERS;
    var items = []; /* {feature, pathEl(s), markerEl, labelEl} */
    rec.features.forEach(function (f) {
      var props = f.properties || {};
      var item = { feature: f, paths: [], marker: null, label: null, circles: [] };
      var g = f.geometry;
      if (g.type === 'LineString') {
        var lp = svgEl('polyline', {
          fill: 'none', stroke: props._lineColor || props._color || '#d63a2f',
          'stroke-width': String(Math.max(1, props._strokeWidth || 2)), 'stroke-linejoin': 'round'
        });
        svg.appendChild(lp);
        item.paths.push({ el: lp, coords: g.coordinates });
      } else if (g.type === 'MultiLineString') {
        g.coordinates.forEach(function (line) {
          var p = svgEl('polyline', { fill: 'none', stroke: props._lineColor || props._color || '#d63a2f', 'stroke-width': '2' });
          svg.appendChild(p); item.paths.push({ el: p, coords: line });
        });
      } else if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
        (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).forEach(function (rings) {
          var poly = svgEl('path', {
            fill: props._fillColor || props._color || '#d63a2f', 'fill-opacity': '0.22', 'fill-rule': 'evenodd',
            stroke: props._lineColor || props._color || '#d63a2f', 'stroke-width': '2', 'stroke-linejoin': 'round'
          });
          svg.appendChild(poly);
          item.paths.push({ el: poly, rings: rings });
        });
      } else if (g.type === 'Point' || g.type === 'MultiPoint') {
        var pts = g.type === 'Point' ? [g.coordinates] : g.coordinates;
        item.pointCoords = pts;
      }
      if (item.pointCoords && useMarkers) {
        item.pointCoords.forEach(function (c, ci) {
          var m = document.createElement('button');
          m.type = 'button';
          m.className = 'ckml-marker';
          m.title = props.name || '';
          m.setAttribute('aria-label', props.name || 'point');
          m.style.background = props._color || '#d63a2f';
          m.innerHTML = '<span class="ckml-marker-dot"></span>';
          (function (coord) {
            m.addEventListener('click', function (ev) {
              ev.preventDefault(); ev.stopPropagation();
              openPopup('leaflet', map, f, [coord[0], coord[1]], rec.id);
              highlightLeaflet(item);
            });
          })(c);
          container.appendChild(m);
          /* Etiket her zaman oluşturulur; görünürlüğü .ckml-labels-on sınıfı yönetir */
          var lab = null;
          if (props.name) {
            lab = document.createElement('div');
            lab.className = 'ckml-label';
            lab.textContent = String(props.name).slice(0, 48);
            container.appendChild(lab);
          }
          item.markers = item.markers || [];
          item.markers.push({ el: m, label: lab, coord: c });
        });
      } else if (item.pointCoords) {
        item.pointCoords.forEach(function (c) {
          var cir = svgEl('circle', { r: '6', fill: props._color || '#d63a2f', stroke: '#fff', 'stroke-width': '2' });
          svg.appendChild(cir);
          item.circles.push({ el: cir, coord: c });
        });
      }
      items.push(item);
    });

    function highlightLeaflet(selected) {
      items.forEach(function (it) {
        (it.markers || []).forEach(function (mk) { mk.el.classList.toggle('ckml-marker-active', it === selected); });
      });
    }

    function redraw() {
      var size = safe(function () { return map.getSize(); }) || { x: 800, y: 600 };
      svg.setAttribute('width', size.x);
      svg.setAttribute('height', size.y);
      items.forEach(function (item) {
        item.paths.forEach(function (p) {
          safe(function () {
            if (p.rings) p.el.setAttribute('d', pathFromRings(map, p.rings));
            else p.el.setAttribute('points', pathFromCoords(map, p.coords));
          });
        });
        (item.markers || []).forEach(function (mk) {
          var pt = map.latLngToContainerPoint([mk.coord[1], mk.coord[0]]);
          mk.el.style.transform = 'translate(' + pt.x + 'px,' + pt.y + 'px) translate(-50%,-100%)';
          if (mk.label) mk.label.style.transform = 'translate(' + (pt.x + 9) + 'px,' + (pt.y - 14) + 'px)';
        });
        item.circles.forEach(function (ci) {
          var pt2 = map.latLngToContainerPoint([ci.coord[1], ci.coord[0]]);
          ci.el.setAttribute('cx', pt2.x); ci.el.setAttribute('cy', pt2.y);
        });
      });
    }

    var layer = {
      _ckmlId: rec.id,
      onAdd: function (m) {
        this._map = m;
        var cont = m.getContainer();
        if (container.parentNode !== cont) cont.appendChild(container);
        this._moveHandler = function () { redraw(); };
        this._zoomStartHandler = function () { container.style.visibility = 'hidden'; };
        this._zoomEndHandler = function () { container.style.visibility = ''; redraw(); };
        m.on('move', this._moveHandler);
        m.on('zoom', this._moveHandler);
        m.on('zoomend', this._zoomEndHandler);
        m.on('viewreset', this._moveHandler);
        m.on('resize', this._moveHandler);
        if (m._zoomAnimated) m.on('zoomstart', this._zoomStartHandler);
        redraw();
      },
      onRemove: function (m) {
        if (this._moveHandler) {
          m.off('move', this._moveHandler);
          m.off('zoom', this._moveHandler);
          m.off('zoomend', this._zoomEndHandler);
          m.off('viewreset', this._moveHandler);
          m.off('resize', this._moveHandler);
          if (this._zoomStartHandler) m.off('zoomstart', this._zoomStartHandler);
        }
        if (container.parentNode) container.remove();
        this._map = null;
      },
      redraw: redraw,
      setLabels: function (show) { container.classList.toggle('ckml-labels-on', !!show); },
      /* Leaflet Layer/Evented taklidi:
         Map.addLayer -> layer._layerAdd olayını kontrol eder; Layer._layerAdd
         de getEvents/onAdd/once bekler. Aşağıdakiler o sözleşmeyi karşılar. */
      _layerAdd: function (e) {
        var m = e && e.target;
        if (!m || !m.hasLayer || !m.hasLayer(this)) return;
        this._map = m;
        this._zoomAnimated = !!m._zoomAnimated;
        if (typeof this.getEvents === 'function') {
          var events = this.getEvents();
          if (events && Object.keys(events).length) m.on(events, this);
        }
        this.onAdd(m);
      },
      getEvents: function () { return {}; },
      fire: function () { return this; },
      once: function () { return this; },
      on: function () { return this; },
      off: function () { return this; }
    };
    rec._leafletLayer = layer;
    return layer;
  }

  function renderLeaflet(rec) {
    var layer = createLeafletLayer(rec);
    rec.map.addLayer(layer);
    rec._added = true;
  }

  /* ---------------- MapLibre katmanı ---------------- */
  function renderMaplibre(rec) {
    var map = rec.map;
    var id = rec.id.replace(/[^a-zA-Z0-9_-]/g, '');
    function doAdd() {
      if (map.getSource && map.getSource(id)) { try { map.removeLayer(id + '-fill'); } catch (e) { void e; } try { map.removeLayer(id + '-line'); } catch (e) { void e; } try { map.removeLayer(id + '-point'); } catch (e) { void e; } try { map.removeSource(id); } catch (e) { void e; } }
      map.addSource(id, { type: 'geojson', data: rec.geojson });
      var colorExpr = ['coalesce', ['get', '_color'], '#d63a2f'];
      try {
        map.addLayer({ id: id + '-fill', type: 'fill', source: id, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': colorExpr, 'fill-opacity': 0.25 } });
      } catch (e) { void e; }
      try {
        map.addLayer({ id: id + '-line', type: 'line', source: id, filter: ['any', ['==', ['geometry-type'], 'LineString'], ['==', ['geometry-type'], 'Polygon']], paint: { 'line-color': colorExpr, 'line-width': 2 } });
      } catch (e) { void e; }
      try {
        map.addLayer({ id: id + '-point', type: 'circle', source: id, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 7, 'circle-color': colorExpr, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
      } catch (e) { void e; }
      if (rec.showLabels) addGlLabels(map, id);
      var clickHandler = function (e) {
        if (!e.features || !e.features.length) return;
        var f = e.features[0];
        var anchor = e.lngLat ? [e.lngLat.lng, e.lngLat.lat] : geomAnchor(f.geometry);
        var feat = { type: 'Feature', geometry: f.geometry, properties: f.properties };
        /* properties MapLibre'da stringleşebilir; sayısal _index'i kurtar */
        openPopup('maplibre', map, feat, anchor, rec.id);
      };
      rec._glHandlers = [];
      [id + '-point', id + '-line', id + '-fill'].forEach(function (lid) {
        try { map.on('click', lid, clickHandler); rec._glHandlers.push([lid, clickHandler]); } catch (e) { void e; }
      });
      rec._added = true;
      post('rendered', { id: rec.id, mapType: 'maplibre', count: rec.features.length });
    }
    var loaded = safe(function () { return map.isStyleLoaded ? map.isStyleLoaded() : true; });
    if (loaded) doAdd();
    else if (map.once) {
      map.once('styledata', function () { doAdd(); });
      map.once('load', function () { if (!rec._added) doAdd(); });
      /* styledata hiç gelmezse yine de dene */
      setTimeout(function () { if (!rec._added) { try { doAdd(); } catch (e) { void e; } } }, 2500);
    } else doAdd();
  }

  function addGlLabels(map, id) {
    try {
      if (map.getLayer(id + '-label')) return;
      map.addLayer({
        id: id + '-label', type: 'symbol', source: id,
        filter: ['all', ['==', ['geometry-type'], 'Point'], ['has', 'name']],
        layout: {
          'text-field': ['get', 'name'], 'text-size': 11,
          'text-offset': [0, 1.4], 'text-anchor': 'top', 'text-max-width': 12
        },
        paint: { 'text-color': '#ffffff', 'text-halo-color': '#1c2733', 'text-halo-width': 1.5 }
      });
    } catch (e) { void e; }
  }

  function removeMaplibre(rec) {
    var map = rec.map;
    var id = rec.id.replace(/[^a-zA-Z0-9_-]/g, '');
    (rec._glHandlers || []).forEach(function (h) { try { map.off('click', h[0], h[1]); } catch (e) { void e; } });
    [id + '-label', id + '-fill', id + '-line', id + '-point'].forEach(function (lid) { try { if (map.getLayer(lid)) map.removeLayer(lid); } catch (e) { void e; } });
    try { if (map.getSource(id)) map.removeSource(id); } catch (e) { void e; }
  }

  /* ---------------- OpenLayers (window.ol varsa) ---------------- */
  function renderOpenLayers(rec) {
    var ol = window.ol;
    if (!ol) throw new Error('OpenLayers map found but the page\'s ol API is not accessible.');
    var map = rec.map;
    var viewProj = 'EPSG:3857';
    safe(function () { var p = map.getView().getProjection(); if (p && p.getCode) viewProj = p.getCode(); });
    var features = new ol.format.GeoJSON().readFeatures(rec.geojson, {
      dataProjection: 'EPSG:4326', featureProjection: viewProj
    });
    var source = new ol.source.Vector({ features: features });
    var layer = new ol.layer.Vector({
      source: source,
      style: function (feat) {
        var props = feat.getProperties();
        var color = props._color || '#d63a2f';
        var geom = feat.getGeometry();
        var gt = geom ? geom.getType() : '';
        if (gt.indexOf('Point') >= 0) {
          return new ol.style.Style({
            image: new ol.style.Circle({ radius: 7, fill: new ol.style.Fill({ color: color }), stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 }) })
          });
        }
        return new ol.style.Style({
          stroke: new ol.style.Stroke({ color: props._lineColor || color, width: 2 }),
          fill: new ol.style.Fill({ color: (props._fillColor || color) })
        });
      }
    });
    layer.set('ckmlId', rec.id);
    map.addLayer(layer);
    rec._olLayer = layer;
    /* tıklama -> popup (content tarafında overlay değil, burada basit) */
    rec._olClick = function (evt) {
      var hit = null;
      map.forEachFeatureAtPixel(evt.pixel, function (f, l) { if (l === layer) { hit = f; return true; } return false; });
      if (hit) {
        var props = hit.getProperties();
        var pt = evt.coordinate;
        /* 3857 -> 4326 kabaca */
        var lng = pt[0] / 111319.49;
        var lat = (2 * Math.atan(Math.exp(pt[1] / 111319.49)) - Math.PI / 2) * 180 / Math.PI;
        var feat = { type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [lng, lat] } };
        openPopup('openlayers', map, feat, [lng, lat], rec.id);
      }
    };
    map.on('singleclick', rec._olClick);
    rec._added = true;
  }
  function removeOpenLayers(rec) {
    try { rec.map.removeLayer(rec._olLayer); } catch (e) { void e; }
    try { rec.map.un('singleclick', rec._olClick); } catch (e) { void e; }
  }

  /* ---------------- katman kaydı / render ---------------- */
  var layers = new Map();
  var pending = new Map(); /* id -> {rec, startedAt} */

  function fitRecord(rec, targetBounds) {
    var b = targetBounds || featuresBounds(rec.features);
    if (!b) return;
    if (rec.type === 'leaflet') {
      rec.map.fitBounds([[b.minLat, b.minLng], [b.maxLat, b.maxLng]], { padding: [40, 40] });
    } else if (rec.type === 'maplibre') {
      rec.map.fitBounds([[b.minLng, b.minLat], [b.maxLng, b.maxLat]], { padding: 40 });
    } else if (rec.type === 'openlayers' && window.ol) {
      var view = rec.map.getView();
      var minx = 111319.49 * b.minLng, maxx = 111319.49 * b.maxLng;
      var miny = 111319.49 * Math.log(Math.tan(Math.PI / 4 + (b.minLat * Math.PI / 180) / 2));
      var maxy = 111319.49 * Math.log(Math.tan(Math.PI / 4 + (b.maxLat * Math.PI / 180) / 2));
      view.fit([minx, miny, maxx, maxy], { padding: [40, 40, 40, 40] });
    }
  }

  function doRender(rec) {
    if (rec.type === 'leaflet') renderLeaflet(rec);
    else if (rec.type === 'maplibre') renderMaplibre(rec);
    else if (rec.type === 'openlayers') renderOpenLayers(rec);
    if (rec.fit) safe(function () { fitRecord(rec); });
    if (rec.type !== 'maplibre') post('rendered', { id: rec.id, mapType: rec.type, count: rec.features.length });
  }

  function tryRender(rec) {
    var found = findMap();
    if (found) {
      rec.map = found.map;
      rec.type = found.type;
      layers.set(rec.id, rec);
      pending.delete(rec.id);
      try {
        doRender(rec);
      } catch (e) {
        post('error', { id: rec.id, message: 'Could not add the layer to the map: ' + (e && e.message ? e.message : e) });
      }
      return;
    }
    /* harita henüz yoksa 30 sn boyunca bekle */
    var p = pending.get(rec.id);
    if (!p) {
      p = { rec: rec, startedAt: Date.now() };
      pending.set(rec.id, p);
      post('searching', { id: rec.id });
    }
    if (Date.now() - p.startedAt > 30000) {
      pending.delete(rec.id);
      post('error', { id: rec.id, code: 'MAP_NOT_FOUND', message: 'Map not found. Try again after the page has loaded.' });
      return;
    }
    setTimeout(function () { if (pending.has(rec.id)) tryRender(rec); }, 700);
  }

  function removeLayer(id) {
    var rec = layers.get(id);
    if (!rec) { pending.delete(id); return false; }
    if (popupState && popupState.layerId === id) closePopup();
    try {
      if (rec.type === 'leaflet' && rec._leafletLayer) rec.map.removeLayer(rec._leafletLayer);
      else if (rec.type === 'maplibre') removeMaplibre(rec);
      else if (rec.type === 'openlayers') removeOpenLayers(rec);
    } catch (e) { void e; }
    layers.delete(id);
    return true;
  }

  function flyToFeature(id, index) {
    var rec = layers.get(id);
    if (!rec) {
      /* henüz render edilmemiş olabilir; pending kaydı ara */
      var p = pending.get(id);
      if (p) rec = p.rec;
    }
    if (!rec) return { ok: false, error: 'Layer not found' };
    var f = rec.features[index];
    if (!f) return { ok: false, error: 'Point not found' };
    var anchor = geomAnchor(f.geometry);
    var b = featureBounds(f);
    var isPoint = f.geometry.type === 'Point';
    if (rec.type === 'leaflet' && rec.map) {
      if (isPoint && anchor) {
        var z = safe(function () { return rec.map.getZoom(); }) || 10;
        rec.map.flyTo([anchor[1], anchor[0]], Math.max(z, 12));
      } else if (b) {
        rec.map.flyToBounds ? rec.map.flyToBounds([[b.minLat, b.minLng], [b.maxLat, b.maxLng]], { padding: [60, 60] })
          : rec.map.fitBounds([[b.minLat, b.minLng], [b.maxLat, b.maxLng]], { padding: [60, 60] });
      }
      setTimeout(function () { if (layers.get(id) === rec) openPopup('leaflet', rec.map, f, anchor, id); }, 350);
    } else if (rec.type === 'maplibre' && rec.map) {
      if (isPoint && anchor) rec.map.flyTo({ center: [anchor[0], anchor[1]], zoom: Math.max(safe(function () { return rec.map.getZoom(); }) || 10, 12) });
      else if (b) rec.map.fitBounds([[b.minLng, b.minLat], [b.maxLng, b.maxLat]], { padding: 60 });
      setTimeout(function () { if (layers.get(id) === rec) openPopup('maplibre', rec.map, f, anchor, id); }, 350);
    } else if (rec.type === 'openlayers' && rec.map) {
      safe(function () { fitRecord(rec, b); });
      setTimeout(function () { if (layers.get(id) === rec) openPopup('openlayers', rec.map, f, anchor, id); }, 350);
    } else {
      return { ok: false, error: 'Map is not ready' };
    }
    return { ok: true };
  }

  function diagnose() {
    var found = findInWindow();
    if (!found) {
      var containers = document.querySelectorAll('.leaflet-container, .maplibregl-map, .ol-viewport');
      if (containers.length) found = findInFiberFrom(containers[0]);
    }
    if (!found) found = findInFiberFrom(document.getElementById('root') || document.body);
    return found ? { ok: true, type: found.type } : { ok: false, type: null };
  }

  /* ---------------- mesaj dinleyici ---------------- */
  window.addEventListener('message', function (e) {
    if (e.origin !== window.location.origin) return;
    var d = e.data;
    if (!d || d.source !== 'ckml-panel-v1') return;
    if (TOKEN && d.token !== TOKEN) return;
    try {
      if (d.type === 'render') {
        var payload = d.payload || {};
        var rec = {
          id: payload.id,
          filename: payload.filename,
          geojson: payload.geojson,
          features: (payload.geojson && payload.geojson.features) || [],
          fit: payload.fit !== false,
          showLabels: !!payload.showLabels,
          map: null, type: null
        };
        if (layers.has(rec.id)) removeLayer(rec.id);
        pending.delete(rec.id);
        tryRender(rec);
      } else if (d.type === 'clear') {
        Array.from(layers.keys()).forEach(removeLayer);
        pending.clear();
        closePopup();
        post('cleared', {});
      } else if (d.type === 'remove') {
        removeLayer(d.payload && d.payload.id);
        post('cleared', { id: d.payload && d.payload.id });
      } else if (d.type === 'flyToFeature') {
        var r = flyToFeature(d.payload.id, d.payload.index);
        post('flyResult', { ok: r.ok, error: r.error || null });
      } else if (d.type === 'setLabels') {
        layers.forEach(function (rec) {
          rec.showLabels = !!d.payload.show;
          /* her katman kendi kapsayıcısının etiket sınıfını yönetir */
          if (rec.type === 'leaflet' && rec._leafletLayer) rec._leafletLayer.setLabels(rec.showLabels);
          if (rec.type === 'maplibre' && rec.map) {
            var lid = rec.id.replace(/[^a-zA-Z0-9_-]/g, '');
            safe(function () {
              if (rec.showLabels) addGlLabels(rec.map, lid);
              else if (rec.map.getLayer(lid + '-label')) rec.map.removeLayer(lid + '-label');
            });
          }
        });
      }
    } catch (err) {
      post('error', { message: String(err && err.message ? err.message : err) });
    }
  });

  window.__ckmlBridge = {
    findMap: findMap,
    classifyMap: classifyMap,
    diagnose: diagnose,
    layers: layers,
    render: function (recIn) {
      var rec = Object.assign({ fit: true }, recIn);
      rec.features = rec.geojson ? rec.geojson.features : (recIn.features || []);
      layers.set(rec.id, rec);
      pending.delete(rec.id);
      tryRender(rec);
      return rec;
    },
    flyToFeature: flyToFeature,
    removeLayer: removeLayer,
    version: '1.0.0'
  };

  post('ready', { version: '1.0.0' });
})();
