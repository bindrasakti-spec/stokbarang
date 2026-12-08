'use strict';

const dgram = require('dgram');

/**
 * Zero-dependency Pure Node.js SNMP v1/v2c (UDP) Client
 * Mendukung GetRequest, GetNextRequest, GetBulkRequest, dan HSGQ Enterprise MIB (.1.3.6.1.4.1.50224).
 */

function encodeLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let temp = len;
  while (temp > 0) {
    bytes.unshift(temp & 0xff);
    temp >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function encodeTlv(tag, valueBuf) {
  const lenBuf = encodeLength(valueBuf.length);
  return Buffer.concat([Buffer.from([tag]), lenBuf, valueBuf]);
}

function encodeInteger(val) {
  let n = parseInt(val, 10) || 0;
  const bytes = [];
  if (n === 0) {
    bytes.push(0);
  } else if (n > 0) {
    while (n > 0) {
      bytes.unshift(n & 0xff);
      n >>= 8;
    }
    if (bytes[0] & 0x80) bytes.unshift(0x00);
  } else {
    // Two's complement for negative integers
    let v = n;
    while (true) {
      bytes.unshift(v & 0xff);
      v >>= 8;
      if ((v === 0 && (bytes[0] & 0x80) === 0) || (v === -1 && (bytes[0] & 0x80) !== 0)) {
        break;
      }
    }
  }
  return encodeTlv(0x02, Buffer.from(bytes));
}

function encodeOctetString(str) {
  return encodeTlv(0x04, Buffer.from(String(str || ''), 'utf8'));
}

function encodeNull() {
  return Buffer.from([0x05, 0x00]);
}

function encodeOid(oidStr) {
  const parts = String(oidStr || '')
    .replace(/^\.+/, '')
    .split('.')
    .filter(Boolean)
    .map((p) => parseInt(p, 10));
  if (parts.length < 2) throw new Error(`OID tidak valid: ${oidStr}`);

  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i] >>> 0;
    if (val < 0x80) {
      out.push(val);
    } else {
      const stack = [val & 0x7f];
      val >>>= 7;
      while (val > 0) {
        stack.unshift((val & 0x7f) | 0x80);
        val >>>= 7;
      }
      out.push(...stack);
    }
  }
  return encodeTlv(0x06, Buffer.from(out));
}

function decodeLength(buf, offset) {
  const first = buf[offset];
  if (first < 0x80) return { length: first, nextOffset: offset + 1 };
  const numBytes = first & 0x7f;
  let length = 0;
  for (let i = 0; i < numBytes; i++) {
    length = (length << 8) | buf[offset + 1 + i];
  }
  return { length, nextOffset: offset + 1 + numBytes };
}

function decodeOid(buf) {
  if (!buf || buf.length === 0) return '';
  const first = buf[0];
  const parts = [Math.floor(first / 40), first % 40];
  let val = 0;
  for (let i = 1; i < buf.length; i++) {
    const b = buf[i];
    val = (val << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) {
      parts.push(val >>> 0);
      val = 0;
    }
  }
  return parts.join('.');
}

function decodeSignedInt(buf) {
  if (!buf || buf.length === 0) return 0;
  let val = (buf[0] & 0x80) ? -1 : 0;
  for (let i = 0; i < buf.length; i++) {
    val = (val << 8) | buf[i];
  }
  return val;
}

function decodeUnsignedInt(buf) {
  let val = 0;
  for (let i = 0; i < buf.length; i++) {
    val = val * 256 + buf[i];
  }
  return val;
}

function readTlv(buf, offset) {
  if (offset >= buf.length) return null;
  const tag = buf[offset];
  const { length, nextOffset } = decodeLength(buf, offset + 1);
  const value = buf.subarray(nextOffset, nextOffset + length);
  return { tag, value, endOffset: nextOffset + length };
}

function parseValueByTag(tag, valBuf) {
  switch (tag) {
    case 0x02:
      return decodeSignedInt(valBuf);
    case 0x04:
      return valBuf.toString('utf8');
    case 0x05:
      return null;
    case 0x06:
      return decodeOid(valBuf);
    case 0x41:
    case 0x42:
    case 0x43:
    case 0x46:
      return decodeUnsignedInt(valBuf);
    case 0x80:
      return { exception: 'noSuchObject' };
    case 0x81:
      return { exception: 'noSuchInstance' };
    case 0x82:
      return { exception: 'endOfMibView' };
    default:
      return valBuf.toString('hex');
  }
}

function buildSnmpPacket({ version = 1, community = 'public', pduTag = 0xa0, requestId = 1, nonRepeaters = 0, maxRepetitions = 0, oids = [] }) {
  const varbinds = oids.map((oid) =>
    encodeTlv(0x30, Buffer.concat([encodeOid(oid), encodeNull()]))
  );
  const varbindList = encodeTlv(0x30, Buffer.concat(varbinds));
  const pduBody = Buffer.concat([
    encodeInteger(requestId),
    encodeInteger(pduTag === 0xa5 ? nonRepeaters : 0),
    encodeInteger(pduTag === 0xa5 ? maxRepetitions : 0),
    varbindList,
  ]);
  const pdu = encodeTlv(pduTag, pduBody);
  return encodeTlv(0x30, Buffer.concat([encodeInteger(version), encodeOctetString(community), pdu]));
}

