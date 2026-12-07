/* NOIRWEAR build -> ./dist   (hindi ginagalaw ang source files mo)
     npm install      (isang beses lang)
     npm run build    (bago mag-deploy)

   AUTOMATIC para sa LAHAT ng .html sa root (index, inventory, add-product, edit-product,
   analytics, data-integration, xml-viewer, settings):
     - lahat ng JS ng page (js/*.js AT ang inline <script>...</script>) -> pinagsama sa
       tamang pagkakasunod -> ISANG minified + obfuscated + base64 file:  assets/m-<hash>.js
     - lahat ng CSS ng page (css/*.css AT ang inline <style>...</style>) -> pinagsama sa
       tamang pagkakasunod -> ISANG minified file:  assets/s-<hash>.css
     - ang HTML ay minified, tapos naka-base64; shell lang ang makikita sa View Source
     - ang <title> at favicon ay nasa shell din, kaya tama ang tab kahit bago pa ma-decode
     - favicon.svg / favicon.png sa root ay automatic na nilalagay sa bawat page
     - external scripts/styles (Chart.js CDN, Google Fonts) ay hindi ginagalaw
     - WALANG sourcemaps; hindi na lumalabas ang js/ at css/ sa dist
     - hash = content hash, kaya nagpapalit ng pangalan ang file kapag nagbago ang laman
   Ang iba (data/products.xml, favicon, atbp.) ay kinokopya as is. */
import { transform } from 'esbuild';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { minify } from 'html-minifier-terser';
import JavaScriptObfuscator from 'javascript-obfuscator';

const ROOT = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(ROOT, 'dist');
const SKIP = new Set(['dist', 'node_modules', 'tools', 'build.mjs', 'package.json', 'package-lock.json', 'wrangler.jsonc', 'wrangler.toml', 'README.md', '.git', '.gitignore', '.DS_Store', '.vscode']);
const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 8);
const read = (r) => readFile(path.join(ROOT, r), 'utf8');
const exists = (r) => access(path.join(ROOT, r)).then(() => true, () => false);
const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const JS = { loader: 'js', minify: true, target: 'es2020', legalComments: 'none' };

const obfuscateJs = (code) =>
  JavaScriptObfuscator.obfuscate(code, {
    compact: true,
    controlFlowFlattening: false,
    deadCodeInjection: false,
    renameGlobals: false,
    stringArray: true,
    stringArrayThreshold: 1,
    stringArrayEncoding: ['base64'],
    selfDefending: false
  }).getObfuscatedCode();

/* Dine-decode at nilalagay bilang tunay na <script>, hindi eval: kaya ang top-level
   const/let/function ay global pa rin, gaya ng orihinal (kailangan ng inline onclick="...") */
const encodeJs = (code) => {
  const encoded = Buffer.from(code, 'utf8').toString('base64');
  return `(() => {
    const binary = atob("${encoded}");
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    const s = document.createElement("script");
    s.text = new TextDecoder().decode(bytes);
    document.head.appendChild(s);
    s.remove();
  })();`;
};

async function walk(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    e.isDirectory() ? await walk(p, out) : out.push(path.relative(ROOT, p).split(path.sep).join('/'));
  }
  return out;
}

await rm(OUT, { recursive: true, force: true });
await mkdir(path.join(OUT, 'assets'), { recursive: true });
const put = async (prefix, ext, code) => {
  const name = `assets/${prefix}-${hash(code)}.${ext}`;
  await writeFile(path.join(OUT, name), code);
  return name;
};

/* css: lumilipat ang code papuntang assets/, kaya i-rebase ang relative url(...) */
const rebaseCss = (src, fromRel, toDir = 'assets') =>
  src.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, target) => {
    if (/^(data:|https?:\/\/|\/\/|#|\/)/.test(target)) return m;
    const fromRoot = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), target));
    return `url(${q}${path.posix.relative(toDir, fromRoot)}${q})`;
  });
