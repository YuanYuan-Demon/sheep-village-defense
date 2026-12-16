import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { verifyArt } from './tools/art-manifest.mjs'
import { createRequire } from 'node:module'

const buildObservation = process.env.CI_BROWSER_BUILD_MAP_DIR
  ? createRequire(import.meta.url)('../.github/scripts/runtime-browser-build-map.cjs')
  : null

export default defineConfig({
  base: './',
  server: { fs: { allow: ['.', '../defense-planner/src'] } },
  worker: { format: 'es', ...(process.env.CI_BROWSER_BUILD_MAP_DIR ? { plugins: () => [buildObservation.browserBuildPlugin('worker')] } : {}) },
  build: { target: 'es2022' },
  plugins: [
    ...(process.env.CI_BROWSER_BUILD_MAP_DIR ? [buildObservation.browserBuildPlugin('main')] : []),
    {
      name: 'require-local-art',
      buildStart() {
        try { verifyArt('public/art') } catch (error) { this.error(String(error)) }
      },
    },
    {
      name: 'offline-baro',
      apply: 'build',
      writeBundle() {
        const files = readdirSync('dist', { recursive: true, withFileTypes: true })
          .filter((f) => f.isFile() && f.name !== 'sw.js')
          .map((f) =>
            resolve(f.parentPath, f.name)
              .slice(resolve('dist').length + 1)
              .replaceAll('\\', '/'),
          )
          .sort()
        const hash = createHash('sha256').update(readFileSync('tools/offline.js'))
        for (const file of files) hash.update(file).update(readFileSync(resolve('dist', file)))
        const cache = 'baro-' + hash.digest('hex').slice(0, 16)
        writeFileSync(
          'dist/sw.js',
          'const prefix = "baro-" + encodeURIComponent(self.registration.scope) + "-", version = prefix + ' +
            JSON.stringify(cache.slice(5)) +
            ', files = ' +
            JSON.stringify(files) +
            ';\n' +
            readFileSync('tools/offline.js', 'utf8'),
        )
      },
    },
  ],
})
