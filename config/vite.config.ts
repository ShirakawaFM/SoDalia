import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { traditionalLocalePlugin } from './folia/dev/i18n/traditionalLocalePlugin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FOLIA = path.resolve(__dirname, './folia');

// Folia's command palette (pulled in by the settings pages) imports a generated pinyin dictionary.
// The generator is part of Folia's own build; the dictionary is only used to match Chinese search
// terms, so an empty table is a correct stub here.
const commandPinyinPlugin = {
    name: 'soda-folia-command-pinyin',
    resolveId(id: string) {
        if (id === 'virtual:folia-command-pinyin') return '\0virtual:folia-command-pinyin';
        return null;
    },
    load(id: string) {
        if (id === '\0virtual:folia-command-pinyin') {
            return 'export const PINYIN_BY_PHRASE = {};';
        }
        return null;
    },
};

// The standalone visualizer host for the Soda Music integration.
//
// It mounts Folia's own <VisualizerRenderer> with all 24 lyric-animation modes, the shared
// background layer and every mode's tuning panel, but drives them from Soda's playback state
// instead of Folia's own stores. The build therefore has to include:
//   - every mode's entry.tsx (import.meta.glob eager discovery)
//   - the i18n bundle (react-i18next) with the zh-TW virtual module
//   - the icu-folia dictionary plugin (word segmentation) and the nebbia stroke plugin
// The web-source plugin is NOT loaded: this host has no online music providers.
export default defineConfig({
    base: './',
    root: __dirname,
    worker: {
        format: 'es',
    },
    define: {
        __COMMIT_HASH__: JSON.stringify('soda-folia'),
        __GIT_BRANCH__: JSON.stringify('main'),
        __BUILD_REPO__: JSON.stringify('local'),
        __BUILD_COMMIT__: JSON.stringify('soda-folia'),
        __BUILD_KIND__: JSON.stringify('standalone'),
        __BUILD_HOST__: JSON.stringify(''),
        __APP_VERSION__: JSON.stringify('0.1.0'),
        __APP_VERSION_LABEL__: JSON.stringify('Standalone'),
        __APP_RELEASE_CHANNEL__: JSON.stringify('local'),
        __DOCKER_STACK_VERSION__: JSON.stringify(''),
    },
    resolve: {
        alias: {
            '@': path.resolve(FOLIA, 'src'),
            '@folia/folium-source-kit': path.resolve(FOLIA, 'packages/folium-source-kit/src/index.ts'),
        },
    },
    plugins: [
        traditionalLocalePlugin(),
        commandPinyinPlugin,
        react(),
    ],
    build: {
        target: 'chrome120',
        outDir: 'dist',
        emptyOutDir: true,
        chunkSizeWarningLimit: 4096,
        rollupOptions: {
            input: {
                viz: path.resolve(__dirname, 'host/index.html'),
            },
            output: {
                manualChunks(id) {
                    if (id.includes('node_modules/three/')) return 'three';
                    if (id.includes('node_modules/pixi.js/')) return 'pixi';
                    if (id.includes('node_modules/react-three/')) return 'r3f';
                    if (id.includes('node_modules/framer-motion/')) return 'framer';
                    if (id.includes('node_modules/lucide-react/')) return 'lucide';
                    return undefined;
                },
            },
        },
    },
});
