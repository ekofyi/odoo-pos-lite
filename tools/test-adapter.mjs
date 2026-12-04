import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=fs.readFileSync('extension/pos-lite.js','utf8');
const schema=fs.readFileSync('extension/schema.js','utf8');
const metadata={};vm.runInNewContext(schema,metadata);
const snapshot=JSON.parse(fs.readFileSync('artifacts/raw/universal-bootstrap-60.json'));
const bootstrapModels=JSON.parse(source.match(/const bootstrapModels = (\[[^;]+\]);/)[1].replaceAll("'",'"'));
async function run(change=()=>{}){
 const records=structuredClone(snapshot);
 const config=records['pos.config'].data[0],session=records['pos.session'].data[0];
 config.id=999;session.config_id=999;session.id=888;
 change(records);
 class PosData{}
 const sandbox={location:{pathname:'/pos/ui',search:'?config_id=999'},URLSearchParams,performance,setTimeout,odoo:{pos_session_id:888,define(name,deps,factory){factory(()=>({}));}}};
 vm.createContext(sandbox);vm.runInContext(schema,sandbox);vm.runInContext(source,sandbox);
 sandbox.odoo.define('@point_of_sale/app/models/data_service',[],()=>({PosData}));
 const match=(row,domain)=>{
  let i=0;
  const one=()=>{const token=domain[i++];if(token==='|'){const a=one(),b=one();return a||b;}if(token==='&'){const a=one(),b=one();return a&&b;}if(token==='!')return !one();const[k,op,v]=token,a=row[k]??false;
   if(op==='=')return a===v;if(op==='>')return a>v;if(op==='in')return Array.isArray(a)?a.some(x=>v.includes(x)):v.includes(a);throw new Error('Unsupported fixture operator '+op);};
  let ok=true;while(i<domain.length){const current=one();ok=ok&&current;}return ok;
 };
 const service=new PosData();service.orm={call:async(model,method,args)=>{
  assert.equal(model,'pos.session');assert.equal(method,'load_data');assert.equal(args[0],888);
  const models=JSON.parse(JSON.stringify(args[1]));
  assert.deepEqual(models,models.includes('loyalty.program')?[...bootstrapModels,'loyalty.program','loyalty.rule','loyalty.reward']:bootstrapModels);
  assert.ok(!models.includes('loyalty.card'),'never bulk-load customer cards');
  return Object.fromEntries(models.map(m=>[m,structuredClone(records[m])]));
 },silent:{searchRead:async(model,domain,fields,options)=>{
  assert.ok(options.limit<=100);
  const rows=model==='res.company'?[{id:config.company_id,parent_id:false,currency_id:config.currency_id}]:records[model]?.data||[];
  return structuredClone(rows.filter(r=>match(r,domain)).sort((a,b)=>a.id-b.id).slice(options.offset||0,(options.offset||0)+options.limit));
 }}};
 return service.loadInitialData();
}
const noPrice=await run(r=>{const c=r['pos.config'].data[0];c.use_pricelist=false;c.pricelist_id=false;c.available_pricelist_ids=[];c.module_pos_hr=false;r['hr.employee'].data=[];});
assert.equal(noPrice['product.pricelist'].data.length,0);assert.equal(noPrice['product.pricelist.item'].data.length,0);assert.equal(noPrice['hr.employee'].data.length,0);
const dependent=await run(r=>{
 const c=r['pos.config'].data[0];c.limit_categories=true;c.iface_available_categ_ids=[700];
 r['pos.category'].data=[{id:700,parent_id:false},{id:701,parent_id:700}];
 const p=r['product.product'].data[0];p.pos_categ_ids=[701];p.company_id=false;p.sale_ok=true;
 r['product.product'].data=[p,{...p,id:900001,active:false,pos_categ_ids:[]}];
 r['pos.order.line'].data=[{id:800001,product_id:900001}];c.iface_tipproduct=true;c.tip_product_id=900001;
 r['product.pricelist.item'].data=[{id:900002,pricelist_id:1,product_id:false,product_tmpl_id:false,base:'pricelist',base_pricelist_id:900003},{id:900004,pricelist_id:900003,product_id:p.id,product_tmpl_id:false,base:'list_price',base_pricelist_id:false}];
 r['product.pricelist'].data.push({id:900003,name:'Base fixture'});
});
assert.equal(dependent['product.product'].data.length,2);assert.ok(dependent['product.pricelist'].data.some(p=>p.id===900003));assert.ok(dependent['product.pricelist.item'].data.some(r=>r.id===900004));
await assert.rejects(run(r=>{r['pos.session'].data[0].config_id=123;}),/mismatch/);
await assert.rejects(run(r=>{r['account.tax'].data[0].amount_type='formula';}),/Formula taxes/);
await assert.rejects(run(r=>{r['account.tax'].fields.push('unknown');}),/contract changed/);
await assert.rejects(run(r=>{const p=r['product.product'].data[0];p.attribute_line_ids=[123];p.sale_ok=true;p.company_id=false;}),/variants/);
const withLoyalty=r=>{
 for(const[m,meta]of Object.entries(metadata.__POS_LITE_LOYALTY_SCHEMA__))r[m]={...structuredClone(meta),data:r[m]?.data||[]};
 const p=r['product.product'].data[0];p.sale_ok=true;p.company_id=false;
 r['product.product'].data=[p,{...p,id:900010,active:false}];
 r['loyalty.program'].data=[{id:900011,pricelist_ids:[],trigger_product_ids:[],rule_ids:[900012],reward_ids:[900013]}];
 r['loyalty.rule'].data=[{id:900012,program_id:900011,valid_product_ids:[99999999]}];
 r['loyalty.reward'].data=[{id:900013,program_id:900011,discount_line_product_id:900010,reward_product_ids:[]}];
 r['loyalty.card'].data=[{id:900014,program_id:900011,partner_id:false},{id:900015,program_id:900011,partner_id:false}];
 r['pos.order.line'].data=[{id:900016,product_id:p.id,reward_id:900013,coupon_id:900014}];
};
const loyalty=await run(withLoyalty);
assert.equal(loyalty['loyalty.program'].data.length,1);
assert.ok(loyalty['product.product'].data.some(p=>p.id===900010),'reward product outside catalog is loaded');
assert.ok(!loyalty['product.product'].data.some(p=>p.id===99999999),'rule membership does not expand catalog');
assert.deepEqual(Array.from(loyalty['loyalty.card'].data,c=>c.id),[900014],'only the active order coupon is read');
await assert.rejects(run(r=>{withLoyalty(r);r['loyalty.reward'].fields.push('unknown');}),/contract changed/);
console.log('Adapter checks passed: dynamic IDs, no pricelist/HR, category descendants, archived order/tip product, base pricelist closure, mismatch/schema/formula/variant guards. Simulated branches are not live register tests.');
