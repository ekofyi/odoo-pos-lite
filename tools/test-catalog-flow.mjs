import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=fs.readFileSync('extension/pos-lite.js','utf8');
const snapshot=JSON.parse(fs.readFileSync('artifacts/raw/universal-bootstrap-60.json'));
let now=100000,priceReads=0,productReads=0,barcodeReads=0,scope;
const user={context:{uid:27,lang:'en_US',allowed_company_ids:[1]}};
const snapshots=new Map();
const cache={async get(key){const entry=snapshots.get(key);return entry&&now-entry.time<30000?structuredClone(entry.value):null;},async put(key,value){snapshots.set(key,{time:now,value:structuredClone(value)});},stats:{}};
class PosData{async callRelated(model,method,args){assert.equal(method,'find_product_by_barcode');barcodeReads++;return this.models.loadData({'product.product':[{...snapshot['product.product'].data[0],id:900001,barcode:args[1],write_date:'2026-12-04 00:00:00'}]});}}
let computedRuleIds=[];
class PosStore{
 async processServerData(){}
 async addLineToOrder(vals){return vals;}
 computeProductPricelistCache(){
  const rules=this.models['product.pricelist.item'].getAll();computedRuleIds=rules.map(rule=>rule.id);
  for(const product of this.models['product.product'].getAll()){
   product.cachedPricelistRules??={};const old=product.cachedPricelistRules[1]||[];
   product.cachedPricelistRules[1]=[...rules.filter(rule=>!old.some(prior=>prior.id===rule.id)),...old];
  }
 }
}
class ProductScreen{setup(){} async _getProductByBarcode(code){return this.pos.models['product.product'].getBy('barcode',code.base_code)||(await this.pos.data.callRelated('pos.session','find_product_by_barcode',[1,code.base_code,this.pos.config.id]))['product.product'][0];}}
const mounts=[];
const require=name=>name==='@web/session'?{session:{db:'fixture-db'}}:name==='@web/core/user'?{user}:name==='@web/core/domain'?{Domain:class{contains(){return true;}}}:name==='@odoo/owl'?{useState:x=>x,useEffect(){},onMounted(fn){mounts.push(fn);},onWillUnmount(){}}:{};
const sandbox={location:{pathname:'/pos/ui',search:'?config_id=60'},URLSearchParams,performance,setTimeout,Date:{now:()=>now},odoo:{pos_session_id:1,define(name,deps,factory){return factory(require);}},__POS_LITE_CACHE__:{async create(options){scope=options.scope;return cache;}}};
vm.createContext(sandbox);
for(const file of ['schema.js','pagination.js'])vm.runInContext(fs.readFileSync('extension/'+file,'utf8'),sandbox);
vm.runInContext(source,sandbox);
sandbox.odoo.define('@point_of_sale/app/models/data_service',[],()=>({PosData}));
sandbox.odoo.define('@point_of_sale/app/store/pos_store',[],()=>({PosStore}));
sandbox.odoo.define('@point_of_sale/app/screens/product_screen/product_screen',[],()=>({ProductScreen}));
const data=new PosData();
data.orm={call:async()=>structuredClone(snapshot),silent:{async searchRead(model,domain,fields,options){
 if(model==='res.company')return [{id:1,parent_id:false,currency_id:12}];
 if(model==='product.pricelist.item'){priceReads++;return [];}
 if(model==='product.product'){productReads++;const ids=domain.find(token=>Array.isArray(token)&&token[0]==='id'&&token[1]==='in')?.[2];return ids?.length===0?[]:structuredClone(snapshot[model].data.slice(0,options.limit));}
 const after=domain.find(token=>Array.isArray(token)&&token[0]==='id'&&token[1]==='>')?.[2]||0;const rows=structuredClone(snapshot[model]?.data||[]).filter(row=>row.id>after);return rows.slice(options.offset||0,(options.offset||0)+options.limit);
}}};
// Keep this fixture focused on cache flow, with no persisted order dependencies.
for(const model of ['pos.order','pos.order.line'])snapshot[model].data=[];
snapshot['pos.session'].data[0].id=1;snapshot['pos.session'].data[0]._pos_special_products_ids=[];
snapshot['pos.config'].data[0].tip_product_id=false;
const initial=await data.loadInitialData();assert.ok(scope.includes('"uid":27'));
const models={};
function loadData(records){const result={};for(const[model,rows]of Object.entries(records)){result[model]=rows.map(raw=>{const record={id:raw.id,raw:structuredClone(raw),baseData:models[model].baseData};models[model].map.set(raw.id,record);models[model].baseData[raw.id]=record.raw;return record;});}return result;}
for(const model of Object.keys(initial)){models[model]={map:new Map(),baseData:{},get(id){return this.map.get(id);},getAll(){return [...this.map.values()];},getBy(field,value){return this.getAll().find(record=>record.raw[field]===value);},delete(record){this.map.delete(record.id);}};}
models.loadData=loadData;loadData(Object.fromEntries(Object.entries(initial).map(([m,v])=>[m,v.data])));
data.models=models;
const store=new PosStore();store.models=models;store.data=data;store.config={id:60};store.processProductAttributes=async()=>{};
const product=models['product.product'].getAll()[0];
priceReads=0;
await store._loadMissingPricelistItems([product]);assert.equal(priceReads,0,'bootstrap price result reused');
now+=30001;await store._loadMissingPricelistItems([product]);assert.equal(priceReads,1,'expired prices refresh');
await store._loadMissingPricelistItems([product]);assert.equal(priceReads,1,'repeat price lookup has no RPC');
user.context.lang='id_ID';await store._loadMissingPricelistItems([product]);assert.equal(priceReads,2,'context change bypasses fresh memory');
const params={type:'search_read',model:'product.product',args:[['name','ilike','SUSU']],options:{limit:60},fields:[]};
productReads=0;await data.execute(params);await data.execute(params);assert.equal(productReads,1,'repeat exact search uses snapshot');
await data.execute({...params,options:{limit:60,offset:60}});assert.equal(productReads,2,'different page misses');
now+=30001;await data.execute(params);assert.equal(productReads,3,'expired query uses server');
const barcodeArgs=[1,'CACHE-BARCODE',60];
await data.callRelated('pos.session','find_product_by_barcode',barcodeArgs);
models['product.product'].map.delete(900001);
await data.callRelated('pos.session','find_product_by_barcode',barcodeArgs);assert.equal(barcodeReads,1,'evicted product restored from disk snapshot');
assert.equal(models['product.product'].get(900001).raw.barcode,'CACHE-BARCODE');
const screen=new ProductScreen();screen.pos=store;
await screen._getProductByBarcode({base_code:'CACHE-BARCODE'});assert.equal(barcodeReads,1,'fresh barcode uses local data');
now+=30001;await screen._getProductByBarcode({base_code:'CACHE-BARCODE'});assert.equal(barcodeReads,2,'expired barcode refreshes product');
// A removed price rule is deleted locally when the fresh server set is empty.
models['product.product'].get(product.id).cachedPricelistRules={1:[{id:999}]};
models['product.pricelist.item'].map.set(999,{id:999,raw:{pricelist_id:1,product_id:product.id,product_tmpl_id:false},baseData:models['product.pricelist.item'].baseData});
now+=30001;await store._loadMissingPricelistItems([product]);assert.equal(models['product.pricelist.item'].get(999),undefined);
assert.ok(!models['product.product'].get(product.id).cachedPricelistRules[1].some(rule=>rule.id===999),'deleted rule also leaves native price cache');
console.log('Catalog flow passed: repeated scans/searches/prices skip RPCs, expiry/context misses refresh, disk snapshots hydrate evicted products, removed rules are dropped.');

