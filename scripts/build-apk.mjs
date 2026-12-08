// Runs the Gradle debug build for the Android app (see README "Android app").
// Called by `npm run android:apk` after the web build and `cap sync`. The full
// path matters: cmd.exe may be set not to run programs from the current folder.
// The APK is then copied into public/downloads/ so the website's landing page
// can offer it to Field Responders (see MobileAppSection.tsx).
import { execSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const androidDir = resolve('android')
const gradlew = resolve(androidDir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew')
// Gradle needs JDK 17; Android Studio brings one, so use it unless told otherwise.
const studioJdk = 'C:/Program Files/Android/Android Studio/jbr'
const sdk = process.env.ANDROID_HOME || resolve(process.env.LOCALAPPDATA ?? '', 'Android/Sdk')
const env = { ...process.env }
if (!env.JAVA_HOME && existsSync(studioJdk)) env.JAVA_HOME = studioJdk
if (!env.ANDROID_HOME && existsSync(sdk)) env.ANDROID_HOME = sdk
execSync(`"${gradlew}" assembleDebug`, { cwd: androidDir, stdio: 'inherit', env })

const apk = resolve(androidDir, 'app/build/outputs/apk/debug/app-debug.apk')
const download = resolve('public/downloads/RescueEye-FieldResponder.apk')
mkdirSync(resolve('public/downloads'), { recursive: true })
copyFileSync(apk, download)
console.log('\nAPK: android/app/build/outputs/apk/debug/app-debug.apk')
console.log('Website download: public/downloads/RescueEye-FieldResponder.apk')