function decodeSnmpResponse(buf) {
  const outer = readTlv(buf, 0);
  if (!outer || outer.tag !== 0x30) throw new Error('Paket SNMP tidak valid');
  const verTlv = readTlv(outer.value, 0);
  const commTlv = readTlv(outer.value, verTlv.endOffset);
  const pduTlv = readTlv(outer.value, commTlv.endOffset);
  if (!pduTlv) throw new Error('PDU SNMP tidak ditemukan');

  const reqIdTlv = readTlv(pduTlv.value, 0);
  const errStatusTlv = readTlv(pduTlv.value, reqIdTlv.endOffset);
  const errIndexTlv = readTlv(pduTlv.value, errStatusTlv.endOffset);
  const vbListTlv = readTlv(pduTlv.value, errIndexTlv.endOffset);

  const varbinds = [];
  let pos = 0;
  while (vbListTlv && pos < vbListTlv.value.length) {
    const vbTlv = readTlv(vbListTlv.value, pos);
    if (!vbTlv) break;
    pos = vbTlv.endOffset;
    const oidTlv = readTlv(vbTlv.value, 0);
    const valTlv = readTlv(vbTlv.value, oidTlv.endOffset);
    if (!oidTlv || !valTlv) continue;
    varbinds.push({
      oid: decodeOid(oidTlv.value),
      tag: valTlv.tag,
      value: parseValueByTag(valTlv.tag, valTlv.value),
      raw: valTlv.value,
    });
  }

  return {
    version: decodeSignedInt(verTlv.value),
    requestId: decodeSignedInt(reqIdTlv.value),
    errorStatus: decodeSignedInt(errStatusTlv.value),
    errorIndex: decodeSignedInt(errIndexTlv.value),
    varbinds,
  };
}

function sendSnmpUdp(host, port, packet, expectedReqId, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { sock.close(); } catch (_) {}
      reject(new Error(`Timeout SNMP ke ${host}:${port} (${timeoutMs}ms)`));
    }, timeoutMs);

    sock.on('error', (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { sock.close(); } catch (_) {}
      reject(err);
    });

    sock.on('message', (msg) => {
      if (done) return;
      try {
        const parsed = decodeSnmpResponse(msg);
        if (parsed.requestId !== expectedReqId) return;
        done = true;
        clearTimeout(timer);
        try { sock.close(); } catch (_) {}
        resolve(parsed);
      } catch (err) {
        // ignore malformed unrelated packet
      }
    });

    sock.send(packet, port, host, (err) => {
      if (err && !done) {
        done = true;
        clearTimeout(timer);
        try { sock.close(); } catch (_) {}
        reject(err);
      }
    });
  });
}

let reqSeq = 1000;
function nextReqId() {
  reqSeq = (reqSeq + 1) % 0x7fffffff;
  return reqSeq || 1001;
}

async function snmpGet(host, port = 161, community = 'public', oids = [], timeoutMs = 2500) {
  const reqId = nextReqId();
  const pkt = buildSnmpPacket({ version: 1, community, pduTag: 0xa0, requestId: reqId, oids });
  return sendSnmpUdp(host, port, pkt, reqId, timeoutMs);
}

async function snmpGetNext(host, port = 161, community = 'public', oid, timeoutMs = 1500) {
  const reqId = nextReqId();
  const pkt = buildSnmpPacket({ version: 1, community, pduTag: 0xa1, requestId: reqId, oids: [oid] });
  return sendSnmpUdp(host, port, pkt, reqId, timeoutMs);
}

async function snmpWalk(host, port = 161, community = 'public', rootOid, opts = {}) {
  const cleanRoot = String(rootOid || '').replace(/^\.+/, '');
  const timeoutMs = Number(opts.timeoutMs || 2200);
  const deadline = Date.now() + Number(opts.maxDurationMs || 8000);
  const maxRows = Number(opts.maxRows || 1200);
  const maxRetries = Number(opts.retries ?? 2);
  const maxReps = Number(opts.maxRepetitions || 16);
  const results = [];
  let currentOid = cleanRoot;
  let useBulk = opts.useBulk !== false;
  let bulkFailures = 0;

  while (results.length < maxRows && Date.now() < deadline) {
    let resp = null;
    let lastErr = null;
    for (let attempt = 0; attempt <= maxRetries && Date.now() < deadline; attempt++) {
      const rem = deadline - Date.now();
      if (rem < 200) break;
      const reqId = nextReqId();
      const pkt = buildSnmpPacket({
        version: useBulk ? 1 : 0,
        community,
        pduTag: useBulk ? 0xa5 : 0xa1,
        requestId: reqId,
        nonRepeaters: 0,
        maxRepetitions: useBulk ? maxReps : 0,
        oids: [currentOid],
      });
      try {
        resp = await sendSnmpUdp(host, port, pkt, reqId, Math.min(timeoutMs, rem));
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (useBulk) {
          bulkFailures++;
          if (bulkFailures >= 2) useBulk = false;
        }
      }
    }
    if (lastErr || !resp) break;

    if (!resp.varbinds || resp.varbinds.length === 0 || resp.errorStatus !== 0) break;
    let stop = false;
    for (const vb of resp.varbinds) {
      if (vb.value && typeof vb.value === 'object' && vb.value.exception) {
        stop = true;
        break;
      }
      if (vb.oid !== cleanRoot && !vb.oid.startsWith(`${cleanRoot}.`)) {
        stop = true;
        break;
      }
      if (vb.oid === currentOid) {
        stop = true;
        break;
      }
      results.push(vb);
      currentOid = vb.oid;
      if (results.length >= maxRows) {
        stop = true;
        break;
      }
    }
    if (stop) break;
  }

  return results;
}

async function runWithConcurrency(taskFns, limit = 2) {
  const results = new Array(taskFns.length);
  let nextIdx = 0;
  const workerCount = Math.min(limit, taskFns.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIdx < taskFns.length) {
      const idx = nextIdx++;
      results[idx] = await taskFns[idx]();
    }
  });
  await Promise.all(workers);
  return results;
}

