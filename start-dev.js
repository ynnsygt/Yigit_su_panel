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
const DATA_ROOT = process.env.MONGO_DATA_ROOT || path.join(os.homedir(), '.yigit-su-panel', 'mongodb');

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

const compareVersionsDesc = (a, b) => {
  const partsA = a.split('.').map((part) => Number(part) || 0);
  const partsB = b.split('.').map((part) => Number(part) || 0);
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i += 1) {
    const diff = (partsB[i] || 0) - (partsA[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
};

const findMongodInPath = () => {
  const result = spawnSync(isWindows ? 'where' : 'which', ['mongod'], {
    encoding: 'utf8',
    shell: false
  });
  if (result.status !== 0 || !result.stdout) return null;
  const first = result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  return first && fs.existsSync(first) ? first : null;
};

const findMongodBinary = () => {
  const pathCandidate = findMongodInPath();
  if (pathCandidate) return pathCandidate;

  const candidates = [];

  if (isWindows) {
    const bases = [
      'C:\\Program Files\\MongoDB\\Server',
      'C:\\Program Files (x86)\\MongoDB\\Server'
    ];
    for (const base of bases) {
      if (!fs.existsSync(base)) continue;
      const versions = fs.readdirSync(base).sort(compareVersionsDesc);
      for (const version of versions) {
        const candidate = path.join(base, version, 'bin', 'mongod.exe');
        if (fs.existsSync(candidate)) candidates.push(candidate);
      }
    }
  } else {
    candidates.push('/usr/bin/mongod', '/usr/local/bin/mongod', '/opt/homebrew/bin/mongod');
  }

  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
};

const killProcessTree = (child) => {
  if (!child || !child.pid) return;
  if (isWindows) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true
    });
    return;
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // ignore already-exited processes
  }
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

  await sleep(1000);
  if (!(await isPortOpen(MONGO_HOST, MONGO_PORT))) {
    const mongodPath = findMongodBinary();
    if (!mongodPath) {
      console.error('\n❌ MongoDB başlatılamadı!');
      console.error('   mongod.exe PATH\'te veya standart kurulum klasöründe bulunamadı ve MongoDB servisi çalışmıyor.');
      console.error('\n💡 Çözüm: MongoDB 8.x/9.x Community kurun veya');
      console.error('   MongoDB servisini başlatın ("net start MongoDB").');
      process.exit(1);
    }

    const dataDir = process.env.MONGO_DATA_DIR || path.join(DATA_ROOT, 'data');
    const logDir = process.env.MONGO_LOG_DIR || path.join(DATA_ROOT, 'log');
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

    mongoProcess.spawnError = null;
    mongoProcess.on('error', (err) => {
      mongoProcess.spawnError = err;
      console.error('❌ mongod başlatma hatası:', err.message);
    });
    mongoProcess.on('exit', (code, signal) => {
      if (code !== 0 && code !== null) {
        console.error(`❌ mongod erken kapandı (kod: ${code}, sinyal: ${signal ?? '-'}). Log: ${logPath}`);
      }
    });

    return { startedByUs: true, process: mongoProcess };
  }

  return { startedByUs: false, process: null };
};

const waitForMongo = async (mongoProcess) => {
  const deadline = Date.now() + CONNECT_TIMEOUT_MS;
  process.stdout.write('⏳ MongoDB bağlantısı bekleniyor');
  while (Date.now() < deadline) {
    if (await isPortOpen(MONGO_HOST, MONGO_PORT)) {
      process.stdout.write('\n');
      return true;
    }
    if (mongoProcess && (mongoProcess.spawnError || mongoProcess.exitCode !== null)) {
      process.stdout.write('\n');
      return false;
    }
    process.stdout.write('.');
    await sleep(POLL_INTERVAL_MS);
  }
  process.stdout.write('\n');
  return false;
};

const main = async () => {
  const { startedByUs, process: mongoProcess } = await tryStartMongo();

  const connected = await waitForMongo(mongoProcess);
  if (!connected) {
    if (mongoProcess?.spawnError) {
      console.error(`   mongod başlatma hatası: ${mongoProcess.spawnError.message}`);
    } else if (mongoProcess?.exitCode !== null && mongoProcess?.exitCode !== undefined) {
      console.error(`   mongod erken kapandı (çıkış kodu: ${mongoProcess.exitCode}).`);
    }
    console.error(`\n❌ MongoDB'ye ${MONGO_HOST}:${MONGO_PORT} üzerinden bağlanılamadı.`);
    console.error('   Frontend ve backend başlatılmadı. Lütfen MongoDB servisini kontrol edin.');
    if (startedByUs) killProcessTree(mongoProcess);
    process.exit(1);
  }

  console.log(`✅ MongoDB bağlantısı doğrulandı (${MONGO_HOST}:${MONGO_PORT}).`);
  console.log('🚀 Backend ve Frontend başlatılıyor...\n');

  const concurrently = spawn('npm', ['run', 'dev:servers'], {
    stdio: 'inherit',
    shell: isWindows,
    cwd: __dirname
  });

  let shuttingDown = false;
  const shutdown = (code = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n\n⏹️  Uygulamalar kapatılıyor...');
    killProcessTree(concurrently);
    if (startedByUs) killProcessTree(mongoProcess);
    process.exit(code);
  };

  concurrently.on('exit', (code) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (startedByUs) killProcessTree(mongoProcess);
    process.exit(code ?? 0);
  });

  ['SIGINT', 'SIGTERM', 'SIGHUP'].forEach((signal) => {
    process.on(signal, () => shutdown(0));
  });
};

main().catch((err) => {
  console.error('❌ Hata:', err.message);
  process.exit(1);
});
