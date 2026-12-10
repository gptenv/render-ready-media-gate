import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
const analysis=await readFile('src/analysis.mjs','utf8');
const client=await readFile('src/client.mjs','utf8');
await writeFile('src/generated-assets.mjs',`export const ANALYSIS_JS=${JSON.stringify(analysis)};\nexport const STUDIO_JS=${JSON.stringify(client)};\n`);
await mkdir('dist',{recursive:true});
await build({entryPoints:['src/worker.mjs'],bundle:true,format:'esm',platform:'browser',target:'es2022',external:['url'],outfile:'dist/index.mjs'});
console.log('Built dist/index.mjs');
