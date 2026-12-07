// Copy the DCIT Prep website (the repository root) into native/www, which Capacitor bundles into the app.
// The service worker is left out: inside the app every file is already on the phone.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, '..', '..');
const www = join(here, '..', 'www');
const FILES = ['index.html', 'launch.js', 'styles.css', 'app.js', 'data.js', 'data-dcit323.js', 'courses.js', 'generator.js', 'guide.js', 'guide-stage.js', 'install.js', 'manifest.webmanifest'];
const FOLDERS = ['img', 'vendor'];

export function copyWeb() {
  rmSync(www, { recursive: true, force: true });
  mkdirSync(www, { recursive: true });
  for (const f of FILES) cpSync(join(site, f), join(www, f));
  for (const d of FOLDERS) cpSync(join(site, d), join(www, d), { recursive: true });
  console.log('Copied the website into native/www');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) copyWeb();
