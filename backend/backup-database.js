const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

// Models
const Product = require('./models/Product');
const Customer = require('./models/Customer');
const Order = require('./models/Order');
const Payment = require('./models/Payment');
const Expense = require('./models/Expense');
const {
    createBackupDocument,
    verifyBackupDocument,
    getBackupDir,
    pruneBackupFiles
} = require('./utils/backupHelpers');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/su_takip_db';

async function backupDatabase() {
    let exitCode = 0;
    try {
        console.log('💾 Veritabanı Yedekleme Işlemi Başlanıyor...\n');
        
        await mongoose.connect(MONGO_URI, {
            serverSelectionTimeoutMS: 5000,
        });
        console.log('✅ MongoDB Bağlantısı Başarılı\n');

        const backupDir = getBackupDir();
        if (!fs.existsSync(backupDir)) {
            await fs.promises.mkdir(backupDir, { recursive: true });
            console.log(`📁 Yedekleme klasörü oluşturuldu: ${backupDir}\n`);
        }

        // Tarih formatı: YYYY-MM-DD_HH-mm-ss
        const now = new Date();
        const dateStr = now.toISOString().replace(/[:.]/g, '-').substring(0, 19);
        const backupFile = path.join(backupDir, `backup_${dateStr}.json`);

        // Her koleksiyondan veri çek
        console.log('📤 Veriler yedekleniyor...\n');

        const collections = {
            products: Product,
            customers: Customer,
            orders: Order,
            payments: Payment,
            expenses: Expense
        };

        const collectionData = {};
        for (const [name, model] of Object.entries(collections)) {
            const data = await model.find().lean();
            collectionData[name] = data;
            console.log(`✓ ${name}: ${data.length} kayıt yedeklendi`);
        }

        const backup = createBackupDocument({
            timestamp: new Date().toISOString(),
            mongoUri: MONGO_URI.replace(/mongodb:\/\/.*@/, 'mongodb://***:***@'),
            collections: collectionData
        });

        const tempFile = `${backupFile}.tmp`;
        try {
            await fs.promises.writeFile(tempFile, JSON.stringify(backup, null, 2), { encoding: 'utf8', mode: 0o600 });
            const readBack = JSON.parse(await fs.promises.readFile(tempFile, 'utf8'));
            const verification = verifyBackupDocument(readBack);
            if (!verification.valid) {
                throw new Error(`Yedek doğrulaması başarısız: ${verification.errors.join('; ')}`);
            }
            await fs.promises.rename(tempFile, backupFile);
        } catch (err) {
            await fs.promises.unlink(tempFile).catch(() => {});
            throw err;
        }

        const fileSize = ((await fs.promises.stat(backupFile)).size / 1024).toFixed(2);
        console.log(`\n💾 Yedekleme dosyası: ${backupFile}`);
        console.log(`📊 Dosya boyutu: ${fileSize} KB`);

        const retention = Number(process.env.BACKUP_RETENTION) > 0
            ? Number(process.env.BACKUP_RETENTION)
            : 7;
        const removedBackups = await pruneBackupFiles(backupDir, { keep: retention, prefix: 'backup_' });
        if (removedBackups.length > 0) {
            console.log(`\n🗑️  Eski yedeklemeler temizleniyor (${retention} yedek saklanacak)...`);
            for (const name of removedBackups) {
                console.log(`   ✓ Silindi: ${name}`);
            }
        }
        await pruneBackupFiles(backupDir, {
            keep: Math.min(retention, 3),
            prefix: 'pre_restore_'
        });

        console.log('\n✅ Yedekleme başarıyla tamamlandı!');

    } catch (error) {
        exitCode = 1;
        console.error('❌ Hata:', error.message);
        if (error.message.includes('connect ECONNREFUSED')) {
            console.error('\n📝 MongoDB çalışmıyor. Lütfen MongoDB servisini başlatın.');
        }
    } finally {
        await mongoose.connection.close();
        process.exit(exitCode);
    }
}

backupDatabase();
