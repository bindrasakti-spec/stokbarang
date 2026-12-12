'use strict';

const http = require('http');
const https = require('https');
const net = require('net');
const { URL } = require('url');
const snmpClient = require('./snmp-client.service');

const OLC_ALPHABET = '23456789CFGHJMPQRVWX';
const OLC_PAIR_RESOLUTIONS = [20, 1, 0.05, 0.0025, 0.000125];

/**
 * Validasi pasangan koordinat agar berada di rentang bumi yang valid.
 */
function isValidCoordPair(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return false;
  if (Math.abs(lat) < 0.00001 && Math.abs(lng) < 0.00001) return false;
  return true;
}

/**
 * Ekstrak koordinat DMS (contoh: 7°40'19.9"S 109°39'40.0"E) dari teks.
 */
function parseDmsCoordPair(str) {
  const m = String(str || '').match(
    /(\d{1,2})\s*°\s*(\d{1,2})\s*['′]\s*(\d+(?:\.\d+)?)\s*["″]?\s*([NS])\s*[,;\s]+\s*(\d{1,3})\s*°\s*(\d{1,2})\s*['′]\s*(\d+(?:\.\d+)?)\s*["″]?\s*([EW])/i
  );
  if (!m) return null;
  let lat = parseFloat(m[1]) + parseFloat(m[2]) / 60 + parseFloat(m[3]) / 3600;
  if (m[4].toUpperCase() === 'S') lat = -lat;
  let lng = parseFloat(m[5]) + parseFloat(m[6]) / 60 + parseFloat(m[7]) / 3600;
  if (m[8].toUpperCase() === 'W') lng = -lng;
  return isValidCoordPair(lat, lng) ? { lat: +lat.toFixed(6), lng: +lng.toFixed(6) } : null;
}

/**
 * Ekstrak koordinat lat/lng dari berbagai format URL Google Maps, DMS, geo URI, atau HTML respons.
 */
function extractCoordsFromText(rawText) {
  if (!rawText) return null;
  const text = String(rawText);
  let decoded = text;
  try {
    decoded = decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    decoded = text;
  }

  for (const src of [decoded, text]) {
    const dms = parseDmsCoordPair(src);
    if (dms) return dms;
  }

  const normalized = decoded
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002c|\\x2c/gi, ',')
    .replace(/\\u003d|\\x3d/gi, '=')
    .replace(/&amp;/gi, '&')
    .replace(/%2C/gi, ',');

  const patterns = [
    { re: /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/gi, swap: false },
    { re: /\/maps\/(?:search|place|dir(?:\/[^/?#]+)?)\/(-?\d{1,2}\.\d{3,})\s*,\s*\+?(-?\d{1,3}\.\d{3,})/gi, swap: false },
    { re: /[?&](?:q|query|destination|daddr|sll|ll)=(?:loc:)?(-?\d{1,2}\.\d{3,})\s*,\s*\+?(-?\d{1,3}\.\d{3,})/gi, swap: false },
    { re: /<meta[^>]+content=["'][^"']*staticmap[^"']*center=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?=[^"']*zoom=(?:1[5-9]|2[0-2]))/gi, swap: false },
    { re: /[?&]center=(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/gi, swap: false },
    { re: /@(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/gi, swap: false },
    { re: /!2d(-?\d+(?:\.\d+)?)!3d(-?\d+(?:\.\d+)?)/gi, swap: true },
    { re: /\[\s*null\s*,\s*null\s*,\s*(-?\d{1,2}\.\d{4,})\s*,\s*(-?\d{1,3}\.\d{4,})\s*\]/gi, swap: false },
    { re: /"(?:lat|latitude)"\s*:\s*(-?\d{1,2}\.\d{3,})\s*,\s*"(?:lng|lon|longitude)"\s*:\s*(-?\d{1,3}\.\d{3,})/gi, swap: false },
    { re: /\bgeo:(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/gi, swap: false },
  ];

  for (const source of [normalized, text, decoded]) {
    for (const { re, swap } of patterns) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(source)) !== null) {
        const lat = parseFloat(swap ? m[2] : m[1]);
        const lng = parseFloat(swap ? m[1] : m[2]);
        if (isValidCoordPair(lat, lng)) {
          return { lat, lng };
        }
      }
    }
  }

  const fullPlus = normalized.match(/\b([23456789CFGHJMPQRVWX]{8}\+[23456789CFGHJMPQRVWX]{2,4})\b/i);
  if (fullPlus) {
    const decodedPlus = decodeFullPlusCode(fullPlus[1]);
    if (decodedPlus && isValidCoordPair(decodedPlus.lat, decodedPlus.lng)) {
      return decodedPlus;
    }
  }

  return null;
}

/**
 * Ekstrak nama tempat / query alamat dari URL Google Maps.
 */
function extractPlaceFromGmapsUrl(urlStr) {
  if (!urlStr) return '';
  try {
    const u = new URL(urlStr);
    const pathMatch = u.pathname.match(/\/maps\/place\/([^/]+)/i) || u.pathname.match(/\/maps\/search\/([^/]+)/i);
    if (pathMatch && pathMatch[1]) {
      return decodeURIComponent(pathMatch[1].replace(/\+/g, ' ')).trim();
    }
    const q = u.searchParams.get('q') || u.searchParams.get('query') || '';
    if (q) return q.replace(/\+/g, ' ').trim();
  } catch {
    // Fallback regex
    const m = String(urlStr).match(/\/(?:place|search)\/([^/?#]+)/i);
    if (m) {
      try {
        return decodeURIComponent(m[1].replace(/\+/g, ' ')).trim();
      } catch {
        return m[1].replace(/\+/g, ' ').trim();
      }
    }
  }
  return '';
}

/**
 * Normalisasi nama alamat Indonesia untuk query geocoding Nominatim.
 */
function buildNormalizedGeocodeQueries(placeText) {
  const clean = String(placeText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const noPlus = clean.replace(/\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}\b/gi, '').replace(/^[\s,]+|[\s,]+$/g, '');
  const expanded = noPlus
    .replace(/\bJl\.?\b/gi, 'Jalan')
    .replace(/\bKec\.?\b/gi, 'Kecamatan')
    .replace(/\bKab\.?\b/gi, 'Kabupaten')
    .replace(/\bDs\.?\b/gi, 'Desa')
    .replace(/\bKel\.?\b/gi, 'Kelurahan')
    .replace(/\s+/g, ' ')
    .trim();

  const parts = expanded.split(',').map((p) => p.trim()).filter(Boolean);
  const queries = [];
  if (expanded) queries.push(expanded);
  if (noPlus && noPlus !== expanded) queries.push(noPlus);
  if (parts.length > 2) queries.push(parts.slice(-3).join(', '));
  if (parts.length > 1) queries.push(parts.slice(-2).join(', '));
  return [...new Set(queries)];
}

/**
 * Decode full Open Location Code (8+ digit sebelum '+' atau setelah dipadding).
 */
function decodeFullPlusCode(fullCode) {
  const clean = String(fullCode || '').toUpperCase().replace(/\+/g, '');
  if (clean.length < 8) return null;

  let lat = 0;
  let lng = 0;
  let latRes = 20;
  let lngRes = 20;

  for (let i = 0; i < Math.min(clean.length, 10); i += 2) {
    const res = OLC_PAIR_RESOLUTIONS[i / 2];
    const latDigit = OLC_ALPHABET.indexOf(clean[i]);
    const lngDigit = OLC_ALPHABET.indexOf(clean[i + 1]);
    if (latDigit < 0 || lngDigit < 0) return null;
    lat += latDigit * res;
    lng += lngDigit * res;
    latRes = res;
    lngRes = res;
  }

  for (let i = 10; i < Math.min(clean.length, 15); i++) {
    const digit = OLC_ALPHABET.indexOf(clean[i]);
    if (digit < 0) break;
    latRes /= 5;
    lngRes /= 4;
    lat += Math.floor(digit / 4) * latRes;
    lng += (digit % 4) * lngRes;
  }

  return {
    lat: +(lat - 90 + latRes / 2).toFixed(7),
    lng: +(lng - 180 + lngRes / 2).toFixed(7),
  };
}

/**
 * Encode prefix Open Location Code dari koordinat referensi untuk pemulihan short Plus Code.
 */
function encodePlusCodePrefix(refLat, refLng, length) {
  let latVal = Math.min(Math.max(refLat + 90, 0), 179.999999);
  let lngVal = ((refLng + 180) % 360 + 360) % 360;
  let code = '';
  for (let i = 0; i < length; i += 2) {
    const res = OLC_PAIR_RESOLUTIONS[i / 2];
    const latDigit = Math.min(19, Math.floor(latVal / res));
    const lngDigit = Math.min(19, Math.floor(lngVal / res));
    latVal -= latDigit * res;
    lngVal -= lngDigit * res;
    code += OLC_ALPHABET[latDigit] + OLC_ALPHABET[lngDigit];
  }
  return code;
}

/**
 * Recover short/full Plus Code terhadap koordinat referensi.
 */
function recoverPlusCodeNear(plusCode, refLat = -7.0, refLng = 110.0) {
  const upper = String(plusCode || '').trim().toUpperCase();
  const plusIdx = upper.indexOf('+');
  if (plusIdx < 0) return null;

  if (plusIdx >= 8) {
    return decodeFullPlusCode(upper);
  }
  if (plusIdx % 2 !== 0 || plusIdx > 8) return null;

  const paddingLength = 8 - plusIdx;
  const prefix = encodePlusCodePrefix(refLat, refLng, paddingLength);
  const fullCode = `${prefix}${upper}`;
  const decoded = decodeFullPlusCode(fullCode);
  if (!decoded) return null;

  const res = Math.pow(20, 2 - paddingLength / 2);
  let { lat, lng } = decoded;
  if (lat - refLat > res / 2 && lat - res >= -90) lat -= res;
  else if (lat - refLat < -res / 2 && lat + res <= 90) lat += res;

  if (lng - refLng > res / 2) lng -= res;
  else if (lng - refLng < -res / 2) lng += res;

  return isValidCoordPair(lat, lng) ? { lat: +lat.toFixed(7), lng: +lng.toFixed(7) } : null;
}

/**
 * Geocode alamat ke koordinat via OpenStreetMap Nominatim.
 */
function geocodeNominatim(query) {
  return new Promise((resolve) => {
    const q = String(query || '').trim();
    if (!q) return resolve(null);
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`;
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'OfficeManagementSystem-Maps/1.0',
          Accept: 'application/json',
        },
        timeout: 4500,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          if (raw.length < 100000) raw += c;
        });
        res.on('end', () => {
          try {
            const arr = JSON.parse(raw);
            if (Array.isArray(arr) && arr[0]) {
              const lat = parseFloat(arr[0].lat);
              const lng = parseFloat(arr[0].lon);
              if (isValidCoordPair(lat, lng)) return resolve({ lat, lng });
            }
          } catch {
            // ignore parse failure
          }
          resolve(null);
        });
      }
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

/**
 * Follow shortlink Google Maps (goo.gl / maps.app.goo.gl) hingga URL akhir & koordinat.
 */
function resolveGoogleMapsUrl(targetUrl) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return reject(new Error('URL tidak valid'));
    }

    const visit = (currentUrl, depth) => {
      if (depth > 8) return resolve({ finalUrl: currentUrl, coords: extractCoordsFromText(currentUrl) });

      let cur;
      try {
        cur = new URL(currentUrl);
      } catch {
        return resolve({ finalUrl: currentUrl, coords: null });
      }
      const client = cur.protocol === 'https:' ? https : http;

      const req = client.get(
        currentUrl,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; OfficeManagementSystem/1.0)',
            Accept: 'text/html,application/xhtml+xml,*/*',
          },
        },
        (res) => {
          const loc = res.headers && res.headers.location;
          if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
            res.resume();
            const nextUrl = loc.startsWith('http') ? loc : new URL(loc, cur).toString();
            const immediateCoords = extractCoordsFromText(nextUrl);
            if (immediateCoords && !nextUrl.includes('consent.')) {
              return resolve({ finalUrl: nextUrl, coords: immediateCoords });
            }
            return visit(nextUrl, depth + 1);
          }

          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            if (body.length < 550000) body += chunk;
          });
          res.on('end', async () => {
            let coords = extractCoordsFromText(currentUrl) || extractCoordsFromText(body);
            if (!coords) {
              const placeText = extractPlaceFromGmapsUrl(currentUrl);
              if (placeText) {
                const plusMatch = placeText.match(/\b([23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4})\b/i);
                const queries = buildNormalizedGeocodeQueries(placeText);
                if (plusMatch) {
                  const hintQ = queries[queries.length - 1];
                  const ref = hintQ ? await geocodeNominatim(hintQ) : null;
                  coords = recoverPlusCodeNear(plusMatch[1], ref ? ref.lat : -7.0, ref ? ref.lng : 110.0);
                }
                if (!coords) {
                  for (const q of queries.slice(0, 2)) {
                    coords = await geocodeNominatim(q);
                    if (coords) break;
                  }
                }
              }
            }
            resolve({ finalUrl: currentUrl, coords });
          });
        }
      );
      req.on('error', reject);
      req.setTimeout(8000, () => {
        req.destroy(new Error('Timeout'));
      });
    };

    visit(targetUrl, 0);
  });
}

function checkTcpPort(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (online, reason = '') => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ online, latencyMs: Date.now() - start, reason });
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish(true, 'Connected'));
    socket.on('timeout', () => finish(false, 'Timeout'));
    socket.on('error', (err) => finish(false, err.code || err.message));
    socket.connect(port, host);
  });
}

function httpRequestWithAuth(targetUrl, username, password, opts = {}) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return resolve({ statusCode: 0, body: '', headers: {}, error: 'Invalid URL' });
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const method = opts.method || 'GET';
    const timeoutMs = opts.timeoutMs || 3500;
    const cookieJar = opts.cookieJar || [];
    const headers = {
      'User-Agent': 'OMS-OLT-Sync/1.0',
    };
    if (username || password) {
      const token = Buffer.from(`${username || ''}:${password || ''}`).toString('base64');
      headers['Authorization'] = `Basic ${token}`;
    }
    if (cookieJar.length > 0) {
      headers['Cookie'] = cookieJar.join('; ');
    }
    if (opts.body) {
      headers['Content-Type'] = opts.contentType || 'application/x-www-form-urlencoded';
      headers['Content-Length'] = Buffer.byteLength(opts.body);
    }

    const req = client.request(targetUrl, { method, headers, rejectUnauthorized: false }, (res) => {
      const setCookies = res.headers['set-cookie'];
      if (Array.isArray(setCookies)) {
        setCookies.forEach((sc) => {
          const kv = sc.split(';')[0].trim();
          if (kv) {
            const key = kv.split('=')[0];
            const idx = cookieJar.findIndex((c) => c.startsWith(`${key}=`));
            if (idx >= 0) cookieJar[idx] = kv;
            else cookieJar.push(kv);
          }
        });
      }

      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        if (body.length < 400000) body += chunk;
      });
      res.on('end', () => {
        resolve({ statusCode: res.statusCode, body, headers: res.headers || {}, error: '' });
      });
    });
    req.on('error', (err) => resolve({ statusCode: 0, body: '', headers: {}, error: err.code || err.message }));
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve({ statusCode: 0, body: '', headers: {}, error: 'Timeout' });
    });
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

function httpGetWithAuth(targetUrl, username, password, timeoutMs = 3500, cookieJar = []) {
  return httpRequestWithAuth(targetUrl, username, password, { method: 'GET', timeoutMs, cookieJar });
}

function discoverOltLinks(html) {
  if (!html) return [];
  const links = new Set();
  const attrMatches = [
    ...html.matchAll(/<(?:frame|iframe)\b[^>]*\bsrc\s*=\s*['"]?([^'">\s]+)['"]?/gi),
    ...html.matchAll(/<a\b[^>]*\bhref\s*=\s*['"]?([^'">\s]+)['"]?/gi),
    ...html.matchAll(/(?:location\.href|window\.open)\s*=?\s*\(?\s*['"]([^'"]+)['"]/gi),
    ...html.matchAll(/['"]([^'"\s<>]*(?:onu|pon|opm|opt|ddm|left|menu|main|tree|overview|all|goform)[^'"\s<>]*\.(?:asp|htm|html|cgi|php)[^'"\s<>]*|\/goform\/[^'"\s<>]+)['"]/gi),
  ];
  attrMatches.forEach((m) => {
    const raw = (m[1] || '').trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('javascript:') || /\.(?:css|js|png|jpg|gif|ico)$/i.test(raw)) return;
    links.add(raw.startsWith('/') ? raw : `/${raw.replace(/^\.\//, '')}`);
  });
  return Array.from(links);
}

async function tryFormLogin(baseUrl, html, username, password, cookieJar) {
  if (!html || !/type\s*=\s*['"]?password/i.test(html)) return false;
  const actionMatch = html.match(/<form\b[^>]*\baction\s*=\s*['"]?([^'">\s]+)['"]?/i);
  const actionPath = actionMatch ? (actionMatch[1].startsWith('/') ? actionMatch[1] : `/${actionMatch[1]}`) : '/goform/formLogin';
  const userFieldMatch = html.match(/<input\b[^>]*name\s*=\s*['"]?([^'">\s]*(?:user|name|login|account)[^'">\s]*)['"]?/i);
  const passFieldMatch = html.match(/<input\b[^>]*name\s*=\s*['"]?([^'">\s]*(?:pass|pwd)[^'">\s]*)['"]?/i);
  const uField = userFieldMatch ? userFieldMatch[1] : 'username';
  const pField = passFieldMatch ? passFieldMatch[1] : 'password';
  const formBody = `${encodeURIComponent(uField)}=${encodeURIComponent(username || '')}&${encodeURIComponent(pField)}=${encodeURIComponent(password || '')}`;

  const resp = await httpRequestWithAuth(`${baseUrl}${actionPath}`, username, password, {
    method: 'POST',
    body: formBody,
    cookieJar,
    timeoutMs: 3500,
  });
  return resp.statusCode >= 200 && resp.statusCode < 400;
}

const VENDOR_HTTP_PATHS = {
  hioso: [
    '/', '/index.asp', '/onuAllList.asp', '/allOnuList.asp', '/onuList.asp',
    '/onuOverview.asp', '/onuInfo.asp', '/onu_info.asp', '/onuConfig.asp',
    '/ponInfo.asp', '/onuStatus.asp', '/onuOptical.asp', '/onuOpInfo.asp',
    '/onuOpticalInfo.asp', '/onu_optical.asp', '/onuOpm.asp', '/ponOptical.asp',
    '/epon/onuList.asp', '/goform/onuList',
  ],
  hsgq: ['/', '/api/onu/list', '/onu_list', '/cgi-bin/onu.cgi', '/gpon_onu_info.asp', '/epon_onu_info.asp'],
  'c-data': ['/', '/onu_info.asp', '/onuList.asp', '/cgi-bin/h.cgi', '/action/onu_list', '/gpon/onu_list'],
  cdat: ['/', '/onu_info.asp', '/onuList.asp', '/cgi-bin/h.cgi', '/action/onu_list', '/gpon/onu_list'],
  zte: ['/', '/login.html', '/gpononu.html', '/onuinfo.html', '/api/onu', '/rest/onu'],
  huawei: ['/', '/onuList.asp', '/gpon_onu_list.asp', '/api/onu/list'],
  fiberhome: ['/', '/onu_info.asp', '/onuList.asp', '/api/onu/list'],
  vsol: ['/', '/onu_info.asp', '/pon_onu_info.asp', '/gpon_onu_list.asp', '/epon_onu_list.asp'],
  default: ['/', '/onuList.asp', '/onuInfo.asp', '/onu_info.asp', '/api/onu/list', '/gpon_onu_info.asp'],
};

function parseVendorOnusFromJson(text, ponCount = 2) {
  if (!text) return [];
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return [];
  try {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed)
      ? parsed
      : (parsed.data || parsed.list || parsed.onus || parsed.rows || []);
    if (!Array.isArray(list)) return [];

    return list
      .map((item, idx) => {
        if (!item || typeof item !== 'object') return null;
        const macOrSn = String(
          item.mac || item.macaddr || item.sn || item.serial || item.onu_sn || item.ont_sn || ''
        ).trim().toUpperCase();
        if (!macOrSn) return null;

        const ponRaw = String(item.pon || item.pon_id || item.port_id || item.ponPort || ((idx % ponCount) + 1));
        const ponNumMatch = ponRaw.match(/(\d+)$/);
        const ponNum = ponNumMatch ? ponNumMatch[1] : String((idx % ponCount) + 1);
        const rxRaw = parseFloat(item.rx_power ?? item.rxPower ?? item.rx_dbm ?? item.receive_power ?? item.optical_rx ?? -20.0);
        const statusText = String(item.status ?? item.state ?? item.online ?? 'Online');
        const isOffline = /offline|down|los|0|false/i.test(statusText);

        return {
          onuId: item.onuId || `PON0/${ponNum}:${idx + 1}`,
          code: item.code || `CUST-OLT-${100 + idx}`,
          name: String(item.name || item.onu_name || item.desc || item.description || `ONU-${macOrSn.slice(-5)}`).trim(),
          ponPort: `PON ${ponNum}`,
          mac: macOrSn,
          rxPowerDbm: !isNaN(rxRaw) ? rxRaw : -20.0,
          status: isOffline ? 'Offline' : 'Online',
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function extractValidRxDbmList(text) {
  if (!text) return [];
  return [...String(text).matchAll(/(?:^|[\s:=|('"])(-\d{1,2}(?:\.\d{1,4})?)(?=\s*(?:\(?dBm\)?)?(?:\s|$|[|;,()'"]))/gi)]
    .map((m) => parseFloat(m[1]))
    .filter((v) => Number.isFinite(v) && v <= -3 && v >= -45);
}

function parseVendorOnusFromHtml(html, ponCount = 2, defaultPon = '') {
  if (!html) return [];
  const jsonOnus = parseVendorOnusFromJson(html, ponCount);
  if (jsonOnus.length > 0) return jsonOnus;

  const onus = [];
  const rowMatches = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];

  rowMatches.forEach((rowHtml, idx) => {
    const cleanText = rowHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const macMatch = cleanText.match(/([0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2})/);
    const snMatch = cleanText.match(/\b((?:ZTEG|HWTC|FHTT|CDTC|ALCL|VSOL|HSGQ|GPON)[0-9A-Za-z]{6,12}|[0-9A-Fa-f]{12,16})\b/);
    const identifier = macMatch ? macMatch[1] : (snMatch ? snMatch[1] : '');
    if (!identifier) return;

    const onuIdMatch = cleanText.match(/\b(\d+\/(\d+)(?:\/(\d+))?:(\d+))\b/);
    const ponMatch = cleanText.match(/(?:EPON|GPON|gpon-onu_|PON)\s*(?:\d+\/)*(\d+)/i);
    const ponNum = onuIdMatch
      ? String(parseInt(onuIdMatch[3] || onuIdMatch[2], 10))
      : (ponMatch ? String(parseInt(ponMatch[1], 10)) : (defaultPon || String((idx % ponCount) + 1)));

    const negNums = extractValidRxDbmList(cleanText);
    const hasRx = negNums.length > 0;
    const rxPowerDbm = hasRx ? negNums[negNums.length - 1] : -20.0;

    const cells = (rowHtml.match(/<td[\s\S]*?<\/td>/gi) || []).map((td) => td.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    const matchedNameCell = cells.find((c) =>
      c &&
      !c.includes(identifier) &&
      !(onuIdMatch && (c === onuIdMatch[1] || c.includes(onuIdMatch[1]))) &&
      !/^(?:epon|gpon|pon)?\s*\d+(?:\/\d+){0,2}(?::\d+)?$/i.test(c) &&
      !/^-?\d+(?:\.\d+)?(?:\s*(?:dBm|mW|V|mA|C|°C|m|km))?$/i.test(c) &&
      !/^(online|offline|up|down|working|los|auth|unauth|power\s*off|wire\s*down|dying\s*gasp|na|n\/a|-|--|rename|edit|detail|config|delete|reboot|reset)$/i.test(c)
    );
    const candidateName = matchedNameCell || `ONU-${identifier.slice(-5)}`;

    const codePrefixMatch = candidateName.match(/^([A-Z0-9]{2,12})[-_]/i);
    const custCode = codePrefixMatch ? codePrefixMatch[1].toUpperCase() : `CUST-OLT-${100 + idx}`;

    onus.push({
      onuId: onuIdMatch ? onuIdMatch[1] : `PON0/${ponNum}:${idx + 1}`,
      code: custCode,
      name: candidateName,
      ponPort: `PON ${ponNum}`,
      mac: macMatch ? identifier.toUpperCase().replace(/-/g, ':') : identifier.toUpperCase(),
      rxPowerDbm: !isNaN(rxPowerDbm) ? rxPowerDbm : -20.0,
      _hasRx: hasRx,
      _hasName: Boolean(matchedNameCell),
      _hasPon: Boolean(onuIdMatch || ponMatch || defaultPon),
      status: /offline|down|los|dyinggasp/i.test(cleanText) ? 'Offline' : 'Online',
    });
  });

  if (onus.length === 0) {
    const lines = html.split(/[\r\n;]+/);
    lines.forEach((line) => {
      const macMatch = line.match(/([0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2})/);
      if (!macMatch) return;
      const mac = macMatch[1].toUpperCase().replace(/-/g, ':');
      if (onus.some((o) => o.mac === mac)) return;

      const idx = onus.length;
      const negNums = extractValidRxDbmList(line);
      const hasRx = negNums.length > 0;
      const ponMatch = line.match(/(?:EPON|GPON|PON)\s*(?:\d+\/)*(\d+)/i);
      const ponNum = ponMatch ? String(parseInt(ponMatch[1], 10)) : (defaultPon || String((idx % ponCount) + 1));
      const quoted = [...line.matchAll(/['"]([^'"]{2,40})['"]/g)].map((m) => m[1].trim());
      const candidateName =
        quoted.find((q) => !q.includes(macMatch[1]) && !/^-\d/.test(q) && !/^(online|offline|up|down|\d+)$/i.test(q)) ||
        `ONU-${mac.slice(-5)}`;

      onus.push({
        onuId: `PON0/${ponNum}:${idx + 1}`,
        code: `CUST-OLT-${100 + idx}`,
        name: candidateName,
        ponPort: `PON ${ponNum}`,
        mac,
        rxPowerDbm: hasRx ? negNums[negNums.length - 1] : -20.0,
        _hasRx: hasRx,
        _hasPon: Boolean(ponMatch || defaultPon),
        status: /offline|down|los/i.test(line) ? 'Offline' : 'Online',
      });
    });
  }

  return onus;
}

function stripAndReplyTelnetIac(socket, chunk) {
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
  const out = [];
  const replies = [];
  let i = 0;

  while (i < buf.length) {
    if (buf[i] === 0xff && i + 1 < buf.length) {
      const cmd = buf[i + 1];
      if (cmd === 0xfa) {
        let end = i + 2;
        while (end + 1 < buf.length && !(buf[end] === 0xff && buf[end + 1] === 0xf0)) end++;
        i = end + 2;
        continue;
      }
      if ((cmd === 0xfb || cmd === 0xfc || cmd === 0xfd || cmd === 0xfe) && i + 2 < buf.length) {
        const opt = buf[i + 2];
        if (cmd === 0xfd) replies.push(0xff, 0xfc, opt);
        else if (cmd === 0xfb) replies.push(0xff, 0xfe, opt);
        i += 3;
        continue;
      }
      i += 2;
      continue;
    }
    out.push(buf[i]);
    i++;
  }

  if (replies.length > 0 && socket && !socket.destroyed) {
    socket.write(Buffer.from(replies));
  }
  return Buffer.from(out)
    .toString('utf8')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
}

function normalizeCliMac(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  if (/^[0-9A-F]{4}\.[0-9A-F]{4}\.[0-9A-F]{4}$/.test(clean)) {
    const hex = clean.replace(/\./g, '');
    return hex.match(/.{2}/g).join(':');
  }
  return clean.replace(/-/g, ':');
}

function extractPonNameFromRawId(rawId, fallbackPonNum) {
  const s = String(rawId || '').trim().replace(/^(?:EPON|GPON|PON)(?:-ONU)?[_\s-]*/i, '');
  const beforeColon = s.split(':')[0];
  if (/^\d+\/\d+(?:\/\d+)?$/.test(beforeColon)) return beforeColon;
  return fallbackPonNum ? `PON ${fallbackPonNum}` : '';
}

function parseCliPonAndOnuIdx(line, currentPon) {
  // Format 1: 0/2:3, 0/1/2:3, PON0/2:3, EPON0/2:3, GPON0/2:3, gpon-onu_1/2/1:1
  const colonMatch = line.match(/(?:^|[\s_-])(?:(?:EPON|GPON|PON)(?:-ONU)?[_\s-]?)?(\d+\/(\d+)(?:\/(\d+))?:(\d+))\b/i);
  if (colonMatch) {
    const ponNum = String(parseInt(colonMatch[3] || colonMatch[2], 10));
    return {
      rawOnuId: colonMatch[1],
      ponName: extractPonNameFromRawId(colonMatch[1], ponNum),
      ponNum,
      onuIdx: String(parseInt(colonMatch[4], 10)),
    };
  }
  // Format 2: 3-part slash at start/token without colon, e.g. 0/2/3 or 1/2/3
  const threeSlashMatch = line.match(/(?:^|\s)(?:EPON|GPON|PON)?\s*(\d+\/(\d+)\/(\d+))(?=\s|$)/i);
  if (threeSlashMatch) {
    const ponNum = String(parseInt(threeSlashMatch[2], 10));
    const parts = threeSlashMatch[1].split('/');
    return {
      rawOnuId: threeSlashMatch[1],
      ponName: `${parts[0]}/${parts[1]}`,
      ponNum,
      onuIdx: String(parseInt(threeSlashMatch[3], 10)),
    };
  }
  // Format 2a: C-DATA "0/0   1   0  ..." (F/S  P  ONTID — ONTID bisa mulai dari 0)
  const cdataSpaceMatch = line.match(/^\s*(\d+\/\d+)\s+(\d{1,2})\s+(\d{1,3})(?![.\d\/])(?=\s|$)/);
  if (cdataSpaceMatch) {
    const fs = cdataSpaceMatch[1];
    const ponNum = String(parseInt(cdataSpaceMatch[2], 10));
    const onuIdx = String(parseInt(cdataSpaceMatch[3], 10));
    if (parseInt(ponNum, 10) >= 1 && parseInt(onuIdx, 10) >= 0 && parseInt(onuIdx, 10) <= 128) {
      return {
        rawOnuId: `${fs}/${ponNum}:${onuIdx}`,
        ponName: `${fs}/${ponNum}`,
        ponNum,
        onuIdx,
        _isCdata: true,
      };
    }
  }
  // Format 2b: slot/pon diikuti spasi lalu index ONU, mis. "1/1 1  ..." atau "0/1 5  ..."
  const slashSpaceOnuMatch = line.match(/^\s*(?:EPON|GPON|PON)?\s*(\d+\/(\d+))\s+(\d{1,3})(?![.\d])(?=\s|$)/i);
  if (slashSpaceOnuMatch) {
    const ponName = slashSpaceOnuMatch[1];
    const ponNum = String(parseInt(slashSpaceOnuMatch[2], 10));
    const onuIdx = String(parseInt(slashSpaceOnuMatch[3], 10));
    if (parseInt(onuIdx, 10) >= 1 && parseInt(onuIdx, 10) <= 128) {
      return {
        rawOnuId: `${ponName}:${onuIdx}`,
        ponName,
        ponNum,
        onuIdx,
      };
    }
  }
  // Format 3: 2-part slash, e.g. 2/3 or 0/2/3 at start of line
  const twoSlashMatch = line.match(/^\s*(?:EPON|GPON|PON)?\s*(\d+)\/(\d+)\b/i);
  if (twoSlashMatch) {
    const p1 = parseInt(twoSlashMatch[1], 10);
    const p2 = parseInt(twoSlashMatch[2], 10);
    // Jika diawali "0/1" di dalam konteks show optical-diag <N> dengan currentPon > 1, p2 bisa jadi index ONU, atau p1=PON p2=ONU
    const ponNum = (p1 === 0 && currentPon && parseInt(currentPon, 10) > 0) ? String(parseInt(currentPon, 10)) : String(p1);
    return {
      rawOnuId: `PON0/${ponNum}:${p2}`,
      ponName: `${p1}/${ponNum}`,
      ponNum,
      onuIdx: String(p2),
    };
  }
  // Format 4: Standalone ONU index at start of line inside optical-diag table, e.g. "1  45.2  3.31  12.1  2.1  -19.50" or "ONU 1 ..."
  const standaloneIdxMatch = line.match(/^\s*(?:ONU\s*[-#:]?\s*)?(\d{1,3})(?=\s+(?:-?\d|\S+\s+-?\d))/i);
  if (standaloneIdxMatch && currentPon) {
    const idxNum = parseInt(standaloneIdxMatch[1], 10);
    if (idxNum >= 1 && idxNum <= 128) {
      const ponNum = String(parseInt(currentPon, 10));
      return {
        rawOnuId: `PON0/${currentPon}:${idxNum}`,
        ponName: `0/${ponNum}`,
        ponNum,
        onuIdx: String(idxNum),
      };
    }
  }
  return null;
}

function parseVendorOnusFromCli(text, ponCount = 8) {
  if (!text) return [];
  const byKey = new Map();
  let currentPon = '';
  let currentBlockOnu = null;
  const lines = String(text).split(/\r?\n/);

  const upsertStandaloneOnu = (parsedIds, patch = {}) => {
    const lookupKeys = [
      `PON_IDX:${parsedIds.ponNum}:${parsedIds.onuIdx}`,
      `ID:${parsedIds.rawOnuId.toUpperCase()}`,
      `ID:PON0/${parsedIds.ponNum}:${parsedIds.onuIdx}`,
    ];
    let obj = null;
    for (const lk of lookupKeys) {
      if (byKey.has(lk)) {
        obj = byKey.get(lk);
        break;
      }
    }
    if (!obj) {
      obj = {
        onuId: parsedIds.rawOnuId || `PON0/${parsedIds.ponNum}:${parsedIds.onuIdx}`,
        ponPort: `PON ${parsedIds.ponNum}`,
        ponName: parsedIds.ponName || `PON ${parsedIds.ponNum}`,
        name: `ONU-${parsedIds.ponNum}-${parsedIds.onuIdx}`,
        mac: '-',
        rxPowerDbm: null,
        status: 'Offline',
      };
    }
    if (patch.rxPowerDbm !== undefined && patch.rxPowerDbm !== null) obj.rxPowerDbm = patch.rxPowerDbm;
    if (patch.status) obj.status = patch.status;
    if (patch.mac && patch.mac !== '-') obj.mac = patch.mac;
    if (patch.description) {
      obj.description = patch.description;
      obj.name = patch.description;
    } else if (patch.name && (!obj.description) && (obj.name.startsWith('ONU-') || !obj.name)) {
      obj.name = patch.name;
    }
    byKey.set(`PON_IDX:${parsedIds.ponNum}:${parsedIds.onuIdx}`, obj);
    byKey.set(`ID:${obj.onuId.toUpperCase()}`, obj);
    if (obj.mac && obj.mac !== '-') byKey.set(obj.mac, obj);
    return obj;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Deteksi blok konfigurasi interface ONU (ZTE/Huawei/C-DATA): "interface gpon-onu_1/2/1:1"
    const ifaceBlock = line.match(/^interface\s+(?:gpon-onu_|epon-onu_|onu\s*)(\d+\/\d+(?:\/\d+)?:\d+)/i);
    if (ifaceBlock) {
      const pIds = parseCliPonAndOnuIdx(ifaceBlock[1], currentPon);
      currentBlockOnu = pIds;
      continue;
    }
    if (currentBlockOnu) {
      if (/^(!|exit|end|quit)\b/i.test(line)) {
        currentBlockOnu = null;
        continue;
      }
      const descMatch = line.match(/^(?:description|desc)\s+(.+)$/i);
      if (descMatch) {
        const cleanDesc = descMatch[1].trim().replace(/^["']|["']$/g, '');
        if (cleanDesc && !/^(no-description|none|-|--)$/i.test(cleanDesc)) {
          upsertStandaloneOnu(currentBlockOnu, { description: cleanDesc });
        }
        continue;
      }
      const nameMatch = line.match(/^name\s+(.+)$/i);
      if (nameMatch) {
        const cleanName = nameMatch[1].trim().replace(/^["']|["']$/g, '');
        if (cleanName && !/^(no-description|none|-|--)$/i.test(cleanName)) {
          upsertStandaloneOnu(currentBlockOnu, { name: cleanName });
        }
        continue;
      }
    }

    // Deteksi command echoed (mis. "show optical-diag 2" / "show optical-diag epon 0/2") atau header PON
    const cmdPon = line.match(/show\s+(?:optical-diag|onu-optical|pon\s+(?:optical|power)\S*|onu-info|epon\s+onu\S*|gpon\s+onu\S*)\s+(?:(?:epon|gpon|pon)(?:-olt_)?\s*)?(?:\d+\/)*(\d+)\b/i);
    if (cmdPon) {
      currentPon = String(parseInt(cmdPon[1], 10));
      continue;
    }

    const headerPon = line.match(/(?:epon|gpon|pon|olt)\s*(?:0\/)?(\d+)/i);
    if (headerPon && !/[0-9a-f]{2}[:-][0-9a-f]{2}/i.test(line) && !/[0-9a-f]{4}\.[0-9a-f]{4}/i.test(line)) {
      currentPon = String(parseInt(headerPon[1], 10));
    }

    const macColonMatch = line.match(/\b([0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2})\b/);
    const macDotMatch = line.match(/\b([0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4})\b/);
    const snMatch = line.match(/\b((?:ZTEG|HWTC|FHTT|CDTC|ALCL|VSOL|HSGQ|GPON)[0-9A-Za-z]{6,12})\b/);
    const parsedIds = parseCliPonAndOnuIdx(line, currentPon);

    const rawId = macColonMatch ? macColonMatch[1] : (macDotMatch ? macDotMatch[1] : (snMatch ? snMatch[1] : ''));
    const negNums = extractValidRxDbmList(line);
    const rxPower = negNums.length > 0 ? (parsedIds?._isCdata ? negNums[0] : negNums[negNums.length - 1]) : null;

    if (!rawId) {
      if (parsedIds) {
        const statusLow = line.toLowerCase();
        const hasPowerOrStatus = rxPower !== null || /\b(working|offline|los|dying[- ]?gasp|n\/a)\b/i.test(statusLow);
        const derivedStatus = /offline|los|dying[- ]?gasp|down|\bn\/a\b/i.test(statusLow)
          ? 'Offline'
          : (/working|online|up|syncmib/i.test(statusLow) || rxPower !== null ? 'Online' : undefined);

        // Deteksi baris tabel deskripsi (mis. "gpon-onu_1/2/1:1  up  up  Pak_Budi_RT02" atau "gpon-onu_1/2/1:1  Pak_Budi")
        let lineDesc = '';
        if (rxPower === null && !/\b(working|offline|los|dying[- ]?gasp|n\/a|syncmib|logging|offLine)\b/i.test(line)) {
          const afterId = line.replace(/^.*?\d+\/\d+(?:\/\d+)?:\d+\s*/i, '').trim();
          const strippedStatus = afterId.replace(/^(?:(?:up|down|admin\s+down|enable|disable)\s+){1,2}/i, '').trim();
          if (strippedStatus && !/^(--|-|none|no-description|interface|status|protocol|description|onu|rx\s*power)$/i.test(strippedStatus)) {
            lineDesc = strippedStatus;
          }
        }

        if (hasPowerOrStatus || lineDesc) {
          upsertStandaloneOnu(parsedIds, {
            rxPowerDbm: rxPower,
            status: derivedStatus,
            description: lineDesc || undefined,
          });
        }
      }
      continue;
    }

    const mac = normalizeCliMac(rawId);
    const ponNum = parsedIds
      ? parsedIds.ponNum
      : (currentPon || String((byKey.size % Math.max(1, ponCount)) + 1));
    const onuIdx = parsedIds ? parsedIds.onuIdx : String(byKey.size + 1);
    const onuId = parsedIds ? parsedIds.rawOnuId : `PON0/${ponNum}:${onuIdx}`;
    const isOffline = /\b(offline|down|los|dyinggasp|inactive|unauth|initial)\b/i.test(line);

    const tokens = line.split(/\s+/).filter(Boolean);
    const macIdx = tokens.findIndex((t) => t === rawId);
    let nameToken = '';
    if (macIdx >= 2 && !parsedIds?._isCdata && /^\d+\/\d+(?:\/\d+)?(?::\d+)?$/.test(tokens[0])) {
      nameToken = tokens.slice(1, macIdx).join(' ').trim();
    }
    if (!nameToken) {
      const searchStart = parsedIds?._isCdata && macIdx >= 0 ? macIdx + 1 : 0;
      nameToken = tokens.slice(searchStart).find((t) =>
        t !== rawId &&
        (!parsedIds || !t.includes(parsedIds.rawOnuId)) &&
        !/^-?\d+(?:\.\d+)?$/.test(t) &&
        !/^\d+\/\d+(?:\/\d+)?(?::\d+)?$/.test(t) &&
        !/^\d{4}\/\d{2}\/\d{2}$/.test(t) &&
        !/^\d{2}:\d{2}:\d{2}$/.test(t) &&
        !/^(up|down|online|offline|initial|los|auth|unauth|active|inactive|normal|match|mismatch|no|yes|auto|manual|true|false|no-descripti\w*|n\/a|--|-)$/i.test(t) &&
        t.length >= 2
      ) || `ONU-${mac.slice(-5)}`;
    }

    const codePrefixMatch = nameToken.match(/^([A-Z0-9]{2,12})[-_]/i);
    const custCode = codePrefixMatch ? codePrefixMatch[1].toUpperCase() : `CUST-OLT-${100 + byKey.size}`;

    const entry = byKey.get(mac) || {
      onuId,
      code: custCode,
      name: nameToken,
      ponPort: `PON ${ponNum}`,
      ponName: parsedIds?.ponName || extractPonNameFromRawId(onuId, ponNum),
      mac,
      rxPowerDbm: rxPower !== null ? rxPower : -20.0,
      status: isOffline ? 'Offline' : 'Online',
    };
    if (rxPower !== null) entry.rxPowerDbm = rxPower;
    if (parsedIds) {
      entry.onuId = onuId;
      entry.ponPort = `PON ${ponNum}`;
      if (parsedIds.ponName) entry.ponName = parsedIds.ponName;
    }
    if (nameToken && (entry.name.startsWith('ONU-') || (macIdx >= 2 && nameToken.length > entry.name.length))) {
      entry.name = nameToken;
    }
    byKey.set(mac, entry);
    byKey.set(`ID:${entry.onuId.toUpperCase()}`, entry);
    byKey.set(`PON_IDX:${ponNum}:${onuIdx}`, entry);
  }

  const unique = [];
  const seen = new Set();
  for (const val of byKey.values()) {
    const dedupKey = val.mac && val.mac !== '-' ? val.mac : val.onuId;
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      unique.push(val);
    }
  }
  return unique;
}

function probeTelnetAuth(host, port, username, password, opts = {}) {
  const timeoutMs = typeof opts === 'number' ? opts : (opts.timeoutMs || 8500);
  const fetchOnus = typeof opts === 'object' ? Boolean(opts.fetchOnus) : false;
  const brand = typeof opts === 'object' ? String(opts.brand || '').toLowerCase() : '';
  const ponCount = typeof opts === 'object' ? Math.min(16, Math.max(1, parseInt(opts.ponCount || '8', 10))) : 8;
  const targetPon = typeof opts === 'object' && opts.targetPon
    ? Math.min(16, Math.max(1, parseInt(opts.targetPon, 10) || 0))
    : 0;
  const customCommands = typeof opts === 'object' && Array.isArray(opts.customCommands) ? opts.customCommands : null;
  const customPonCli = typeof opts === 'object' && opts.customPonCli ? String(opts.customPonCli).trim() : '';
  const targetFrame = typeof opts === 'object' && opts.targetFrame !== undefined && opts.targetFrame !== '' ? String(opts.targetFrame) : '1';
  const targetSlot = typeof opts === 'object' && opts.targetSlot !== undefined && opts.targetSlot !== '' ? String(opts.targetSlot) : '2';
  const targetPonName = typeof opts === 'object' && opts.targetPonName ? String(opts.targetPonName).trim() : '';

  const resolvePonTemplate = (tpl, pon) => String(tpl || '')
    .replace(/\b(optical-diag)(\{|\d)/gi, '$1 $2')
    .replace(/\{PON\}/gi, String(pon))
    .replace(/\{PORT\}/gi, String(pon))
    .replace(/\{FRAME\}/gi, targetFrame)
    .replace(/\{SLOT\}/gi, targetSlot)
    .trim();

  return new Promise((resolve) => {
    const startTime = Date.now();
    const cmdDeadline = startTime + Math.max(3000, timeoutMs - 900);
    const socket = new net.Socket();
    let buffer = '';
    let allOutput = '';
    let sentUser = false;
    let sentPass = false;
    let authenticated = false;
    let settled = false;
    let cmdQueue = [];
    let currentCmd = '';
    let idleTimer = null;
    let wakeTimer = null;
    let connectLatencyMs = 0;
    let hsgqAltTried = false;

    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      if (wakeTimer) clearTimeout(wakeTimer);
      socket.destroy();
      resolve({ latencyMs: connectLatencyMs || (Date.now() - startTime), ...res });
    };

    const buildCommands = () => {
      if (customCommands && customCommands.length > 0) {
        return [...customCommands];
      }
      const ponList = targetPon > 0 ? [targetPon] : Array.from({ length: ponCount }, (_, i) => i + 1);
      if (brand === 'zte') {
        const cmds = ['terminal length 0'];
        const isExplicitEpon = /^epon-olt_/i.test(targetPonName);
        ponList.forEach((p) => {
          const ifPath = `${targetFrame}/${targetSlot}/${p}`;
          if (isExplicitEpon) {
            cmds.push(`show epon onu-info epon-olt_${ifPath}`);
            const rxCmd = customPonCli ? resolvePonTemplate(customPonCli, p) : `show pon power onu-rx epon-olt_${ifPath}`;
            if (rxCmd && !cmds.includes(rxCmd)) cmds.push(rxCmd);
          } else {
            cmds.push(`show gpon onu state gpon-olt_${ifPath}`);
            cmds.push(`show gpon onu baseinfo gpon-olt_${ifPath}`);
            const rxCmd = customPonCli ? resolvePonTemplate(customPonCli, p) : `show pon power onu-rx gpon-olt_${ifPath}`;
            if (rxCmd && !cmds.includes(rxCmd)) cmds.push(rxCmd);
          }
        });
        return cmds;
      }
      if (brand === 'hsgq' || !brand) {
        return ['configure', 'show onu-info all'];
      }
      if (brand === 'vsol' || brand === 'c-data' || brand === 'cdat') {
        const cmds = ['terminal length 0', 'show onu info all', 'show onu-info all', 'show epon onu-info'];
        ponList.forEach((p) => {
          const rxCmd = customPonCli ? resolvePonTemplate(customPonCli, p) : `show optical-diag ${p}`;
          if (rxCmd && !cmds.includes(rxCmd)) cmds.push(rxCmd);
        });
        return cmds;
      }
      const cmds = ['terminal length 0', 'show onu info all', 'show onu-info all', 'show epon onu-info'];
      if (customPonCli) {
        ponList.forEach((p) => {
          const rxCmd = resolvePonTemplate(customPonCli, p);
          if (rxCmd && !cmds.includes(rxCmd)) cmds.push(rxCmd);
        });
      }
      return cmds;
    };

    const commandsTried = [];
    const finishAuthenticated = (reasonPrefix = 'Terhubung & Terautentikasi via Telnet CLI') => {
      let onus = fetchOnus ? parseVendorOnusFromCli(allOutput, ponCount) : [];
      if (targetPon > 0) {
        const targetLabel = `PON ${targetPon}`;
        onus = onus.filter((u) => String(u.ponPort || '').toUpperCase() === targetLabel);
      }
      const snippet = allOutput.replace(/\s+/g, ' ').trim().slice(-240);
      return finish({
        online: true,
        authenticated: true,
        reason: `${reasonPrefix}${targetPon > 0 ? ` [PON ${targetPon}]` : ''}${onus.length ? ` (${onus.length} ONU)` : ''}`,
        onus,
        output: allOutput,
        debug: { mode: 'telnet', commandsTried, snippet },
      });
    };

    const sendNextCommand = () => {
      if (idleTimer) clearTimeout(idleTimer);

      if (
        !customCommands &&
        (brand === 'hsgq' || !brand) &&
        currentCmd === 'show onu-info all' &&
        !hsgqAltTried &&
        Date.now() < cmdDeadline - 1200 &&
        parseVendorOnusFromCli(allOutput, ponCount).length === 0
      ) {
        hsgqAltTried = true;
        cmdQueue.unshift('show onu info all', 'show gpon onu state');
      }

      if (cmdQueue.length === 0 || Date.now() >= cmdDeadline) {
        return finishAuthenticated();
      }
      currentCmd = cmdQueue.shift();
      commandsTried.push(currentCmd);
      buffer = '';
      socket.write(`${currentCmd}\r\n`);
      const waitMs = /onu-info|onu info|onu state|baseinfo/i.test(currentCmd) ? 1600 : 1000;
      idleTimer = setTimeout(sendNextCommand, waitMs);
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => {
      connectLatencyMs = Date.now() - startTime;
      wakeTimer = setTimeout(() => {
        if (!sentUser && !authenticated && !settled && !socket.destroyed && buffer.length === 0) {
          socket.write('\r\n');
        }
      }, 650);
    });

    socket.on('data', (chunk) => {
      if (wakeTimer) {
        clearTimeout(wakeTimer);
        wakeTimer = null;
      }
      const text = stripAndReplyTelnetIac(socket, chunk);
      buffer += text;
      allOutput += text;

      if (!sentUser && /(user\s*name|username|login|user|account)\s*:/i.test(buffer)) {
        sentUser = true;
        socket.write(`${username || 'admin'}\r\n`);
        buffer = '';
        return;
      }
      if (sentUser && !sentPass && /password\s*:/i.test(buffer)) {
        sentPass = true;
        socket.write(`${password || ''}\r\n`);
        buffer = '';
        return;
      }
      if (sentPass && !authenticated) {
        if (/(invalid|incorrect|failed|denied|bad password|authentication fail)/i.test(buffer)) {
          return finish({ online: true, authenticated: false, reason: 'Auth Telnet gagal (User/Password OLT salah)', onus: [] });
        }
        if (/[>#]\s*$/m.test(buffer)) {
          authenticated = true;
          if (!fetchOnus && !customCommands) {
            return finish({ online: true, authenticated: true, reason: 'Terhubung & Terautentikasi via Telnet CLI', onus: [] });
          }
          cmdQueue = buildCommands();
          const cleanPrompt = buffer.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trimEnd();
          if (/>\s*$/.test(cleanPrompt)) {
            cmdQueue.unshift('enable');
          }
          sendNextCommand();
          return;
        }
      }
      if (authenticated) {
        if (/--\s*more\s*--|----\s*more|press\s*(any|space|<space>)|ctrl\+c\s*break/i.test(buffer)) {
          buffer = '';
          socket.write(' ');
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(sendNextCommand, 650);
          return;
        }
        if (currentCmd === 'enable' && /password\s*:/i.test(buffer)) {
          buffer = '';
          socket.write(`${password || ''}\r\n`);
          return;
        }
        if (/[>#]\s*$/m.test(buffer)) {
          sendNextCommand();
        }
      }
    });

    socket.on('timeout', () => {
      const snippet = allOutput.replace(/\s+/g, ' ').trim().slice(-180);
      if (authenticated) {
        return finishAuthenticated('Telnet CLI merespons');
      }
      if (sentPass) {
        return finish({ online: true, authenticated: true, reason: 'Telnet CLI merespons', onus: [], output: allOutput, debug: { mode: 'telnet', commandsTried, snippet } });
      }
      finish({ online: connectLatencyMs > 0, authenticated: false, reason: 'Timeout menunggu prompt Telnet', onus: [], debug: { mode: 'telnet', snippet } });
    });
    socket.on('error', (err) => finish({ online: false, authenticated: false, reason: err.code || err.message, onus: [] }));
    socket.connect(port, host);
  });
}

function isBlockedHost(host) {
  const h = String(host || '').trim().toLowerCase();
  if (!h) return true;
  if (/^169\.254\./.test(h) || h === 'metadata.google.internal') return true;
  if (process.env.VERCEL && (h === 'localhost' || h === '0.0.0.0' || h === '::1' || /^127\./.test(h))) {
    return true;
  }
  return false;
}

function shouldUseTelnet(port, brand, protocol) {
  if (/snmp/i.test(protocol) || port === 161) return false;
  return (
    port === 23 ||
    port === 2323 ||
    (/telnet/i.test(protocol) && !/http/i.test(protocol))
  );
}

async function handleOltSync(body = {}) {
  const host = String(body.ip || body.host || '').trim();
  const port = parseInt(body.port || '80', 10);
  const username = String(body.username || '');
  const password = String(body.password || '');
  const ponCount = parseInt(body.ponCount || '2', 10);
  const targetPonRaw = parseInt(body.targetPon || body.pon || '0', 10);
  const targetPon = Number.isFinite(targetPonRaw) && targetPonRaw >= 1 && targetPonRaw <= 16 ? targetPonRaw : 0;
  const targetPonName = String(body.targetPonName || '').trim();
  const targetFrame = body.targetFrame !== undefined && body.targetFrame !== '' ? String(parseInt(body.targetFrame, 10) || 1) : '1';
  const targetSlot = body.targetSlot !== undefined && body.targetSlot !== '' ? String(parseInt(body.targetSlot, 10) || 2) : '2';
  const brand = String(body.brand || 'Hioso').trim().toLowerCase();
  const protocol = String(body.protocol || '').trim().toLowerCase();

  if (!host || isNaN(port) || port < 1 || port > 65535 || isBlockedHost(host)) {
    return { status: 400, payload: { online: false, authenticated: false, reason: 'IP/Port tidak valid atau diblokir' } };
  }

  const isVercel = Boolean(process.env.VERCEL);
  const isSnmp = /snmp/i.test(protocol) || port === 161;
  if (isSnmp) {
    const snmpPort = (port > 0 && port !== 23 && port !== 80 && port !== 443) ? port : 161;
    const community = String(body.community || body.snmpCommunity || body.password || body.username || 'public').trim() || 'public';
    try {
      const snmpRes = await snmpClient.syncOltViaSnmp({
        brand,
        host,
        port: snmpPort,
        community,
        targetPon,
        targetPonName,
        timeoutMs: isVercel ? 8500 : 25000,
      });
      return {
        status: 200,
        payload: snmpRes,
      };
    } catch (err) {
      return {
        status: 200,
        payload: {
          online: false,
          authenticated: false,
          latencyMs: 0,
          reason: err.message || 'Gagal terhubung via SNMP (cek IP, Port UDP 161, dan Community)',
          onus: [],
          debug: { mode: 'snmp', port: snmpPort },
        },
      };
    }
  }

  const customPonCli = String(body.customPonCli || '').trim();
  if (shouldUseTelnet(port, brand, protocol) && brand !== 'hioso') {
    const telnet = await probeTelnetAuth(host, port, username, password, {
      timeoutMs: isVercel ? 9000 : 22000,
      fetchOnus: true,
      brand,
      ponCount,
      targetPon,
      targetPonName,
      targetFrame,
      targetSlot,
      ...(customPonCli ? { customPonCli } : {}),
    });
    if (!telnet.online && /ECONNREFUSED|ETIMEDOUT/i.test(String(telnet.reason || '')) && port !== 22 && port !== 23) {
      try {
        const community = String(body.community || body.snmpCommunity || password || username || 'public').trim() || 'public';
        const snmpRes = await snmpClient.syncOltViaSnmp({
          brand,
          host,
          port,
          community,
          targetPon,
          targetPonName,
          timeoutMs: 3500,
        });
        if (snmpRes && snmpRes.online) {
          return { status: 200, payload: snmpRes };
        }
      } catch (_) {}
    }
    return {
      status: 200,
      payload: {
        online: telnet.online !== false,
        authenticated: telnet.authenticated,
        latencyMs: telnet.latencyMs || 0,
        reason: telnet.reason,
        onus: telnet.onus || [],
        debug: telnet.debug || { mode: 'telnet' },
      },
    };
  }

  const tcp = await checkTcpPort(host, port, isVercel ? 2000 : 2500);
  if (!tcp.online) {
    return {
      status: 200,
      payload: { online: false, authenticated: false, latencyMs: tcp.latencyMs, reason: tcp.reason, onus: [] },
    };
  }

  const scheme = port === 443 || port === 8443 ? 'https' : 'http';
  const baseUrl = `${scheme}://${host}:${port}`;
  const fallbackPaths = VENDOR_HTTP_PATHS[brand] || VENDOR_HTTP_PATHS.default;
  const queue = ['/'];
  const visited = new Set();
  const cookieJar = [];
  const deadline = Date.now() + (isVercel ? 8000 : 14000);

  let authFailed = false;
  let authOk = false;
  const parsedOnus = [];
  const seenOnuByMac = new Map();
  let formLoginTried = false;
  let addedFallback = false;

  const batchLimit = brand === 'hioso' ? 2 : 5;
  while (queue.length > 0 && visited.size < 45 && Date.now() < deadline) {
    const batch = [];
    while (queue.length > 0 && batch.length < batchLimit && visited.size + batch.length < 45) {
      const p = queue.shift();
      if (p && !visited.has(p)) {
        visited.add(p);
        batch.push(p);
      }
    }
    if (batch.length === 0) break;

    const responses = await Promise.all(
      batch.map(async (p) => {
        let r = await httpGetWithAuth(`${baseUrl}${p}`, username, password, 3000, cookieJar);
        if (r.statusCode === 401 && /already\s*logout/i.test(r.body || '')) {
          r = await httpGetWithAuth(`${baseUrl}${p}`, username, password, 3000, cookieJar);
        }
        return { path: p, ...r };
      })
    );

    for (const resp of responses) {
      if (resp.statusCode === 401 || resp.statusCode === 403) {
        if (!authOk) authFailed = true;
        continue;
      }
      if (resp.statusCode >= 200 && resp.statusCode < 400) {
        authOk = true;
        authFailed = false;
        if (!formLoginTried && /type\s*=\s*['"]?password/i.test(resp.body)) {
          formLoginTried = true;
          await tryFormLogin(baseUrl, resp.body, username, password, cookieJar);
        }

        const discovered = discoverOltLinks(resp.body);
        discovered.forEach((lnk) => {
          if (!visited.has(lnk) && queue.length < 50) queue.push(lnk);
        });

        const ponQueryMatch = String(resp.path || '').match(/[?&](?:pon|pon_id|ponId|port|port_id)=(\d+)/i);
        const defaultPon = ponQueryMatch ? String(parseInt(ponQueryMatch[1], 10)) : '';

        // Jika halaman ONU/optical tidak memiliki query ?pon= dan HTML menyebut PON selector, antrekan PON target (atau PON 2..ponCount)
        if (!ponQueryMatch && ponCount > 1 && /(?:onu|optical|pon)/i.test(resp.path || '') && /pon/i.test(resp.body || '')) {
          const sep = String(resp.path).includes('?') ? '&' : '?';
          if (targetPon > 0) {
            const ponUrl = `${resp.path}${sep}pon=${targetPon}`;
            if (!visited.has(ponUrl) && queue.length < 50) queue.push(ponUrl);
          } else {
            const maxPon = Math.min(16, ponCount);
            for (let p = 2; p <= maxPon; p++) {
              const ponUrl = `${resp.path}${sep}pon=${p}`;
              if (!visited.has(ponUrl) && queue.length < 50) queue.push(ponUrl);
            }
          }
        }

        const found = parseVendorOnusFromHtml(resp.body, ponCount, defaultPon);
        found.forEach((onu) => {
          const key = onu.mac || onu.onuId;
          const existing = seenOnuByMac.get(key);
          if (!existing) {
            const clean = { ...onu };
            clean._hadRx = Boolean(onu._hasRx);
            clean._hadName = Boolean(onu._hasName);
            delete clean._hasRx;
            delete clean._hasName;
            delete clean._hasPon;
            seenOnuByMac.set(key, clean);
            parsedOnus.push(clean);
          } else {
            // Gabungkan redaman & nama pelanggan asli dari halaman optical/detail jika halaman daftar belum lengkap
            if (onu._hasRx && (!existing._hadRx || existing.rxPowerDbm === -20.0)) {
              existing.rxPowerDbm = onu.rxPowerDbm;
              existing._hadRx = true;
            }
            if (onu._hasName && (!existing._hadName || /^ONU-/i.test(existing.name || ''))) {
              existing.name = onu.name;
              existing.code = onu.code;
              existing._hadName = true;
            }
            if (onu._hasPon && onu.ponPort) existing.ponPort = onu.ponPort;
            if (onu.status === 'Offline') existing.status = 'Offline';
          }
        });
      }
    }

    if (authFailed && !authOk) break;
    const needsMoreData = parsedOnus.length === 0 || parsedOnus.some((o) => !o._hadRx || !o._hadName);
    if (queue.length === 0 && needsMoreData && !addedFallback) {
      addedFallback = true;
      fallbackPaths.forEach((fp) => {
        if (!visited.has(fp)) queue.push(fp);
      });
    }
  }

  parsedOnus.forEach((o) => {
    delete o._hadRx;
    delete o._hadName;
  });

  if (authFailed) {
    return {
      status: 200,
      payload: {
        online: true,
        authenticated: false,
        latencyMs: tcp.latencyMs,
        reason: 'Auth gagal (User/Password OLT salah)',
        onus: [],
      },
    };
  }

  if (!authOk && parsedOnus.length === 0 && (brand === 'hsgq' || brand === 'zte' || /telnet/i.test(protocol))) {
    const telnetFallback = await probeTelnetAuth(host, port, username, password, {
      timeoutMs: isVercel ? 5500 : 12000,
      fetchOnus: true,
      brand,
      ponCount,
      targetPon,
    });
    if (telnetFallback.authenticated || (telnetFallback.onus && telnetFallback.onus.length > 0)) {
      return {
        status: 200,
        payload: {
          online: true,
          authenticated: telnetFallback.authenticated,
          latencyMs: tcp.latencyMs,
          reason: telnetFallback.reason,
          onus: telnetFallback.onus || [],
          debug: telnetFallback.debug || { mode: 'telnet-fallback' },
        },
      };
    }
  }

  const finalHttpOnus = targetPon > 0
    ? parsedOnus.filter((u) => String(u.ponPort || '').toUpperCase() === `PON ${targetPon}`)
    : parsedOnus;

  return {
    status: 200,
    payload: {
      online: true,
      authenticated: authOk || finalHttpOnus.length > 0,
      latencyMs: tcp.latencyMs,
      reason:
        finalHttpOnus.length > 0
          ? `Tersinkronisasi ${finalHttpOnus.length} ONU${targetPon > 0 ? ` [PON ${targetPon}]` : ''} via HTTP`
          : authOk
          ? 'Terhubung ke web OLT, namun belum menemukan tabel ONU yang cocok'
          : 'Port terbuka namun tidak merespons HTTP/CLI OLT',
      onus: finalHttpOnus,
      debug: { mode: 'http', visited: Array.from(visited) },
    },
  };
}

async function handleCheckOlt(body = {}) {
  const host = String(body.ip || '').trim();
  const port = parseInt(body.port || '80', 10);
  const username = String(body.username || '');
  const password = String(body.password || '');
  const brand = String(body.brand || 'Hioso').trim().toLowerCase();
  const protocol = String(body.protocol || '').trim().toLowerCase();

  if (!host || isNaN(port) || port < 1 || port > 65535 || isBlockedHost(host)) {
    return { status: 400, payload: { online: false, authenticated: false, reason: 'IP/Port tidak valid atau diblokir' } };
  }

  const isVercel = Boolean(process.env.VERCEL);
  if (shouldUseTelnet(port, brand, protocol) && brand !== 'hioso') {
    const telnet = await probeTelnetAuth(host, port, username, password, {
      timeoutMs: isVercel ? 5500 : 7500,
      fetchOnus: false,
      brand,
    });
    return { status: 200, payload: telnet };
  }

  const tcp = await checkTcpPort(host, port, isVercel ? 2000 : 2500);
  if (!tcp.online) {
    return { status: 200, payload: { online: false, authenticated: false, latencyMs: tcp.latencyMs, reason: tcp.reason } };
  }

  const scheme = port === 443 || port === 8443 ? 'https' : 'http';
  const baseUrl = `${scheme}://${host}:${port}`;
  const cookieJar = [];
  const resp = await httpGetWithAuth(`${baseUrl}/`, username, password, 3000, cookieJar);

  if (resp.statusCode === 401 || resp.statusCode === 403) {
    return { status: 200, payload: { online: true, authenticated: false, latencyMs: tcp.latencyMs, reason: 'HTTP Auth gagal (User/Password salah)' } };
  }
  if (resp.statusCode >= 200 && resp.statusCode < 400) {
    let formOk = true;
    if (/type\s*=\s*['"]?password/i.test(resp.body || '')) {
      formOk = await tryFormLogin(baseUrl, resp.body, username, password, cookieJar);
    }
    return {
      status: 200,
      payload: {
        online: true,
        authenticated: formOk,
        latencyMs: tcp.latencyMs,
        reason: formOk ? `OLT HTTP Online (${resp.statusCode})` : 'Port terbuka namun login form OLT gagal',
      },
    };
  }

  if (brand === 'hsgq' || brand === 'zte' || /telnet/i.test(protocol)) {
    const telnet = await probeTelnetAuth(host, port, username, password, {
      timeoutMs: isVercel ? 5000 : 7000,
      fetchOnus: false,
      brand,
    });
    if (telnet.authenticated || telnet.online) {
      return { status: 200, payload: telnet };
    }
  }

  return {
    status: 200,
    payload: {
      online: true,
      authenticated: true,
      latencyMs: tcp.latencyMs,
      reason: `Port ${port} aktif (${tcp.latencyMs}ms)`,
    },
  };
}

/**
 * Rename nama / deskripsi ONU langsung ke OLT melalui Telnet CLI (jika didukung).
 */
async function handleRenameOnu(body = {}) {
  const host = String(body.ip || '').trim();
  const port = parseInt(body.port || '23', 10);
  const username = String(body.username || '');
  const password = String(body.password || '');
  const brand = String(body.brand || 'HSGQ').trim().toLowerCase();
  const protocol = String(body.protocol || 'Telnet').trim().toLowerCase();
  const onuId = String(body.onuId || '').trim();
  const mac = String(body.mac || '').trim();
  const ponPort = String(body.ponPort || '').trim();
  const rawNewName = String(body.newName || body.name || body.description || '').trim();
  const cleanName = rawNewName.replace(/[\r\n\x00-\x1f"]/g, '').slice(0, 64);

  if (!host || isNaN(port) || port < 1 || port > 65535 || isBlockedHost(host)) {
    return { status: 400, payload: { ok: false, error: 'IP/Port OLT tidak valid atau diblokir' } };
  }
  if (!cleanName) {
    return { status: 400, payload: { ok: false, error: 'Nama ONU baru wajib diisi' } };
  }
  if (port === 80 || port === 443) {
    return {
      status: 200,
      payload: {
        ok: false,
        reason: 'Rename ONU otomatis CLI membutuhkan akses Telnet OLT (port 23 / port CLI). Nama lokal tetap tersimpan di aplikasi.',
      },
    };
  }

  // Ekstrak angka PON & indeks ONU, misal "PON0/1:3" atau "0/1/1:3" atau "1/3"
  const ponIdxMatch = onuId.match(/(\d+)\s*:\s*(\d+)/) || onuId.match(/(\d+)\/(\d+)$/);
  const ponNumMatch = ponPort.match(/(\d+)/);
  const pon = ponIdxMatch ? ponIdxMatch[1] : (ponNumMatch ? ponNumMatch[1] : '1');
  const onuNum = ponIdxMatch ? ponIdxMatch[2] : '1';
  const safeNameArg = /\s/.test(cleanName) ? `"${cleanName}"` : cleanName;

  let cmds = [];
  if (brand === 'zte') {
    const slotMatch = onuId.match(/(\d+\/\d+\/\d+):(\d+)/);
    const ponIf = slotMatch ? `gpon-olt_${slotMatch[1]}` : `gpon-olt_1/1/${pon}`;
    const onuIdx = slotMatch ? slotMatch[2] : onuNum;
    cmds = [
      'configure terminal',
      `interface gpon-onu_${ponIf.replace(/^gpon-olt_/, '')}:${onuIdx}`,
      `name ${safeNameArg}`,
      'exit',
      'write',
    ];
  } else {
    // HSGQ / generic EPON-GPON CLI variants
    const cliTarget = `${pon}/${onuNum}`;
    cmds = [
      'configure',
      `onu ${cliTarget} name ${safeNameArg}`,
      ...(mac ? [`interface epon 0/${pon}`, `onu ${onuNum} description ${safeNameArg}`, 'exit'] : []),
      'write',
    ];
  }

  const res = await probeTelnetAuth(host, port, username, password, {
    timeoutMs: process.env.VERCEL ? 7500 : 10000,
    fetchOnus: false,
    brand,
    customCommands: cmds,
  });

  if (!res.online || !res.authenticated) {
    return {
      status: 200,
      payload: {
        ok: false,
        online: res.online,
        authenticated: false,
        reason: res.reason || `Gagal terhubung/login ke OLT (${protocol})`,
      },
    };
  }

  const outText = String(res.output || '');
  const hasCliError = /(unknown command|invalid input|syntax error|%\s*error)/i.test(outText);
  return {
    status: 200,
    payload: {
      ok: !hasCliError,
      online: true,
      authenticated: true,
      reason: hasCliError
        ? 'Terautentikasi ke OLT, namun perintah rename tidak dikenali oleh firmware OLT ini'
        : `Nama ONU berhasil dikirim ke OLT (${cleanName})`,
      debug: res.debug,
    },
  };
}

module.exports = {
  resolveGoogleMapsUrl,
  checkTcpPort,
  handleOltSync,
  handleCheckOlt,
  handleRenameOnu,
  extractCoordsFromText,
  recoverPlusCodeNear,
  parseVendorOnusFromHtml,
  parseVendorOnusFromCli,
  isBlockedHost,
};
