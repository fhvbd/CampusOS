import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(), tailwindcss(),
    {
      name: 'campusos-offline-shell',
      apply: 'build',
      writeBundle(options, bundle) {
        const directory = options.dir ?? 'dist/client';
        const files = [
          'index.html', 'offline.html', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png',
          ...Object.keys(bundle).filter(name =>
            name.startsWith('assets/') && /\.(?:js|css|png|webp|avif|jpg|jpeg|gif|svg|woff2?)$/i.test(name)),
        ].sort();
        const template = readFileSync(resolve('src/pwa/serviceWorker.js'), 'utf8');
        const version = createHash('sha256').update(template);
        for (const file of files) version.update(file).update(readFileSync(resolve(directory, file)));
        const worker = template
          .replace('__CAMPUSOS_CACHE_NAME__', 'campusos-shell-' + version.digest('hex').slice(0, 20))
          .replace('__CAMPUSOS_SHELL_ASSETS__', JSON.stringify(files.map(file => '/' + file)));
        writeFileSync(resolve(directory, 'sw.js'), worker);
      },
    },
  ],
  build: { outDir: 'dist/client', sourcemap: false },
  server: {
    host: '127.0.0.1',
    port: 3000,
    allowedHosts: ['localhost', '127.0.0.1'],
    // Playwright 会写入 HTML 轨迹资源，忽略测试产物以避免触发整页刷新。
    watch: { ignored: ['**/test-results/**', '**/playwright-report/**', '**/.npm-cache/**'] },
  }
});
