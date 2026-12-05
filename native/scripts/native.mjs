// Build Kernel Exam's Android and iOS apps from the website with Capacitor.
//   node scripts/native.mjs android open    copy the site, then open the project in Android Studio
//   node scripts/native.mjs android apk     build an installable debug APK: dist/kernel-exam.apk
//   node scripts/native.mjs ios open        copy the site, then open the project in Xcode (macOS)
//   node scripts/native.mjs ios build       build for the iOS Simulator without signing (checks it compiles)
// The android/ and ios/ projects are generated the first time and can then be opened and changed.
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyWeb } from './copy-web.mjs';
import { plainAndroidLaunch } from './android-launch.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const [platform, action = 'open'] = process.argv.slice(2);
if (!['android', 'ios'].includes(platform)) {
  console.error('Usage: node scripts/native.mjs <android|ios> <open|apk|build>');
  process.exit(1);
}

const run = (cmd, cwd) => {
  console.log('\n> ' + cmd);
  execSync(cmd, { stdio: 'inherit', cwd: cwd || root });
};

copyWeb();
if (!existsSync(platform)) {
  run(platform === 'ios' ? 'npx cap add ios --packagemanager SPM' : 'npx cap add android');
}
// app icons from assets/ (Kernel Exam's three bars). The splash images are plain, in the launch
// screen's colour (light in dark mode too, like the app): opening the app goes straight into the
// animated launch screen (launch.js) rather than showing a still logo first.
run(`npx capacitor-assets generate --${platform} --iconBackgroundColor "#141B34" --iconBackgroundColorDark "#141B34" --splashBackgroundColor "#E8ECF3" --splashBackgroundColorDark "#E8ECF3"`);
// Android 12+ draws the app icon on its own startup screen unless told otherwise
if (platform === 'android') plainAndroidLaunch(join(root, 'android'));
run(`npx cap sync ${platform}`);

if (action === 'open') {
  run(`npx cap open ${platform}`);
} else if (platform === 'android' && action === 'apk') {
  const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  run(`${gradlew} assembleDebug`, join(root, 'android'));
  mkdirSync('dist', { recursive: true });
  copyFileSync(join('android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'), join('dist', 'kernel-exam.apk'));
  console.log('\nBuilt native/dist/kernel-exam.apk');
} else if (platform === 'ios' && action === 'build') {
  const project = existsSync(join('ios', 'App', 'App.xcworkspace')) ? '-workspace ios/App/App.xcworkspace' : '-project ios/App/App.xcodeproj';
  run(`xcodebuild ${project} -scheme App -configuration Debug -sdk iphonesimulator -destination "generic/platform=iOS Simulator" CODE_SIGNING_ALLOWED=NO build`);
  console.log('\nThe iOS app builds.');
} else {
  console.error(`Unknown action "${action}" for ${platform}`);
  process.exit(1);
}
