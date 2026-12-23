import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const out = join(root, 'dist')
const lifeRevision = '57bb2fa6e569b20593445691b731fc86dfd924f8'

// Both demos have their own entry page. Keep the portfolio's other URLs intact.
mkdirSync(out, { recursive: true })
for (const name of readdirSync(root)) {
  if (['assets', 'css', 'deck', 'js', 'tars'].includes(name) || /\.(html|pdf)$/i.test(name)) {
    cpSync(join(root, name), join(out, name), {
      recursive: true,
      // Omit retired project folders and standalone sticker images from the public build.
      filter: source => !/^nova-chat(?:\.|$)/i.test(basename(source))
    })
  }
}

function buildLifeScribe() {
  // Build the pinned public web client in isolation. The two server functions
  // continue to run on LifeScribe, with no secrets needed in the portfolio.
  const cwd = mkdtempSync(join(tmpdir(), 'lifescribe-'))
  const run = (bin, args) => execFileSync(bin, args, { cwd, stdio: 'inherit', timeout: 180000 })
  const patch = (name, from, to) => {
    const path = join(cwd, name)
    const source = readFileSync(path, 'utf8')
    if (!source.includes(from)) throw Error('Unexpected LifeScribe layout in ' + name)
    writeFileSync(path, source.replace(from, to))
  }
  try {
    run('curl', ['-fsSL', '--retry', '2', '--max-time', '50', '-o', 'client.tgz',
      'https://codeload.github.com/jdingaiy/lifescribe/tar.gz/' + lifeRevision])
    run('tar', ['-xzf', 'client.tgz', '--strip-components=1'])
    patch('index.html', '<title>-</title>', '<title>LifeScribe · 生活印诗机</title>')
    patch('src/main.jsx', '<BrowserRouter>', '<BrowserRouter basename="/lifescribe">')
    for (const file of ['src/App.jsx', 'src/services/removeBackgroundService.js']) {
      patch(file, "fetch('/api/", "fetch('/lifescribe/api/")
    }
    run('npm', ['ci', '--include=dev', '--ignore-scripts', '--no-fund', '--no-audit'])
    run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--base=/lifescribe/'])
    const entry = readFileSync(join(cwd, 'dist/index.html'), 'utf8')
    if (!entry.includes('src="/lifescribe/assets/')) throw Error('Missing LifeScribe bundle')
    cpSync(join(cwd, 'dist'), join(out, 'lifescribe'), { recursive: true })
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

// Serve the prototype's media locally with byte-range support. If the origin
// is temporarily unavailable, the matching asset rewrites are a fallback.
async function copyTarsAsset(path) {
  const dest = join(out, 'tars', path)
  try {
    const response = await fetch('https://tarsweb.pages.dev/' + path, { signal: AbortSignal.timeout(45000) })
    const type = path.endsWith('.mp4') ? 'video/mp4' : path.endsWith('.svg') ? 'image/svg+xml' : 'text/css'
    if (!response.ok || !response.headers.get('content-type')?.startsWith(type)) throw Error('Unexpected response ' + response.status)
    const bytes = Buffer.from(await response.arrayBuffer())
    if (!bytes.length || bytes.length > 95 * 1024 * 1024) throw Error('Unsupported file size')
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, bytes)
    console.log('TARS', path, bytes.length)
  } catch (err) {
    console.warn('Using media rewrite for', path, err.message)
  }
}

const media = ['assets/index-BhvVfGK8.css', 'asset/tarslogo.svg',
  'asset/超级算法.mp4', 'asset/超级本体.mp4', 'asset/超级应用.mp4']
await Promise.all(media.map(copyTarsAsset))
buildLifeScribe()
