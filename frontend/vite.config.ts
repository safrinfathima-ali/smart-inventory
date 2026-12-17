import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

// Where your FastAPI backend runs while developing.
const BACKEND = 'http://127.0.0.1:8000'

// The browser only talks to the Vite server. Vite forwards every /api request
// to the backend, so there are no CORS problems and a phone works too.
const apiProxy = {
  '/api': { target: BACKEND, changeOrigin: true },
}

// Builds /sw.js for production: takes pwa/sw.template.js and fills in the list of
// app files to save plus a version that changes whenever any of them changes.
// (Only runs for `npm run build`; the dev server never uses a service worker.)
function smartInventoryPwa(): Plugin {
  let base = '/'
  let publicDir = ''

  return {
    name: 'smart-inventory-pwa',
    apply: 'build',
    enforce: 'post', // run after Vite has added index.html to the build
    configResolved(config) {
      base = config.base
      publicDir = config.publicDir
    },
    generateBundle(_options, bundle) {
      const hash = createHash('sha256')
      const urls = new Set<string>()
      const add = (fileName: string) => urls.add(base + fileName)

      for (const [fileName, item] of Object.entries(bundle)) {
        if (fileName.endsWith('.map')) continue
        // The PDF reader is large and only needed when scanning a PDF invoice,
        // so it is saved the first time it is used instead of at install time.
        if (/pdf\.worker/i.test(fileName)) continue
        add(fileName)
        hash.update(fileName)
        if (item.type === 'asset' && fileName === 'index.html') hash.update(String(item.source))
      }

      // Plain files from /public (manifest, icons, favicon). Sub-folders and
      // hosting files are left out on purpose.
      const skip = new Set(['sw.js', '_redirects', '_headers', 'icons.svg'])
      for (const name of readdirSync(publicDir).sort()) {
        const full = join(publicDir, name)
        if (skip.has(name) || !statSync(full).isFile()) continue
        add(name)
        hash.update(name)
        hash.update(readFileSync(full))
      }

      // Template placeholders are tied to this exact list, so hash the template too.
      const template = readFileSync(join(import.meta.dirname, 'pwa', 'sw.template.js'), 'utf-8')
      hash.update(template)

      const precache = [...urls].sort()
      const source = template
        .replace('__VERSION__', hash.digest('hex').slice(0, 12))
        .replace('__PRECACHE__', JSON.stringify(precache, null, 2))

      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

export default defineConfig(({ command, isPreview, mode }) => {
  // `npm run build:deploy` builds the version you upload to the internet. It must know
  // the address of your live backend (VITE_API_URL in frontend/.env.deploy).
  if (command === 'build' && mode === 'deploy') {
    const apiUrl = loadEnv(mode, process.cwd(), 'VITE_').VITE_API_URL ?? ''
    if (!/^https:\/\/[^/\s]+/.test(apiUrl)) {
      throw new Error(
        'VITE_API_URL is missing or not an https:// address. ' +
          'Create frontend/.env.deploy containing:  VITE_API_URL=https://YOUR-BACKEND-ADDRESS/api'
      )
    }
  }

  return {
    plugins: [
      react(),
      tailwindcss(),
      smartInventoryPwa(),
      // Temporary HTTPS certificate for `npm run dev` only (the phone camera needs
      // HTTPS). Not used by the production build or by `npm run preview`.
      ...(command === 'serve' && !isPreview ? [basicSsl()] : []),
    ],
    server: {
      host: true, // listen on your network so a phone can open the app
      proxy: apiProxy,
    },
    preview: {
      host: true,
      // Lets you open the preview through a temporary https tunnel link when
      // testing "Install app" on a phone (see the Stage 4 instructions).
      allowedHosts: true,
      proxy: apiProxy,
    },
  }
})
