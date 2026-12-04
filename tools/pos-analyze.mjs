import { chromium } from '/Users/eko/proxy-research/projects/pateway/account-bot/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

if (!process.env.ODOO_ORIGIN) throw new Error('Set ODOO_ORIGIN to the Odoo installation URL.');
const origin = new URL(process.env.ODOO_ORIGIN).origin;
const endpoint = '/web/dataset/call_kw/pos.session/load_data';
const rawDir = path.resolve('artifacts/raw');
fs.mkdirSync(rawDir, { recursive: true, mode: 0o700 });
const logFile = path.resolve('artifacts/pos-network.jsonl');
function write(kind, data) {
  const row = { ts: new Date().toISOString(), kind, ...data };
  fs.appendFileSync(logFile, JSON.stringify(row) + '\n', {mode:0o600});
  console.log(JSON.stringify(row));
}
const context = await chromium.launchPersistentContext(path.resolve('.browser-profile'), {
  headless: false,
  executablePath: '/Users/eko/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  viewport: null,
});
const requests = new WeakMap();
context.on('request', req => {
  if (!req.url().startsWith(origin + endpoint)) return;
  requests.set(req, Date.now());
  write('request', { url: req.url(), method: req.method(), params: req.postDataJSON()?.params });
});
context.on('response', res => {
  if (!res.url().startsWith(origin + endpoint)) return;
  write('response', { status: res.status(), headersAfterMs: Date.now()-requests.get(res.request()), contentEncoding: res.headers()['content-encoding'], contentLength: res.headers()['content-length'] || null });
});
context.on('requestfinished', async req => {
  if (!req.url().startsWith(origin + endpoint)) return;
  try {
    write('finished', { elapsedMs: Date.now()-requests.get(req), sizes: await req.sizes(), timing: req.timing() });
    const res = await req.response();
    const body = await res.body();
    const rawFile = path.join(rawDir, 'load-data-'+Date.now()+'.json');
    fs.writeFileSync(rawFile, body, {mode:0o600});
    write('body-saved', { decodedBytes: body.length, file: rawFile });
  } catch (err) { write('capture-error', { message: String(err) }); }
});
context.on('requestfailed', req => {
  if (req.url().startsWith(origin+endpoint)) write('requestfailed', { error: req.failure() });
});
const observed = new WeakSet();
function observe(page) {
  if(observed.has(page)) return;
  observed.add(page);
  page.on('crash', () => write('page-crash', { url: page.url() }));
  page.on('pageerror', err => write('pageerror', {message:String(err).slice(0,3000)}));
}
context.on('page', observe);
for (const p of context.pages()) observe(p);
let page = context.pages()[0] || await context.newPage();
let cdp = await context.newCDPSession(page);
await cdp.send('Performance.enable');
await cdp.send('Network.enable', {maxTotalBufferSize:100000000,maxResourceBufferSize:50000000});
const sample = setInterval(async () => {
  try {
    const {metrics} = await cdp.send('Performance.getMetrics');
    const wanted = new Set(['JSHeapUsedSize','JSHeapTotalSize','TaskDuration','ScriptDuration','LayoutDuration','Documents','Nodes']);
    fs.appendFileSync(path.join(rawDir,'metrics.jsonl'),JSON.stringify({ts:Date.now(),...Object.fromEntries(metrics.filter(m=>wanted.has(m.name)).map(m=>[m.name,m.value]))})+'\n');
  } catch {}
}, 1000);
await page.goto(origin+'/odoo/point-of-sale', { waitUntil:'domcontentloaded',timeout:60000 }).catch(err=>write('navigation-error',{message:String(err)}));
write('ready',{url:page.url()});
const rl = readline.createInterface({input:process.stdin,output:process.stdout,terminal:false});
for await (const line of rl) {
  try {
    const cmd = JSON.parse(line);
    if(cmd.action==='probe') {
      const probe=await import('./probe.mjs?t='+Date.now()); await probe.run({context,page,write,rawDir,origin});
    } else if(cmd.action==='test-models') {
      for (const models of [['pos.session','pos.config','res.company','res.users','pos.payment.method','product.product'],['pos.session','pos.config']]) {
        const payload={id:0,jsonrpc:'2.0',method:'call',params:{model:'pos.session',method:'load_data',args:[6998,models],kwargs:{context:{lang:'en_US',tz:'Asia/Jakarta',uid:27,allowed_company_ids:[1]}}}}; const st=Date.now(); const res=await context.request.post(origin+endpoint,{data:payload,timeout:180000}); const body=await res.body(); write('model-test',{models,status:res.status(),bytes:body.length,elapsedMs:Date.now()-st,preview:body.slice(0,200).toString()});
      }
    } else if(cmd.action==='capture') {
      const payload={id:0,jsonrpc:'2.0',method:'call',params:{model:'pos.session',method:'load_data',args:[6998,[]],kwargs:{context:{lang:'en_US',tz:'Asia/Jakarta',uid:27,allowed_company_ids:[1]}}}};
      const started=Date.now(); const res=await context.request.post(origin+endpoint,{data:payload,timeout:180000}); const body=await res.body(); fs.writeFileSync(path.join(rawDir,'load-data.json'),body,{mode:0o600});write('api-capture',{status:res.status(),bytes:body.length,elapsedMs:Date.now()-started});
    } else if(cmd.action==='inspect') {
      write('inspection', await page.evaluate(() => ({url:location.href,title:document.title, scripts:[...document.scripts].map(s=>s.src).filter(Boolean), resources:performance.getEntriesByType('resource').filter(r=>r.name.includes('/pos.session/')||r.name.includes('assets')).map(r=>({name:r.name,duration:r.duration,transferSize:r.transferSize,encodedBodySize:r.encodedBodySize,decodedBodySize:r.decodedBodySize,responseStart:r.responseStart,startTime:r.startTime})), memory:performance.memory?{used:performance.memory.usedJSHeapSize,total:performance.memory.totalJSHeapSize,limit:performance.memory.jsHeapSizeLimit}:null, text:document.body.innerText.slice(0,1500)})));
    } else if(cmd.action==='assets') {
      const urls = await page.evaluate(()=>[...document.scripts].map(s=>s.src).filter(u=>u.includes('/web/assets/')));
      for(const url of urls){
        const response = await context.request.get(url);
        const data = await response.body();
        const file = path.join(rawDir, path.basename(new URL(url).pathname));
        fs.writeFileSync(file,data,{mode:0o600});
        write('asset-saved',{url,status:response.status(),bytes:data.length,file});
      }
    } else if(cmd.action==='screenshot') {
      await page.screenshot({path:path.join(rawDir,'pos.png')}); write('screenshot',{file:path.join(rawDir,'pos.png')});
    } else if(cmd.action==='close') { break; }
    else throw new Error('Unknown action');
  } catch(err) { write('command-error',{message:String(err)}); }
}
clearInterval(sample);
await context.close();
