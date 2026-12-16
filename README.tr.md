# Copernicus KML / GeoJSON Görüntüleyici

[![CI](https://github.com/RetWitwy/copernicus-kml-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/RetWitwy/copernicus-kml-viewer/actions/workflows/ci.yml)

[English](README.md) · Türkçe

Kendi **KML, KMZ ve GeoJSON** dosyalarınızı
[Copernicus Browser](https://browser.dataspace.copernicus.eu/) haritasına katman olarak
ekleyen bir tarayıcı eklentisi. Her şey tarayıcınızda yerel olarak işlenir — hiçbir dosya
makinenizden çıkmaz.

![Copernicus Browser haritasında panel ve işaretleyiciler](docs/panel.png)

## Özellikler

- Dosya seçici veya sayfaya **sürükle-bırak** ile **KML / KMZ / GeoJSON** yükleme.
- Nokta, çizgi ve alanlar uydu görüntüsünün üzerinde çizilir.
- İşaretleyici baloncuklarında özellik adı, klasör ve `ExtendedData` alanları.
- Panelde katman listesi; her katmanı tek tek (**×**) ya da **Clear** ile kaldırma.
- **Show labels** anahtarı ile işaretleyicilerin yanına özellik adlarını basma.
- **Select Point** + **Go** ile bir özelliğe uçma.
- Sitenin Leaflet haritasıyla çalışır; sitenin harita yapısı değişse bile veriyi
  göstermeye devam eden, URL ile senkron yedek bir görünüm vardır.
- Yükleme sonrası tüm özellikler görünsün diye otomatik `fitBounds`.
- Arayüz İngilizce; eklenti adı ve açıklaması yerelleştirilmiştir (`en`, `tr`).

![İşaretleyici baloncuğu](docs/popup.png)

## Kurulum

> Henüz Chrome Web Store'da yayında değil. Paketsiz kurulum:

1. [Releases](https://github.com/RetWitwy/copernicus-kml-viewer/releases) sayfasından son
   `copernicus-kml-viewer-*.zip` dosyasını indirin (ya da repoyu klonlayın).
2. Zip dosyasını bir klasöre açın (kökünde `manifest.json` olmalı).
3. `chrome://extensions` (veya `edge://extensions`) sayfasını açıp **Geliştirici modu**nu açın.
4. **Paketsiz uzantı yükle** (Load unpacked) düğmesine tıklayıp açtığınız klasörü seçin.
5. Copernicus Browser'ı açıp sekmeyi yenileyin.

**Desteklenen tarayıcılar:** Chrome ve Edge (Chromium tabanlı). Firefox test edilmediği
için resmî olarak desteklenmiyor.

## Kullanım

1. Copernicus Browser'da giriş yapın ve haritanın yüklenmesini bekleyin.
2. Arama çubuğunun yanındaki **KML / GeoJSON** düğmesine tıklayın (ya da dosyayı sayfaya sürükleyin).
3. Bir `.kml`, `.kmz`, `.geojson` veya `.json` dosyası seçin.
4. Adı ve özellikleri görmek için bir işaretleyiciye tıklayın.
5. Paneli etiketleri açıp kapatmak, bir noktaya gitmek veya katmanları kaldırmak için kullanın.

Panel yalnızca `browser.dataspace.copernicus.eu` ve `apps.sentinel-hub.com`
harita sayfalarında görünür.

## Desteklenen formatlar

| Format  | Desteklenenler |
| ------- | -------------- |
| KML     | Point, LineString, Polygon (delikli), MultiGeometry, klasörler, Style / StyleMap renkleri, ExtendedData, görünürlük |
| KMZ     | Zip içindeki ilk `.kml` dosyası (stored ve deflate-raw kayıtlar, `DecompressionStream` ile) |
| GeoJSON | FeatureCollection, Feature, çıplak geometri, GeometryCollection |

KML renkleri (`aabbggrr`) CSS renklerine çevrilir. Büyük dosyalarda, 2.000 işaretleyicinin
üzerindeki özellikler basit daire olarak çizilir (tıklanamaz).

## Mimari

```
manifest.json      MV3 manifest (content script'ler + sayfa dünyasına açılan bridge)
popup.html/.js     araç çubuğu popup'ı
parser.js          KML / KMZ / GeoJSON ayrıştırıcı (bağımlılıksız)
content.js         panel arayüzü, dosya işleme, sürükle-bırak (izole dünya)
bridge.js          sayfa dünyasına enjekte edilen harita köprüsü
styles.css         panel, işaretleyici ve baloncuk stilleri
_locales/          en / tr eklenti adı + açıklaması
```

- **parser.js** KML, KMZ ve GeoJSON'u tek bir normalleştirilmiş özellik modeline çevirir.
  KMZ açma işlemi tarayıcının `DecompressionStream`'ini kullanır.
- **content.js** izole content-script dünyasında çalışır: paneli çizer, dosyaları okur ve
  köprüye iletir.
- **bridge.js** sayfa dünyasında çalışır. Harita örneğini (Leaflet, MapLibre veya
  OpenLayers) React fiber ağacı, global değişkenler ve DOM genişletmeleri üzerinden bulur;
  katmanı ekler ve baloncukları yönetir. İşaretleyici katmanı, dönüşüm uygulanan bir pane
  içinde değil harita konteynerinde `z-index: 401` ile durur (görüntü pane'i `400`'dedir);
  sitenin kendi harita düğmeleri tıklanabilir kalsın diye `402`'ye itilir.
- Harita yakalanamazsa, **yedek görünüm** özellikleri sayfa URL'sindeki
  `lat/lng/zoom` değerlerinden projekte eder; veri yine görünür.

## Geliştirme

Gereksinim: Node.js 20+.

```bash
npm install        # geliştirme bağımlılıklarını kur (testler için jsdom)
npm run check      # tüm eklenti JS'lerinin sözdizimi kontrolü
npm test           # parser test paketi (node --test + jsdom)
npm run package    # output/copernicus-kml-viewer-<sürüm>.zip üret
npm run sync-test  # manuel test sayfaları için kaynak dosyaları test/ içine kopyala
npm run version:check -- v1.0.0   # tag / manifest / CHANGELOG tutarlılığı
```

Manuel test sayfaları `test/` içindedir: `mock.html` (köprü için Leaflet + React-fiber
taklidi) ve `panel.html` (sahte `chrome` API'siyle uçtan uca panel testi). `parser.js`,
`bridge.js`, `content.js` veya `styles.css` değişince `npm run sync-test` çalıştırın.

GitHub Actions (`.github/workflows/ci.yml`) her push'ta kontrolleri ve testleri çalıştırır,
zip'i üretir ve artifact olarak yükler. `v*` etiketi push edildiğinde zip'in eklendiği bir
GitHub release oluşturulur.

## Bilinen sınırlamalar

- Firefox desteklenmiyor (test edilmedi).
- Köprü, Copernicus Browser'ın iç harita yapısına bağlıdır; site güncellemesi harita
  keşfini bozabilir (yedek görünüm çalışmaya devam eder).
- KMZ içindeki yalnızca ilk KML dosyası açılır.
- Çok büyük veri kümeleri (>2.000 işaretleyici) tıklanamayan dairelere dönüşür.

## Gizlilik

Hiçbir veri toplanmaz ve hiçbir yere gönderilmez: dosyalar tarayıcınızda işlenir ve hiçbir
şey saklanmaz. Ayrıntılar: [PRIVACY.md](PRIVACY.md).

## Lisans

[MIT](LICENSE) © 2026 Copernicus KML/GeoJSON Viewer contributors