function decodeSnmpMac(vb) {
  if (!vb) return '-';
  if (Buffer.isBuffer(vb.raw) && vb.raw.length === 6) {
    return Array.from(vb.raw).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  }
  const str = String(vb.value || '').trim();
  const hex = str.replace(/[^0-9A-Fa-f]/g, '');
  if (hex.length === 12) {
    return hex.toUpperCase().match(/.{2}/g).join(':');
  }
  return str || '-';
}

function scaleHsgqRxDbm(rawVal) {
  const n = Number(rawVal);
  if (!Number.isFinite(n) || n === 0 || Math.abs(n) >= 32767) return null;
  if (n <= -500) return Number((n / 100).toFixed(2));
  if (n <= -50) return Number((n / 10).toFixed(2));
  if (n < 0 && n >= -45) return Number(n.toFixed(2));
  return null;
}

function scaleCdataRxDbm(rawVal) {
  const scaled = scaleHsgqRxDbm(rawVal);
  if (scaled !== null) return scaled;
  const n = Number(rawVal);
  // Sebagian firmware C-DATA FD-ONU-MIB mengembalikan daya optik dalam satuan 0.1 uW (positif)
  if (Number.isFinite(n) && n > 0 && n < 20000) {
    const dbm = 10 * Math.log10(n / 10000);
    if (Number.isFinite(dbm) && dbm >= -45 && dbm <= 10) {
      return Number(dbm.toFixed(2));
    }
  }
  return null;
}

function decodeHsgqIndex(suffixParts) {
  const parts = Array.isArray(suffixParts) ? suffixParts : String(suffixParts || '').split('.').filter(Boolean);
  if (parts.length >= 2) {
    const p1 = parseInt(parts[parts.length - 2], 10);
    const p2 = parseInt(parts[parts.length - 1], 10);
    if (Number.isFinite(p1) && Number.isFinite(p2) && p1 >= 0 && p1 <= 32 && p2 >= 1 && p2 <= 128) {
      const prefix = parts.length >= 3 ? `${parts[parts.length - 3]}/${p1}` : `0/${p1}`;
      return { ponNum: String(p1 || 1), ponName: prefix, onuIdx: String(p2), key: parts.join('.') };
    }
  }
  const single = parseInt(parts[0], 10);
  if (Number.isFinite(single) && single > 65535 && (single & 0xff) === 0) {
    const ponNum = ((single >> 16) & 0xff) || 1;
    const onuIdx = ((single >> 8) & 0xff) || 1;
    const slotNum = (single >> 24) & 0xff;
    return {
      ponNum: String(ponNum),
      ponName: `${slotNum}/${ponNum}`,
      onuIdx: String(onuIdx),
      key: parts.join('.'),
    };
  }
  if (Number.isFinite(single) && single > 256) {
    const onuIdx = single & 0xff;
    const ponNum = ((single >> 8) & 0xff) || ((single >> 16) & 0xff) || 1;
    return {
      ponNum: String(ponNum),
      ponName: `0/${ponNum}`,
      onuIdx: String(onuIdx || 1),
      key: parts.join('.'),
    };
  }
  return {
    ponNum: '1',
    ponName: '0/1',
    onuIdx: String(Number.isFinite(single) ? single : 1),
    key: parts.join('.'),
  };
}

/**
 * Sinkronisasi OLT HSGQ via SNMP v2c (EPON .50224.3.3 & GPON .50224.3.12).
 */
function filterSnmpOnusByPon(onus, targetPon = 0, targetPonName = '') {
  const cleanName = String(targetPonName || '').trim();
  if (cleanName && /^\d+\/\d+\/\d+$/.test(cleanName)) {
    return onus.filter((u) => String(u.ponName || '').trim() === cleanName);
  }
  if (targetPon > 0) {
    const targetLabel = `PON ${targetPon}`;
    return onus.filter((u) => u.ponPort === targetLabel);
  }
  return onus;
}

