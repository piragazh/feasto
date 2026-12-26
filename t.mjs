import {readFileSync} from 'fs';
const src=readFileSync(process.argv[2]+'/src/lib/iconGlyph.js','utf8');
const m=await import('data:text/javascript,'+encodeURIComponent(src));
for(const f of process.argv.slice(3)){const b=new Uint8ClampedArray(readFileSync(f));const r=m.maskFromPixels(b,160);console.log(f,r?'glyph ok':'NOT glyph');}
