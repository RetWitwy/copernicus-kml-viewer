/* CKML Panel — content script (izolasyon dünyası).
   Panel arayüzü + dosya işleme + bridge iletişimi + overlay fallback. */
(function () {
  'use strict';
  if (window.__ckmlPanelInstalled) return;
  window.__ckmlPanelInstalled = true;

  var TOKEN = Math.random().toString(36).slice(2) + Date.now().toString(36);
  var layers = new Map(); /* id -> {name, geojson, features, stats} */
  var bridgeReady = false;
  var bridgeInjectTried = false;

  /* ---------------- DOM ---------------- */
  var root = document.createElement('div');
  root.id = 'ckml-root';
  root.innerHTML =
    '<button type="button" id="ckml-toggle" title="KML / GeoJSON panel">' +
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21s-7-5.6-7-11a7 7 0 1 1 14 0c0 5.4-7 11-7 11Z" fill="currentColor"/><circle cx="12" cy="10" r="2.6" fill="var(--ckml-icon-dot, #0b5fa5)"/></svg>' +
      '<span class="ckml-btn-full">KML / GeoJSON</span>' +
      '<span class="ckml-btn-short">KML</span>' +
    '</button>' +
    '<div id="ckml-panel" hidden>' +
      '<div class="ckml-panel-head">' +
        '<div class="ckml-panel-title">KML / GeoJSON Viewer</div>' +
        '<button type="button" id="ckml-close" title="Hide panel">×</button>' +
      '</div>' +
      '<div class="ckml-panel-body">' +
      '<label class="ckml-drop">' +
        '<input type="file" id="ckml-file" accept=".kml,.kmz,.geojson,.json,.xml" multiple hidden>' +
        '<span class="ckml-drop-main">Click to choose files</span>' +
        '<span class="ckml-drop-sub">or drag and drop files onto the page (.kml, .kmz, .geojson)</span>' +
      '</label>' +
      '<div class="ckml-options" id="ckml-options" hidden>' +
        '<label><span>Show labels</span><input type="checkbox" id="ckml-opt-labels"></label>' +
      '</div>' +
      '<div id="ckml-layers-wrap" hidden>' +
        '<div class="ckml-section-title">Layers</div>' +
        '<ul id="ckml-layers"></ul>' +
      '</div>' +
      '<div id="ckml-features-wrap" hidden>' +
        '<div class="ckml-section-title">Select Point</div>' +
        '<select id="ckml-feature-select"><option value="">Select Point</option></select>' +
        '<button type="button" id="ckml-go" class="ckml-btn" disabled>Go</button>' +
      '</div>' +
      '<div class="ckml-actions" id="ckml-actions" hidden>' +
        '<button type="button" id="ckml-clear" class="ckml-btn ckml-btn-danger">Clear</button>' +
      '</div>' +
      '<div id="ckml-status" role="status"></div>' +
      '</div>' +
    '</div>' +
    '<div id="ckml-drop-overlay" hidden>Drop the file here</div>';

  /* ---------------- butonu sitenin arama çubuğuna yerleştir ----------------
     Copernicus Browser'da #location-search-box sağa yaslı bir flex kutusudur;
     butonu ilk çocuk yapınca kutu sola doğru büyür, arama alanı yerinde kalır. */
  var dockObserver = null;
  /* Panel, butonun altına hizalanır; yandaki harita düğmelerini kapatmaz. */
  function positionRoot(toggle) {
    var rootEl = $('ckml-root');
    if (!rootEl) return;
    if (!toggle.classList.contains('ckml-docked')) {
      rootEl.style.top = '';
      rootEl.style.left = '';
      rootEl.style.right = '';
      delete rootEl.dataset.ckmlPos;
      return;
    }
    var r = toggle.getBoundingClientRect();
    var panelW = 318 + 16;
    var left = Math.max(8, Math.min(Math.round(r.left), window.innerWidth - panelW - 8));
    var top = Math.round(r.bottom + 6);
    var pos = left + ',' + top;
    if (rootEl.dataset.ckmlPos !== pos) {
      rootEl.dataset.ckmlPos = pos;
      rootEl.style.top = top + 'px';
      rootEl.style.left = left + 'px';
      rootEl.style.right = 'auto';
    }
  }
  function dockToggle() {
    var toggle = $('ckml-toggle');
    if (!toggle) return;
    var searchBox = document.getElementById('location-search-box');
    if (searchBox) {
      if (toggle.parentNode !== searchBox) searchBox.insertBefore(toggle, searchBox.firstChild);
      toggle.classList.add('ckml-docked');
    } else {
      toggle.classList.remove('ckml-docked');
      var rootEl = $('ckml-root');
      if (rootEl && toggle.parentNode !== rootEl) rootEl.insertBefore(toggle, rootEl.firstChild);
    }
    positionRoot(toggle);
  }
  function startDockObserver() {
    if (dockObserver || !document.body) return;
    dockObserver = new MutationObserver(function () { dockToggle(); });
    dockObserver.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', function () {
      var t = $('ckml-toggle');
      if (t) positionRoot(t);
    });
    dockToggle();
  }

  function mount() {
    if (document.body && !document.getElementById('ckml-root')) {
      document.body.appendChild(root);
    }
    startDockObserver();
  }
  mount();
  if (!document.getElementById('ckml-root')) {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  }

  function $(id) { return document.getElementById(id); }
  /* Elemanlara her erişimde taze arama: script body'den önce çalışsa bile çalışır */
  function setStatus(msg, isError) {
    var statusEl = $('ckml-status');
    if (statusEl) {
      statusEl.textContent = msg;
      statusEl.classList.toggle('ckml-status-error', !!isError);
    }
  }
  function setPanelOpen(open) {
    var panel = $('ckml-panel');
    if (!panel) return;
    panel.hidden = !open;
    var t = $('ckml-toggle');
    if (t) t.classList.toggle('ckml-toggle-active', open);
  }
  function isPanelOpen() {
    var panel = $('ckml-panel');
    return !!(panel && !panel.hidden);
  }

  /* ---------------- bridge iletişimi ---------------- */
  function ensureBridge() {
    if (bridgeInjectTried) return;
    bridgeInjectTried = true;
    try {
      var s = document.createElement('script');
      s.src = chrome.runtime.getURL('bridge.js');
      s.dataset.ckmlToken = TOKEN;
      s.onload = function () { s.remove(); };
      s.onerror = function () { setStatus('Could not load the bridge. Try reloading the extension.', true); };
      (document.head || document.documentElement).appendChild(s);
    } catch (e) {
      setStatus('Could not load the bridge: ' + e.message, true);
    }
  }
  /* Bridge henüz yüklenmemişken gönderilen mesajlar kaybolmasın diye kuyruk */
  var outbox = [];
  var forceFlushTimer = null;
  function sendToBridge(type, payload) {
    ensureBridge();
    outbox.push({ type: type, payload: payload || {} });
    flushOutbox(false);
    if (!bridgeReady) {
      if (forceFlushTimer) clearTimeout(forceFlushTimer);
      /* 'ready' mesajı hiç gelmezse (ör. bridge zaten önceden yüklüyse) yine de dene */
      forceFlushTimer = setTimeout(function () { flushOutbox(true); }, 1500);
    }
  }
  function flushOutbox(force) {
    if (!bridgeReady && !force) return;
    while (outbox.length) {
      var m = outbox.shift();
      try {
        window.postMessage({ source: 'ckml-panel-v1', token: TOKEN, type: m.type, payload: m.payload },
          window.location.origin);
      } catch (e) { void e; }
    }
  }

  window.addEventListener('message', function (e) {
    if (e.origin !== window.location.origin) return;
    var d = e.data;
    if (!d || d.source !== 'ckml-bridge-v1') return;
    if (d.token && d.token !== TOKEN) return;
    if (d.type === 'ready') {
      bridgeReady = true;
      flushOutbox(true);
    } else if (d.type === 'searching') {
      setStatus('Searching for map… If the page is loaded, this takes a few seconds.');
    } else if (d.type === 'rendered') {
      /* Başarı mesajı gösterilmez; katman listesi ve harita zaten sonucu gösterir */
      setStatus('');
      deactivateOverlay();
    } else if (d.type === 'error') {
      if (d.code === 'MAP_NOT_FOUND') {
        setStatus('Map instance not found; trying the fallback overlay…');
        activateOverlay();
      } else {
        setStatus(d.message || 'Something went wrong.', true);
      }
    } else if (d.type === 'cleared') {
      if (d.id) {
        layers.delete(d.id);
        refreshLayerList();
      } else {
        layers.clear();
        refreshLayerList();
        deactivateOverlay();
        setStatus('');
      }
    } else if (d.type === 'flyResult') {
      if (!d.ok) setStatus('Could not go to the point' + (d.error ? ': ' + d.error : '') + '.', true);
    }
  });

  /* ---------------- dosya işleme ---------------- */
  async function handleText(filename, text) {
    var parsed = window.CKMLParser.parseAny(text, filename);
    if (!parsed.geojson.features.length) throw new Error('No displayable features found in the file.');
    var id = 'ckml-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    layers.set(id, { name: filename, geojson: parsed.geojson, features: parsed.geojson.features });
    refreshLayerList();
    sendToBridge('render', {
      id: id,
      filename: filename,
      geojson: parsed.geojson,
      fit: true,
      showLabels: $('ckml-opt-labels') ? $('ckml-opt-labels').checked : false
    });
  }

  async function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    setPanelOpen(true);
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      try {
        var text;
        if (/\.kmz$/i.test(file.name)) {
          text = await window.CKMLParser.unzipKmz(await file.arrayBuffer());
        } else {
          text = await file.text();
        }
        await handleText(file.name, text);
      } catch (e) {
        setStatus('Could not read ' + file.name + ': ' + (e && e.message ? e.message : e), true);
      }
    }
  }

  function refreshLayerList() {
    layersVersion++;
    var ul = $('ckml-layers');
    var wrap = $('ckml-layers-wrap');
    var featWrap = $('ckml-features-wrap');
    var sel = $('ckml-feature-select');
    /* Seçenekler ve eylemler yalnızca en az bir katman varken görünür */
    var opts = $('ckml-options');
    var acts = $('ckml-actions');
    if (opts) opts.hidden = !layers.size;
    if (acts) acts.hidden = !layers.size;
    if (!ul) return;
    ul.innerHTML = '';
    if (sel) {
      sel.innerHTML = '<option value="">Select Point</option>';
      Array.from(layers.entries()).forEach(function (entry) {
        var id = entry[0], info = entry[1];
        info.features.forEach(function (f, idx) {
          var opt = document.createElement('option');
          opt.value = id + '|' + idx;
          opt.textContent = f.properties.name || ('#' + (idx + 1));
          sel.appendChild(opt);
        });
      });
    }
    if (!layers.size) {
      wrap.hidden = true;
      if (featWrap) featWrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    if (featWrap) featWrap.hidden = false;
    Array.from(layers.entries()).forEach(function (entry) {
      var id = entry[0], info = entry[1];
      var li = document.createElement('li');
      var label = document.createElement('span');
      label.className = 'ckml-layer-name';
      label.textContent = info.name + ' (' + info.features.length + ')';
      label.title = info.name;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ckml-layer-remove';
      btn.textContent = '×';
      btn.title = 'Remove layer';
      btn.addEventListener('click', function () {
        sendToBridge('remove', { id: id });
        layers.delete(id);
        refreshLayerList();
        if (!layers.size) deactivateOverlay();
      });
      li.appendChild(label);
      li.appendChild(btn);
      ul.appendChild(li);
    });
  }

  /* ---------------- overlay fallback ----------------
     Harita örneği yakalanamazsa URL'deki lat/lng/zoom ile
     Web Mercator projeksiyonuyla kendi işaretlerimizi çizeriz. */
  var MAX_MARKERS = 2000; /* üstünde basit daire çizilir (bridge.js ile aynı) */
  var overlay = null, overlayTimer = null;
  var overlayBody = null;   /* her çizimde yenilenen kısım; popup bunun dışında durur */
  var overlayKey = '';      /* son çizilen görünüm; değişmediyse yeniden çizilmez */
  var overlayPopup = null;  /* {el, info, coord} */
  var layersVersion = 0;
  function overlayContainer() {
    return document.querySelector('.leaflet-container') ||
      document.querySelector('.maplibregl-map') ||
      document.querySelector('.ol-viewport') ||
      (document.querySelector('canvas') ? document.querySelector('canvas').parentElement : null);
  }
  function mercatorXY(lng, lat, zoom) {
    var size = 256 * Math.pow(2, zoom);
    var x = (lng + 180) / 360 * size;
    var latRad = lat * Math.PI / 180;
    var y = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * size;
    return { x: x, y: y };
  }
  function parseViewParams() {
    try {
      var q = new URLSearchParams(window.location.search);
      var lat = parseFloat(q.get('lat')), lng = parseFloat(q.get('lng')), zoom = parseFloat(q.get('zoom'));
      if (isFinite(lat) && isFinite(lng) && isFinite(zoom)) return { lat: lat, lng: lng, zoom: zoom };
    } catch (e) { void e; }
    return null;
  }
  function activateOverlay() {
    if (deactivateOverlay._active) return;
    var cont = overlayContainer();
    if (!cont) {
      setStatus('Map container not found either. Make sure the page is fully loaded.', true);
      return;
    }
    deactivateOverlay._active = true;
    var host = cont;
    var cs = getComputedStyle(host);
    if (cs.position === 'static') host.style.position = 'relative';
    overlay = document.createElement('div');
    overlay.className = 'ckml-overlay';
    overlayBody = document.createElement('div');
    overlay.appendChild(overlayBody);
    overlayKey = '';
    host.appendChild(overlay);
    drawOverlay();
    overlayTimer = setInterval(drawOverlay, 350);
    setStatus('Map instance not captured; fallback view active (synced with the URL position).');
  }
  function deactivateOverlay() {
    deactivateOverlay._active = false;
    if (overlayTimer) { clearInterval(overlayTimer); overlayTimer = null; }
    if (overlay && overlay.parentNode) overlay.remove();
    overlay = null;
    overlayBody = null;
    overlayPopup = null;
  }
  function closeOverlayPopup() {
    if (overlayPopup) overlayPopup.el.remove();
    overlayPopup = null;
  }
  function drawOverlay() {
    if (!overlay || !layers.size) return;
    var view = parseViewParams();
    if (!view) return;
    var host = overlay.parentElement;
    var w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    var labelsChk = $('ckml-opt-labels');
    var showLabels = !!(labelsChk && labelsChk.checked);
    var key = [view.lat, view.lng, view.zoom, w, h, showLabels, layersVersion].join('|');
    if (key === overlayKey) return;
    overlayKey = key;
    var center = mercatorXY(view.lng, view.lat, view.zoom);
    overlayBody.innerHTML = '';
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', w); svg.setAttribute('height', h);
    svg.setAttribute('class', 'ckml-svg');
    svg.style.cssText = 'position:absolute;left:0;top:0;overflow:visible;pointer-events:none;';
    function toScreen(lng, lat) {
      var p = mercatorXY(lng, lat, view.zoom);
      return { x: p.x - center.x + w / 2, y: p.y - center.y + h / 2 };
    }
    function ptsStr(coords) {
      return coords.map(function (c) { var s = toScreen(c[0], c[1]); return s.x.toFixed(1) + ',' + s.y.toFixed(1); }).join(' ');
    }
    function ringsPath(rings) {
      return rings.map(function (r) { return 'M' + ptsStr(r) + 'Z'; }).join('');
    }
    var popupLayerAlive = false;
    layers.forEach(function (info) {
      if (overlayPopup && overlayPopup.info === info) popupLayerAlive = true;
      var pointCount = info.features.reduce(function (n, f) {
        var g = f.geometry;
        return n + (g.type === 'Point' ? 1 : g.type === 'MultiPoint' ? g.coordinates.length : 0);
      }, 0);
      info.features.forEach(function (f) {
        var props = f.properties || {};
        var g = f.geometry;
        function mk(tag, attrs) {
          var e = document.createElementNS(svgNS, tag);
          Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
          svg.appendChild(e); return e;
        }
        if (g.type === 'LineString') mk('polyline', { points: ptsStr(g.coordinates), fill: 'none', stroke: props._lineColor || props._color || '#d63a2f', 'stroke-width': 2 });
        else if (g.type === 'MultiLineString') g.coordinates.forEach(function (l) { mk('polyline', { points: ptsStr(l), fill: 'none', stroke: props._color || '#d63a2f', 'stroke-width': 2 }); });
        else if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
          (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).forEach(function (rings) {
            mk('path', { d: ringsPath(rings), fill: props._color || '#d63a2f', 'fill-opacity': 0.25, 'fill-rule': 'evenodd', stroke: props._color || '#d63a2f', 'stroke-width': 2 });
          });
        }
        else if (g.type === 'Point' || g.type === 'MultiPoint') {
          var pts = g.type === 'Point' ? [g.coordinates] : g.coordinates;
          pts.forEach(function (c) {
            var s = toScreen(c[0], c[1]);
            if (pointCount > MAX_MARKERS) {
              mk('circle', { cx: s.x.toFixed(1), cy: s.y.toFixed(1), r: 6, fill: props._color || '#d63a2f', stroke: '#fff', 'stroke-width': 2 });
              return;
            }
            var m = document.createElement('button');
            m.type = 'button'; m.className = 'ckml-marker';
            m.title = props.name || '';
            m.style.background = props._color || '#d63a2f';
            m.style.transform = 'translate(' + s.x + 'px,' + s.y + 'px) translate(-50%,-100%)';
            m.innerHTML = '<span class="ckml-marker-dot"></span>';
            m.addEventListener('click', function (ev) {
              ev.preventDefault(); ev.stopPropagation();
              showOverlayPopup(info, f, c, s);
            });
            overlayBody.appendChild(m);
            if (showLabels && props.name) {
              var lab = document.createElement('div');
              lab.className = 'ckml-label';
              lab.style.display = 'block';
              lab.style.transform = 'translate(' + (s.x + 10) + 'px,' + (s.y - 15) + 'px)';
              lab.textContent = String(props.name).slice(0, 48);
              overlayBody.appendChild(lab);
            }
          });
        }
      });
    });
    overlayBody.appendChild(svg);
    if (overlayPopup && !popupLayerAlive) closeOverlayPopup();
    if (overlayPopup) {
      var ps = toScreen(overlayPopup.coord[0], overlayPopup.coord[1]);
      overlayPopup.el.style.left = ps.x + 'px';
      overlayPopup.el.style.top = ps.y + 'px';
    }
  }
  function showOverlayPopup(info, feature, coord, screen) {
    closeOverlayPopup();
    var props = feature.properties || {};
    var pop = document.createElement('div');
    pop.className = 'ckml-popup';
    pop.style.left = screen.x + 'px';
    pop.style.top = screen.y + 'px';
    var rows = '<tr><td><b>Coordinate</b></td><td>' + coord[1].toFixed(6) + ', ' + coord[0].toFixed(6) + '</td></tr>';
    Object.keys(props).forEach(function (k) {
      if (['name', 'description', '_color', '_lineColor', '_fillColor', '_index', '_styleUrl', '_strokeWidth', '_iconScale'].indexOf(k) >= 0) return;
      if (!props[k]) return;
      rows += '<tr><td><b>' + k.replace(/</g, '&lt;') + '</b></td><td>' + String(props[k]).replace(/</g, '&lt;') + '</td></tr>';
    });
    pop.innerHTML = '<button type="button" class="ckml-popup-close">×</button>' +
      '<div class="ckml-popup-title">' + String(props.name || '(unnamed)').replace(/</g, '&lt;') + '</div>' +
      '<div class="ckml-popup-desc" hidden></div>' +
      '<table class="ckml-popup-table">' + rows + '</table>';
    if (props.description) {
      var desc = pop.querySelector('.ckml-popup-desc');
      desc.textContent = String(props.description);
      desc.hidden = false;
      ['wheel', 'mousedown', 'pointerdown', 'touchstart'].forEach(function (n) {
        desc.addEventListener(n, function (ev) { ev.stopPropagation(); }, { passive: true });
      });
    }
    pop.querySelector('.ckml-popup-close').addEventListener('click', closeOverlayPopup);
    overlay.appendChild(pop);
    overlayPopup = { el: pop, info: info, coord: coord };
  }

  /* ---------------- olaylar ---------------- */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('#ckml-toggle')) {
      ensureBridge();
      setPanelOpen(!isPanelOpen());
    } else if (t.closest('#ckml-close')) {
      setPanelOpen(false);
    } else if (t.closest('#ckml-clear')) {
      sendToBridge('clear', {});
      if (layers.size) { layers.clear(); refreshLayerList(); }
      deactivateOverlay();
    } else if (t.closest('#ckml-go')) {
      goToSelected();
    }
  });

  function goToSelected() {
    var sel = $('ckml-feature-select');
    if (!sel || !sel.value) return;
    var parts = sel.value.split('|');
    var id = parts[0], idx = parseInt(parts[1], 10);
    if (!layers.has(id)) return;
    if (deactivateOverlay._active) {
      /* overlay modunda: URL'i güncelle */
      var info = layers.get(id);
      var f = info.features[idx];
      if (!f) return;
      var c = f.geometry.type === 'Point' ? f.geometry.coordinates : null;
      if (!c) {
        var all = [];
        (function collect(g) {
          if (!g) return;
          if (g.coordinates && Array.isArray(g.coordinates[0])) {
            /* kabaca ilk köşe */
            var arr = g.coordinates;
            while (Array.isArray(arr[0]) && arr.length) arr = arr[0];
            if (Array.isArray(arr) && arr.length >= 2) all.push(arr);
          }
          (g.geometries || []).forEach(collect);
        })(f.geometry);
        c = all[0];
      }
      if (c) {
        try {
          var q = new URLSearchParams(window.location.search);
          q.set('lat', String(c[1])); q.set('lng', String(c[0])); q.set('zoom', '11');
          history.replaceState({}, '', window.location.pathname + '?' + q.toString() + window.location.hash);
          drawOverlay();
          setStatus('Point: ' + (f.properties.name || ''));
        } catch (e) { setStatus('Could not go: ' + e.message, true); }
      }
      return;
    }
    sendToBridge('flyToFeature', { id: id, index: idx });
  }

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t) return;
    if (t.id === 'ckml-file' && t.files && t.files.length) {
      handleFiles(t.files);
      t.value = '';
    } else if (t.id === 'ckml-opt-labels') {
      sendToBridge('setLabels', { show: t.checked });
      if (deactivateOverlay._active) drawOverlay();
    } else if (t.id === 'ckml-feature-select') {
      var go = $('ckml-go');
      if (go) go.disabled = !t.value;
    }
  });

  /* sürükle-bırak */
  var dragDepth = 0;
  document.addEventListener('dragenter', function (e) {
    if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) {
      dragDepth++;
      var ov = $('ckml-drop-overlay');
      if (ov) ov.hidden = false;
    }
  });
  document.addEventListener('dragleave', function () {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) { var ov = $('ckml-drop-overlay'); if (ov) ov.hidden = true; }
  });
  document.addEventListener('dragover', function (e) {
    if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) e.preventDefault();
  });
  document.addEventListener('drop', function (e) {
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
      e.preventDefault();
      dragDepth = 0;
      var ov = $('ckml-drop-overlay');
      if (ov) ov.hidden = true;
      handleFiles(e.dataTransfer.files);
    }
  }, true);

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') setPanelOpen(false);
  });

  /* popup.html'den mesajlar */
  if (window.chrome && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      void sender;
      if (!msg || msg.type !== 'ckml-action') return false;
      ensureBridge();
      if (msg.action === 'toggle') {
        var willOpen = !isPanelOpen();
        setPanelOpen(willOpen);
        sendResponse({ ok: true, open: willOpen, layers: layers.size });
      } else if (msg.action === 'clear') {
        sendToBridge('clear', {});
        layers.clear(); refreshLayerList(); deactivateOverlay();
        sendResponse({ ok: true });
      }
      return false;
    });
  }

  /* ilk açılışta bridge'i ısıt (harita hemen bulunsun) */
  ensureBridge();
})();
