# Veritabanı Yönetimi

## Bağlantı

Varsayılan MongoDB adresi `mongodb://localhost:27017/su_takip_db` şeklindedir. Bağlantı adresi `backend/.env` içindeki `MONGO_URI` ile değiştirilebilir.

Kullanılan koleksiyonlar: `products`, `customers`, `orders`, `payments`, `expenses`.

## Yedekleme

### Otomatik yedekleme

`backend/server.js`, sunucu açılırken (o gün için yedek yoksa) ve her gün saat 02:00'de `backup-database.js` script'ini başlatır. Açılış yedeği `BACKUP_ON_START=false` ile kapatılabilir. Aynı gün içinde yalnızca bir otomatik yedek oluşturulur; o gün yedek zaten alınmışsa hem açılış hem 02:00 yedeği atlanır.

### Manuel yedekleme

```powershell
npm --prefix backend run db:backup
```

Yedekler `BACKUP_DIR` klasörüne `backup_<tarih>.json` olarak kaydedilir; `BACKUP_DIR` tanımlı değilse `backend/backups/` kullanılır (Git tarafından yok sayılır). Script yalnızca son 5 yedeği tutar; daha eski dosyaları siler.

## Sağlık ve Zaman Uçları

- `GET /api/health`: Sunucu durumu, sunucu zamanı ve tarihini döndürür.
- `GET /api/system/time`: Frontend'in gün sınırı ve saat hesapları için sunucu zamanı, tarih ve saat dilimi farkını döndürür.

## Sorun Giderme

- MongoDB bağlantı hatası: MongoDB servisinin çalıştığını veya `mongod` erişilebilir olduğunu kontrol edin.
- Yedekleme hatası: `backend/.env` içindeki `MONGO_URI` ve `BACKUP_DIR` değerlerini, yedek klasörünün yazılabilir olduğunu kontrol edin.