/* @import (Google Fonts) ay dapat nasa pinakaitaas ng pinagsamang CSS, kung hindi ay hindi gagana */
const hoistImports = (css) => {
  const imports = [];
  const rest = css.replace(/@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*')[^;]*;/g, (m) => (imports.push(m), ''));
  return imports.join('\n') + '\n' + rest;
};
const cssMin = async (src) => (await transform(src, { loader: 'css', minify: true, legalComments: 'none' })).code;

/* favicon (automatic kung nasa root) */
const hasSvg = await exists('favicon.svg'), hasPng = await exists('favicon.png');
const iconTags = [
  hasSvg ? '<link rel="icon" type="image/svg+xml" href="favicon.svg">' : '',
  hasPng ? '<link rel="icon" type="image/png" href="favicon.png"><link rel="apple-touch-icon" href="favicon.png">' : ''
].join('');

const files = await walk(ROOT);
const pages = files.filter((f) => !f.includes('/') && f.endsWith('.html'));
const usedAssets = new Set(), built = [];

for (const page of pages) {
  let html = await read(page);
  const title = (html.match(/<title>([\s\S]*?)<\/title>/i) || [, 'NOIRWEAR'])[1].trim();

  /* CSS: kolektahin sa pagkakasunod-sunod ng dokumento (link + inline <style>), tapos tanggalin sa HTML */
  const cssParts = [];
  const cssJobs = [];
  html = html.replace(/<link\b[^>]*>|<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (m, styleAttrs, styleBody) => {
    if (/^<link/i.test(m)) {
      const href = (m.match(/href="(css\/[^"?]+)"/) || [])[1];
      if (!/rel="stylesheet"/.test(m) || !href) return m;
      usedAssets.add(href);
      cssJobs.push(read(href).then((src) => rebaseCss(src, href)));
      return '';
    }
    if (/\bmedia=/.test(styleAttrs || '')) return m;     /* hindi ginagalaw ang <style media=...> */
    cssJobs.push(Promise.resolve(rebaseCss(styleBody, page)));
    return '';
  });
  cssParts.push(...(await Promise.all(cssJobs)));
  let sName = null;
  if (cssParts.length) sName = await put('s', 'css', await cssMin(hoistImports(cssParts.join('\n'))));

  /* JS: kolektahin sa pagkakasunod-sunod (js/*.js + inline <script>), tanggalin sa HTML */
  const jsJobs = [];
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (m, attrs, body) => {
    const src = (attrs.match(/\bsrc="([^"]+)"/) || [])[1];
    if (src) {
      if (!/^js\/[^"?]+$/.test(src)) return m;           /* external (CDN) -> iwan */
      usedAssets.add(src);
      jsJobs.push(read(src));
      return '';
    }
    const type = (attrs.match(/\btype="([^"]+)"/) || [])[1];
    if (type && !/^(text|application)\/(javascript|ecmascript)$/i.test(type)) return m;  /* json, template, atbp. */
    jsJobs.push(Promise.resolve(body));
    return '';
  });
  const jsParts = await Promise.all(jsJobs);
  let mName = null;
  if (jsParts.length) {
    const min = (await transform(jsParts.join('\n;\n'), JS)).code;
    mName = await put('m', 'js', encodeJs(obfuscateJs(min)));
  }

  /* ilagay ang bundle + favicon */
  const headEnd = html.search(/<\/head>/i);
  if (headEnd < 0) throw new Error(`${page}: walang </head>`);
  const headTags = `${iconTags}${sName ? `<link rel="stylesheet" href="${sName}">` : ''}\n`;
  html = html.slice(0, headEnd) + headTags + html.slice(headEnd);
  if (mName) {
    const bodyEnd = html.toLowerCase().lastIndexOf('</body>');
    if (bodyEnd < 0) throw new Error(`${page}: walang </body>`);
    html = html.slice(0, bodyEnd) + `<script src="${mName}"></script>\n` + html.slice(bodyEnd);
  }
  if (/(?:src|href)="(?:js|css)\//.test(html)) throw new Error(`${page}: may natira pang tag na tumuturo sa js/ o css/.`);

  html = await minify(html, {
    collapseWhitespace: true,
    removeComments: true,
    removeRedundantAttributes: true,
    removeEmptyAttributes: true,
    minifyCSS: true,
    minifyJS: false
  });

  /* html encoding: shell lang ang makikita sa View Source */
  const encoded = Buffer.from(html, 'utf8').toString('base64');
  const packedHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(title)}</title>
${iconTags}
</head>
<body>
<script>
const binary = atob("${encoded}");
const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
document.open();
document.write(new TextDecoder().decode(bytes));
document.close();
</script>
</body>
</html>`;
  await writeFile(path.join(OUT, page), packedHtml);
  built.push(`${page}${mName ? ' (' + mName + ')' : ''}`);
}

/* lahat ng iba: as is (data/, favicon, ...). Hindi kinokopya ang js/ at css/ source at ang mga page */
for (const r of files) {
  if (pages.includes(r) || /^(js|css)\//.test(r)) continue;
  await mkdir(path.dirname(path.join(OUT, r)), { recursive: true });
  await cp(path.join(ROOT, r), path.join(OUT, r));
}

for (const r of files.filter((f) => /^(js|css)\/.+\.(js|css)$/.test(f))) {
  if (!usedAssets.has(r)) console.warn(`note: ${r} ay hindi ginagamit ng kahit anong page, kaya wala ito sa dist.`);
}
console.log(`dist ready: ${pages.length} page(s)\n  ${built.join('\n  ')}\nNo sourcemaps.`);
