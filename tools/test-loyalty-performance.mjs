import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const sandbox={location:{pathname:'/pos/ui'},URLSearchParams,performance,setTimeout,odoo:{pos_session_id:1,define(name,deps,factory){return factory(require);}}};
class PosStore{}
let serializeCalls=0,nativeCalls=0;
class Domain{constructor(expression){if(!Array.isArray(expression))throw Error('Invalid');this.expression=expression;}contains(data){return this.expression.every(([key,op,value])=>op==='='&&data[key]===value);}}
const require=name=>name==='@point_of_sale/app/store/pos_store'?{PosStore}:name==='@web/core/domain'?{Domain}:{};
vm.runInNewContext(fs.readFileSync('extension/pos-lite.js','utf8'),sandbox);
sandbox.odoo.define('@pos_loyalty/overrides/models/pos_store',[],()=>{
 PosStore.prototype.computeDiscountProductIdsForAllRewards=function(data){const products=this.models[data.model].readMany(data.ids);for(const reward of this.models['loyalty.reward'].getAll())this.compute_discount_product_ids(reward,products);};
 PosStore.prototype.compute_discount_product_ids=function(){nativeCalls++;};
 return {};
});
const products=[1,2,3].map(id=>({id,serialize(){serializeCalls++;return {id,category:id%2};}}));
const rewards=['[]','[["category","=",1]]','[["id","=",2]]'].map(reward_product_domain=>({reward_product_domain,update(data){this.linked=data.all_discount_product_ids[0].slice(1).map(p=>p.id);}}));
const store=new PosStore();store.models={'product.product':{readMany:()=>products},'loyalty.reward':{getAll:()=>rewards}};
store.computeDiscountProductIdsForAllRewards({model:'product.product',ids:[1,2,3]});
assert.equal(serializeCalls,3,'serialize each product once per reward batch');
assert.deepEqual(Array.from(rewards[0].linked),[1,2,3]);assert.deepEqual(Array.from(rewards[1].linked),[1,3]);assert.deepEqual(Array.from(rewards[2].linked),[2]);
store.compute_discount_product_ids({reward_product_domain:'null'},products);assert.equal(nativeCalls,0);
store.compute_discount_product_ids({reward_product_domain:'invalid'},products);assert.equal(nativeCalls,1,'native invalid-domain handling remains');
console.log('Loyalty checks passed: equivalent reward membership, one serialization per product/batch, native invalid-domain fallback.');
const source=fs.readFileSync('extension/pos-lite.js','utf8');
const helper=source.slice(source.indexOf('  function detachRewardProducts('),source.indexOf('  function prune()'));
const detach=new Function(helper+';return detachRewardProducts;')();
const inverse='<-loyalty.reward.all_discount_product_ids';
const members=[1,2,3].map(id=>({id,[inverse]:[{}],cache:new Map([[1,{}]]),getCacheMap(){return this.cache;}}));
const reward={all_discount_product_ids:[...members],cache:new Map(members.map(p=>[p.id,p])),getCacheMap(){return this.cache;}};
detach([members[0],members[2]],[reward],{[inverse]:{dummy:true,type:'many2many',inverse_name:'all_discount_product_ids'}});
assert.deepEqual(reward.all_discount_product_ids.map(p=>p.id),[2]);assert.deepEqual([...reward.cache.keys()],[2]);
assert.equal(members[0][inverse].length,0);assert.equal(members[2].cache.size,0);assert.equal(members[1][inverse].length,1);
const untouched=[...reward.all_discount_product_ids];detach([members[1]],[reward],{});assert.deepEqual(reward.all_discount_product_ids,untouched);
console.log('Batch eviction checks passed: reward membership and reverse cache remain consistent; unknown contract uses native deletion.');
