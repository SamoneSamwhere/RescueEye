// Builds the Field Responder app's web part (dist/, vite --mode mobile) and
// publishes it for installed apps to download: public/downloads/app-bundle.zip
// and app-update.json, read by src/lib/appUpdate.ts. Needs no Android tools.
//
//   npm run android:update   web changes only: installed apps update themselves
//   npm run android:apk      also builds a new APK (scripts/build-apk.mjs)
//
// Commit and push public/downloads/ afterwards: Vercel then serves the release.
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { zipSync } from 'fflate'

const { native } = JSON.parse(readFileSync('mobile-version.json', 'utf8'))
const build = Math.floor(Date.now() / 1000)

execSync('npx tsc -b', { stdio: 'inherit' })
execSync('npx vite build --mode mobile', {
  stdio: 'inherit',
  env: { ...process.env, VITE_APP_BUILD: String(build) },
})

const dist = resolve('dist')
const files = {}
for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue
  const path = join(entry.parentPath, entry.name)
  files[relative(dist, path).replaceAll('\\', '/')] = readFileSync(path)
}
if (!files['index.html']) throw new Error('dist/index.html is missing: the web build failed.')

const zip = zipSync(files, { level: 9 })
const out = resolve('public/downloads')
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'app-bundle.zip'), zip)
writeFileSync(
  join(out, 'app-update.json'),
  `${JSON.stringify(
    {
      build,
      native,
      bundle: 'app-bundle.zip',
      sha256: createHash('sha256').update(zip).digest('hex'),
      apk: 'RescueEye-FieldResponder.apk',
    },
    null,
    2,
  )}\n`,
)
console.log(`\nApp update ${build} (${(zip.length / 1e6).toFixed(1)} MB) is in public/downloads/. Commit and push it to release it.`)
