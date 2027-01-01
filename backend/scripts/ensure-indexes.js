const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const Product = require('../models/Product');
const Customer = require('../models/Customer');
const Order = require('../models/Order');
const Payment = require('../models/Payment');
const Expense = require('../models/Expense');
const IdempotencyKey = require('../models/IdempotencyKey');
const StockMovement = require('../models/StockMovement');
const ChangeLog = require('../models/ChangeLog');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/su_takip_db';

const models = {
    products: Product,
    customers: Customer,
    orders: Order,
    payments: Payment,
    expenses: Expense,
    idempotencykeys: IdempotencyKey,
    stockmovements: StockMovement,
    changelogs: ChangeLog
};

async function ensureIndexes() {
    let exitCode = 0;
    try {
        await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 });
        console.log('✅ MongoDB Bağlantısı Başarılı\n');

        for (const [name, model] of Object.entries(models)) {
            await model.syncIndexes();
            const indexes = await model.collection.indexes();
            console.log(`✓ ${name}: ${indexes.length} index hazır`);
            indexes.forEach((index) => {
                console.log(`   - ${index.name}: ${JSON.stringify(index.key)}`);
            });
        }

        console.log('\n✅ Index senkronizasyonu tamamlandı');
    } catch (error) {
        exitCode = 1;
        console.error('❌ Index senkronizasyon hatası:', error.message);
    } finally {
        await mongoose.connection.close();
        process.exit(exitCode);
    }
}

ensureIndexes();
