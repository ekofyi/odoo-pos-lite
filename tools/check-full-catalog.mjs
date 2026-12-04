// Real IndexedDB + incremental sync; every server response in this test is local.
import {chromium} from '/Users/eko/proxy-research/projects/pateway/account-bot/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,executablePath:'/Users/eko/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
try{
 const context=await browser.newContext();await context.route('https://full-catalog.test/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Full catalog fixture</title>'}));
 const page=await context.newPage();await page.goto('https://full-catalog.test/');
 for(const name of ['catalog','catalog-sync'])await page.addScriptTag({content:fs.readFileSync('extension/'+name+'.js','utf8')});
 const result=await page.evaluate(async()=>{
  const check=(value,label)=>{if(!value)throw Error(label);};
  const match=(row,domain)=>domain.every(([key,op,value])=>op==='='?row[key]===value:op==='>'?row[key]>value:op==='in'?value.includes(row[key]):op==='ilike'?String(row[key]).toLowerCase().includes(value.toLowerCase()):false);
  const open=scope=>__POS_LITE_CATALOG__.open({scope,match});
  let catalog=await open('catalog-user1');
  let products=Array.from({length:1001},(_,n)=>({id:n+1,product_tmpl_id:n+1,write_date:'v1',name:'Product '+(n+1),barcode:'B'+(n+1),sale_ok:true,lst_price:100}));
  let templates=products.map(p=>({id:p.id,write_date:'t1'}));
  let rules=[{id:1,pricelist_id:10,base:'pricelist',base_pricelist_id:11,fixed_price:90},{id:2,pricelist_id:11,base:'list_price',fixed_price:80}];
  let downloads=0,calls=0;const events=[];
  const orm={silent:{async call(){return products.length;},async searchRead(model,domain,fields,options){
   calls++;check(options.limit===200,'bounded batch');
   const records=model==='product.product'?products:model==='product.template'?templates:model==='product.pricelist'?[{id:10},{id:11}]:model==='product.pricelist.item'?rules:model==='product.packaging'?[{id:1,barcode:'PACK',product_id:1001,qty:6}]:[];
   const filtered=records.filter(row=>match(row,domain.filter(token=>!token[0].includes('.')))).slice(0,options.limit);
   if(model==='product.product'&&fields.includes('name'))downloads+=filtered.length;
   return filtered.map(row=>Object.fromEntries([...new Set(['id',...fields])].filter(key=>key in row).map(key=>[key,row[key]])));
  }}};
  const fields=model=>model==='product.product'?['id','product_tmpl_id','write_date','name','barcode','lst_price']:model==='product.pricelist.item'?['id','pricelist_id','base','base_pricelist_id','fixed_price']:model==='product.packaging'?['id','barcode','product_id','qty']:['id'];
  const refresh=()=>__POS_LITE_CATALOG_SYNC__.refresh({catalog,orm,domain:[['sale_ok','=',true]],fields,initial:{},pricelistIds:[10],normalize(){},onProgress:value=>events.push(value.stage)});
  await refresh();check(downloads===1001,'initial download');check(catalog.ready(),'published');
  check((await catalog.scan('product.product',[],{offset:600,limit:60}))[0].id===601,'far page');
  check((await catalog.scan('product.product',[],{limit:60,order:'id desc'}))[0].id===1001,'descending page');
  check((await catalog.scan('product.product',[['id','>',900]],{count:true}))===101,'count');
  check((await catalog.scan('product.product',[['name','ilike','Product 1001']]))[0].id===1001,'search');
  check((await catalog.barcode('B1001'))['product.product'][0].id===1001,'barcode beyond first page');
  check((await catalog.barcode('PACK'))['product.packaging'][0].qty===6,'packaging');
  const original=catalog.info().generation;
  await catalog.begin();await catalog.put('product.product',[{id:1,name:'partial'}]);
  check((await catalog.readIds('product.product',[1]))[0].name==='Product 1','partial generation hidden');
  await catalog.abort();check(catalog.info().generation===original,'abort retains generation');
  downloads=0;await refresh();check(downloads===0,'unchanged skipped');
  products[0].write_date='v2';products[0].lst_price=200;
  templates[1].write_date='t2';products[1].lst_price=300;
  products=products.filter(p=>p.id!==3);rules=rules.filter(rule=>rule.id!==2);
  downloads=0;await refresh();check(downloads===2,'product and template changes detected');
  check((await catalog.readIds('product.product',[1]))[0].lst_price===200,'new price');
  check((await catalog.readIds('product.product',[2]))[0].lst_price===300,'template price');
  check((await catalog.readIds('product.product',[3])).length===0,'deleted product gone');
  check((await catalog.readIds('product.pricelist.item',[2])).length===0,'deleted rule gone');
  catalog.close();catalog=await open('catalog-user1');check(catalog.ready(),'persistent manifest');
  check((await catalog.barcode('B1001'))['product.product'][0].id===1001,'persistent barcode');
  const other=await open('catalog-user2');check(!other.ready(),'identity isolation');other.close();
  // Oversize generation cannot replace a known complete snapshot.
  const small=await __POS_LITE_CATALOG__.open({scope:'catalog-user1',match,maxBytes:10});await small.begin();
  let rejected=false;try{await small.put('product.product',[{id:1,name:'over budget'}]);}catch{rejected=true;}
  await small.abort();check(rejected&&small.ready(),'quota abort retains previous');small.close();
  const guard={value:'different configuration'};
  let stopped=false;try{await __POS_LITE_CATALOG_SYNC__.refresh({catalog,orm,domain:[],fields,initial:{},guard,pricelistIds:[],normalize(){},onProgress(value){if(value.stage==='reload')stopped=true;}});}catch{}
  check(stopped,'configuration changes require reload');
  const originalNow=Date.now;Date.now=()=>originalNow()+8*60*60*1000;
  check(catalog.ready(),'catalog stays usable after eight hours without reload');Date.now=originalNow;
  const beforeAbort=catalog.info().generation;
  let cancelled=false;
  try{await __POS_LITE_CATALOG_SYNC__.refresh({catalog,orm,domain:[],fields,initial:{},pricelistIds:[],normalize(){},active:()=>false,onProgress(){}});}catch{cancelled=true;}
  check(cancelled&&catalog.info().generation===beforeAbort,'context cancellation preserves snapshot');
  // A second page publishes an update while the first keeps its own snapshot.
  const otherTab=await open('catalog-user1');
  const oldPrice=(await catalog.readIds('product.product',[1]))[0].lst_price;
  await otherTab.begin();await otherTab.put('product.product',[{id:1,barcode:'B1',lst_price:999,sale_ok:true}]);await otherTab.commit();
  check((await catalog.scan('product.product',[['id','=',1]]))[0].lst_price===oldPrice,'other tab cannot replace page snapshot');
  check((await catalog.barcode('B1'))['product.product'][0].lst_price===oldPrice,'barcode uses the same pinned snapshot');
  await catalog.reload();
  check((await catalog.scan('product.product',[['id','=',1]]))[0].lst_price===999,'explicit reload adopts next generation');
  otherTab.close();
  catalog.close();return {products:products.length,calls,downloadedOnChange:downloads,checks:'paging, barcode, packaging, persistence, identity, atomic publication, incremental changes/deletions, quota, configuration invalidation'};
 });
 assert.equal(result.products,1000);console.log(JSON.stringify(result));
}finally{await browser.close();}
