#!/usr/bin/env node
/**
 * Generate ZeuIDE icons from the supplied ZEUS stag emblem.
 *
 * Frame the circular artwork on a transparent square and generate the assets
 * used by the workbench and desktop packaging:
 *
 *   - PNG set (16..1024)            -> Linux `icon` set + build resource
 *   - icon.ico (PNG-framed, 16..256)-> Windows (NSIS / portable)
 *   - icon.icns (PNG-typed entries) -> macOS (dmg / zip)
 *
 * Output goes to:
 *   packages/zeuide-branding/assets/     (canonical, committed source)
 *   zeuide-app/electron-app/resources/   (electron-builder buildResources)
 *
 * Verify with:  node scripts/gen-icons.mjs --verify
 */
import { PNG } from 'pngjs';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// Framing coordinates of the medallion in zeus-emblem.png, in source pixels.
const EMBLEM = { centerX: 623, centerY: 611, radiusX: 614, radiusY: 603 };
const ICON_RADIUS = 0.46;
const SAMPLES_PER_EDGE = 4;

function render(source, size) {
    const pixels = Buffer.alloc(size * size * 4);
    const samplesPerPixel = SAMPLES_PER_EDGE ** 2;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            let red = 0;
            let green = 0;
            let blue = 0;
            let coverage = 0;
            for (let sy = 0; sy < SAMPLES_PER_EDGE; sy++) {
                for (let sx = 0; sx < SAMPLES_PER_EDGE; sx++) {
                    const sampleX = ((x + (sx + 0.5) / SAMPLES_PER_EDGE) / size - 0.5) / ICON_RADIUS;
                    const sampleY = ((y + (sy + 0.5) / SAMPLES_PER_EDGE) / size - 0.5) / ICON_RADIUS;
                    if (sampleX ** 2 + sampleY ** 2 > 1) {
                        continue;
                    }
                    const sourceX = Math.floor(EMBLEM.centerX + sampleX * EMBLEM.radiusX);
                    const sourceY = Math.floor(EMBLEM.centerY + sampleY * EMBLEM.radiusY);
                    const sourceOffset = (sourceY * source.width + sourceX) * 4;
                    red += source.data[sourceOffset];
                    green += source.data[sourceOffset + 1];
                    blue += source.data[sourceOffset + 2];
                    coverage++;
                }
            }
            if (coverage) {
                const offset = (y * size + x) * 4;
                pixels[offset] = Math.round(red / coverage);
                pixels[offset + 1] = Math.round(green / coverage);
                pixels[offset + 2] = Math.round(blue / coverage);
                pixels[offset + 3] = Math.round(255 * coverage / samplesPerPixel);
            }
        }
    }
    return pixels;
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
const emblem = PNG.sync.read(readFileSync(join(assetsDir, 'zeus-emblem.png')));
console.log('Rendering ZEUS stag icons…');
for (const s of PNG_SIZES) {
    pngBySize[s] = PNG.sync.write({ width: s, height: s, data: render(emblem, s) });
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

console.log('Wrote:');
console.log('  packages/zeuide-branding/assets/{icon.png,icon.ico,icon.icns}');
console.log(`  zeuide-app/electron-app/resources/{icon.png,icon.ico,icon.icns,icons/*.png}`);