async function syncHsgqViaSnmp({ host, port = 161, community = 'public', targetPon = 0, targetPonName = '', timeoutMs = 8000 }) {
  const started = Date.now();
  const sysResp = await snmpGet(host, port, community, ['1.3.6.1.2.1.1.1.0', '1.3.6.1.2.1.1.5.0'], Math.min(2500, timeoutMs));
  const sysDescr = String(sysResp.varbinds?.[0]?.value || '').trim();
  const sysName = String(sysResp.varbinds?.[1]?.value || '').trim();

  const remBudget = Math.max(2500, timeoutMs - (Date.now() - started) - 300);
  const eponRoot = '1.3.6.1.4.1.50224.3.3.2.1';
  const gponRoot = '1.3.6.1.4.1.50224.3.12.2.1';

  // Walk kolom Nama (.2), MAC (.7), Status (.9), dan RX Power (.3.3.3.1.4) secara paralel agar cepat (<5s)
  let isGpon = false;
  const [eponNames, eponMacs, eponStats, eponOpt] = await Promise.all([
    snmpWalk(host, port, community, `${eponRoot}.2`, { maxDurationMs: remBudget, maxRows: 600 }),
    snmpWalk(host, port, community, `${eponRoot}.7`, { maxDurationMs: remBudget, maxRows: 600 }),
    snmpWalk(host, port, community, `${eponRoot}.9`, { maxDurationMs: remBudget, maxRows: 600 }),
    snmpWalk(host, port, community, '1.3.6.1.4.1.50224.3.3.3.1.4', { maxDurationMs: remBudget, maxRows: 600 }),
  ]);

  let onuRows = [...eponNames, ...eponMacs, ...eponStats];
  let optRows = eponOpt;

  if (onuRows.length === 0) {
    const gponBudget = Math.max(1500, timeoutMs - (Date.now() - started) - 300);
    const [gNames, gStats, gSns, gOpt] = await Promise.all([
      snmpWalk(host, port, community, `${gponRoot}.2`, { maxDurationMs: gponBudget, maxRows: 600 }),
      snmpWalk(host, port, community, `${gponRoot}.3`, { maxDurationMs: gponBudget, maxRows: 600 }),
      snmpWalk(host, port, community, `${gponRoot}.15`, { maxDurationMs: gponBudget, maxRows: 600 }),
      snmpWalk(host, port, community, '1.3.6.1.4.1.50224.3.12.3.1.4', { maxDurationMs: gponBudget, maxRows: 600 }),
    ]);
    onuRows = [...gNames, ...gStats, ...gSns];
    optRows = gOpt;
    if (onuRows.length > 0) isGpon = true;
  }

  const tablePrefix = isGpon ? gponRoot : eponRoot;
  const optRoot = isGpon ? '1.3.6.1.4.1.50224.3.12.3.1.4' : '1.3.6.1.4.1.50224.3.3.3.1.4';
  const byIdx = new Map();

  for (const vb of onuRows) {
    const rel = vb.oid.slice(tablePrefix.length + 1).split('.');
    if (rel.length < 2) continue;
    const col = parseInt(rel[0], 10);
    const idxKey = rel.slice(1).join('.');
    const meta = decodeHsgqIndex(rel.slice(1));
    const rec = byIdx.get(idxKey) || {
      onuId: `${meta.ponName}:${meta.onuIdx}`,
      ponPort: `PON ${meta.ponNum}`,
      ponName: meta.ponName,
      name: `ONU-${meta.ponNum}-${meta.onuIdx}`,
      mac: '-',
      rxPowerDbm: null,
      status: 'Online',
    };

    if (col === 1 && typeof vb.value === 'string') {
      const m = vb.value.trim().match(/(\d+\/(\d+)(?:\/(\d+))?:(\d+))/);
      if (m) {
        const pName = m[1].split(':')[0];
        const pNum = String(parseInt(m[3] || m[2], 10));
        const oIdx = String(parseInt(m[4], 10));
        rec.onuId = m[1];
        rec.ponName = pName;
        rec.ponPort = `PON ${pNum}`;
        if (rec.name.startsWith('ONU-')) rec.name = `ONU-${pNum}-${oIdx}`;
      }
    } else if (col === 2 && typeof vb.value === 'string' && vb.value.trim()) {
      rec.name = vb.value.trim();
    } else if ((!isGpon && col === 7) || (isGpon && col === 15)) {
      const mac = decodeSnmpMac(vb);
      if (mac && mac !== '-') rec.mac = mac;
    } else if ((!isGpon && col === 9) || (isGpon && col === 3)) {
      rec.status = Number(vb.value) === 1 ? 'Online' : 'Offline';
    }
    byIdx.set(idxKey, rec);
  }

  for (const vb of optRows) {
    const rel = vb.oid.slice(optRoot.length + 1).split('.');
    if (rel.length === 0) continue;
    // Strip trailing .0.0 or .65535.65535 if present
    let idxParts = rel;
    if (rel.length >= 3 && (rel[rel.length - 1] === '0' || rel[rel.length - 1] === '65535')) {
      idxParts = rel.slice(0, -2);
    }
    const idxKey = idxParts.join('.');
    const rec = byIdx.get(idxKey);
    const rx = scaleHsgqRxDbm(vb.value);
    if (rec && rx !== null) {
      rec.rxPowerDbm = rx;
    }
  }

  let onus = filterSnmpOnusByPon(Array.from(byIdx.values()), targetPon, targetPonName);

  return {
    online: true,
    authenticated: true,
    latencyMs: Date.now() - started,
    sysDescr,
    sysName,
    reason: `Terhubung via SNMP (${sysName || sysDescr || 'HSGQ'})${onus.length ? ` • ${onus.length} ONU` : ' • 0 ONU (cek OID/MIB)'}`,
    onus,
    debug: { mode: 'snmp', isGpon, onuRowsCount: onuRows.length, optRowsCount: optRows.length },
  };
}

function getOrCreateSnmpOnu(byIdx, idxKey) {
  let rec = byIdx.get(idxKey);
  if (!rec) {
    const meta = decodeHsgqIndex(idxKey.split('.'));
    rec = {
      onuId: `${meta.ponName}:${meta.onuIdx}`,
      ponPort: `PON ${meta.ponNum}`,
      ponName: meta.ponName,
      name: `ONU-${meta.ponNum}-${meta.onuIdx}`,
      mac: '-',
      rxPowerDbm: null,
      status: 'Online',
    };
    byIdx.set(idxKey, rec);
  }
  return rec;
}

