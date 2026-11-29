/**
 * This file can be edited to adjust the ESBuild build process.
 * To reset, delete this file and rerun theia build again.
 */
import { browserOptions, watch } from './gen-esbuild.browser.mjs';
import { nodeOptions } from './gen-esbuild.node.mjs';
import { electronOptions } from './gen-esbuild.electron.mjs';
import esbuild from 'esbuild';

const browserContext = await esbuild.context(browserOptions);
const nodeContext = await esbuild.context({
    ...nodeOptions,
    // node-pty resolves its native library and spawn-helper relative to its own files.
    external: [...nodeOptions.external, 'node-pty'],
    banner: {
        ...nodeOptions.banner,
        js: `${nodeOptions.banner.js}
if (process.type === 'browser' && require('electron').app.isPackaged) {
    const bundledPlugins = require('node:path').join(process.resourcesPath, 'app', 'plugins');
    process.env.THEIA_DEFAULT_PLUGINS = [process.env.THEIA_DEFAULT_PLUGINS, 'local-dir:' + bundledPlugins].filter(Boolean).join(',');
}`,
    },
});
const electronContext = await esbuild.context(electronOptions);

if (watch) {
    await Promise.all([
        browserContext.watch(),
        nodeContext.watch(),
        electronContext.watch(),
    ]);
} else {
    try {
        await browserContext.rebuild();
        await browserContext.dispose();
        await nodeContext.rebuild();
        await nodeContext.dispose();
        await electronContext.rebuild();
        await electronContext.dispose();
    } catch {
        process.exit(1);
    }
}
