import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'

export default defineConfig({
  base: './',
  server: { fs: { allow: ['.', '../defense-planner/src'] } },
  worker: { format: 'es' },
  build: { target: 'es2022' },
  plugins: [
    {
      name: 'require-local-art',
      buildStart() {
        if (!existsSync('public/art/icon-192.png'))
          this.error('请先设置 FFDEC_JAR 并运行 npm run assets')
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
          'const version = ' +
            JSON.stringify(cache) +
            ', files = ' +
            JSON.stringify(files) +
            ';\n' +
            readFileSync('tools/offline.js', 'utf8'),
        )
      },
    },
  ],
})
