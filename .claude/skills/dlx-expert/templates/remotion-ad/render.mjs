// node render.mjs <out.mp4> [compositionId]        full render + <out>.layout.json (layout sidecar for qa_video.sh)
// node render.mjs <out.mp4> [compositionId] --layout-only   only measure the layout (no video; fast iteration)
// env: PROPS='{"key":1}' input props, REMOTION_BROWSER=<chrome path>
import {bundle} from '@remotion/bundler';
import {renderFrames, renderMedia, selectComposition} from '@remotion/renderer';
import path from 'node:path';
import fs from 'node:fs';
const args=process.argv.slice(2).filter((a)=>!a.startsWith('--'));
const layoutOnly=process.argv.includes('--layout-only');
const out=args[0]; if(!out){console.error('usage: node render.mjs <out.mp4> [compositionId] [--layout-only]');process.exit(2);}
const id=args[1]||'AladinAd';
const inputProps=process.env.PROPS?JSON.parse(process.env.PROPS):{};
// Use a local headless Chrome when present (cloud sandboxes), otherwise let Remotion download its own.
const candidates=[process.env.REMOTION_BROWSER,'/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell'].filter(Boolean);
const browserExecutable=candidates.find((p)=>fs.existsSync(p))||null;
const serveUrl=await bundle({entryPoint:path.resolve('src/index.tsx')});
const composition=await selectComposition({serveUrl,id,inputProps,browserExecutable});

// layout sidecar: <QaProbe/> (src/qa.tsx) logs the boxes of every frame while it renders
const PREFIX='__DLX_QA__';
const frames=new Map(); const errors=[];
const onBrowserLog=(log)=>{
  if(!log.text.startsWith(PREFIX)) return;
  try{const d=JSON.parse(log.text.slice(PREFIX.length)); if(d.err) errors.push(`frame ${d.f}: ${d.err}`); else frames.set(d.f,d.els);}
  catch(e){errors.push('bad probe line: '+String(e));}
};
const t0=Date.now(); let last=0;
const onProgress=({progress})=>{if(progress-last>0.2){last=progress;console.log('progress',Math.round(progress*100)+'%');}};
if(layoutOnly){
  await renderFrames({serveUrl,composition,inputProps,imageFormat:'none',outputDir:null,browserExecutable,concurrency:4,onBrowserLog,
    onStart:()=>{},onFrameUpdate:()=>{}});
}else{
  fs.mkdirSync(path.dirname(path.resolve(out)),{recursive:true});
  await renderMedia({serveUrl,composition,inputProps,codec:'h264',crf:16,outputLocation:out,browserExecutable,concurrency:4,onBrowserLog,onProgress});
  console.log('rendered',out);
}
const layoutPath=out.replace(/\.[^./]+$/,'')+'.layout.json';
const {width,height,fps,durationInFrames}=composition;
const sorted=[...frames.keys()].sort((a,b)=>a-b);
fs.writeFileSync(layoutPath,JSON.stringify({
  version:1,generator:'dlx remotion-ad render.mjs',composition:id,width,height,fps,durationInFrames,
  measuredFrames:sorted.length,errors,
  frames:sorted.map((f)=>({f,t:+(f/fps).toFixed(3),els:frames.get(f)})),
}));
console.log(`layout: ${layoutPath} (${sorted.length}/${durationInFrames} frames measured${errors.length?`, ${errors.length} probe errors`:''})`);
if(sorted.length<durationInFrames) console.log('WARNING: some frames were not measured - is <QaProbe /> the last child of the composition root?');
console.log(`time: ${((Date.now()-t0)/1000).toFixed(1)}s`);
