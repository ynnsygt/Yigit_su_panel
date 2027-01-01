const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const Product = require('../models/Product');
const Customer = require('../models/Customer');
const Order = require('../models/Order');
const Payment = require('../models/Payment');
const Expense = require('../models/Expense');
const StockMovement = require('../models/StockMovement');
const ChangeLog = require('../models/ChangeLog');
const { normalizePhone } = require('../utils/phone');
const { roundMoney } = require('../utils/money');
const { isDebtOrder, isActivePayment, isManualDebtOrder } = require('../utils/debtHelpers');

const EPSILON = 0.005;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/su_takip_db';

const models = {
    Product,
    Customer,
    Order,
    Payment,
    Expense,
    StockMovement,
    ChangeLog
};

const isDeleted = (record) => record?.isDeleted === true;
const finiteNumber = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);

const analyzeCollections = ({
    products = [],
    customers = [],
    orders = [],
    payments = [],
    expenses = []
} = {}) => {
    const errors = [];
    const warnings = [];
    const fixablePhones = [];

    const orderMap = new Map(orders.map((order) => [String(order._id), order]));
    const expenseMap = new Map(expenses.map((expense) => [String(expense._id), expense]));

    const phoneGroups = new Map();
    customers.forEach((customer) => {
        const normalized = normalizePhone(customer.phone);
        if (!normalized) {
            warnings.push({ code: 'customer_phone_empty', entityId: String(customer._id), message: 'Müşteri telefonu normalize edilemedi.' });
            return;
        }
        if (customer.phoneNormalized !== normalized) {
            fixablePhones.push({ customerId: customer._id, phoneNormalized: normalized });
        }
        if (!phoneGroups.has(normalized)) phoneGroups.set(normalized, []);
        phoneGroups.get(normalized).push(customer);
    });
    const duplicateNormalizedPhones = new Set();
    phoneGroups.forEach((group, normalized) => {
        if (group.length > 1) {
            duplicateNormalizedPhones.add(normalized);
            errors.push({
                code: 'duplicate_customer_phone',
                entityIds: group.map((customer) => String(customer._id)),
                message: `Aynı normalize telefon (${normalized}) birden fazla müşteride kayıtlı.`
            });
        }
    });
    for (let index = fixablePhones.length - 1; index >= 0; index -= 1) {
        if (duplicateNormalizedPhones.has(fixablePhones[index].phoneNormalized)) {
            fixablePhones.splice(index, 1);
        }
    }

    const orderAllocationTotals = new Map();
    const refundedByExpense = new Map();

    orders.forEach((order) => {
        if (isDeleted(order)) return;
        const total = finiteNumber(order.totalAmount);
        if (total === null || total < 0) {
            errors.push({ code: 'order_invalid_total', entityId: String(order._id), message: 'Sipariş toplam tutarı geçersiz.' });
            return;
        }
        if (isManualDebtOrder(order)) return;
        const items = Array.isArray(order.items) ? order.items : [];
        const itemsTotal = roundMoney(items.reduce((sum, item) => {
            const price = finiteNumber(item?.price);
            const quantity = finiteNumber(item?.quantity);
            if (price === null || quantity === null) return sum;
            const lineTotal = item?.total !== undefined && item?.total !== null
                ? finiteNumber(item.total)
                : roundMoney(price * quantity);
            return sum + (lineTotal === null ? 0 : lineTotal);
        }, 0));
        if (Math.abs(roundMoney(total) - itemsTotal) > EPSILON) {
            errors.push({
                code: 'order_total_mismatch',
                entityId: String(order._id),
                message: `Sipariş toplamı (${total}) kalem toplamıyla (${itemsTotal}) uyuşmuyor.`
            });
        }
    });

    payments.forEach((payment) => {
        if (isDeleted(payment)) return;
        const amount = finiteNumber(payment.amount);
        if (amount === null || amount <= 0) {
            errors.push({ code: 'payment_invalid_amount', entityId: String(payment._id), message: 'Tahsilat tutarı geçersiz.' });
            return;
        }
        if (payment.refunded === true && amount > 0) {
            if (!payment.refundExpenseId) {
                errors.push({ code: 'refund_expense_missing', entityId: String(payment._id), message: 'İade edilmiş tahsilatın iade gideri bağlantısı yok.' });
            } else {
                const expenseKey = String(payment.refundExpenseId);
                refundedByExpense.set(expenseKey, roundMoney((refundedByExpense.get(expenseKey) || 0) + amount));
            }
        }
        if (!isActivePayment(payment)) return;

        const allocations = Array.isArray(payment.allocations) ? payment.allocations : [];
        if (allocations.length > 0) {
            const allocatedTotal = roundMoney(allocations.reduce((sum, allocation) => {
                const allocated = finiteNumber(allocation?.amount);
                return sum + (allocated === null ? 0 : allocated);
            }, 0));
            if (Math.abs(allocatedTotal - amount) > EPSILON) {
                errors.push({
                    code: 'payment_allocation_total_mismatch',
                    entityId: String(payment._id),
                    message: `Tahsilat dağıtım toplamı (${allocatedTotal}) tahsilat tutarıyla (${amount}) uyuşmuyor.`
                });
            }
            allocations.forEach((allocation) => {
                const allocated = finiteNumber(allocation?.amount);
                if (allocated === null || allocated <= 0) {
                    errors.push({ code: 'payment_allocation_invalid_amount', entityId: String(payment._id), message: 'Tahsilat dağıtım tutarı geçersiz.' });
                    return;
                }
                const target = orderMap.get(String(allocation.orderId));
                if (!target || isDeleted(target) || !isDebtOrder(target)) {
                    errors.push({
                        code: 'payment_allocation_target_invalid',
                        entityId: String(payment._id),
                        orderId: String(allocation.orderId),
                        message: 'Tahsilat dağıtımı aktif bir borç siparişini işaret etmiyor.'
                    });
                    return;
                }
                if (String(target.customerId) !== String(payment.customerId)) {
                    errors.push({
                        code: 'payment_allocation_customer_mismatch',
                        entityId: String(payment._id),
                        orderId: String(target._id),
                        message: 'Tahsilat dağıtımı farklı müşterinin siparişini işaret ediyor.'
                    });
                }
                const orderKey = String(target._id);
                orderAllocationTotals.set(orderKey, roundMoney((orderAllocationTotals.get(orderKey) || 0) + allocated));
            });
        }
    });

    orderAllocationTotals.forEach((allocated, orderKey) => {
        const target = orderMap.get(orderKey);
        const total = finiteNumber(target?.totalAmount) || 0;
        if (allocated - total > EPSILON) {
            errors.push({
                code: 'order_over_allocated',
                entityId: orderKey,
                message: `Siparişe dağıtılan tahsilat (${allocated}) sipariş toplamını (${total}) aşıyor.`
            });
        }
    });

    refundedByExpense.forEach((refundedTotal, expenseKey) => {
        const expense = expenseMap.get(expenseKey);
        if (!expense || isDeleted(expense)) {
            errors.push({ code: 'refund_expense_not_found', entityId: expenseKey, message: 'İade gideri kaydı bulunamadı veya silinmiş.' });
            return;
        }
        const expenseAmount = finiteNumber(expense.amount) || 0;
        if (Math.abs(refundedTotal - expenseAmount) > EPSILON) {
            errors.push({
                code: 'refund_expense_amount_mismatch',
                entityId: expenseKey,
                message: `İade gideri (${expenseAmount}) iade edilen tahsilat toplamıyla (${refundedTotal}) uyuşmuyor.`
            });
        }
    });

    products.forEach((product) => {
        const stock = finiteNumber(product.stock);
        if (stock === null || stock < 0) {
            errors.push({ code: 'product_negative_stock', entityId: String(product._id), message: `Ürün stoğu negatif veya geçersiz (${product.stock}).` });
        }
    });

    expenses.forEach((expense) => {
        if (isDeleted(expense)) return;
        const amount = finiteNumber(expense.amount);
        if (amount === null || amount <= 0) {
            errors.push({ code: 'expense_invalid_amount', entityId: String(expense._id), message: 'Gider tutarı geçersiz.' });
        }
    });

    return {
        errors,
        warnings,
        fixablePhones,
        stats: {
            products: products.length,
            customers: customers.length,
            orders: orders.length,
            payments: payments.length,
            expenses: expenses.length,
            fixablePhones: fixablePhones.length
        }
    };
};

