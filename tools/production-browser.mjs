// Interactive production analysis. Authentication stays in a Git-ignored profile.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {fileURLToPath, pathToFileURL} from 'node:url';
const modulePath=process.env.PLAYWRIGHT_MODULE||'/Users/eko/proxy-research/projects/pateway/account-bot/node_modules/playwright-core/index.mjs';
const {chromium}=await import(pathToFileURL(path.resolve(modulePath)).href);
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const origin='https://cermart.run-odoo.com';
const profile=path.join(root,'.auth/cermart-production');
fs.mkdirSync(profile,{recursive:true,mode:0o700});
const extension=path.join(root,'extension');
const context=await chromium.launchPersistentContext(profile,{
 executablePath:process.env.CHROMIUM_EXECUTABLE||'/Users/eko/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
 headless:false,viewport:null,ignoreDefaultArgs:['--disable-extensions'],
 args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`],
});
const errors=[];
function observe(p){p.on('pageerror',error=>{errors.push(String(error).slice(0,2000));if(errors.length>20)errors.shift();});}
context.on('page',observe);context.pages().forEach(observe);
let page=context.pages()[0]||await context.newPage();
try{
 await page.goto(origin+'/odoo/point-of-sale',{waitUntil:'domcontentloaded',timeout:60000});
 console.log(JSON.stringify({ready:true,url:page.url(),profile}));
 const input=readline.createInterface({input:process.stdin,terminal:false});
 for await(const line of input){
  try{
   const command=JSON.parse(line);
   if(command.action==='close')break;
   if(command.action==='tabs')console.log(JSON.stringify(await Promise.all(context.pages().map(async(p,index)=>({index,url:p.url(),title:await p.title()})))));
   else if(command.action==='select'){
    const selected=context.pages()[command.index];if(!selected)throw Error('Tab not found');page=selected;console.log(JSON.stringify({selected:page.url()}));
   }else if(command.action==='goto'){
    const url=new URL(command.path,origin);if(url.origin!==origin)throw Error('Production origin only');
    await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:60000});console.log(JSON.stringify({url:page.url()}));
   }else if(command.action==='reload'){
    await page.reload({waitUntil:'domcontentloaded',timeout:60000});console.log(JSON.stringify({url:page.url()}));
   }else if(command.action==='inspect'){
    console.log(JSON.stringify({url:page.url(),...await page.evaluate(()=>{
     const lite=globalThis.__POS_LITE__;
     return {title:document.title,lite:lite?{version:lite.version,stage:lite.stage,error:lite.error,configId:lite.configId,sessionId:lite.sessionId,loyalty:lite.loyalty,loyaltyProducts:lite.loyaltyProducts,initialProducts:lite.initialProducts,inspect:lite.inspect?.(),requests:lite.requests}:null};
    }),errors}));
   }else throw Error('Unknown action');
  }catch(error){console.log(JSON.stringify({error:String(error)}));}
 }
}finally{await context.close();}
