import {build as viteBuild} from 'vite';
import {build} from 'esbuild';
import {mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';

const pages = process.argv.includes('--pages');
const client = pages ? 'dist/cloudflare-pages' : 'dist/client';
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
await rm(client,{recursive:true,force:true});
await viteBuild({build:{outDir:client,emptyOutDir:true,sourcemap:false}});
const assets = {};
async function collect(dir) {
  for (const entry of await readdir(dir,{withFileTypes:true})) {
    const file = path.join(dir,entry.name);
    if (entry.isDirectory()) await collect(file);
    else assets['/'+path.relative(client,file).split(path.sep).join('/')] = {
      type: types[path.extname(file)] || 'application/octet-stream',
      body: (await readFile(file)).toString('base64')
    };
  }
}
if (!pages) await collect(client);
await build({
  entryPoints:['cloud/worker.mjs'],bundle:true,format:'esm',platform:'browser',target:'es2022',
  outfile: pages ? `${client}/_worker.js` : 'dist/server/index.js',minify:true,
  define:{__FRAME_PAGES__: JSON.stringify(pages)},
  plugins:[{name:'static-assets',setup(builder){
    builder.onResolve({filter:/assets\.generated\.mjs$/}, () => ({path:'assets',namespace:'virtual'}));
    builder.onLoad({filter:/.*/,namespace:'virtual'}, () => ({contents:`export const assets=${JSON.stringify(assets)}`,loader:'js'}));
  }}]
});
if (pages) {
  await writeFile(`${client}/_routes.json`, JSON.stringify({version:1,include:['/api/*'],exclude:[]})+'\n');
  await writeFile(`${client}/_headers`, `/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  X-Frame-Options: DENY\n  Content-Security-Policy: default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'\n`);
} else {
  try {
    const manifest = await readFile('.openai/hosting.json');
    await mkdir('dist/.openai',{recursive:true});
    await writeFile('dist/.openai/hosting.json',manifest);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
console.log(`Built ${pages ? 'Cloudflare Pages upload files' : 'Sites Worker'}.`);