// Run the actual bootstrap again with a persisted catalog and a virtual clock.
// Even a just-written snapshot must be refreshed on every page opening.
const scheduled=[];let syncs=0;
sandbox.setTimeout=(fn,ms)=>ms>=1000?(scheduled.push({fn,ms}),scheduled.length):setTimeout(fn,ms);
const persisted={generation:'persisted',time:now,counts:{'product.product':60}};
const fullCatalog={ready:()=>true,info:()=>persisted,hasModel:model=>model==='product.product',async reload(){},async scan(model,domain,{limit=60,offset=0}={}){
 const ids=domain.find(token=>Array.isArray(token)&&token[0]==='id'&&token[1]==='in')?.[2];
 return structuredClone(snapshot['product.product'].data.filter(row=>!ids||ids.includes(row.id)).slice(offset,offset+limit));
}};
sandbox.__POS_LITE_CATALOG__={async open(){return fullCatalog;}};
sandbox.__POS_LITE_CATALOG_SYNC__={async refresh({onProgress}){syncs++;persisted.time=now;onProgress({stage:'ready',products:60});}};
sandbox.navigator={locks:{async request(name,callback){assert.equal(name,'odoo-pos-lite-catalog-sync');assert.equal(typeof callback,'function','wait for another tab instead of skipping refresh');await callback();}}};
await data.loadInitialData();await new Promise(resolve=>setImmediate(resolve));
assert.equal(scheduled.length,1);assert.equal(scheduled[0].ms,1000);
await scheduled.shift().fn();assert.equal(syncs,1,'recent disk snapshot still checked on opening');
assert.equal(scheduled.length,0,'no periodic refresh or retry timer');
now+=8*60*60*1000;productReads=0;
await data.execute({...params,args:[['name','ilike','AFTER-HOURS']]});
assert.equal(productReads,0,'catalog reads remain local after hours without reload');
assert.equal(syncs,1);
await data.loadInitialData();await new Promise(resolve=>setImmediate(resolve));
assert.equal(scheduled.length,1,'new bootstrap schedules one new refresh');
await scheduled.shift().fn();assert.equal(syncs,2);assert.equal(scheduled.length,0);
console.log('Startup sync passed: recent snapshots refresh once per bootstrap, no recurring timer, local reads after eight hours, next opening refreshes again.');

