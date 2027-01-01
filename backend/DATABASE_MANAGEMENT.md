# Veritabanı Yönetimi

## Bağlantı

Varsayılan MongoDB adresi `mongodb://localhost:27017/su_takip_db` şeklindedir. Bağlantı adresi `backend/.env` içindeki `MONGO_URI` ile değiştirilebilir.

Kullanılan koleksiyonlar: `products`, `customers`, `orders`, `payments`, `expenses`, `stockmovements`, `changelogs`. Sipariş, tahsilat ve gider kayıtları silindiğinde fiziksel olarak kaldırılmaz; `isDeleted`, `deletedAt` ve `deletionReason` alanlarıyla işaretlenir. Kritik değişiklikler `changelogs` koleksiyonuna yazılır.

## Transaction Desteği

Çok adımlı yazma işlemleri (sipariş teslimi, stok hareketi, write-off, tahsilat dağıtımı vb.) MongoDB transaction kullanır. Production ortamında transaction desteği zorunludur ve varsayılan olarak açıktır (`REQUIRE_TRANSACTIONS=true`). Bağlantı standalone ise ve `ALLOW_STANDALONE_TRANSACTIONS=true` değilse uygulama başlamaz (`TRANSACTIONS_UNAVAILABLE`).

Geliştirme/test ortamında standalone MongoDB ile çalışmak için `backend/.env` içinde açıkça `REQUIRE_TRANSACTIONS=false` veya `ALLOW_STANDALONE_TRANSACTIONS=true` kullanılabilir. Bu durumda transaction gerektiren işlemler sessiz fallback yerine uyarı loguyla transaction olmadan çalışır; production için önerilmez. Kalıcı çözüm MongoDB replica set veya Atlas kullanmaktır.

## Veri Bütünlüğü Denetimi

```powershell
# Salt okunur tarama
npm --prefix backend run db:check

# Yalnızca güvenli onarım: eksik/eski phoneNormalized alanını doldurur
npm --prefix backend run db:check:fix
```

Denetimler:

- Müşteri telefonlarının normalize edilmiş benzersizliği (`phoneNormalized`)
- Sipariş toplam tutarının kalem toplamıyla uyumu
- Tahsilat dağıtımlarının toplamı, müşteri/sipariş uyumu ve sipariş toplamını aşmaması
- İade edilmiş tahsilatların `refundExpenseId` bağlantısı ve iade gideri tutar uyumu
- Negatif ürün stoğu ve geçersiz gider tutarları

Hata bulunursa script çıkış kodu `1` döner; `db:check:fix` yalnızca `phoneNormalized` alanını onarır, finansal kayıtları otomatik değiştirmez. Index senkronizasyonu için `npm --prefix backend run db:indexes` kullanılabilir.

## Yedekleme

### Otomatik yedekleme

`backend/server.js`, sunucu açılırken (o gün için yedek yoksa) ve her gün saat 02:00'de `backup-database.js` script'ini başlatır. Açılış yedeği `BACKUP_ON_START=false` ile kapatılabilir. Aynı gün içinde yalnızca bir otomatik yedek oluşturulur; o gün yedek zaten alınmışsa hem açılış hem 02:00 yedeği atlanır.

### Manuel yedekleme

```powershell
npm --prefix backend run db:backup
```

Yedekler `BACKUP_DIR` klasörüne `backup_<tarih>.json` olarak kaydedilir; `BACKUP_DIR` tanımlı değilse `backend/backups/` kullanılır (Git tarafından yok sayılır). Script varsayılan olarak son 7 yedeği tutar; daha eski dosyaları siler. Saklanacak yedek sayısı `BACKUP_RETENTION` ile değiştirilebilir (örn. `BACKUP_RETENTION=14`).

## Sağlık ve Zaman Uçları

- `GET /api/health`: Sunucu durumu, sunucu zamanı ve tarihini döndürür.
- `GET /api/system/time`: Frontend'in gün sınırı ve saat hesapları için sunucu zamanı, tarih ve saat dilimi farkını döndürür.

## Sorun Giderme

- MongoDB bağlantı hatası: MongoDB servisinin çalıştığını veya `mongod` erişilebilir olduğunu kontrol edin.
- Yedekleme hatası: `backend/.env` içindeki `MONGO_URI` ve `BACKUP_DIR` değerlerini, yedek klasörünün yazılabilir olduğunu kontrol edin.