const loadCollections = async (modelMap = models) => {
    const [products, customers, orders, payments, expenses] = await Promise.all([
        modelMap.Product.find().lean(),
        modelMap.Customer.find().lean(),
        modelMap.Order.find().lean(),
        modelMap.Payment.find().lean(),
        modelMap.Expense.find().lean()
    ]);
    return { products, customers, orders, payments, expenses };
};

const runIntegrityCheck = async ({ modelMap = models, fix = false } = {}) => {
    const collections = await loadCollections(modelMap);
    const result = analyzeCollections(collections);
    let fixedPhones = 0;
    if (fix && result.fixablePhones.length > 0) {
        for (const item of result.fixablePhones) {
            const update = { $set: { phoneNormalized: item.phoneNormalized } };
            if (typeof modelMap.Customer.updateOne === 'function') {
                await modelMap.Customer.updateOne({ _id: item.customerId }, update);
            } else {
                await modelMap.Customer.findByIdAndUpdate(item.customerId, update);
            }
            fixedPhones += 1;
        }
    }
    return { ...result, fixedPhones };
};

const main = async () => {
    const fix = process.argv.includes('--fix');
    let exitCode = 0;
    try {
        await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 });
        console.log('✅ MongoDB bağlantısı başarılı\n');
        const result = await runIntegrityCheck({ fix });

        console.log('Veri bütünlüğü taraması tamamlandı:');
        console.log(`- Ürün: ${result.stats.products}`);
        console.log(`- Müşteri: ${result.stats.customers}`);
        console.log(`- Sipariş: ${result.stats.orders}`);
        console.log(`- Tahsilat: ${result.stats.payments}`);
        console.log(`- Gider: ${result.stats.expenses}`);
        if (fix) console.log(`- Düzeltilen telefon normalizasyonu: ${result.fixedPhones}`);

        if (result.fixablePhones.length > 0 && !fix) {
            console.log(`⚠️ ${result.fixablePhones.length} müşteride phoneNormalized eksik/eski. Düzeltmek için --fix kullanın.`);
        }
        result.warnings.forEach((warning) => {
            console.log(`⚠️ [${warning.code}] ${warning.message}`);
        });
        result.errors.forEach((error) => {
            console.error(`❌ [${error.code}] ${error.message}`);
        });

        if (result.errors.length > 0) {
            exitCode = 1;
            console.error(`\n❌ ${result.errors.length} veri bütünlüğü hatası bulundu.`);
        } else {
            console.log('\n✅ Veri bütünlüğü hatası bulunamadı.');
        }
    } catch (error) {
        exitCode = 1;
        console.error('❌ Veri bütünlüğü taraması başarısız:', error.message);
    } finally {
        await mongoose.connection.close().catch(() => {});
        process.exit(exitCode);
    }
};

if (require.main === module) {
    main();
}

module.exports = {
    analyzeCollections,
    runIntegrityCheck,
    main
};