function parseCdataOnuTables({ mibFamily, tablePrefix, optRoot, onuRows, optRows, targetPon = 0, targetPonName = '' }) {
  const byIdx = new Map();

  for (const vb of onuRows) {
    if (!vb.oid.startsWith(`${tablePrefix}.`)) continue;
    const rel = vb.oid.slice(tablePrefix.length + 1).split('.');
    if (rel.length < 2) continue;
    const col = parseInt(rel[0], 10);
    const idxKey = rel.slice(1).join('.');
    const rec = getOrCreateSnmpOnu(byIdx, idxKey);

    if (col === 2 && typeof vb.value === 'string' && vb.value.trim()) {
      const rawName = vb.value.trim();
      const cdataNameMatch = rawName.match(/^(?:epon|gpon)\s+(\d+\/\d+\/(\d+))\s+onu\s+(\d+)\s*(.*)$/i);
      if (cdataNameMatch) {
        const pName = cdataNameMatch[1];
        const pNum = String(parseInt(cdataNameMatch[2], 10));
        const oIdx = String(parseInt(cdataNameMatch[3], 10));
        const cleanLabel = String(cdataNameMatch[4] || '').trim();
        rec.ponName = pName;
        rec.ponPort = `PON ${pNum}`;
        rec.onuId = `${pName}:${oIdx}`;
        rec.name = cleanLabel || `ONU-${pNum}-${oIdx}`;
      } else {
        rec.name = rawName;
      }
    } else if (mibFamily === 'nscrtv-epon') {
      if (col === 6 || col === 7) {
        if (typeof vb.value === 'number') {
          rec.status = Number(vb.value) === 1 ? 'Online' : 'Offline';
        } else {
          const mac = decodeSnmpMac(vb);
          if (mac && mac !== '-') rec.mac = mac;
        }
      } else if (col === 8 && typeof vb.value === 'number') {
        rec.status = Number(vb.value) === 1 ? 'Online' : 'Offline';
      }
    } else if (mibFamily === 'nscrtv-gpon') {
      if (col === 3) {
        const sn = typeof vb.value === 'string' && vb.value.trim() ? vb.value.trim() : decodeSnmpMac(vb);
        if (sn && sn !== '-') rec.mac = sn;
      } else if (col === 6) {
        rec.status = Number(vb.value) === 1 ? 'Online' : 'Offline';
      }
    } else if (mibFamily === 'fd-onu') {
      if ((col === 2 || col === 5) && typeof vb.value === 'string' && vb.value.trim()) {
        rec.name = vb.value.trim();
      } else if (col === 3 || col === 7) {
        const mac = decodeSnmpMac(vb);
        if (mac && mac !== '-') rec.mac = mac;
      } else if (col === 11) {
        rec.status = [1, 3, 4].includes(Number(vb.value)) ? 'Online' : 'Offline';
      } else if (col === 36 || col === 37) {
        const rx = scaleCdataRxDbm(vb.value);
        if (rx !== null && (col === 37 || rec.rxPowerDbm === null)) rec.rxPowerDbm = rx;
      }
    } else if (mibFamily === 'cdata-gpon') {
      if (col === 3) {
        const sn = typeof vb.value === 'string' && vb.value.trim() ? vb.value.trim() : decodeSnmpMac(vb);
        if (sn && sn !== '-') rec.mac = sn;
      } else if (col === 6) {
        rec.status = [1, 3, 4].includes(Number(vb.value)) ? 'Online' : 'Offline';
      }
    }
  }

  if (optRoot && Array.isArray(optRows)) {
    for (const vb of optRows) {
      if (!vb.oid.startsWith(`${optRoot}.`)) continue;
      const rel = vb.oid.slice(optRoot.length + 1).split('.');
      if (rel.length === 0) continue;
      let idxParts = rel;
      if (rel.length >= 3 && (rel[rel.length - 1] === '0' || rel[rel.length - 1] === '65535')) {
        idxParts = rel.slice(0, -2);
      }
      const rec = byIdx.get(idxParts.join('.')) || byIdx.get(rel.join('.')) || byIdx.get(rel[0]);
      const rx = scaleCdataRxDbm(vb.value);
      if (rec && rx !== null) {
        rec.rxPowerDbm = rx;
      }
    }
  }

  let onus = filterSnmpOnusByPon(Array.from(byIdx.values()), targetPon, targetPonName);
  return onus;
}

async function probeMibPrefix(host, port, community, prefix, timeoutMs = 1500) {
  try {
    const resp = await snmpGetNext(host, port, community, prefix, timeoutMs);
    const vb = resp?.varbinds?.[0];
    if (!vb || (vb.value && typeof vb.value === 'object' && vb.value.exception)) return false;
    return vb.oid === prefix || vb.oid.startsWith(`${prefix}.`);
  } catch (_) {
    return false;
  }
}

/**
 * Sinkronisasi OLT C-DATA via SNMP v2c:
 * 1) NSCRTV EPON (.17409.2.3.4) & GPON (.17409.2.8.4)
 * 2) C-DATA FD-ONU-MIB (.34592.1.3.4.1.1) & CDATA-GPON-MIB (.34592.1.5.1.1.1)
 */
