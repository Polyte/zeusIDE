// Ambient declaration so TypeScript accepts CSS side-effect imports; esbuild
// handles the actual bundling via its `.css` loader.
declare module '*.css';
