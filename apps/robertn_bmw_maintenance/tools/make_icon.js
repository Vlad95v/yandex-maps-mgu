// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/**
 * Generates the app tile icon (128x128 PNG) with a dark BMW-style background,
 * a blue ring and a simple wrench/calendar mark. No external dependencies.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 128;
const OUT = path.join(__dirname, '..', 'package', 'rhmiData', 'variantGroups', 'Common', 'images', 'robertn_bmw_maintenance_icon.png');

function crc32(buf) {
    let c;
    const table = [];
    for (let n = 0; n < 256; n += 1) {
        c = n;
        for (let k = 0; k < 8; k += 1) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[n] = c >>> 0;
    }
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
        crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crc]);
}

function pixel(x, y) {
    const cx = x - 63.5;
    const cy = y - 63.5;
    const r = Math.sqrt(cx * cx + cy * cy);
    let col = [12, 18, 28, 255];
    if (r < 58) {
        const t = (r - 40) / 18;
        col = [10 + Math.round(10 * t), 24 + Math.round(20 * t), 44 + Math.round(36 * t), 255];
    }
    if (r >= 44 && r <= 50) {
        col = [42, 134, 214, 255];
    }
    /* calendar body */
    if (x >= 34 && x <= 94 && y >= 40 && y <= 96) {
        col = [18, 28, 42, 255];
    }
    if (x >= 34 && x <= 94 && y >= 40 && y <= 54) {
        col = [42, 134, 214, 255];
    }
    if (x >= 34 && x <= 94 && (y === 40 || y === 96 || x === 34 || x === 94)) {
        col = [120, 180, 230, 255];
    }
    /* check mark */
    const inCheck = (y >= 66 && y <= 88 && Math.abs((x - 64) - (y - 66)) <= 3) ||
        (y >= 74 && y <= 88 && Math.abs((x - 64) + (y - 88) - 12) <= 3);
    if (inCheck) {
        col = [235, 244, 255, 255];
    }
    /* binder rings */
    if (y >= 32 && y <= 44 && ((x >= 46 && x <= 52) || (x >= 76 && x <= 82))) {
        col = [200, 220, 240, 255];
    }
    return col;
}

function buildPng() {
    const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
    for (let y = 0; y < SIZE; y += 1) {
        const row = y * (SIZE * 4 + 1);
        raw[row] = 0;
        for (let x = 0; x < SIZE; x += 1) {
            const c = pixel(x, y);
            const off = row + 1 + x * 4;
            raw[off] = c[0];
            raw[off + 1] = c[1];
            raw[off + 2] = c[2];
            raw[off + 3] = c[3];
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(SIZE, 0);
    ihdr.writeUInt32BE(SIZE, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
        chunk('IEND', Buffer.alloc(0))
    ]);
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, buildPng());
console.log(`wrote ${path.relative(process.cwd(), OUT)}`);
