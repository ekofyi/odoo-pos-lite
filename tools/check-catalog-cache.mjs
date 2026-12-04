// Real IndexedDB checks on a local fixture, in an isolated browser profile.
import {chromium} from '/Users/eko/proxy-research/projects/pateway/account-bot/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const source=fs.readFileSync('extension/cache.js','utf8');
const browser=await chromium.launch({headless:true,executablePath:'/Users/eko/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
try{
 const context=await browser.newContext();await context.route('https://catalog-cache.test/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Cache fixture</title>'}));
 const page=await context.newPage();await page.goto('https://catalog-cache.test/');await page.addScriptTag({content:source});
 const results=await page.evaluate(async()=>{
  let now=100000;Date.now=()=>now;
  const create=__POS_LITE_CACHE__.create;
  let a=await create({scope:'user27/company1/register60',ttl:1000,maxEntries:3});
  await a.put('barcode',{data:{id:1,name:'Product'}});
  await a.put('proxy',new Proxy({id:99},{}));
  const proxy=(await a.get('proxy'))?.id===99;
  const hit=await a.get('barcode');hit.data.name='Mutated';
  const immutable=(await a.get('barcode')).data.name==='Product';
  a.close();a=await create({scope:'user27/company1/register60',ttl:1000,maxEntries:3});
  const persisted=(await a.get('barcode')).data.id===1;
  const b=await create({scope:'user28/company1/register60',ttl:1000,maxEntries:3});
  const isolated=await b.get('barcode')===null;b.close();
  now+=1001;const expired=await a.get('barcode')===null;
  for(let n=0;n<5;n++){now++;await a.put('page'+n,{id:n});}
  a.close();a=await create({scope:'user27/company1/register60',ttl:1000,maxEntries:3});
  const capped=await a.get('page0')===null&&(await a.get('page4')).id===4;
  await a.put('oversized',{value:'x'.repeat(1024*1024)});const oversized=await a.get('oversized')===null;
  a.close();
  const small=await create({scope:'bytes',ttl:1000,maxBytes:200});
  await small.put('one',{value:'x'.repeat(130)});now++;await small.put('two',{value:'x'.repeat(130)});small.close();
  const reopened=await create({scope:'bytes',ttl:1000,maxBytes:200});
  const bytesBounded=await reopened.get('one')===null&&Boolean(await reopened.get('two'));reopened.close();
  return {immutable,persisted,isolated,expired,capped,oversized,bytesBounded,proxy};
 });
 assert.ok(Object.values(results).every(Boolean),JSON.stringify(results));
 await page.reload();await page.evaluate(()=>Object.defineProperty(globalThis,'indexedDB',{get(){throw Error('blocked');}}));await page.addScriptTag({content:source});
 assert.equal(await page.evaluate(async()=>{const c=await __POS_LITE_CACHE__.create({scope:'fallback'});await c.put('one',{id:1});return c.stats.unavailable&&(await c.get('one')).id===1;}),true);
 console.log('Real IndexedDB passed: persistence, scope isolation, expiry, cloning, entry/byte bounds, oversize rejection and blocked-storage fallback.');
}finally{await browser.close();}