// Queries with a custom business context must bypass the complete catalog.
productReads=0;await data.execute({...params,options:{limit:60,context:{warehouse:999}}});
assert.equal(productReads,1,'custom context uses server');
// Real Odoo's compute merges rules. Keep its behavior in the fixture so stale
// rule removal, priority and cache rebuilding are exercised by the adapter.

const rulesModel=models['product.pricelist.item'];rulesModel.map.clear();
for(const row of [
 {id:1001,applied_on:'3_global',min_quantity:0,pricelist_id:1},
 {id:1002,applied_on:'0_product_variant',min_quantity:2,pricelist_id:1},
 {id:1003,applied_on:'0_product_variant',min_quantity:5,pricelist_id:1},
])rulesModel.map.set(row.id,{id:row.id,raw:row,baseData:rulesModel.baseData});
store.computeProductPricelistCache();assert.deepEqual(computedRuleIds,[1003,1002,1001],'priority independent of model insertion order');
rulesModel.map.delete(1003);store.computeProductPricelistCache();
for(const record of models['product.product'].getAll())assert.ok(!record.cachedPricelistRules[1].some(rule=>rule.id===1003),'stale rule absent from every product price cache');
const clicked=models['product.product'].getAll()[0];
const newRaw={...clicked.raw,lst_price:777};
const originalScan=fullCatalog.scan;fullCatalog.scan=async()=>[newRaw];
const added=await store.addLineToOrder({product_id:clicked});
assert.equal(added.product_id.raw.lst_price,777,'click hydrates latest product from local generation');
console.log('Audit regressions passed: custom context server fallback, deleted/reordered native price rules, refreshed local price on click.');

const pane={classList:{add(name){this.name=name;}},append(node){this.child=node;}};
const statusNodes=[];
sandbox.document={querySelector:selector=>selector.includes('rightpane')?pane:null,createElement(){const node={setAttribute(){}};statusNodes.push(node);return node;}};
sandbox.__POS_LITE_PAGINATION__.toolbar=()=>({root:{append(node){this.child=node;}},update(){}});
let statusTick;sandbox.setInterval=fn=>{statusTick=fn;return 1;};
const mountedScreen=new ProductScreen();mountedScreen.pos=store;mountedScreen.setup();mounts.pop()();
const status=statusNodes[0];assert.equal(pane.classList.name,'pos-lite-paged','toolbar mounts in stable pane even without product-list');
assert.equal(status.textContent,'Katalog lokal siap');assert.equal(status.hidden,false);
now+=4999;statusTick();assert.equal(status.hidden,false);
now+=1;statusTick();assert.equal(status.hidden,true,'ready notice hides after five seconds');
sandbox.__POS_LITE__.catalog={stage:'error',error:'storage failed'};statusTick();
assert.equal(status.hidden,false,'errors remain visible');
console.log('Status UI passed: toolbar exists with no products, ready notice hides after five seconds, errors remain visible.');

fullCatalog.scan=originalScan;
let visibleRefreshes=0;mountedScreen.loadProductFromDB=async()=>{visibleRefreshes++;};
await data.loadInitialData();await new Promise(resolve=>setImmediate(resolve));
await scheduled.shift().fn();assert.equal(visibleRefreshes,1,'completed startup sync refreshes visible page and prices');
assert.equal(scheduled.length,0,'visible-page refresh does not schedule another catalog sync');
