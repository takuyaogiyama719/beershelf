// CanShelf ビルド：src/ の JS と CSS を 1 枚の index.html にまとめ、dist/ に出す（画像 assets はリポジトリ側にあるものを使う）
import fs from 'fs';
const order = fs.readFileSync('src/js/_order.txt', 'utf8').trim().split('\n');
const js = '\n' + order.map((n) => fs.readFileSync(`src/js/${n}.js`, 'utf8')).join('');
const css = fs.readFileSync('src/styles.css', 'utf8');
const tpl = fs.readFileSync('src/index.template.html', 'utf8');
const out = tpl.replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js);
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/index.html', out);
console.log('dist/index.html', (out.length / 1024).toFixed(1) + ' KB');
