// Use the inspected native Odoo model engine and pricing implementation.
// Requires the same ignored local production asset used for the adapter audit.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const asset=fs.readFileSync('artifacts/raw/production/point_of_sale.assets_prod.min.js','utf8');
const modules={};
const require=name=>modules[name]||{};
const registry={category(){return {add(){}};}};
Object.assign(modules,{
 '@odoo/owl':{reactive:x=>x,toRaw:x=>x},
 '@point_of_sale/utils':{uuidv4:randomUUID},
 '@web/core/registry':{registry},
 '@web/core/l10n/translation':{_t:x=>x},
 '@web/core/utils/numbers':{roundPrecision:(value,precision)=>Math.round(value/precision)*precision},
});
const sandbox={location:{pathname:'/pos/ui',search:''},URLSearchParams,performance,setTimeout,console,odoo:{pos_session_id:1,define(name,deps,factory){modules[name]=factory(require);}}};
vm.createContext(sandbox);
for(const name of ['@point_of_sale/app/models/related_models','@point_of_sale/app/models/product_product']){
 const begin=asset.indexOf("odoo.define('"+name+"'");const end=asset.indexOf('odoo.define(',begin+20);
 vm.runInContext(asset.slice(begin,end),sandbox);
}
const begin=asset.indexOf('computeProductPricelistCache(data){');
const nativeCompute=asset.slice(begin,asset.indexOf('\nasync _loadMissingPricelistItems',begin));
sandbox.DateTime={now:()=>Date.now()};sandbox.deserializeDate=value=>Date.parse(value);
vm.runInContext('globalThis.NativeStore=class {async processServerData(){} async addLineToOrder(vals){return vals;} '+nativeCompute+'}',sandbox);
vm.runInContext(fs.readFileSync('extension/schema.js','utf8'),sandbox);
vm.runInContext(fs.readFileSync('extension/pos-lite.js','utf8'),sandbox);
sandbox.odoo.define('@point_of_sale/app/store/pos_store',[],()=>({PosStore:sandbox.NativeStore}));
const {createRelatedModels}=modules['@point_of_sale/app/models/related_models'];
const {models}=createRelatedModels(Object.fromEntries(Object.entries(sandbox.__POS_LITE_SCHEMA__).map(([m,v])=>[m,v.relations])),{'product.product':modules['@point_of_sale/app/models/product_product'].ProductProduct},{});
const productRow={id:1,product_tmpl_id:1,name:'Fixture',lst_price:100,standard_price:50,categ_id:1,write_date:'v1',attribute_line_ids:[],product_template_variant_value_ids:[],pos_categ_ids:[],taxes_id:[],product_tag_ids:[],all_product_tag_ids:[],combo_ids:[]};
models.loadData({'product.category':[{id:1,parent_id:false}],'product.pricelist':[{id:1,name:'Main'},{id:2,name:'Base'}],'product.product':[productRow]});
let rules=[];
const match=(row,domain)=>{
 let i=0;const one=()=>{const token=domain[i++];if(token==='|'){const a=one(),b=one();return a||b;}if(token==='&'){const a=one(),b=one();return a&&b;}const [key,op,value]=token,actual=row[key]??false;return op==='='?actual===value:op==='in'?value.includes(actual):op==='>'?actual>value:op==='not in'?!value.includes(actual):false;};
 let ok=true;while(i<domain.length){const current=one();ok=ok&&current;}return ok;
};
const store=new sandbox.NativeStore();store.models=models;
store.data={orm:{silent:{async searchRead(model,domain,fields,options){
 const rows=model==='product.pricelist.item'?rules:models[model].getAll().map(row=>row.raw);
 const sorted=rows.filter(row=>match(row,domain)).sort((a,b)=>String(a.applied_on).localeCompare(String(b.applied_on))||(b.min_quantity||0)-(a.min_quantity||0)||b.id-a.id);
 return structuredClone(sorted.slice(options.offset||0,(options.offset||0)+options.limit));
}}}};
const rule=(id,extra={})=>({id,pricelist_id:1,product_id:false,product_tmpl_id:false,categ_id:false,applied_on:'3_global',min_quantity:0,compute_price:'fixed',fixed_price:90,base:'list_price',base_pricelist_id:false,...extra});
const product=models['product.product'].get(1),list=models['product.pricelist'].get(1);
async function refresh(){await store._loadMissingPricelistItems([product]);}
// Virtual time advances ensure each refresh reads the updated server rule set.
let now=Date.now();sandbox.Date={now:()=>now};
async function next(){now+=30001;await refresh();}
rules=[rule(1)];await next();assert.equal(product.get_price(list,1),90,'global rule');
rules=[];await next();assert.equal(product.get_price(list,1),100,'removed rule cannot survive native cache');
rules=[rule(2),rule(3,{product_id:1,applied_on:'0_product_variant',fixed_price:70,min_quantity:5}),rule(4,{product_id:1,applied_on:'0_product_variant',fixed_price:80,min_quantity:1})];
await next();assert.equal(product.get_price(list,1),80);assert.equal(product.get_price(list,5),70,'quantity priority');
// Replace higher priority rule while older lower-priority records remain in RAM.
rules=[rule(2),rule(5,{product_id:1,applied_on:'0_product_variant',fixed_price:65,min_quantity:1})];
await next();assert.equal(product.get_price(list,1),65,'new priority wins insertion history');
rules=[rule(6,{compute_price:'percentage',percent_price:10})];await next();assert.equal(product.get_price(list,1),90,'percentage');
rules=[rule(7,{compute_price:'formula',price_discount:20,price_surcharge:5})];await next();assert.equal(product.get_price(list,1),85,'formula');
rules=[rule(8,{base:'pricelist',base_pricelist_id:2,compute_price:'percentage',percent_price:10}),rule(9,{pricelist_id:2,fixed_price:60})];await next();assert.equal(product.get_price(list,1),54,'base pricelist closure');
rules=[rule(10,{fixed_price:1,date_end:'2000-01-01 00:00:00'}),rule(11,{fixed_price:75})];await next();assert.equal(product.get_price(list,1),75,'expired rule excluded');
console.log('Native Odoo pricing passed: removed rules, quantity precedence, insertion-order changes, percentage/formula/base lists, and expired rules. No order or transaction created.');
