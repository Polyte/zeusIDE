/**
 * Node ESM resolve hook: append '.js' to extensionless relative imports so the
 * Theia-extension packages (authored for a bundler with `moduleResolution:
 * bundler`, hence extensionless) can be loaded directly by Node for the proof
 * script. Only rewrites './'+'../' specifiers with no file extension.
 */
export async function resolve(specifier, context, next) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z0-9]+$/i.test(specifier)) {
        try {
            return await next(specifier + '.js', context);
        } catch {
            /* fall through to default */
        }
    }
    return next(specifier, context);
}
