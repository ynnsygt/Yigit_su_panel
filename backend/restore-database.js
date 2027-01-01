const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const Product = require('./models/Product');
const Customer = require('./models/Customer');
const Order = require('./models/Order');
const Payment = require('./models/Payment');
const Expense = require('./models/Expense');
const IdempotencyKey = require('./models/IdempotencyKey');
const {
    createBackupDocument,
    parseBackupFile,
    restoreBackupData,
    getBackupDir,
    acquireBackupLock
} = require('./utils/backupHelpers');
const { withOptionalTransaction } = require('./utils/transaction');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/su_takip_db';
const BACKUP_DIR = getBackupDir();

const models = {
    products: Product,
    customers: Customer,
    orders: Order,
    payments: Payment,
    expenses: Expense
};

const parseArgs = (argv) => {
    const flags = new Set(argv.filter((arg) => arg.startsWith('--')));
    const fileArg = argv.find((arg) => !arg.startsWith('--'));
    return {
        filePath: fileArg,
        latest: flags.has('--latest') || !fileArg,
        dryRun: flags.has('--dry-run'),
        replace: flags.has('--replace'),
        confirmed: flags.has('--yes')
    };
};

const findLatestBackup = () => {
    if (!fs.existsSync(BACKUP_DIR)) return null;
    const files = fs.readdirSync(BACKUP_DIR)
        .filter((file) => file.startsWith('backup_') && file.endsWith('.json'))
        .sort()
        .reverse();
    return files.length > 0 ? path.join(BACKUP_DIR, files[0]) : null;
};

async function restoreDatabase() {
    let exitCode = 0;
    const args = parseArgs(process.argv.slice(2));
    const filePath = args.latest ? findLatestBackup() : args.filePath;

    if (!filePath) {
        console.error('❌ Yedek dosyası bulunamadı. Kullanım: node restore-database.js <dosya> [--dry-run] [--replace] [--yes]');
        process.exit(1);
    }

    const { payload, verification } = parseBackupFile(filePath);

    console.log(`📄 Yedek dosyası: ${filePath}`);
    if (verification.warnings.length > 0) {
        verification.warnings.forEach((warning) => console.warn(`⚠️ ${warning}`));
    }
    if (!verification.valid) {
        verification.errors.forEach((error) => console.error(`❌ ${error}`));
        process.exit(1);
    }

    console.log('✅ Yedek bütünlük doğrulaması başarılı');
    Object.entries(verification.counts).forEach(([name, count]) => {
        console.log(`   - ${name}: ${count} kayıt`);
    });

    if (args.dryRun || !args.confirmed) {
        if (args.dryRun) {
            await restoreBackupData({ payload, models, dryRun: true });
            console.log('\n🔎 Dry-run tamamlandı, veritabanına yazılmadı.');
        } else {
            console.log('\nℹ️ Gerçek geri yükleme için --yes parametresini ekleyin.');
        }
        return;
    }

    let lock = null;
    try {
        await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 });
        console.log('\n✅ MongoDB Bağlantısı Başarılı');

        await fs.promises.mkdir(BACKUP_DIR, { recursive: true });
        lock = await acquireBackupLock(BACKUP_DIR);
        if (!lock) {
            throw new Error('Başka bir yedekleme/geri yükleme işlemi sürüyor.');
        }

        console.log('\nMevcut veriler geri yükleme öncesi güvenlik yedeğine alınıyor...');
        const currentCollections = {};
        for (const [name, model] of Object.entries(models)) {
            currentCollections[name] = await model.find().lean();
        }
        const safetyPayload = createBackupDocument({
            timestamp: new Date().toISOString(),
            mongoUri: MONGO_URI.replace(/mongodb:\/\/.*@/, 'mongodb://***:***@'),
            collections: currentCollections
        });
        const safetyFile = path.join(
            BACKUP_DIR,
            `pre_restore_${new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19)}.json`
        );
        await fs.promises.writeFile(safetyFile, JSON.stringify(safetyPayload, null, 2), { encoding: 'utf8', mode: 0o600 });
        console.log(`Güvenlik yedeği: ${safetyFile}`);

        try {
            const firstModel = Object.values(models)[0];
            const restored = firstModel
                ? await withOptionalTransaction(firstModel, (txSession) => restoreBackupData({
                    payload,
                    models,
                    replace: args.replace,
                    session: txSession
                }))
                : await restoreBackupData({ payload, models, replace: args.replace });

            await IdempotencyKey.deleteMany({});
            await Promise.all(Object.values(models).map((model) => (
                typeof model.createIndexes === 'function' ? model.createIndexes() : Promise.resolve()
            )));

            console.log('\n✅ Geri yükleme tamamlandı:');
            Object.entries(restored).forEach(([name, count]) => {
                console.log(`   ✅ ${name}: ${count} kayıt`);
            });
        } catch (restoreError) {
            try {
                await restoreBackupData({ payload: safetyPayload, models, replace: true });
                console.error('Geri yükleme başarısız; mevcut veriler güvenlik yedeğinden geri getirildi.');
            } catch (rollbackError) {
                console.error('Güvenlik yedeğinden geri getirme de başarısız:', rollbackError.message);
            }
            throw restoreError;
        }
    } catch (error) {
        exitCode = 1;
        console.error('❌ Geri yükleme hatası:', error.message);
    } finally {
        if (lock) await lock.release().catch(() => {});
        if (mongoose.connection.readyState !== 0) {
            await mongoose.connection.close();
        }
        process.exit(exitCode);
    }
}

restoreDatabase();
