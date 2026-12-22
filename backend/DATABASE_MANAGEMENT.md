# Veritabanı Yönetimi

## Bağlantı

Varsayılan MongoDB adresi `mongodb://localhost:27017/su_takip_db` şeklindedir. Bağlantı adresi `backend/.env` içindeki `MONGO_URI` ile değiştirilebilir.

Kullanılan koleksiyonlar: `products`, `customers`, `orders`, `payments`, `expenses`, `bulksales`.

## Yedekleme

### Otomatik yedekleme

`backend/server.js`, sunucu çalışırken her gün saat 02:00'de `backup-database.js` script'ini başlatır.

### Manuel yedekleme

```powershell
npm --prefix backend run db:backup
```

Yedekler `backend/backups/backup_<tarih>.json` olarak kaydedilir. Script yalnızca son 5 yedeği tutar; daha eski dosyaları siler. `backend/backups/` klasörü Git tarafından yok sayılır.

## Sağlık ve Zaman Uçları

- `GET /api/health`: Sunucu durumu, sunucu zamanı ve tarihini döndürür.
- `GET /api/system/time`: Frontend'in gün sınırı ve saat hesapları için sunucu zamanı, tarih ve saat dilimi farkını döndürür.

## Sorun Giderme

- MongoDB bağlantı hatası: MongoDB servisinin çalıştığını veya `mongod` erişilebilir olduğunu kontrol edin.
- Yedekleme hatası: `backend/.env` içindeki `MONGO_URI` değerini ve `backend/backups/` klasörünün yazılabilir olduğunu kontrol edin.
