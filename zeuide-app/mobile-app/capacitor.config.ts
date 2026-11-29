import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
    appId: 'dev.zeuide.mobile',
    appName: 'ZeuIDE',
    webDir: 'www',
    bundledWebRuntime: false,
    server: {
        androidScheme: 'https',
        allowNavigation: ['*']
    },
    ios: {
        contentInset: 'automatic',
        scrollEnabled: false
    }
};

export default config;
