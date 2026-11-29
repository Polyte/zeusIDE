import { cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { PNG } from 'pngjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'www');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(resolve(root, 'src'), out, { recursive: true });
await cp(resolve(root, '../../packages/zeuide-branding/assets/icon.png'), resolve(out, 'zeuide-icon.png'));
const master = PNG.sync.read(await readFile(resolve(root, '../../packages/zeuide-branding/assets/icon.png')));
const resize = size => {
    const data = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const src = (Math.floor(y * master.height / size) * master.width + Math.floor(x * master.width / size)) * 4;
            const dest = (y * size + x) * 4;
            master.data.copy(data, dest, src, src + 4);
        }
    }
    return PNG.sync.write({ width: size, height: size, data });
};
await writeFile(resolve(out, 'zeuide-icon-512.png'), resize(512));
await writeFile(resolve(out, 'zeuide-icon-192.png'), resize(192));
const android = resolve(root, 'android/app/src/main/res');
for (const [density, size] of [['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]]) {
    const bytes = resize(size);
    for (const name of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
        await writeFile(resolve(android, `mipmap-${density}/${name}`), bytes);
    }
}
await writeFile(resolve(root, 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'), resize(1024));
console.log(`Mobile client ready in ${out}`);
