#!/usr/bin/env node
/**
 * ZeuIDE icon generator — pure Node, zero native/binary dependencies.
 *
 * Renders the ZeuIDE "Zeus bolt" mark (a white lightning bolt on a rounded
 * violet gradient tile, brand accent #7C5CF6 -> #5B3CC4) at 1024x1024 with 4x
 * supersampled anti-aliasing, then emits every asset the cross-OS packaging
 * needs WITHOUT imagemagick / rsvg / iconutil:
 *
 *   - PNG set (16..1024)            -> Linux `icon` set + build resource
 *   - icon.ico (PNG-framed, 16..256)-> Windows (NSIS / portable)
 *   - icon.icns (PNG-typed entries) -> macOS (dmg / zip)
 *   - icon.svg (vector source)      -> documentation / future re-render
 *
 * Output goes to:
 *   packages/zeuide-branding/assets/     (canonical, committed source)
 *   zeuide-app/electron-app/resources/   (electron-builder buildResources)
 *
 * Verify with:  node scripts/gen-icons.mjs --verify
 */
import { createRequire } from 'node:module';
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// ---- brand palette ---------------------------------------------------------
const TOP = [0x7c, 0x5c, 0xf6]; // #7C5CF6 ZeuIDE accent (dark)
const BOTTOM = [0x5b, 0x3c, 0xc4]; // #5B3CC4 ZeuIDE accent (light)
const BOLT = [0xff, 0xff, 0xff]; // white
const GLOW = [0xe9, 0xe2, 0xff]; // faint bolt inner highlight

// ---------------------------------------------------------------------------
// Minimal software rasterizer (RGBA, straight alpha), supersampled then boxed.
// ---------------------------------------------------------------------------
const SS = 4; // supersample factor

function lerp(a, b, t) { return a + (b - a) * t; }

function roundedRectContains(x, y, w, h, r) {
    // point-in-rounded-rect (x,y in [0,w]x[0,h])
    const cx = Math.min(Math.max(x, r), w - r);
    const cy = Math.min(Math.max(y, r), h - r);
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= r * r;
}

// Lightning bolt as a closed polygon in a 0..1 unit square, centred.
const BOLT_POLY = [
    [0.560, 0.085],
    [0.270, 0.545],
    [0.455, 0.545],
    [0.395, 0.915],
    [0.760, 0.410],
    [0.545, 0.410],
    [0.660, 0.085]
];

function pointInPoly(px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0], yi = poly[i][1];
        const xj = poly[j][0], yj = poly[j][1];
        const intersect = ((yi > py) !== (yj > py)) &&
            (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

/** Render the icon at `size` px, returning a Buffer of RGBA bytes. */
function render(size) {
    const S = size * SS;
    const acc = new Float64Array(size * size * 4);

    const r = S * 0.225;           // corner radius
    const margin = S * 0.055;      // transparent breathing room
    const inner = S - margin * 2;  // tile extent

    for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
            const lx = sx - margin;
            const ly = sy - margin;
            let rr = 0, gg = 0, bb = 0, aa = 0;
            if (lx >= 0 && ly >= 0 && lx <= inner && ly <= inner &&
                roundedRectContains(lx, ly, inner, inner, r)) {
                const t = ly / inner;
                rr = lerp(TOP[0], BOTTOM[0], t);
                gg = lerp(TOP[1], BOTTOM[1], t);
                bb = lerp(TOP[2], BOTTOM[2], t);
                aa = 255;
                // bolt (unit coords within the tile)
                const ux = lx / inner;
                const uy = ly / inner;
                if (pointInPoly(ux, uy, BOLT_POLY)) {
                    // subtle vertical sheen on the bolt
                    const s = 1 - uy * 0.18;
                    rr = lerp(GLOW[0], BOLT[0], s);
                    gg = lerp(GLOW[1], BOLT[1], s);
                    bb = lerp(GLOW[2], BOLT[2], s);
                }
            }
            // box-downsample accumulate
            const dx = (sx / SS) | 0;
            const dy = (sy / SS) | 0;
            const di = (dy * size + dx) * 4;
            acc[di] += rr; acc[di + 1] += gg; acc[di + 2] += bb; acc[di + 3] += aa;
        }
    }

    const n = SS * SS;
    const out = Buffer.alloc(size * size * 4);
    for (let i = 0; i < size * size * 4; i++) out[i] = Math.round(acc[i] / n);
    return out;
}

