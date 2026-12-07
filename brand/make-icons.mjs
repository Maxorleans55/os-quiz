// DCIT Prep's mark and app icons. The mark is drawn once as SVG on the brand mark's 34-unit grid
// (see .brand-mark and the launch screen in styles.css), optimised with SVGO
// (github.com/svg/svgo) and rasterised with resvg-js (github.com/yisibl/resvg-js), so every icon
// size comes from the same vector. The native apps' icons are then cut from native/assets by
// @capacitor/assets (github.com/ionic-team/capacitor-assets) when CI builds them.
//   cd brand && npm install
//   node make-icons.mjs sheet          compare the candidate marks (writes /tmp/marks.png)
//   node make-icons.mjs build ..       write img/icons/* and native/assets/icon-*.png
// The mark: three Gantt rows on navy, each bar starting later and running longer than the one
// below, so the plan climbs up and to the right ("climbTracks").
import { Resvg } from '@resvg/resvg-js';
import { optimize } from 'svgo';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const NAVY = '#141B34';
const BLUE = '#455FFF', GREEN = '#14B487', AMBER = '#C98A0B', AMBER_LIT = '#E7A42A';

// bars: [x0, x1, row] in 34-unit space; rows count from the top
const VARIANTS = {
  shift:       { bars: [[6, 20, 2], [10, 24, 1], [14, 28, 0]], amber: AMBER_LIT },
  shiftTracks: { bars: [[6, 20, 2], [10, 24, 1], [14, 28, 0]], amber: AMBER_LIT, tracks: true },
  climb:       { bars: [[6, 16, 2], [9, 22, 1], [12, 28, 0]], amber: AMBER_LIT },
  climbTracks: { bars: [[6, 16, 2], [9, 22, 1], [12, 28, 0]], amber: AMBER_LIT, tracks: true },
  plan:        { bars: [[6, 17, 0], [12, 23, 1], [17, 28, 2]], amber: AMBER_LIT, tracks: true }
};
const ROW_H = 6.5, ROW_GAP = 2;
const TOP = (34 - (3 * ROW_H + 2 * ROW_GAP)) / 2;           // 5.25: the three rows centred

function bars(v, scale = 1) {
  // scale shrinks the drawing about the centre (for maskable and adaptive icons' safe zones)
  const colours = [BLUE, GREEN, v.amber];
  const s = (n) => 17 + (n - 17) * scale;
  const tracks = !v.tracks ? '' : [0, 1, 2].map((row) => {
    const y = TOP + row * (ROW_H + ROW_GAP);
    return `<rect x="${s(5).toFixed(3)}" y="${s(y).toFixed(3)}" width="${(24 * scale).toFixed(3)}" height="${(ROW_H * scale).toFixed(3)}" rx="${(2 * scale).toFixed(3)}" fill="#FFFFFF" fill-opacity=".08"/>`;
  }).join('');
  return tracks + v.bars.map(([x0, x1, row], i) => {
    const y = TOP + row * (ROW_H + ROW_GAP);
    const s = (n) => 17 + (n - 17) * scale;
    const x = s(x0), w = (x1 - x0) * scale, yy = s(y), h = ROW_H * scale;
    return `<rect x="${x.toFixed(3)}" y="${yy.toFixed(3)}" width="${w.toFixed(3)}" height="${h.toFixed(3)}" rx="${(2 * scale).toFixed(3)}" fill="${colours[i]}"/>`;
  }).join('');
}

// tile: 'round' (rounded square, for browsers), 'full' (full bleed, the OS masks it), 'none' (transparent)
function svg(v, { tile = 'round', scale = 1 } = {}) {
  const bg = tile === 'round' ? `<rect width="34" height="34" rx="10" fill="${NAVY}"/>`
    : tile === 'full' ? `<rect width="34" height="34" fill="${NAVY}"/>` : '';
  return optimize(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 34">${bg}${bars(v, scale)}</svg>`,
    { multipass: true, floatPrecision: 3 }).data;
}

function png(svgText, size) {
  return new Resvg(svgText, { fitTo: { mode: 'width', value: size }, background: 'rgba(0,0,0,0)' }).render().asPng();
}

const mode = process.argv[2];
if (mode === 'sheet') {
  // each candidate at 160 and 48 px, on the app's background, as one sheet
  const names = Object.keys(VARIANTS);
  const cell = 220, W = cell * names.length, H = 260;
  let parts = '';
  names.forEach((n, i) => {
    const big = Buffer.from(png(svg(VARIANTS[n]), 160)).toString('base64');
    const small = Buffer.from(png(svg(VARIANTS[n]), 48)).toString('base64');
    parts += `<image x="${i * cell + 30}" y="20" width="160" height="160" href="data:image/png;base64,${big}"/>` +
      `<image x="${i * cell + 30}" y="196" width="48" height="48" href="data:image/png;base64,${small}"/>` +
      `<text x="${i * cell + 90}" y="226" font-family="sans-serif" font-size="16" fill="#141B34">${n}</text>`;
  });
  const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#E8ECF3"/>${parts}</svg>`;
  writeFileSync('/tmp/marks.png', new Resvg(sheet, { fitTo: { mode: 'original' } }).render().asPng());
  console.log('wrote /tmp/marks.png');
} else if (mode === 'build') {
  const site = process.argv[3];
  const v = VARIANTS[process.argv[4] || 'climbTracks'];
  const icons = join(site, 'img', 'icons');
  mkdirSync(icons, { recursive: true });
  writeFileSync(join(icons, 'mark.svg'), svg(v));
  writeFileSync(join(icons, 'icon-192.png'), png(svg(v), 192));
  writeFileSync(join(icons, 'icon-512.png'), png(svg(v), 512));
  writeFileSync(join(icons, 'maskable-512.png'), png(svg(v, { tile: 'full', scale: 0.8 }), 512));   // inside the safe circle
  writeFileSync(join(icons, 'apple-touch-icon.png'), png(svg(v, { tile: 'full', scale: 0.9 }), 180));  // iOS rounds the corners
  const assets = join(site, 'native', 'assets');
  writeFileSync(join(assets, 'icon-only.png'), png(svg(v, { tile: 'full', scale: 0.9 }), 1024));
  writeFileSync(join(assets, 'icon-foreground.png'), png(svg(v, { tile: 'none', scale: 0.62 }), 1024));   // Android adaptive: 66 % safe zone
  writeFileSync(join(assets, 'icon-background.png'), png(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 34"><rect width="34" height="34" fill="${NAVY}"/></svg>`, 1024));
  // (icon-only, icon-background and apple-touch-icon are then saved without an alpha channel:
  //  python3 -c "from PIL import Image; ..." or any editor; iOS rejects icons with alpha)
  // the favicon, inline in index.html
  console.log('FAVICON ' + 'data:image/svg+xml,' + encodeURIComponent(svg(v)).replace(/%20/g, ' ').replace(/%3D/g, '=').replace(/%3A/g, ':').replace(/%2F/g, '/').replace(/%22/g, "'"));
  console.log('icons written');
} else {
  console.log('usage: node make-icons.mjs sheet | build <site> [variant]');
}
