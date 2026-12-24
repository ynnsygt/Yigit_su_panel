# Yiğit Ticaret - Su Takip Sistemi

Ürün, müşteri, sipariş, borç/tahsilat ve finans yönetimi için geliştirilmiş tam stack web uygulaması.

## Özellikler

- Ürün ve stok yönetimi
- Sipariş oluşturma, teslim ve borç kaydı
- Müşteri ve borç/tahsilat takibi
- Gider, gelir ve finansal durum raporları
- Dashboard ve toplu satış yönetimi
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
```

`frontend/.env`:

```env
VITE_API_URL=http://localhost:5000
# Backend'de API_KEY tanımlıysa aynı değer:
# VITE_API_KEY=uzun-rastgele-bir-anahtar
```

Üretimde frontend aynı origin üzerinden `/api` reverse proxy kullanıyorsa `VITE_API_URL` boş bırakılabilir.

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
```

## Proje Yapısı

```text
backend/
  server.js              # Express API, zaman uyarları, zamanlanmış yedekleme
  models/                # Mongoose modelleri
  routes/                # API route'ları
  utils/                 # Tarih, rapor, pagination ve transaction helper'ları
  tests/                 # Backend testleri
  backup-database.js     # JSON yedekleme script'i
  DATABASE_MANAGEMENT.md # Veritabanı ve yedekleme notları
frontend/
  src/pages/             # Dashboard, ürün, müşteri, sipariş, borç, finans, toplu satış
  src/components/        # Paylaşılan bileşenler
  src/hooks/             # useServerClock, useToast, useConfirmation vb.
  src/utils/             # Formatter, Excel, dashboard ve rapor helper'ları
  tests/                 # Frontend yardımcı testleri
start-dev.js             # MongoDB kontrolü ve geliştirme başlatıcı
ecosystem.config.js      # PM2 tek instance (fork) yapılandırması
```

## Veritabanı ve Yedekleme

- Sunucu her gün 02:00'de `backend/backup-database.js` script'ini çalıştırır.
- Manuel yedek: `npm --prefix backend run db:backup`
- Yedekler `backend/backups/` altına JSON olarak yazılır ve son 5 yedek saklanır.
- Sağlık kontrolü: `GET http://localhost:5000/api/health`

Ayrıntılar için `backend/DATABASE_MANAGEMENT.md` dosyasına bakın.
