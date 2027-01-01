# Yiğit Ticaret - Su Takip Sistemi

Ürün, müşteri, sipariş, borç/tahsilat ve finans yönetimi için geliştirilmiş tam stack web uygulaması.

## Özellikler

- Ürün ve stok yönetimi
- Sipariş oluşturma, teslim ve borç kaydı
- Müşteri ve borç/tahsilat takibi
- Gider, gelir ve finansal durum raporları
- Sipariş, müşteri, ürün, cari, finans ve rapor yönetimi
- Excel dışa aktarma ve yazdırma desteği

## Gereksinimler

- Node.js 20+
- MongoDB 7/8+ (Windows'ta servis olarak kurulu veya PATH'te `mongod`)
- npm

## Kurulum

```powershell
npm install
npm --prefix backend install
npm --prefix frontend install
```

## Ortam Değişkenleri

`backend/.env`:

```env
MONGO_URI=mongodb://localhost:27017/su_takip_db
PORT=5000
TZ=Europe/Istanbul
# Virgülle ayrılmış izinli origin listesi. Varsayılan: localhost 5173/4173/5000
# CORS_ORIGIN=http://localhost:5173,http://localhost:4173
# Opsiyonel API anahtarı. Tanımlanırsa /api istekleri (health hariç) anahtar ister.
# API_KEY=uzun-rastgele-bir-anahtar
# Yedek klasörü. Boş bırakılırsa backend/backups kullanılır.
# BACKUP_DIR=C:/Users/kullanici/Desktop/Yigit_su_panel_yedek
# Uygulama açılırken otomatik yedek alınsın mı? (varsayılan: true)
# BACKUP_ON_START=true
# Saklanacak yedek sayısı (varsayılan: 7)
# BACKUP_RETENTION=7
# Log rotation (varsayılan: 5 MB, 5 eski dosya)
# LOG_MAX_BYTES=5242880
# LOG_MAX_FILES=5
# MongoDB transaction zorunluluğu. Production'da varsayılan olarak açıktır.
# REQUIRE_TRANSACTIONS=true
# Yalnızca geliştirme/test ortamında standalone MongoDB'ye açıkça izin verir.
# ALLOW_STANDALONE_TRANSACTIONS=false
```

`frontend/.env`:

```env
VITE_API_URL=http://localhost:5000
```

`VITE_API_KEY` gizli bir değerdir; takip edilen `.env` veya `.env.production` dosyalarına yazılmamalıdır. Geliştirme için `frontend/.env.development.local` (git tarafından ignore edilir) kullanılabilir:

```env
VITE_API_KEY=uzun-rastgele-bir-anahtar
```

Üretimde frontend aynı origin üzerinden `/api` reverse proxy kullanıyorsa `VITE_API_URL` boş bırakılabilir. API anahtarı production build'e gömülmemelidir.

## Çalıştırma

```powershell
# MongoDB'yi kontrol eder/başlatır, backend ve frontend'i açar
npm run dev

# MongoDB'yi başlatmadan backend + frontend geliştirme sunucuları
npm run dev:servers
```

Üretim önizlemesi için:

```powershell
npm --prefix frontend run build
npm run start
```

Varsayılan adresler: frontend `http://localhost:5173`, backend `http://localhost:5000`.

## Test ve Doğrulama

```powershell
npm --prefix backend test
npm --prefix frontend test
npm --prefix frontend run lint
npm --prefix frontend run build
npm run e2e
```

`npm run e2e`, sistemdeki Chrome'u kullanarak izole `su_takip_db_e2e` veritabanı ile backend (5001) ve Vite (5174) sunucularını başlatır. Farklı Chrome yolu için `CHROME_PATH` ortam değişkenini kullanabilirsiniz. GitHub Actions CI akışı (`.github/workflows/ci.yml`) push ve pull request'lerde testleri, lint/build/audit kontrollerini ve E2E testlerini otomatik çalıştırır.

## Proje Yapısı

```text
backend/
  server.js              # Express API, zaman uyarları, zamanlanmış yedekleme
  models/                # Mongoose modelleri
  routes/                # API route'ları
  utils/                 # Tarih, rapor, pagination ve transaction helper'ları
  tests/                 # Backend testleri
  backup-database.js     # JSON yedekleme script'i
  scripts/data-integrity.js # Veri bütünlüğü denetimi ve güvenli onarım
  DATABASE_MANAGEMENT.md # Veritabanı ve yedekleme notları
frontend/
  src/pages/             # Sipariş, müşteri, ürün, cari, finans, rapor
  src/components/        # Paylaşılan bileşenler
  src/hooks/             # useServerClock, useToast, useConfirmation vb.
  src/utils/             # Formatter, Excel ve rapor helper'ları
  tests/                 # Frontend yardımcı testleri
e2e/
  run.js                 # Playwright tabanlı uçtan uca testler
start-dev.js             # MongoDB kontrolü ve geliştirme başlatıcı
ecosystem.config.js      # PM2 tek instance (fork) yapılandırması
```

## Veritabanı ve Yedekleme

- Sunucu açılırken ve her gün 02:00'de `backend/backup-database.js` script'ini çalıştırır; aynı gün için yedek zaten alınmışsa tekrar yedek almaz.
- Manuel yedek: `npm --prefix backend run db:backup`
- Yedekler `BACKUP_DIR` klasörüne (tanımlı değilse `backend/backups/`) JSON olarak yazılır; varsayılan olarak son 7 yedek saklanır (`BACKUP_RETENTION` ile değiştirilebilir).
- Yedekleme başarısız olursa `BACKUP_DIR/last_backup_alert.json` uyarı dosyası oluşturulur ve hataya ait log kaydı tutulur.
- Uygulama logları `backend/logs/` altında yazılır ve boyut bazlı rotate edilir (`LOG_MAX_BYTES`, `LOG_MAX_FILES`).
- `npm run dev` MongoDB'yi PATH'ten veya standart kurulum klasöründen bulur; doğrudan başlatma gerektiğinde verileri `~/.yigit-su-panel/mongodb` altında tutar.
- Açılış yedeğini kapatmak için `BACKUP_ON_START=false` kullanılabilir.
- Veri bütünlüğü taraması: `npm --prefix backend run db:check`; güvenli telefon normalizasyonu onarımı için `npm --prefix backend run db:check:fix`.
- Index senkronizasyonu: `npm --prefix backend run db:indexes`.
- Production ortamında MongoDB replica set/Atlas kullanılması önerilir; transaction desteği yoksa uygulama `REQUIRE_TRANSACTIONS=true` (production varsayılanı) ile başlamaz. Geliştirme/test standalone ortamında `ALLOW_STANDALONE_TRANSACTIONS=true` veya `REQUIRE_TRANSACTIONS=false` açıkça belirtilebilir.
- Sağlık kontrolü: `GET http://localhost:5000/api/health`

Ayrıntılar için `backend/DATABASE_MANAGEMENT.md` dosyasına bakın.
