'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const files = [
  'index.html', 'style.css', 'app.js', 'sound.js', 'offline.js',
  'manifest.webmanifest', 'icon.png', 'icon-192.png', 'touch.png', 'ambient-seamless.wav'
];
for (const phase of ['inhale', 'exhale']) {
  for (let seconds = 2; seconds <= 6; seconds++) {
    files.push('breath-natural/' + phase + '-' + seconds + '.wav');
  }
}
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const read = name => fs.readFileSync(path.join(__dirname, 'src', name));
const assets = files.map(name => {
  const bytes = read(name);
  if (!bytes.length) throw Error('Empty file ' + name);
  return {name, size: bytes.length, hash: hash(bytes)};
});
const worker = read('sw.js').toString('utf8');
const revision = hash(JSON.stringify(assets) + worker).slice(0, 16);
const output = path.join(__dirname, 'build', revision);
fs.mkdirSync(path.dirname(output), {recursive: true});
fs.mkdirSync(output);
fs.mkdirSync(path.join(output, 'breath-natural'));
for (const name of files) {
  fs.copyFileSync(path.join(__dirname, 'src', name), path.join(output, name), fs.constants.COPYFILE_EXCL);
}
const header = 'const REVISION = ' + JSON.stringify(revision) + ';\n' +
  'const FILES = ' + JSON.stringify(assets, null, 2) + ';\n';
fs.writeFileSync(path.join(output, 'sw.js'), header + worker, {flag: 'wx'});
console.log(JSON.stringify({revision, count: files.length, bytes: assets.reduce((n, file) => n + file.size, 0),
  worker: Buffer.byteLength(header + worker)}));
