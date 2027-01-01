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
    pruneBackupFiles,
    acquireBackupLock
} = require('./utils/backupHelpers');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/su_takip_db';

async function readCollections(collections) {
    let session = null;
    try {
        session = await mongoose.startSession();
        session.startTransaction({ readConcern: { level: 'snapshot' } });
        const collectionData = {};
        for (const [name, model] of Object.entries(collections)) {
            const query = model.find();
            if (typeof query.session === 'function') query.session(session);
            const data = await query.lean();
            collectionData[name] = data;
        }
        await session.commitTransaction();
        return collectionData;
    } catch (error) {
        if (session?.inTransaction?.()) {
            await session.abortTransaction().catch(() => {});
        }
        const collectionData = {};
        for (const [name, model] of Object.entries(collections)) {
            collectionData[name] = await model.find().lean();
        }
        return collectionData;
    } finally {
        if (session) await session.endSession().catch(() => {});
    }
}

async function backupDatabase() {
    let exitCode = 0;
    let lock = null;
    try {
        console.log('💾 Veritabanı Yedekleme Işlemi Başlanıyor...\n');

        const backupDir = getBackupDir();
        if (!fs.existsSync(backupDir)) {
            await fs.promises.mkdir(backupDir, { recursive: true });
            console.log(`📁 Yedekleme klasörü oluşturuldu: ${backupDir}\n`);
        }

        lock = await acquireBackupLock(backupDir);
        if (!lock) {
            console.log('ℹ️ Başka bir yedekleme işlemi zaten çalışıyor, bu çalışma atlanıyor.');
            return;
        }

        await mongoose.connect(MONGO_URI, {
            serverSelectionTimeoutMS: 5000,
        });
        console.log('✅ MongoDB Bağlantısı Başarılı\n');

        // Tarih formatı: YYYY-MM-DD_HH-mm-ss
        const now = new Date();
        const dateStr = now.toISOString().replace(/[:.]/g, '-').substring(0, 19);
        const backupFile = path.join(backupDir, `backup_${dateStr}.json`);

        // Her koleksiyondan tutarlı snapshot ile veri çek
        console.log('📤 Veriler yedekleniyor...\n');

        const collections = {
            products: Product,
            customers: Customer,
            orders: Order,
            payments: Payment,
            expenses: Expense
        };

        const collectionData = await readCollections(collections);
        for (const [name, data] of Object.entries(collectionData)) {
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
        if (lock) await lock.release().catch(() => {});
        await mongoose.connection.close();
        process.exit(exitCode);
    }
}

backupDatabase();