// ---------------------------------------------------------------------------
// PNG encoder (RGBA, filter 0) with hand-rolled CRC32 (no zlib.crc32 dep).
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();
function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodePNG(size, rgba) {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;   // bit depth
    ihdr[9] = 6;   // colour type RGBA
    ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    // raw scanlines, filter byte 0 per row
    const stride = size * 4;
    const raw = Buffer.alloc((stride + 1) * size);
    for (let y = 0; y < size; y++) {
        raw[y * (stride + 1)] = 0;
        rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
    }
    const idat = deflateSync(raw, { level: 9 });
    return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------------------
// ICO (PNG-framed) and ICNS (PNG-typed) containers.
// ---------------------------------------------------------------------------
function encodeICO(frames) {
    // frames: [{size, png}]
    const count = frames.length;
    const header = Buffer.alloc(6);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2); // type: icon
    header.writeUInt16LE(count, 4);
    const dir = Buffer.alloc(16 * count);
    let offset = 6 + 16 * count;
    frames.forEach((f, i) => {
        const b = i * 16;
        dir[b] = f.size >= 256 ? 0 : f.size;     // width (0 => 256)
        dir[b + 1] = f.size >= 256 ? 0 : f.size; // height
        dir[b + 2] = 0; // palette
        dir[b + 3] = 0; // reserved
        dir.writeUInt16LE(1, b + 4);   // planes
        dir.writeUInt16LE(32, b + 6);  // bpp
        dir.writeUInt32LE(f.png.length, b + 8);
        dir.writeUInt32LE(offset, b + 12);
        offset += f.png.length;
    });
    return Buffer.concat([header, dir, ...frames.map(f => f.png)]);
}
function encodeICNS(entries) {
    // entries: [{type, png}]
    const bodies = entries.map(e => {
        const h = Buffer.alloc(8);
        h.write(e.type, 0, 'ascii');
        h.writeUInt32BE(e.png.length + 8, 4);
        return Buffer.concat([h, e.png]);
    });
    const body = Buffer.concat(bodies);
    const head = Buffer.alloc(8);
    head.write('icns', 0, 'ascii');
    head.writeUInt32BE(body.length + 8, 4);
    return Buffer.concat([head, body]);
}

// ---------------------------------------------------------------------------
// SVG source (vector, for documentation / lossless re-render).
// ---------------------------------------------------------------------------
function svgSource() {
    const pts = BOLT_POLY.map(([x, y]) => `${(x * 1024).toFixed(1)},${(y * 1024).toFixed(1)}`).join(' ');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#7C5CF6"/>
      <stop offset="1" stop-color="#5B3CC4"/>
    </linearGradient>
  </defs>
  <rect x="56" y="56" width="912" height="912" rx="205" fill="url(#g)"/>
  <polygon points="${pts}" fill="#FFFFFF"/>
</svg>
`;
}

// ---------------------------------------------------------------------------
// Verify mode — sanity-check the emitted binaries have valid magic/headers.
// ---------------------------------------------------------------------------
function verify() {
    const assets = join(ROOT, 'packages/zeuide-branding/assets');
    const checks = [];
    const png = readFileSync(join(assets, 'icon.png'));
    checks.push(['icon.png signature', png.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))]);
    checks.push(['icon.png IHDR width=1024', png.readUInt32BE(16) === 1024]);
    const ico = readFileSync(join(assets, 'icon.ico'));
    checks.push(['icon.ico type=1', ico.readUInt16LE(2) === 1]);
    checks.push(['icon.ico frames>=6', ico.readUInt16LE(4) >= 6]);
    const icns = readFileSync(join(assets, 'icon.icns'));
    checks.push(['icon.icns magic', icns.slice(0, 4).toString('ascii') === 'icns']);
    checks.push(['icon.icns size field matches file', icns.readUInt32BE(4) === icns.length]);
    let ok = true;
    for (const [name, pass] of checks) {
        console.log(`  ${pass ? '✓' : '✗'} ${name}`);
        if (!pass) ok = false;
    }
    console.log(ok ? 'ICONS OK' : 'ICONS FAILED');
    process.exit(ok ? 0 : 1);
}

if (process.argv.includes('--verify')) verify();

// ---------------------------------------------------------------------------
// Emit everything.
// ---------------------------------------------------------------------------
const assetsDir = join(ROOT, 'packages/zeuide-branding/assets');
const resDir = join(ROOT, 'zeuide-app/electron-app/resources');
const resIcons = join(resDir, 'icons');
for (const d of [assetsDir, resDir, resIcons]) mkdirSync(d, { recursive: true });

const PNG_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const pngBySize = {};
console.log('Rendering ZeuIDE icon (supersampled)…');
for (const s of PNG_SIZES) {
    pngBySize[s] = encodePNG(s, render(s));
    // Linux icon set naming expected by electron-builder: <size>x<size>.png
    writeFileSync(join(resIcons, `${s}x${s}.png`), pngBySize[s]);
    process.stdout.write(` ${s}`);
}
console.log('');

// Canonical 1024 master + build resource `icon.png` (electron-builder default).
writeFileSync(join(assetsDir, 'icon.png'), pngBySize[1024]);
writeFileSync(join(resDir, 'icon.png'), pngBySize[1024]);

// ICO (Windows): 16..256 PNG frames.
const ico = encodeICO([16, 32, 48, 64, 128, 256].map(s => ({ size: s, png: pngBySize[s] })));
writeFileSync(join(assetsDir, 'icon.ico'), ico);
writeFileSync(join(resDir, 'icon.ico'), ico);

// ICNS (macOS): PNG-typed entries.
const ICNS_TYPES = [
    ['icp4', 16], ['icp5', 32], ['icp6', 64],
    ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]
];
const icns = encodeICNS(ICNS_TYPES.map(([type, s]) => ({ type, png: pngBySize[s] })));
writeFileSync(join(assetsDir, 'icon.icns'), icns);
writeFileSync(join(resDir, 'icon.icns'), icns);

// SVG vector source.
writeFileSync(join(assetsDir, 'icon.svg'), svgSource());

console.log('Wrote:');
console.log('  packages/zeuide-branding/assets/{icon.png,icon.ico,icon.icns,icon.svg}');
console.log(`  zeuide-app/electron-app/resources/{icon.png,icon.ico,icon.icns,icons/*.png}`);
