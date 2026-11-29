#!/usr/bin/env node
/**
 * Phase 10 packaging preflight — validates the cross-OS packaging setup is
 * internally consistent WITHOUT running a multi-hundred-MB electron-builder
 * build. Checks the electron-builder config, the app entry point, every icon
 * binary, the mac entitlements, and the files the config references.
 *
 * Exit 0 => ready to hand to `electron-builder` (locally for Linux, in the CI
 * matrix for Windows/macOS). Exit 1 => a referenced file is missing or a
 * declared target is wrong.
 */
import { createRequire } from 'node:module';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'zeuide-app/electron-app');

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  ✓ ${name}`); }
    else { fail++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
};

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

console.log('== ZeuIDE Phase 10 packaging preflight ==\n');

// ---- 1. app entry + metadata ----------------------------------------------
console.log('App entry & metadata:');
const appPkg = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8'));
check('package.json "main" set', !!appPkg.main, 'missing main');
check('main entry exists on disk',
    appPkg.main && existsSync(join(APP, appPkg.main)), appPkg.main);
check('license + author present', !!appPkg.license && !!appPkg.author);
check('electron-builder in devDependencies',
    !!(appPkg.devDependencies && appPkg.devDependencies['electron-builder']));
for (const s of ['package:pre', 'dist:linux', 'dist:win', 'dist:mac', 'dist:mac:installer', 'package:dir']) {
    check(`script "${s}"`, !!(appPkg.scripts && appPkg.scripts[s]));
}
check('root LICENSE exists (NSIS references it)', existsSync(join(ROOT, 'LICENSE')));

// ---- 2. electron-builder config -------------------------------------------
console.log('\nelectron-builder.yml:');
const ymlPath = join(APP, 'electron-builder.yml');
check('config file exists', existsSync(ymlPath));
let cfg = null;
try {
    const yaml = require('js-yaml'); // present once electron-builder is installed
    cfg = yaml.load(readFileSync(ymlPath, 'utf8'));
    check('config parses as YAML', !!cfg);
} catch (e) {
    // Fallback: substring presence checks so preflight still runs pre-install.
    const raw = existsSync(ymlPath) ? readFileSync(ymlPath, 'utf8') : '';
    check('config parses as YAML', false, 'js-yaml not installed yet — using text checks');
    cfg = { _raw: raw };
}

check('product.json is included at the root of the packaged app for Extension Authoring',
    existsSync(join(APP, 'product.json')) && cfg?.files?.includes('product.json'));
const splashPage = appPkg.theia?.frontend?.config?.electron?.splashScreenOptions?.content;
check('Electron splash page and emblem are included in the packaged app',
    splashPage && [splashPage, 'resources/icon.png'].every(file => existsSync(join(APP, file)) && cfg?.files?.includes(file)));
check('macOS installer targets /Applications and includes the introduction and summary pages',
    cfg?.pkg?.installLocation === '/Applications' && [cfg.pkg.welcome, cfg.pkg.conclusion].every(file => file && existsSync(join(APP, 'resources', file))));

const targetDeclared = (os, t) => {
    if (cfg && cfg[os] && Array.isArray(cfg[os].target)) {
        return cfg[os].target.some(x => (typeof x === 'string' ? x : x.target) === t);
    }
    return cfg && cfg._raw ? cfg._raw.includes(`target: ${t}`) : false;
};
check('appId set', cfg && (cfg.appId || (cfg._raw && cfg._raw.includes('appId:'))));
check('productName = ZeuIDE',
    cfg && (cfg.productName === 'ZeuIDE' || (cfg._raw && cfg._raw.includes('productName: ZeuIDE'))));
check('Linux target: AppImage', targetDeclared('linux', 'AppImage'));
check('Linux target: deb', targetDeclared('linux', 'deb'));
check('Windows target: nsis', targetDeclared('win', 'nsis'));
check('Windows target: portable', targetDeclared('win', 'portable'));
check('macOS target: dmg', targetDeclared('mac', 'dmg'));
check('macOS target: zip', targetDeclared('mac', 'zip'));
check('npmRebuild disabled (native rebuilt by package:pre)',
    cfg && (cfg.npmRebuild === false || (cfg._raw && cfg._raw.includes('npmRebuild: false'))));

// ---- 3. icons --------------------------------------------------------------
console.log('\nIcons (resources/):');
const res = join(APP, 'resources');
const ico = join(res, 'icon.ico');
const icns = join(res, 'icon.icns');
const iconsDir = join(res, 'icons');
check('resources/icon.ico exists', existsSync(ico));
if (existsSync(ico)) {
    const b = readFileSync(ico);
    check('icon.ico is a valid ICO (type=1)', b.readUInt16LE(2) === 1);
    check('icon.ico has >= 6 frames', b.readUInt16LE(4) >= 6);
}
check('resources/icon.icns exists', existsSync(icns));
if (existsSync(icns)) {
    const b = readFileSync(icns);
    check('icon.icns magic = "icns"', b.slice(0, 4).toString('ascii') === 'icns');
    check('icon.icns length field matches file', b.readUInt32BE(4) === b.length);
}
check('resources/icons/ PNG set exists', existsSync(iconsDir));
if (existsSync(iconsDir)) {
    const pngs = readdirSync(iconsDir).filter(f => f.endsWith('.png'));
    check('Linux PNG set has >= 7 sizes', pngs.length >= 7, `${pngs.length} found`);
    let allValid = true, has512 = false;
    for (const f of pngs) {
        const b = readFileSync(join(iconsDir, f));
        if (!b.slice(0, 8).equals(PNG_SIG)) allValid = false;
        if (f === '512x512.png') has512 = true;
    }
    check('all Linux PNGs have valid signature', allValid);
    check('includes 512x512.png (AppImage/deb needs >=256)', has512);
}

// ---- 4. mac entitlements ---------------------------------------------------
console.log('\nmacOS entitlements:');
const ent = join(res, 'entitlements.mac.plist');
check('entitlements.mac.plist exists', existsSync(ent));
if (existsSync(ent)) {
    const t = readFileSync(ent, 'utf8');
    check('declares allow-jit', t.includes('com.apple.security.cs.allow-jit'));
    check('is a <plist> document', t.includes('<plist') && t.includes('</plist>'));
}

// ---- summary ---------------------------------------------------------------
console.log(`\n${fail === 0 ? 'PACKAGING PREFLIGHT PASSED' : 'PACKAGING PREFLIGHT FAILED'} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
