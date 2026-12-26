/* CKMLParser — KML / KMZ / GeoJSON ayrıştırıcı (bağımlılıksız)
   Tarayıcının DOMParser + DecompressionStream API'lerini kullanır. */
(function () {
  'use strict';

  function localName(el) {
    return (el && (el.localName || el.tagName || '')).replace(/^.*:/, '').toLowerCase();
  }
  function children(el) {
    return el && el.children ? Array.prototype.slice.call(el.children) : [];
  }
  function childEls(el, name) {
    return children(el).filter(function (c) { return localName(c) === name.toLowerCase(); });
  }
  function childEl(el, name) {
    var r = childEls(el, name);
    return r.length ? r[0] : null;
  }
  function childText(el, name) {
    var c = childEl(el, name);
    return c ? (c.textContent || '').trim() : '';
  }

  /* KML rengi: aabbggrr (8 hex) veya bbggrr (6 hex) -> CSS #rrggbb */
  function kmlColorToCss(v) {
    if (!v) return null;
    var hex = String(v).trim().toLowerCase().replace('#', '');
    if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(hex)) return null;
    var rr, gg, bb;
    if (hex.length === 8) { rr = hex.slice(6, 8); gg = hex.slice(4, 6); bb = hex.slice(2, 4); }
    else { bb = hex.slice(0, 2); gg = hex.slice(2, 4); rr = hex.slice(4, 6); }
    return '#' + rr + gg + bb;
  }

  function parseCoordTuples(text) {
    var out = [];
    if (!text) return out;
    String(text).trim().split(/\s+/).forEach(function (tok) {
      if (!tok) return;
      var p = tok.split(',');
      var lng = parseFloat(p[0]), lat = parseFloat(p[1]);
      if (!isFinite(lng) || !isFinite(lat)) return;
      var alt = p.length > 2 ? parseFloat(p[2]) : undefined;
      out.push(isFinite(alt) ? [lng, lat, alt] : [lng, lat]);
    });
    return out;
  }

  /* Açıklamalar çoğunlukla HTML'dir (CDATA). DOMParser belgesi etkisizdir:
     betik çalışmaz, resim indirilmez; yalnızca düz metin alınır. */
  function htmlToText(v) {
    var s = String(v == null ? '' : v);
    if (/<\/?[a-z][^<>]*>|<!--|&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/i.test(s)) {
      s = s.replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6]|table|ul|ol)>/gi, '$&\n').replace(/<\/t[dh]>/gi, '$& ');
      var body = new DOMParser().parseFromString('<!doctype html><body>' + s, 'text/html').body;
      Array.prototype.forEach.call(body.querySelectorAll('script, style'), function (el) { el.remove(); });
      s = body.textContent || '';
    }
    return s.replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\r?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function parseStyleEl(styleEl) {
    var s = { color: null, lineColor: null, fillColor: null, strokeWidth: null, iconScale: null };
    if (!styleEl) return s;
    var icon = childEl(styleEl, 'IconStyle');
    if (icon) {
      s.color = kmlColorToCss(childText(icon, 'color'));
      var sc = parseFloat(childText(icon, 'scale'));
      if (isFinite(sc)) s.iconScale = sc;
    }
    var line = childEl(styleEl, 'LineStyle');
    if (line) {
      s.lineColor = kmlColorToCss(childText(line, 'color'));
      var w = parseFloat(childText(line, 'width'));
      if (isFinite(w)) s.strokeWidth = w;
    }
    var poly = childEl(styleEl, 'PolyStyle');
    if (poly) {
      s.fillColor = kmlColorToCss(childText(poly, 'color'));
    }
    return s;
  }

  function collectStyles(root) {
    var map = {};
    var all = root.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) {
      var ln = localName(all[i]);
      if (ln === 'style' && all[i].getAttribute('id')) {
        map[all[i].getAttribute('id')] = parseStyleEl(all[i]);
      } else if (ln === 'stylemap' && all[i].getAttribute('id')) {
        var pairs = {};
        childEls(all[i], 'pair').forEach(function (pair) {
          pairs[childText(pair, 'key')] = childText(pair, 'styleurl');
        });
        map[all[i].getAttribute('id')] = { __styleMap: pairs };
      }
    }
    return map;
  }

  function resolveStyle(ref, styleMap, seen) {
    if (!ref) return {};
    var id = String(ref);
    var hashIdx = id.indexOf('#');
    if (hashIdx >= 0) id = id.slice(hashIdx + 1);
    if (!id || seen[id]) return {};
    seen[id] = true;
    var st = styleMap[id];
    if (!st) return {};
    if (st.__styleMap) {
      var next = st.__styleMap.normal || st.__styleMap[''] || '';
      return resolveStyle(next, styleMap, seen);
    }
    return st;
  }

  function extendedData(pm) {
    var props = {};
    childEls(pm, 'extendeddata').forEach(function (ed) {
      childEls(ed, 'data').forEach(function (d) {
        var name = d.getAttribute('name');
        if (name) props[name] = childText(d, 'value');
      });
      childEls(ed, 'simpledata').forEach(function (d) {
        var name = d.getAttribute('name');
        if (name) props[name] = (d.textContent || '').trim();
      });
      childEls(ed, 'schemadata').forEach(function (d) {
        childEls(d, 'simpledata').forEach(function (sd) {
          var name = sd.getAttribute('name');
          if (name) props[name] = (sd.textContent || '').trim();
        });
      });
    });
    return props;
  }

  function geometriesOf(container, out) {
    children(container).forEach(function (c) {
      var ln = localName(c);
      var coordsEl, tuples;
      if (ln === 'point') {
        coordsEl = childEl(c, 'coordinates');
        tuples = parseCoordTuples(coordsEl ? coordsEl.textContent : '');
        if (tuples.length) out.push({ type: 'Point', coordinates: tuples[0] });
      } else if (ln === 'linestring' || ln === 'linearring') {
        coordsEl = childEl(c, 'coordinates');
        tuples = parseCoordTuples(coordsEl ? coordsEl.textContent : '');
        if (tuples.length > 1) out.push({ type: 'LineString', coordinates: tuples });
        else if (tuples.length === 1) out.push({ type: 'Point', coordinates: tuples[0] });
      } else if (ln === 'polygon') {
        function ring(name) {
          var b = childEl(c, name);
          if (!b) return null;
          var lr = childEl(b, 'linearring');
          if (!lr) return null;
          var ce = childEl(lr, 'coordinates');
          var t = parseCoordTuples(ce ? ce.textContent : '');
          return t.length > 2 ? t : null;
        }
        var outer = ring('outerboundaryis');
        if (outer) {
          var rings = [outer];
          childEls(c, 'innerboundaryis').forEach(function (b) {
            var lr = childEl(b, 'linearring');
            if (!lr) return;
            var ce = childEl(lr, 'coordinates');
            var t = parseCoordTuples(ce ? ce.textContent : '');
            if (t.length > 2) rings.push(t);
          });
          out.push({ type: 'Polygon', coordinates: rings });
        }
      } else if (ln === 'multigeometry') {
        geometriesOf(c, out);
      }
    });
    return out;
  }

  function parseKML(text, filename) {
    var doc = new DOMParser().parseFromString(text, 'text/xml');
    var err = doc.getElementsByTagName('parsererror')[0];
    if (err) throw new Error('Could not parse KML: ' + (err.textContent || '').slice(0, 200));
    var root = doc.documentElement;
    if (localName(root) !== 'kml') throw new Error('This does not look like a KML file (root element: ' + localName(root) + ').');

    var styleMap = collectStyles(root);
    var docName = '';
    var docEl = childEl(root, 'document');
    if (docEl) docName = childText(docEl, 'name');
    if (!docName) docName = filename || 'KML file';

    var features = [];
    var skipped = 0;

    /* Bir öğe ancak tüm üst klasörleri de görünürse görünür (KML <visibility>) */
    function walk(node, folderStack, parentHidden) {
      children(node).forEach(function (c) {
        var ln = localName(c);
        var hidden = parentHidden || childText(c, 'visibility') === '0';
        if (ln === 'folder') {
          var fn = childText(c, 'name');
          walk(c, fn ? folderStack.concat([fn]) : folderStack, hidden);
        } else if (ln === 'placemark') {
          if (hidden) { skipped++; return; }
          var geoms = geometriesOf(c, []).filter(validKmlGeometry);
          if (!geoms.length) { skipped++; return; }
          /* kopya: satır içi stil, paylaşılan stili değiştirmemeli */
          var style = Object.assign({}, resolveStyle(childText(c, 'styleurl'), styleMap, {}));
          var inline = childEl(c, 'style') || childEl(c, 'stylemap');
          if (inline) {
            var is = parseStyleEl(inline);
            Object.keys(is).forEach(function (k) { if (is[k] != null) style[k] = is[k]; });
          }
          var name = childText(c, 'name') || '(unnamed)';
          var descEl = childEl(c, 'description');
          var description = !descEl ? '' :
            htmlToText(descEl.children.length ? descEl.innerHTML : descEl.textContent);
          var props = {
            name: name,
            description: description,
            _folder: folderStack.join(' / '),
            _styleUrl: childText(c, 'styleurl') || ''
          };
          var ed = extendedData(c);
          Object.keys(ed).forEach(function (k) { if (ed[k] !== '') props[k] = ed[k]; });
          ['address', 'phoneNumber', 'snippet'].forEach(function (k) {
            var v = childText(c, k);
            if (v) props[k] = v;
          });
          var color = style.color || style.lineColor || style.fillColor || '#d63a2f';
          props._color = color;
          if (style.lineColor) props._lineColor = style.lineColor;
          if (style.fillColor) props._fillColor = style.fillColor;
          if (style.strokeWidth != null) props._strokeWidth = style.strokeWidth;
          if (style.iconScale != null) props._iconScale = style.iconScale;

          geoms.forEach(function (g) {
            features.push({
              type: 'Feature',
              geometry: g,
              properties: JSON.parse(JSON.stringify(props))
            });
          });
        } else if (ln === 'document' || ln === 'kml') {
          walk(c, folderStack, hidden);
        }
        /* GroundOverlay / NetworkLink bilinçli olarak atlanır */
      });
    }
    walk(root, [], false);

    return wrap(features, docName, skipped, Object.keys(styleMap).length);
  }

  function validCoord(c) {
    return Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]) &&
      Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;
  }
  /* KML'de 180° meridyenini aşan çizgiler 180'den büyük boylamla yazılabiliyor; onlara izin ver */
  function validKmlGeometry(g) {
    var coords = g.type === 'Point' ? [g.coordinates] :
      g.type === 'Polygon' ? [].concat.apply([], g.coordinates) : g.coordinates;
    return coords.every(function (c) { return Math.abs(c[0]) <= 360 && Math.abs(c[1]) <= 90; });
  }
  function validGeometry(g) {
    if (!g || !g.type) return false;
    function ringOk(r) { return Array.isArray(r) && r.length >= 2 && r.every(validCoord); }
    switch (g.type) {
      case 'Point': return validCoord(g.coordinates);
      case 'MultiPoint': case 'LineString': return ringOk(g.coordinates);
      case 'MultiLineString': case 'Polygon':
        return Array.isArray(g.coordinates) && g.coordinates.length > 0 && g.coordinates.every(ringOk);
      case 'MultiPolygon':
        return Array.isArray(g.coordinates) && g.coordinates.length > 0 &&
          g.coordinates.every(function (p) { return Array.isArray(p) && p.length > 0 && p.every(ringOk); });
      case 'GeometryCollection':
        return Array.isArray(g.geometries) && g.geometries.some(validGeometry);
      default: return false;
    }
  }

  function normalizeGeoJSON(obj, filename) {
    var raw = [];
    if (Array.isArray(obj)) {
      obj.forEach(function (o) { raw.push({ type: 'Feature', geometry: o, properties: {} }); });
    } else if (obj && obj.type === 'FeatureCollection') {
      raw = obj.features || [];
    } else if (obj && obj.type === 'Feature') {
      raw = [obj];
    } else if (obj && obj.type) {
      raw = [{ type: 'Feature', geometry: obj, properties: {} }];
    } else {
      throw new Error('Unrecognized GeoJSON (expected FeatureCollection / Feature / geometry).');
    }
    var features = [], skipped = 0;
    raw.forEach(function (f) {
      if (!f || !validGeometry(f.geometry)) { skipped++; return; }
      /* GeometryCollection'ı tek tek feature'a aç */
      if (f.geometry.type === 'GeometryCollection') {
        (f.geometry.geometries || []).forEach(function (g) {
          if (validGeometry(g)) features.push(mkFeature(g, f.properties || {}));
          else skipped++;
        });
        return;
      }
      features.push(mkFeature(f.geometry, f.properties || {}));
    });
    return wrap(features, filename || 'GeoJSON', skipped, 0);
  }

  function mkFeature(geometry, propsIn) {
    var props = {};
    Object.keys(propsIn).forEach(function (k) { props[k] = propsIn[k]; });
    if (!props.name) {
      var cand = ['title', 'Name', 'name:en', 'NAME', 'label'];
      for (var i = 0; i < cand.length; i++) {
        if (props[cand[i]]) { props.name = String(props[cand[i]]); break; }
      }
    }
    if (!props.name) props.name = '(unnamed)';
    if (!props.description) {
      /* kullanılan alanı sil ki popup'ta iki kez görünmesin */
      var descKey = ['desc', 'DESCRIPTION', 'aciklama'].find(function (k) { return props[k]; });
      props.description = descKey ? props[descKey] : '';
      if (descKey) delete props[descKey];
    }
    props.description = htmlToText(
      typeof props.description === 'object' ? JSON.stringify(props.description) : props.description);
    var color = props._color || props.color || props.fill || props.colour ||
      props['marker-color'] || props.stroke || null;
    if (color && /^#[0-9a-fA-F]{3,8}$/.test(String(color))) props._color = String(color).slice(0, 7);
    else if (color && /^[a-zA-Z]+$/.test(String(color))) props._color = String(color);
    else if (!props._color) props._color = '#d63a2f';
    if (props.fill && /^#[0-9a-fA-F]{3,8}$/.test(String(props.fill))) props._fillColor = String(props.fill).slice(0, 7);
    if (props.stroke && /^#[0-9a-fA-F]{3,8}$/.test(String(props.stroke))) props._lineColor = String(props.stroke).slice(0, 7);
    if (!props._folder) props._folder = String(props.folder || props.category || props._styleUrl || '');
    return { type: 'Feature', geometry: geometry, properties: props };
  }

  function computeStats(features) {
    var s = { total: features.length, points: 0, lines: 0, polygons: 0, collections: 0 };
    features.forEach(function (f) {
      var t = f.geometry.type;
      if (t === 'Point' || t === 'MultiPoint') s.points++;
      else if (t === 'LineString' || t === 'MultiLineString') s.lines++;
      else if (t === 'Polygon' || t === 'MultiPolygon') s.polygons++;
      else s.collections++;
    });
    return s;
  }

  function wrap(features, docName, skipped, styleCount) {
    features.forEach(function (f, i) { f.properties._index = i; });
    return {
      geojson: { type: 'FeatureCollection', features: features },
      docName: docName,
      stats: computeStats(features),
      skipped: skipped || 0,
      styleCount: styleCount || 0
    };
  }

  function parseAny(text, filename) {
    var trimmed = String(text || '').replace(/^\s+/, '');
    var lower = String(filename || '').toLowerCase();
    if (lower.endsWith('.geojson') || lower.endsWith('.json') || lower.endsWith('.topojson')) {
      return normalizeGeoJSON(JSON.parse(text), filename);
    }
    if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
      return normalizeGeoJSON(JSON.parse(text), filename);
    }
    if (trimmed.charAt(0) === '<' || lower.endsWith('.kml') || lower.endsWith('.xml')) {
      return parseKML(text, filename);
    }
    /* içerikten tahmin et */
    try { return normalizeGeoJSON(JSON.parse(text), filename); } catch (e) { void e; }
    return parseKML(text, filename);
  }

  /* ---- KMZ (zip) açma: End-of-Central-Directory üzerinden .kml bul ---- */
  async function unzipKmz(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var dv = new DataView(arrayBuffer);
    /* EOCD'yi sondan tara */
    var eocd = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Could not open KMZ: zip directory not found.');
    var cdCount = dv.getUint16(eocd + 10, true);
    var cdOffset = dv.getUint32(eocd + 16, true);
    var entries = [];
    var p = cdOffset;
    for (var n = 0; n < cdCount; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      var method = dv.getUint16(p + 10, true);
      var compSize = dv.getUint32(p + 20, true);
      var nameLen = dv.getUint16(p + 28, true);
      var extraLen = dv.getUint16(p + 30, true);
      var commentLen = dv.getUint16(p + 32, true);
      var localOff = dv.getUint32(p + 42, true);
      var name = new TextDecoder().decode(bytes.slice(p + 46, p + 46 + nameLen));
      entries.push({ name: name, method: method, compSize: compSize, localOff: localOff });
      p += 46 + nameLen + extraLen + commentLen;
    }
    var kmlEntry = entries.find(function (e) { return /\.kml$/i.test(e.name); }) || entries[0];
    if (!kmlEntry) throw new Error('No KML file found inside the KMZ.');
    var lp = kmlEntry.localOff;
    if (dv.getUint32(lp, true) !== 0x04034b50) throw new Error('The KMZ looks corrupted (no local header).');
    var lNameLen = dv.getUint16(lp + 26, true);
    var lExtraLen = dv.getUint16(lp + 28, true);
    var dataStart = lp + 30 + lNameLen + lExtraLen;
    var data = bytes.slice(dataStart, dataStart + kmlEntry.compSize);
    if (kmlEntry.method === 0) {
      return new TextDecoder().decode(data);
    }
    if (kmlEntry.method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot decompress KMZ.');
      var stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return await new Response(stream).text();
    }
    throw new Error('Unsupported KMZ compression method: ' + kmlEntry.method);
  }

  var api = {
    parseKML: parseKML,
    normalizeGeoJSON: normalizeGeoJSON,
    parseAny: parseAny,
    unzipKmz: unzipKmz,
    kmlColorToCss: kmlColorToCss,
    parseCoordTuples: parseCoordTuples,
    computeStats: computeStats
  };

  /* content-script izolasyonunda global; test sayfasında ve Node testlerinde de kullanılabilir */
  if (typeof window !== 'undefined') window.CKMLParser = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