async function syncCdataViaSnmp({ host, port = 161, community = 'public', targetPon = 0, targetPonName = '', timeoutMs = 8000 }) {
  const started = Date.now();
  let sysResp = await snmpGet(host, port, community, ['1.3.6.1.2.1.1.1.0', '1.3.6.1.2.1.1.5.0', '1.3.6.1.2.1.1.2.0'], Math.min(2500, timeoutMs));
  if (sysResp.errorStatus !== 0) {
    try {
      sysResp = await snmpGet(host, port, community, ['1.3.6.1.2.1.1.1.0'], Math.min(2000, timeoutMs));
    } catch (_) {}
  }
  const sysDescr = String(sysResp.varbinds?.[0]?.value || '').trim();
  const sysName = String(sysResp.varbinds?.[1]?.value || '').trim();
  const sysObjectId = String(sysResp.varbinds?.[2]?.value || '').trim();

  const walkBudget = () => Math.max(2500, Math.min(8500, timeoutMs - (Date.now() - started) - 250));

  const nscrtvEponRoot = '1.3.6.1.4.1.17409.2.3.4.1.1';
  const nscrtvEponOpt = '1.3.6.1.4.1.17409.2.3.4.2.1.4';
  const nscrtvGponRoot = '1.3.6.1.4.1.17409.2.8.4.1.1';
  const nscrtvGponOpt = '1.3.6.1.4.1.17409.2.8.4.4.1.4';
  const fdOnuRoot = '1.3.6.1.4.1.34592.1.3.4.1.1';
  const cdataGponRoot = '1.3.6.1.4.1.34592.1.5.1.1.1';

  const probeTimeout = Math.min(1800, walkBudget());
  const [hasNscrtvEpon, hasNscrtvGpon, hasFdOnu, hasCdataGpon] = await Promise.all([
    probeMibPrefix(host, port, community, nscrtvEponRoot, probeTimeout),
    probeMibPrefix(host, port, community, nscrtvGponRoot, probeTimeout),
    probeMibPrefix(host, port, community, fdOnuRoot, probeTimeout),
    probeMibPrefix(host, port, community, cdataGponRoot, probeTimeout),
  ]);

  let mibFamily = 'nscrtv-epon';
  let tablePrefix = nscrtvEponRoot;
  let optRoot = nscrtvEponOpt;
  let isGpon = false;
  let onuRows = [];
  let optRows = [];

  if (hasNscrtvEpon) {
    const [eNames, eOpt, eMacs6, eCol7, eStat8] = await runWithConcurrency([
      () => snmpWalk(host, port, community, `${nscrtvEponRoot}.2`, { maxDurationMs: walkBudget(), maxRows: 1200, maxRepetitions: 16 }),
      () => snmpWalk(host, port, community, nscrtvEponOpt, { maxDurationMs: walkBudget(), maxRows: 1200, maxRepetitions: 16 }),
      () => snmpWalk(host, port, community, `${nscrtvEponRoot}.6`, { maxDurationMs: walkBudget(), maxRows: 1200, maxRepetitions: 16 }),
      () => snmpWalk(host, port, community, `${nscrtvEponRoot}.7`, { maxDurationMs: walkBudget(), maxRows: 1200, maxRepetitions: 16 }),
      () => snmpWalk(host, port, community, `${nscrtvEponRoot}.8`, { maxDurationMs: walkBudget(), maxRows: 1200, maxRepetitions: 16 }),
    ], 3);
    onuRows = [...eNames, ...eMacs6, ...eCol7, ...eStat8];
    optRows = eOpt;
  }

  if (onuRows.length === 0 && hasNscrtvGpon) {
    const b2 = walkBudget();
    const [gNames, gSns, gStats, gOpt] = await Promise.all([
      snmpWalk(host, port, community, `${nscrtvGponRoot}.2`, { maxDurationMs: b2, maxRows: 600 }),
      snmpWalk(host, port, community, `${nscrtvGponRoot}.3`, { maxDurationMs: b2, maxRows: 600 }),
      snmpWalk(host, port, community, `${nscrtvGponRoot}.6`, { maxDurationMs: b2, maxRows: 600 }),
      snmpWalk(host, port, community, nscrtvGponOpt, { maxDurationMs: b2, maxRows: 600 }),
    ]);
    if (gNames.length + gSns.length + gStats.length > 0) {
      onuRows = [...gNames, ...gSns, ...gStats];
      optRows = gOpt;
      mibFamily = 'nscrtv-gpon';
      tablePrefix = nscrtvGponRoot;
      optRoot = nscrtvGponOpt;
      isGpon = true;
    }
  }

  if (onuRows.length === 0 && hasFdOnu) {
    const b3 = walkBudget();
    const [fdNames2, fdNames5, fdSn3, fdMacs7, fdStats11, fdTx36, fdRx37] = await Promise.all([
      snmpWalk(host, port, community, `${fdOnuRoot}.2`, { maxDurationMs: b3, maxRows: 600 }),
      snmpWalk(host, port, community, `${fdOnuRoot}.5`, { maxDurationMs: b3, maxRows: 600 }),
      snmpWalk(host, port, community, `${fdOnuRoot}.3`, { maxDurationMs: b3, maxRows: 600 }),
      snmpWalk(host, port, community, `${fdOnuRoot}.7`, { maxDurationMs: b3, maxRows: 600 }),
      snmpWalk(host, port, community, `${fdOnuRoot}.11`, { maxDurationMs: b3, maxRows: 600 }),
      snmpWalk(host, port, community, `${fdOnuRoot}.36`, { maxDurationMs: b3, maxRows: 600 }),
      snmpWalk(host, port, community, `${fdOnuRoot}.37`, { maxDurationMs: b3, maxRows: 600 }),
    ]);
    const allFd = [...fdNames2, ...fdNames5, ...fdSn3, ...fdMacs7, ...fdStats11, ...fdTx36, ...fdRx37];
    if (allFd.length > 0) {
      onuRows = allFd;
      optRows = [];
      mibFamily = 'fd-onu';
      tablePrefix = fdOnuRoot;
      optRoot = '';
      isGpon = false;
    }
  }

  if (onuRows.length === 0 && hasCdataGpon) {
    const b4 = walkBudget();
    const [cgNames, cgSns, cgStats] = await Promise.all([
      snmpWalk(host, port, community, `${cdataGponRoot}.2`, { maxDurationMs: b4, maxRows: 600 }),
      snmpWalk(host, port, community, `${cdataGponRoot}.3`, { maxDurationMs: b4, maxRows: 600 }),
      snmpWalk(host, port, community, `${cdataGponRoot}.6`, { maxDurationMs: b4, maxRows: 600 }),
    ]);
    if (cgNames.length + cgSns.length + cgStats.length > 0) {
      onuRows = [...cgNames, ...cgSns, ...cgStats];
      optRows = [];
      mibFamily = 'cdata-gpon';
      tablePrefix = cdataGponRoot;
      optRoot = '';
      isGpon = true;
    }
  }

  const onus = parseCdataOnuTables({ mibFamily, tablePrefix, optRoot, onuRows, optRows, targetPon, targetPonName });
  const oidHint = sysObjectId ? ` • sysObjectID: ${sysObjectId}` : '';

  return {
    online: true,
    authenticated: true,
    latencyMs: Date.now() - started,
    sysDescr,
    sysName,
    sysObjectId,
    reason: `Terhubung via SNMP (${sysName || sysDescr || 'C-DATA'})${onus.length ? ` • ${onus.length} ONU` : ` • 0 ONU (cek OID/MIB${oidHint})`}`,
    onus,
    debug: {
      mode: 'snmp',
      brand: 'C-DATA',
      mibFamily,
      isGpon,
      probes: { hasNscrtvEpon, hasNscrtvGpon, hasFdOnu, hasCdataGpon },
      onuRowsCount: onuRows.length,
      optRowsCount: optRows.length,
    },
  };
}

