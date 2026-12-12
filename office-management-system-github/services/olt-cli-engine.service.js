'use strict';

const crypto = require('crypto');
const net = require('net');
const snmpClient = require('./snmp-client.service');
const { getJwtSecret } = require('../config/env');

const MAX_SESSIONS_PER_USER = 5;
const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 menit
const MAX_OUTPUT_BYTES = 512 * 1024; // 512 KB per eksekusi

// ==================== 1. CREDENTIAL VAULT (AES-256-GCM) ====================
function deriveVaultKey(secret) {
  return crypto.scryptSync(String(secret || 'oms-olt-vault-key'), 'oms-olt-cli-salt-v1', 32);
}

function getVaultKey() {
  const secret = String(process.env.OLT_CREDENTIAL_SECRET || getJwtSecret() || 'oms-olt-vault-key');
  return deriveVaultKey(secret);
}

function getCandidateVaultSecrets() {
  const list = [
    process.env.OLT_CREDENTIAL_SECRET,
    process.env.JWT_SECRET,
    getJwtSecret(),
    'rahasia-office-management-2026-aman',
    'oms-olt-vault-key',
  ].map((s) => String(s || '').trim()).filter(Boolean);
  return [...new Set(list)];
}

function encryptCredentials(credsObj) {
  const iv = crypto.randomBytes(12);
  const key = getVaultKey();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = JSON.stringify({
    username: String(credsObj?.username || ''),
    password: String(credsObj?.password || ''),
    enablePassword: String(credsObj?.enablePassword || ''),
  });
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptCredentials(encryptedStr) {
  if (!encryptedStr || typeof encryptedStr !== 'string') {
    return { username: '', password: '', enablePassword: '' };
  }
  const parts = encryptedStr.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Format kredensial terenkripsi tidak valid. Silakan Edit OLT dan simpan ulang username/password.');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const data = Buffer.from(parts[3], 'base64');

  for (const secret of getCandidateVaultSecrets()) {
    try {
      const key = deriveVaultKey(secret);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      return JSON.parse(plain);
    } catch (_) {
      // Coba kandidat kunci berikutnya
    }
  }
  throw new Error('Kredensial OLT tidak dapat didekripsi karena kunci enkripsi server (JWT_SECRET / OLT_CREDENTIAL_SECRET) berbeda. Silakan Edit perangkat OLT ini dan masukkan ulang username & password.');
}

// ==================== 2. PARAMETER INTERPOLATION & SAFETY ====================
const DANGEROUS_PARAM_RE = /[\r\n\x00-\x1f;&|`$<>]/;

function resolveCommandTemplate(rawTemplate, parameterSchema = [], inputValues = {}) {
  const template = String(rawTemplate || '');
  if (!template.trim()) {
    throw new Error('Perintah CLI tidak boleh kosong.');
  }
  const schemaList = Array.isArray(parameterSchema) ? parameterSchema : [];
  const schemaMap = new Map(schemaList.map((p) => [String(p.name || '').trim(), p]));

  const placeholders = new Set();
  const re = /\{([A-Za-z0-9_.-]+)\}/g;
  let m;
  while ((m = re.exec(template)) !== null) {
    placeholders.add(m[1]);
  }

  let resolved = template;
  for (const name of placeholders) {
    const def = schemaMap.get(name) || { name, type: 'text', required: true, default: '' };
    const rawVal = inputValues[name] !== undefined && inputValues[name] !== ''
      ? inputValues[name]
      : (def.default !== undefined ? def.default : '');
    const strVal = String(rawVal ?? '').trim();

    if (!strVal && def.required !== false) {
      throw new Error(`Parameter wajib "${name}" belum diisi.`);
    }
    if (DANGEROUS_PARAM_RE.test(strVal)) {
      throw new Error(`Nilai parameter "${name}" mengandung karakter terlarang.`);
    }
    if (strVal && def.type === 'number' && !/^-?\d+(\.\d+)?$/.test(strVal)) {
      throw new Error(`Parameter "${name}" harus berupa angka.`);
    }
    if (strVal && def.type === 'select' && Array.isArray(def.options) && def.options.length > 0) {
      const allowed = def.options.map((o) => String(o));
      if (!allowed.includes(strVal)) {
        throw new Error(`Nilai parameter "${name}" tidak termasuk dalam pilihan yang diizinkan.`);
      }
    }
    resolved = resolved.split(`{${name}}`).join(strVal);
  }
  return resolved;
}

function isRiskyCommand(cmd) {
  const s = String(cmd || '').trim().toLowerCase();
  return /^(reload|reboot|reset|erase|format|delete|factory|shutdown|write|save|copy|configure|config|conf\s+t|undo\s+|no\s+|ont\s+delete|onu\s+delete)/i.test(s);
}

// ==================== 3. TELNET IAC & ANSI CLEANING ====================
function stripTelnetIac(buf, socket) {
  const out = [];
  let i = 0;
  while (i < buf.length) {
    if (buf[i] === 255 && i + 2 < buf.length) {
      const cmd = buf[i + 1];
      const opt = buf[i + 2];
      if (socket && !socket.destroyed) {
        if (cmd === 253) socket.write(Buffer.from([255, 252, opt])); // DO -> WONT
        else if (cmd === 251) socket.write(Buffer.from([255, 254, opt])); // WILL -> DONT
      }
      i += 3;
      continue;
    }
    out.push(buf[i]);
    i += 1;
  }
  return Buffer.from(out).toString('utf8');
}

function stripAnsi(text) {
  return String(text || '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\x08+/g, '')
    .replace(/\x00/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

function detectPrompt(text, customPattern = '') {
  const lines = stripAnsi(text).split('\n').map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return '';
  const last = lines[lines.length - 1].trim();
  if (customPattern) {
    try {
      const re = new RegExp(customPattern);
      if (re.test(last)) return last;
    } catch (_) { /* fallback */ }
  }
  if (/^[A-Za-z0-9_.\-/()[\]:@ ]{1,64}[>#$]\s*$/.test(last)) return last;
  return '';
}

// ==================== 4. INTERACTIVE SESSION ADAPTERS ====================
class TelnetInteractiveSession {
  constructor(opts) {
    this.id = opts.sessionId;
    this.deviceId = opts.deviceId;
    this.userId = opts.userId;
    this.host = opts.host;
    this.port = Number(opts.port || 23);
    this.username = opts.username || '';
    this.password = opts.password || '';
    this.promptPattern = opts.promptPattern || '';
    this.pagination = opts.pagination || { enabled: true, promptPattern: '--More--|---- More ----|<--- More --->', continueKey: ' ' };
    this.timeoutMs = Number(opts.timeoutMs || 15000);
    this.socket = null;
    this.connected = false;
    this.currentPrompt = '';
    this.banner = '';
    this.lastActivity = Date.now();
    this.busy = false;
    this._onDataListeners = new Set();
  }

  connect() {
    return new Promise((resolve, reject) => {
      const sock = new net.Socket();
      this.socket = sock;
      let buf = '';
      let sentUser = false;
      let sentPass = false;
      let settled = false;

      const finishOk = (prompt) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.connected = true;
        this.currentPrompt = prompt || '';
        this.banner = stripAnsi(buf).trim();
        this.lastActivity = Date.now();
        sock.removeListener('data', onHandshake);
        sock.on('data', (chunk) => {
          const txt = stripTelnetIac(chunk, sock);
          this.lastActivity = Date.now();
          this._onDataListeners.forEach((fn) => fn(txt));
        });
        resolve({ prompt: this.currentPrompt, banner: this.banner });
      };

      const finishErr = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.close();
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const timer = setTimeout(() => {
        if (buf.trim()) {
          const p = detectPrompt(buf, this.promptPattern);
          if (p) return finishOk(p);
        }
        finishErr(new Error(`Timeout koneksi Telnet ke ${this.host}:${this.port} (${this.timeoutMs}ms)`));
      }, this.timeoutMs);

      const nudgeTimer = setTimeout(() => {
        if (!settled && !buf.trim() && !sock.destroyed) {
          sock.write('\r\n');
        }
      }, 450);

      const origFinishOk = finishOk;
      const onHandshake = (chunk) => {
        clearTimeout(nudgeTimer);
        const txt = stripTelnetIac(chunk, sock);
        buf += txt;
        const tail = stripAnsi(buf).slice(-300);

        if (!sentUser && /(username|login|user name|user)\s*:\s*$/i.test(tail)) {
          sentUser = true;
          sock.write(`${this.username}\r\n`);
          return;
        }
        if (!sentPass && /(password|passwd)\s*:\s*$/i.test(tail)) {
          sentPass = true;
          sock.write(`${this.password}\r\n`);
          return;
        }
        if (/(login incorrect|authentication failed|invalid password|access denied)/i.test(tail)) {
          return finishErr(new Error(`Autentikasi Telnet ditolak oleh perangkat: ${tail.trim()}`));
        }
        const prompt = detectPrompt(tail, this.promptPattern);
        if (prompt && (sentPass || !this.password)) {
          origFinishOk(prompt);
        }
      };

      sock.on('data', onHandshake);
      sock.on('error', (err) => finishErr(new Error(`Koneksi Telnet gagal (${this.host}:${this.port}): ${err.message}`)));
      sock.on('close', () => {
        this.connected = false;
        if (!settled) finishErr(new Error('Koneksi Telnet ditutup oleh perangkat sebelum login selesai.'));
      });

      sock.connect(this.port, this.host);
    });
  }

  execute(command, timeoutMs = 15000, paginationEnabled = true) {
    if (!this.connected || !this.socket || this.socket.destroyed) {
      return Promise.reject(new Error('Sesi CLI tidak aktif. Silakan Connect ulang ke perangkat OLT.'));
    }
    if (this.busy) {
      return Promise.reject(new Error('Sesi sedang menjalankan perintah lain. Mohon tunggu selesai.'));
    }
    this.busy = true;
    const startTs = Date.now();
    const rawCmd = String(command ?? '');

    return new Promise((resolve, reject) => {
      let output = '';
      let settled = false;
      let settleTimer = null;
      const pagPattern = this.pagination?.promptPattern || '--More--|---- More ----|<--- More --->';
      const pagRegex = new RegExp(pagPattern, 'i');
      const pagKey = this.pagination?.continueKey || ' ';

      const done = (err = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        if (settleTimer) clearTimeout(settleTimer);
        this._onDataListeners.delete(onData);
        this.busy = false;
        this.lastActivity = Date.now();
        if (err) return reject(err);

        const cleaned = stripAnsi(output);
        const prompt = detectPrompt(cleaned, this.promptPattern) || this.currentPrompt;
        this.currentPrompt = prompt;
        resolve({
          output: cleaned,
          prompt: this.currentPrompt,
          durationMs: Date.now() - startTs,
        });
      };

      const hardTimer = setTimeout(() => {
        done(null); // Return whatever raw output was received before timeout
      }, Math.max(800, Number(timeoutMs || 15000)));

      const onData = (txt) => {
        output += txt;
        if (output.length > MAX_OUTPUT_BYTES) {
          return done(null);
        }
        const tail = stripAnsi(output).slice(-250);
        if (paginationEnabled && this.pagination?.enabled !== false && pagRegex.test(tail)) {
          this.socket.write(pagKey);
          return;
        }
        if (settleTimer) clearTimeout(settleTimer);
        const elapsed = Date.now() - startTs;
        const prompt = detectPrompt(tail, this.promptPattern);
        if (prompt && (elapsed >= 60 || output.length > rawCmd.length + 2)) {
          settleTimer = setTimeout(() => done(null), 120);
        }
      };

      this._onDataListeners.add(onData);
      this.socket.write(`${rawCmd}\r\n`);
    });
  }

  close() {
    this.connected = false;
    this.busy = false;
    this._onDataListeners.clear();
    if (this.socket && !this.socket.destroyed) {
      try { this.socket.destroy(); } catch (_) {}
    }
  }
}

class SshInteractiveSession {
  constructor(opts) {
    this.id = opts.sessionId;
    this.deviceId = opts.deviceId;
    this.userId = opts.userId;
    this.host = opts.host;
    this.port = Number(opts.port || 22);
    this.username = opts.username || '';
    this.password = opts.password || '';
    this.promptPattern = opts.promptPattern || '';
    this.pagination = opts.pagination || { enabled: true, promptPattern: '--More--|---- More ----|<--- More --->', continueKey: ' ' };
    this.timeoutMs = Number(opts.timeoutMs || 15000);
    this.client = null;
    this.stream = null;
    this.connected = false;
    this.currentPrompt = '';
    this.banner = '';
    this.lastActivity = Date.now();
    this.busy = false;
    this._onDataListeners = new Set();
  }

  connect() {
    let ssh2;
    try {
      ssh2 = require('ssh2');
    } catch (_) {
      return Promise.reject(
        new Error('Adapter SSH membutuhkan paket npm "ssh2" pada server. Jalankan "npm install ssh2" atau gunakan protokol Telnet jika perangkat mendukungnya.')
      );
    }

    return new Promise((resolve, reject) => {
      const Client = ssh2.Client;
      const conn = new Client();
      this.client = conn;
      let buf = '';
      let settled = false;

      const finishOk = (prompt) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.connected = true;
        this.currentPrompt = prompt || '';
        this.banner = stripAnsi(buf).trim();
        this.lastActivity = Date.now();
        resolve({ prompt: this.currentPrompt, banner: this.banner });
      };

      const finishErr = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.close();
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const timer = setTimeout(() => {
        if (buf.trim()) return finishOk(detectPrompt(buf, this.promptPattern));
        finishErr(new Error(`Timeout koneksi SSH ke ${this.host}:${this.port} (${this.timeoutMs}ms)`));
      }, this.timeoutMs);

      conn.on('ready', () => {
        conn.shell({ term: 'xterm', cols: 160, rows: 48 }, (err, stream) => {
          if (err) return finishErr(err);
          this.stream = stream;
          let initTimer = null;
          stream.on('data', (chunk) => {
            const txt = chunk.toString('utf8');
            this.lastActivity = Date.now();
            if (!settled) {
              buf += txt;
              const p = detectPrompt(buf.slice(-250), this.promptPattern);
              if (p) {
                if (initTimer) clearTimeout(initTimer);
                initTimer = setTimeout(() => finishOk(p), 150);
              }
            } else {
              this._onDataListeners.forEach((fn) => fn(txt));
            }
          });
          stream.on('close', () => {
            this.connected = false;
          });
        });
      });

      conn.on('keyboard-interactive', (_name, _instructions, _lang, _prompts, finish) => {
        finish([this.password || '']);
      });
      conn.on('error', (err) => finishErr(new Error(`Koneksi SSH gagal (${this.host}:${this.port}): ${err.message}`)));
      conn.connect({
        host: this.host,
        port: this.port,
        username: this.username,
        password: this.password,
        tryKeyboard: true,
        readyTimeout: this.timeoutMs,
        algorithms: {
          kex: ['diffie-hellman-group14-sha256', 'diffie-hellman-group14-sha1', 'diffie-hellman-group1-sha1', 'ecdh-sha2-nistp256'],
          cipher: ['aes128-ctr', 'aes192-ctr', 'aes256-ctr', 'aes128-cbc', '3des-cbc'],
          serverHostKey: ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa'],
        },
      });
    });
  }

  execute(command, timeoutMs = 15000, paginationEnabled = true) {
    if (!this.connected || !this.stream) {
      return Promise.reject(new Error('Sesi SSH tidak aktif. Silakan Connect ulang ke perangkat OLT.'));
    }
    if (this.busy) {
      return Promise.reject(new Error('Sesi sedang menjalankan perintah lain. Mohon tunggu selesai.'));
    }
    this.busy = true;
    const startTs = Date.now();
    const rawCmd = String(command ?? '');

    return new Promise((resolve, reject) => {
      let output = '';
      let settled = false;
      let settleTimer = null;
      const pagRegex = new RegExp(this.pagination?.promptPattern || '--More--|---- More ----', 'i');
      const pagKey = this.pagination?.continueKey || ' ';

      const done = (err = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        if (settleTimer) clearTimeout(settleTimer);
        this._onDataListeners.delete(onData);
        this.busy = false;
        this.lastActivity = Date.now();
        if (err) return reject(err);
        const cleaned = stripAnsi(output);
        this.currentPrompt = detectPrompt(cleaned, this.promptPattern) || this.currentPrompt;
        resolve({ output: cleaned, prompt: this.currentPrompt, durationMs: Date.now() - startTs });
      };

      const hardTimer = setTimeout(() => done(null), Math.max(800, Number(timeoutMs || 15000)));
      const onData = (txt) => {
        output += txt;
        if (output.length > MAX_OUTPUT_BYTES) return done(null);
        const tail = stripAnsi(output).slice(-250);
        if (paginationEnabled && this.pagination?.enabled !== false && pagRegex.test(tail)) {
          this.stream.write(pagKey);
          return;
        }
        if (settleTimer) clearTimeout(settleTimer);
        if (detectPrompt(tail, this.promptPattern)) {
          settleTimer = setTimeout(() => done(null), 120);
        }
      };

      this._onDataListeners.add(onData);
      this.stream.write(`${rawCmd}\n`);
    });
  }

  close() {
    this.connected = false;
    this.busy = false;
    this._onDataListeners.clear();
    if (this.stream) {
      try { this.stream.end(); } catch (_) {}
    }
    if (this.client) {
      try { this.client.end(); } catch (_) {}
    }
  }
}

// ==================== 5. SESSION MANAGER ====================
const activeSessions = new Map();
const failedAttempts = new Map(); // brute-force guard per deviceId

function checkBruteForce(deviceId) {
  const rec = failedAttempts.get(String(deviceId));
  if (!rec) return;
  if (Date.now() > rec.resetAt) {
    failedAttempts.delete(String(deviceId));
    return;
  }
  if (rec.count >= 6) {
    const waitSec = Math.ceil((rec.resetAt - Date.now()) / 1000);
    throw new Error(`Terlalu banyak kegagalan koneksi ke perangkat ini. Coba lagi dalam ${waitSec} detik.`);
  }
}

function recordFailedAttempt(deviceId) {
  const key = String(deviceId);
  const cur = failedAttempts.get(key) || { count: 0, resetAt: Date.now() + 60000 };
  cur.count += 1;
  cur.resetAt = Date.now() + 60000;
  failedAttempts.set(key, cur);
}

function clearFailedAttempts(deviceId) {
  failedAttempts.delete(String(deviceId));
}

function cleanupIdleSessions() {
  const now = Date.now();
  for (const [sid, sess] of activeSessions.entries()) {
    if (!sess.connected || now - sess.lastActivity > DEFAULT_IDLE_TIMEOUT_MS) {
      sess.close();
      activeSessions.delete(sid);
    }
  }
}

const cleanupTimer = setInterval(cleanupIdleSessions, 60000);
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

async function openSession({ device, firmwareProfile, userId, timeoutMs = 15000, plainCredentials = null }) {
  cleanupIdleSessions();
  checkBruteForce(device.id);

  const userSessions = Array.from(activeSessions.values()).filter((s) => String(s.userId) === String(userId));
  if (userSessions.length >= MAX_SESSIONS_PER_USER) {
    throw new Error(`Batas maksimal ${MAX_SESSIONS_PER_USER} sesi terminal aktif per user tercapai. Tutup salah satu sesi terlebih dahulu.`);
  }

  const effectiveTimeoutMs = process.env.VERCEL
    ? Math.min(Number(timeoutMs || 15000), 6000)
    : Number(timeoutMs || 15000);
  const creds = plainCredentials || decryptCredentials(device.encrypted_credentials);
  const sessionId = `olt_${device.id}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const opts = {
    sessionId,
    deviceId: device.id,
    userId,
    host: device.management_ip,
    port: device.connection_port,
    username: creds.username,
    password: creds.password,
    promptPattern: firmwareProfile?.prompt_pattern || '',
    pagination: firmwareProfile?.pagination_config || undefined,
    timeoutMs: effectiveTimeoutMs,
  };

  const proto = String(device.connection_protocol || 'ssh').toLowerCase();
  const session = proto === 'telnet' ? new TelnetInteractiveSession(opts) : new SshInteractiveSession(opts);

  try {
    const info = await session.connect();
    clearFailedAttempts(device.id);
    activeSessions.set(sessionId, session);
    return {
      sessionId,
      deviceId: device.id,
      protocol: proto,
      prompt: info.prompt,
      banner: info.banner,
    };
  } catch (err) {
    recordFailedAttempt(device.id);
    throw err;
  }
}

function getSession(sessionId, userId, isSuper = false) {
  const sess = activeSessions.get(sessionId);
  if (!sess) return null;
  if (!isSuper && String(sess.userId) !== String(userId)) return null;
  return sess;
}

function closeSession(sessionId) {
  const sess = activeSessions.get(sessionId);
  if (!sess) return false;
  sess.close();
  activeSessions.delete(sessionId);
  return true;
}

function listUserSessions(userId, isSuper = false) {
  cleanupIdleSessions();
  return Array.from(activeSessions.values())
    .filter((s) => isSuper || String(s.userId) === String(userId))
    .map((s) => ({
      sessionId: s.id,
      deviceId: s.deviceId,
      host: s.host,
      port: s.port,
      connected: s.connected,
      prompt: s.currentPrompt,
      lastActivity: s.lastActivity,
    }));
}

async function testDeviceConnection({ device, firmwareProfile, timeoutMs = 10000 }) {
  const started = Date.now();
  const proto = String(device.connection_protocol || 'ssh').toLowerCase();
  if (proto === 'snmp') {
    const creds = decryptCredentials(device.encrypted_credentials);
    const community = String(creds.password || creds.username || 'public').trim() || 'public';
    const snmpRes = await snmpClient.syncOltViaSnmp({
      brand: device.brand_name || device.brand || '',
      host: device.management_ip,
      port: Number(device.connection_port || 161) || 161,
      community,
      timeoutMs: Math.min(Number(timeoutMs || 8000), 6500),
    });
    return {
      ok: true,
      durationMs: snmpRes.latencyMs || (Date.now() - started),
      prompt: `SNMP (${snmpRes.sysName || 'OK'})`,
      banner: snmpRes.sysDescr || snmpRes.reason || '',
      snmpRes,
    };
  }
  try {
    const res = await openSession({ device, firmwareProfile, userId: 'test', timeoutMs });
    closeSession(res.sessionId);
    return {
      ok: true,
      durationMs: Date.now() - started,
      prompt: res.prompt,
      banner: res.banner,
    };
  } catch (err) {
    const portNum = Number(device.connection_port || 0);
    if (/ECONNREFUSED|ETIMEDOUT/i.test(String(err?.message || '')) && portNum > 0 && portNum !== 22 && portNum !== 23) {
      try {
        const creds = decryptCredentials(device.encrypted_credentials);
        const community = String(creds.password || creds.username || 'public').trim() || 'public';
        const snmpRes = await snmpClient.syncOltViaSnmp({
          brand: device.brand_name || device.brand || '',
          host: device.management_ip,
          port: portNum,
          community,
          timeoutMs: 3500,
        });
        if (snmpRes && snmpRes.online) {
          return {
            ok: true,
            durationMs: snmpRes.latencyMs || (Date.now() - started),
            prompt: `SNMP (${snmpRes.sysName || 'OK'})`,
            banner: snmpRes.sysDescr || snmpRes.reason || '',
            snmpRes,
          };
        }
      } catch (_) {}
    }
    throw err;
  }
}

// ==================== 6. PIPELINE HELPERS: DETECTION & CLI VALIDATION ====================
function parseOltDetectionOutput(rawText = '', fallbackBrand = '', fallbackModel = '') {
  const txt = String(rawText || '');
  let vendor = fallbackBrand || 'Unknown';
  if (/ZXA10|ZXAN|ZTE/i.test(txt)) vendor = 'ZTE';
  else if (/Huawei|MA56\d\d|MA58\d\d/i.test(txt)) vendor = 'Huawei';
  else if (/C-DATA|FD1\d{3}/i.test(txt)) vendor = 'C-DATA';
  else if (/HSGQ|Hioso/i.test(txt)) vendor = 'Hioso';
  else if (/FiberHome|AN5516|AN6000/i.test(txt)) vendor = 'Fiberhome';

  let model = fallbackModel || 'Unknown';
  const modelMatch = txt.match(/\b(ZXA10\s*C\d{3}|C320|C300|C100|MA5608T|MA5680T|MA5800\S*|FD110[48]\S*|FD16\d{2}\S*|HSGQ-\S+|AN5516\S*|AN6000\S*)\b/i);
  if (modelMatch) model = modelMatch[1].trim();

  let firmware = 'Unknown';
  const fwMatch = txt.match(/(?:Version|Software\s+Version|Firmware|Main\s+Version)\s*[:=]?\s*([A-Za-z0-9._\-() ]{3,48})/i);
  if (fwMatch) firmware = fwMatch[1].trim();

  const detectedSlots = [];
  const slotMatches = [...txt.matchAll(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(GTGO|GTGH|GTGHG|GPMD|GPFD|ETGO|SMXA|PRAM|GPON|EPON)\S*\s+.*?(INSERVICE|ONLINE|NORMAL|ACTIVE|OFFLINE|CONFIGFAILED)/gim)];
  slotMatches.forEach((m) => {
    detectedSlots.push({
      rack: m[1],
      shelf: m[2],
      slot: m[3],
      cardType: m[4].toUpperCase(),
      status: m[5].toUpperCase(),
    });
  });

  return { vendor, model, firmware, detectedSlots };
}

function validateCliPlan({ commands = [], params = {}, detectedSlots = [], canConfig = false }) {
  const checks = [];
  const errors = [];
  const warnings = [];
  let hasRisky = false;

  if (!Array.isArray(commands) || commands.length === 0) {
    errors.push('Tidak ada perintah CLI yang akan divalidasi.');
    checks.push({ label: 'Daftar Perintah', status: 'fail', detail: 'Daftar perintah kosong.' });
    return { valid: false, errors, warnings, requiresOperatorApproval: true, checks };
  }

  // 1. Validasi Sintaks & Parameter tak terisi
  let syntaxOk = true;
  commands.forEach((cmd, idx) => {
    const s = String(cmd || '').trim();
    if (!s) {
      syntaxOk = false;
      errors.push(`Baris #${idx + 1} kosong.`);
      return;
    }
    const unreplaced = s.match(/\{[A-Za-z0-9_.-]+\}/g);
    if (unreplaced) {
      syntaxOk = false;
      errors.push(`Baris #${idx + 1} masih memiliki parameter belum terisi: ${unreplaced.join(', ')}`);
    }
    if (/[\r\n\x00]/.test(s)) {
      syntaxOk = false;
      errors.push(`Baris #${idx + 1} mengandung karakter kontrol tidak valid.`);
    }
    if (isRiskyCommand(s)) hasRisky = true;
  });
  checks.push({
    label: 'Sintaks & Parameter CLI',
    status: syntaxOk ? 'pass' : 'fail',
    detail: syntaxOk ? `${commands.length} perintah lolos validasi sintaks & parameter.` : 'Ditemukan sintaks atau parameter belum valid.',
  });

  // 2. Validasi VLAN jika diisi
  if (params.VLAN !== undefined && String(params.VLAN).trim() !== '') {
    const vlanNum = Number(params.VLAN);
    if (!Number.isInteger(vlanNum) || vlanNum < 1 || vlanNum > 4094) {
      errors.push(`VLAN "${params.VLAN}" tidak valid (harus angka 1 - 4094).`);
      checks.push({ label: 'Validasi VLAN', status: 'fail', detail: `VLAN ${params.VLAN} di luar rentang 1-4094.` });
    } else if (vlanNum === 1 || vlanNum === 4095) {
      warnings.push(`VLAN ${vlanNum} adalah VLAN reserved/default. Pastikan sesuai standar jaringan.`);
      checks.push({ label: 'Validasi VLAN', status: 'warn', detail: `VLAN ${vlanNum} (default/reserved).` });
    } else {
      checks.push({ label: 'Validasi VLAN', status: 'pass', detail: `VLAN ${vlanNum} valid.` });
    }
  } else {
    checks.push({ label: 'Validasi VLAN', status: 'pass', detail: 'Mode monitoring / tidak mengubah VLAN.' });
  }

  // 3. Validasi Interface & Kompatibilitas Slot
  if (Array.isArray(detectedSlots) && detectedSlots.length > 0) {
    const gponSlots = detectedSlots.filter((s) => /GTGO|GTGH|GPON|EPON/i.test(s.cardType)).map((s) => String(s.slot));
    const slotInCmd = commands.map((c) => String(c).match(/gpon-(?:olt|onu)_\d+\/(\d+)\/\d+/i)?.[1]).filter(Boolean);
    const mismatch = slotInCmd.filter((sl) => gponSlots.length > 0 && !gponSlots.includes(String(sl)));
    if (mismatch.length > 0) {
      warnings.push(`Interface merujuk Slot ${[...new Set(mismatch)].join(', ')}, sedangkan board GPON terdeteksi di Slot ${gponSlots.join(', ')}.`);
      checks.push({ label: 'Kompatibilitas Interface & Slot', status: 'warn', detail: `Board GPON terdeteksi di Slot ${gponSlots.join(', ')}.` });
    } else {
      checks.push({ label: 'Kompatibilitas Interface & Slot', status: 'pass', detail: `Cocok dengan board GPON aktif (Slot ${gponSlots.join(', ') || '-'}).` });
    }
  } else {
    checks.push({ label: 'Kompatibilitas Interface & Slot', status: 'pass', detail: 'Format interface valid.' });
  }

  // 4. Validasi Hak Akses Perintah
  if (hasRisky && !canConfig) {
    errors.push('Terdapat perintah konfigurasi/berisiko yang membutuhkan izin olt_cli.config.');
    checks.push({ label: 'Hak Akses Eksekusi', status: 'fail', detail: 'Izin olt_cli.config diperlukan.' });
  } else {
    checks.push({
      label: 'Hak Akses Eksekusi',
      status: hasRisky ? 'warn' : 'pass',
      detail: hasRisky ? 'Mengandung perintah konfigurasi — wajib persetujuan operator.' : 'Perintah monitoring aman dieksekusi.',
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    requiresOperatorApproval: true,
    hasRiskyCommands: hasRisky,
    checks,
  };
}

module.exports = {
  encryptCredentials,
  decryptCredentials,
  resolveCommandTemplate,
  isRiskyCommand,
  detectPrompt,
  openSession,
  getSession,
  closeSession,
  listUserSessions,
  testDeviceConnection,
  parseOltDetectionOutput,
  validateCliPlan,
};
