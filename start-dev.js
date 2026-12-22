#!/usr/bin/env node

const { spawn, spawnSync } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');

const isWindows = os.platform() === 'win32';
const MONGO_HOST = process.env.MONGO_HOST || '127.0.0.1';
const MONGO_PORT = Number(process.env.MONGO_PORT || 27017);
const CONNECT_TIMEOUT_MS = 30000;
const POLL_INTERVAL_MS = 500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isPortOpen = (host, port) => new Promise((resolve) => {
  const socket = net.connect({ host, port });
  const done = (result) => {
    socket.removeAllListeners();
    socket.destroy();
    resolve(result);
  };
  socket.setTimeout(1000);
  socket.once('connect', () => done(true));
  socket.once('timeout', () => done(false));
  socket.once('error', () => done(false));
});

const findMongodBinary = () => {
  const paths = [];

  if (isWindows) {
    const base = 'C:\\Program Files\\MongoDB\\Server';
    if (fs.existsSync(base)) {
      const versions = fs.readdirSync(base).sort().reverse();
      for (const version of versions) {
        const candidate = path.join(base, version, 'bin', 'mongod.exe');
        if (fs.existsSync(candidate)) paths.push(candidate);
      }
    }
  } else {
    paths.push('/usr/bin/mongod', '/usr/local/bin/mongod', '/opt/homebrew/bin/mongod');
  }

  return paths.find((candidate) => fs.existsSync(candidate)) || null;
};

const tryStartMongo = async () => {
  if (await isPortOpen(MONGO_HOST, MONGO_PORT)) {
    console.log(`✅ MongoDB zaten çalışıyor (${MONGO_HOST}:${MONGO_PORT}).`);
    return { startedByUs: false, process: null };
  }

  console.log('🔄 MongoDB başlatılıyor...\n');

  if (isWindows) {
    const service = spawnSync('sc', ['query', 'MongoDB'], { encoding: 'utf8', shell: true });
    const serviceExists = service.stdout && /SERVICE_NAME:\s*MongoDB/i.test(service.stdout);

    if (serviceExists) {
      const start = spawnSync('net', ['start', 'MongoDB'], { encoding: 'utf8', shell: true });
      if (start.status !== 0) {
        console.warn('⚠️ MongoDB servisi başlatılamadı:', (start.stderr || start.stdout || '').trim());
      }
    }
  }

  // Servis yoksa veya başlamadıysa mongod binary'sini doğrudan başlatmayı dene
  await sleep(1000);
  if (!(await isPortOpen(MONGO_HOST, MONGO_PORT))) {
    const mongodPath = findMongodBinary();
    if (!mongodPath) {
      console.error('\n❌ MongoDB başlatılamadı!');
      console.error('   mongod.exe bulunamadı ve MongoDB servisi çalışmıyor.');
      console.error('\n💡 Çözüm: MongoDB 8.x/9.x Community kurun veya');
      console.error('   MongoDB servisini başlatın ("net start MongoDB").');
      process.exit(1);
    }

    const installDir = path.resolve(path.dirname(mongodPath), '..');
    const dataDir = path.join(installDir, 'data');
    const logDir = path.join(installDir, 'log');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(logDir, { recursive: true });

    const logPath = path.join(logDir, 'mongod.log');
    console.log(`🔄 mongod başlatılıyor: ${mongodPath}`);
    console.log(`   dbpath: ${dataDir}`);

    const mongoProcess = spawn(mongodPath, [
      '--dbpath', dataDir,
      '--logpath', logPath,
      '--port', String(MONGO_PORT),
      '--bind_ip', '127.0.0.1'
    ], { stdio: 'ignore', windowsHide: true });

    mongoProcess.on('error', (err) => {
      console.error('❌ mongod başlatma hatası:', err.message);
    });

    return { startedByUs: true, process: mongoProcess };
  }

  return { startedByUs: false, process: null };
};

const waitForMongo = async () => {
  const deadline = Date.now() + CONNECT_TIMEOUT_MS;
  process.stdout.write('⏳ MongoDB bağlantısı bekleniyor');
  while (Date.now() < deadline) {
    if (await isPortOpen(MONGO_HOST, MONGO_PORT)) {
      process.stdout.write('\n');
      return true;
    }
    process.stdout.write('.');
    await sleep(POLL_INTERVAL_MS);
  }
  process.stdout.write('\n');
  return false;
};

const main = async () => {
  const { startedByUs, process: mongoProcess } = await tryStartMongo();

  const connected = await waitForMongo();
  if (!connected) {
    console.error(`\n❌ MongoDB'ye ${MONGO_HOST}:${MONGO_PORT} üzerinden bağlanılamadı.`);
    console.error('   Frontend ve backend başlatılmadı. Lütfen MongoDB servisini kontrol edin.');
    if (startedByUs) mongoProcess?.kill();
    process.exit(1);
  }

  console.log(`✅ MongoDB bağlantısı doğrulandı (${MONGO_HOST}:${MONGO_PORT}).`);
  console.log('🚀 Backend ve Frontend başlatılıyor...\n');

  const concurrently = spawn('npm', ['run', 'dev:servers'], {
    stdio: 'inherit',
    shell: isWindows,
    cwd: __dirname
  });

  const shutdown = (code = 0) => {
    console.log('\n\n⏹️  Uygulamalar kapatılıyor...');
    if (startedByUs) mongoProcess?.kill();
    concurrently?.kill();
    process.exit(code);
  };

  concurrently.on('exit', (code) => {
    if (startedByUs) mongoProcess?.kill();
    process.exit(code ?? 0);
  });

  ['SIGINT', 'SIGTERM'].forEach((signal) => {
    process.on(signal, () => shutdown(0));
  });
};

main().catch((err) => {
  console.error('❌ Hata:', err.message);
  process.exit(1);
});