function parseHiosoOnuTables({ tablePrefix, optRoot, onuRows, optRows, targetPon = 0, targetPonName = '' }) {
  const byIdx = new Map();

  for (const vb of onuRows) {
    if (!vb.oid.startsWith(`${tablePrefix}.`)) continue;
    const rel = vb.oid.slice(tablePrefix.length + 1).split('.');
    if (rel.length < 2) continue;
    const col = parseInt(rel[0], 10);
    const idxKey = rel.slice(1).join('.');
    const rec = getOrCreateSnmpOnu(byIdx, idxKey);

    if (col === 37 && typeof vb.value === 'string') {
      const nameStr = vb.value.trim();
      if (nameStr && !/^N\/?A$/i.test(nameStr)) rec.name = nameStr;
    } else if (col === 11 || col === 12) {
      const mac = decodeSnmpMac(vb);
      if (mac && mac !== '-' && rec.mac === '-') rec.mac = mac;
    } else if (col === 39) {
      rec.status = Number(vb.value) === 1 ? 'Online' : 'Offline';
    }
  }

  if (optRoot && Array.isArray(optRows)) {
    for (const vb of optRows) {
      if (!vb.oid.startsWith(`${optRoot}.`)) continue;
      const rel = vb.oid.slice(optRoot.length + 1).split('.');
      if (rel.length === 0) continue;
      const idxKey = rel.join('.');
      const rec = byIdx.get(idxKey) || byIdx.get(rel.slice(0, 3).join('.'));
      if (!rec) continue;
      const parsedFloat = typeof vb.value === 'string' ? parseFloat(vb.value.trim()) : Number(vb.value);
      const rx = scaleCdataRxDbm(parsedFloat);
      if (rx !== null) rec.rxPowerDbm = rx;
    }
  }

  return filterSnmpOnusByPon(Array.from(byIdx.values()), targetPon, targetPonName);
}

/**
 * Sinkronisasi OLT HiOSO EPON (HA7302CS / HA7302CST 2-PON, HA7304, dll.) via SNMP v2c:
 * 1) HiOSO Enterprise MIB (.25355.3.2.6)
 * 2) Fallback ke NSCRTV EPON (.17409.2.3.4) bila memakai firmware OEM NSCRTV
 */
