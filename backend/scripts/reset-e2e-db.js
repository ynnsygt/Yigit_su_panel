const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const uri = String(process.env.MONGO_URI || '').trim();

if (!uri.endsWith('_e2e')) {
    console.error('Refusing to reset a non-E2E database. MONGO_URI must end with _e2e.');
    process.exit(1);
}

const main = async () => {
    await mongoose.connect(uri);
    const dbName = mongoose.connection.name;
    if (!dbName.endsWith('_e2e')) {
        throw new Error(`Refusing to reset database "${dbName}".`);
    }
    await mongoose.connection.dropDatabase();
    console.log(`E2E database reset: ${dbName}`);
};

main()
    .catch((error) => {
        console.error('E2E database reset failed:', error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoose.disconnect().catch(() => {});
    });
