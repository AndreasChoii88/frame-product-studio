import {build as viteBuild} from 'vite';
import {build} from 'esbuild';
import {readFile,writeFile,readdir,mkdir} from 'node:fs/promises';
import path from 'node:path';
await viteBuild({build:{outDir:'dist/client',emptyOutDir:true,sourcemap:false}});
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg'};
const assets={};
async function walk(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())await walk(file);else assets['/'+path.relative('dist/client',file).split(path.sep).join('/')]={type:types[path.extname(file)]||'application/octet-stream',body:(await readFile(file)).toString('base64')};}}
await walk('dist/client');
await build({entryPoints:['cloud/worker.mjs'],bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:'dist/server/index.js',minify:true,plugins:[{name:'static-assets',setup(b){b.onResolve({filter:/assets\.generated\.mjs$/},()=>({path:'assets',namespace:'virtual'}));b.onLoad({filter:/.*/,namespace:'virtual'},()=>({contents:`export const assets=${JSON.stringify(assets)}`,loader:'js'}));}}]});
try{const manifest=await readFile('.openai/hosting.json');await mkdir('dist/.openai',{recursive:true});await writeFile('dist/.openai/hosting.json',manifest);}catch{}
console.log('Cloud Worker and browser assets built.');