async function syncHiosoViaSnmp({ host, port = 161, community = 'public', targetPon = 0, targetPonName = '', timeoutMs = 8000 }) {
  const started = Date.now();
  let sysResp = await snmpGet(host, port, community, ['1.3.6.1.2.1.1.1.0', '1.3.6.1.2.1.1.5.0', '1.3.6.1.2.1.1.2.0'], Math.min(2500, timeoutMs));
  if (sysResp.errorStatus !== 0) {
    try {
      sysResp = await snmpGet(host, port, community, ['1.3.6.1.2.1.1.1.0'], Math.min(2000, timeoutMs));
    } catch (_) {}
  }
  const sysDescr = String(sysResp.varbinds?.[0]?.value || '').trim();
  const sysName = String(sysResp.varbinds?.[1]?.value || '').trim();
  const sysObjectId = String(sysResp.varbinds?.[2]?.value || '').trim();

  const walkBudget = () => Math.max(2500, Math.min(12000, timeoutMs - (Date.now() - started) - 200));
  const hiosoOnuRoot = '1.3.6.1.4.1.25355.3.2.6.3.2.1';
  const hiosoOptRoot = '1.3.6.1.4.1.25355.3.2.6.14.2.1.8';
  const nscrtvEponRoot = '1.3.6.1.4.1.17409.2.3.4.1.1';
  const nscrtvEponOpt = '1.3.6.1.4.1.17409.2.3.4.2.1.4';

  let onus = [];
  let mibFamily = 'hioso-25355';
  let onuRowsCount = 0;
  let optRowsCount = 0;

  let ponSuffix = targetPon > 0 ? `.1.${targetPon}` : '';
  let hNames37 = await snmpWalk(host, port, community, `${hiosoOnuRoot}.37${ponSuffix}`, {
    maxDurationMs: Math.min(4000, walkBudget()),
    timeoutMs: 2200,
    maxRows: 1200,
    maxRepetitions: 16,
  });
  if (hNames37.length === 0 && ponSuffix) {
    ponSuffix = '';
    hNames37 = await snmpWalk(host, port, community, `${hiosoOnuRoot}.37`, {
      maxDurationMs: Math.min(4000, walkBudget()),
      timeoutMs: 2200,
      maxRows: 1200,
      maxRepetitions: 16,
    });
  }

  const hasHioso = hNames37.length > 0;
  let hasNscrtvEpon = false;

  if (hasHioso) {
    const [hMac11, hStat39] = await Promise.all([
      snmpWalk(host, port, community, `${hiosoOnuRoot}.11${ponSuffix}`, { maxDurationMs: Math.min(4000, walkBudget()), timeoutMs: 2200, maxRows: 1200, maxRepetitions: 16 }),
      snmpWalk(host, port, community, `${hiosoOnuRoot}.39${ponSuffix}`, { maxDurationMs: Math.min(4000, walkBudget()), timeoutMs: 2200, maxRows: 1200, maxRepetitions: 16 }),
    ]);
    const hOpt8 = await snmpWalk(host, port, community, `${hiosoOptRoot}${ponSuffix}`, {
      maxDurationMs: walkBudget(),
      timeoutMs: 2500,
      maxRows: 1200,
      maxRepetitions: 16,
    });
    const hMac12 = hMac11.length === 0
      ? await snmpWalk(host, port, community, `${hiosoOnuRoot}.12${ponSuffix}`, { maxDurationMs: walkBudget(), timeoutMs: 2200, maxRows: 1200, maxRepetitions: 16 })
      : [];
    const onuRows = [...hMac11, ...hMac12, ...hNames37, ...hStat39];
    onuRowsCount = onuRows.length;
    optRowsCount = hOpt8.length;
    onus = parseHiosoOnuTables({
      tablePrefix: hiosoOnuRoot,
      optRoot: hiosoOptRoot,
      onuRows,
      optRows: hOpt8,
      targetPon,
      targetPonName,
    });
  } else {
    hasNscrtvEpon = await probeMibPrefix(host, port, community, nscrtvEponRoot, Math.min(1800, walkBudget()));
    if (hasNscrtvEpon) {
      mibFamily = 'nscrtv-epon';
      const [eNames, eOpt, eMacs6, eCol7, eStat8] = await runWithConcurrency([
        () => snmpWalk(host, port, community, `${nscrtvEponRoot}.2`, { maxDurationMs: walkBudget(), maxRows: 1200, maxRepetitions: 32 }),
        () => snmpWalk(host, port, community, nscrtvEponOpt, { maxDurationMs: walkBudget(), maxRows: 1200, maxRepetitions: 32 }),
        () => snmpWalk(host, port, community, `${nscrtvEponRoot}.6`, { maxDurationMs: walkBudget(), maxRows: 1200, maxRepetitions: 32 }),
        () => snmpWalk(host, port, community, `${nscrtvEponRoot}.7`, { maxDurationMs: walkBudget(), maxRows: 1200, maxRepetitions: 32 }),
        () => snmpWalk(host, port, community, `${nscrtvEponRoot}.8`, { maxDurationMs: walkBudget(), maxRows: 1200, maxRepetitions: 32 }),
      ], 3);
      const onuRows = [...eNames, ...eMacs6, ...eCol7, ...eStat8];
      onuRowsCount = onuRows.length;
      optRowsCount = eOpt.length;
      onus = parseCdataOnuTables({
        mibFamily: 'nscrtv-epon',
        tablePrefix: nscrtvEponRoot,
        optRoot: nscrtvEponOpt,
        onuRows,
        optRows: eOpt,
        targetPon,
        targetPonName,
      });
    }
  }

  const oidHint = sysObjectId ? ` • sysObjectID: ${sysObjectId}` : '';
  return {
    online: true,
    authenticated: true,
    latencyMs: Date.now() - started,
    sysDescr,
    sysName,
    sysObjectId,
    reason: `Terhubung via SNMP (${sysName || sysDescr || 'HiOSO'})${onus.length ? ` • ${onus.length} ONU` : ` • 0 ONU (cek OID/MIB${oidHint})`}`,
    onus,
    debug: {
      mode: 'snmp',
      brand: 'Hioso',
      mibFamily,
      isGpon: false,
      probes: { hasHioso, hasNscrtvEpon },
      onuRowsCount,
      optRowsCount,
    },
  };
}

async function syncOltViaSnmp(opts = {}) {
  const brand = String(opts.brand || '').trim().toLowerCase();
  if (/c-?data|fd1\d{3}/i.test(brand)) {
    return syncCdataViaSnmp(opts);
  }
  if (/hioso|ha730\d/i.test(brand)) {
    return syncHiosoViaSnmp(opts);
  }
  if (/hsgq/i.test(brand)) {
    return syncHsgqViaSnmp(opts);
  }
  const hsgqRes = await syncHsgqViaSnmp(opts);
  if (hsgqRes.onus && hsgqRes.onus.length > 0) return hsgqRes;
  if (/hioso|ha730\d/i.test(String(hsgqRes.sysDescr || ''))) {
    return syncHiosoViaSnmp(opts);
  }
  if (/c-?data|fd1\d{3}/i.test(String(hsgqRes.sysDescr || ''))) {
    return syncCdataViaSnmp(opts);
  }
  return hsgqRes;
}

module.exports = {
  encodeOid,
  decodeOid,
  buildSnmpPacket,
  decodeSnmpResponse,
  snmpGet,
  snmpWalk,
  scaleHsgqRxDbm,
  scaleCdataRxDbm,
  decodeHsgqIndex,
  parseCdataOnuTables,
  parseHiosoOnuTables,
  syncHsgqViaSnmp,
  syncCdataViaSnmp,
  syncHiosoViaSnmp,
  syncOltViaSnmp,
};
