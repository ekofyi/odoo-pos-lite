/* Odoo 18 adapter preview. RPCs use the current user's normal Odoo permissions. */
(() => {
  'use strict';
  // The POS endpoint may be mounted below a reverse-proxy/database prefix.
  // Detect the endpoint path itself; do not couple activation to a hostname
  // or to the path being rooted at '/'.
  if (!/(?:^|\/)pos\/(?:ui|web)\/?$/.test(location.pathname) || globalThis.__POS_LITE__) return;
  let schema = globalThis.__POS_LITE_SCHEMA__;
  const loyaltySchema = globalThis.__POS_LITE_LOYALTY_SCHEMA__;
  const state = globalThis.__POS_LITE__ = {version:'0.3.3',stage:'installing',requests:[],productLimit:200,pageSize:60};
  const bootstrapModels = ['pos.session','pos.config','pos.order','pos.order.line','pos.pack.operation.lot','pos.payment','pos.payment.method','pos.printer','pos.bill','res.company','account.tax','account.tax.group','res.users','hr.employee','decimal.precision','uom.uom','uom.category','res.country','res.country.state','res.lang','stock.picking.type','res.currency','pos.note','ir.ui.view','ir.module.module','account.cash.rounding','account.fiscal.position','account.fiscal.position.tax'];
  const referenceModels = ['pos.category','product.category'];
  const MAX_REFS = 5000, MAX_OPERATION_RECORDS = 1500;
  const patched = new Set();
  let service, store, rpcContext={}, catalogCategoryIds;
  let work=Promise.resolve();
  const serial=fn=>{const result=work.then(fn);work=result.catch(()=>{});return result;};
  const visibleIds=new Set();
  const recentBarcodeIds=new Set();
  const loyaltyProductIds=new Set();
  const tick = () => new Promise(resolve => setTimeout(resolve,0));
  const fail = message => {state.stage='error';state.error=message;throw new Error('POS Lite: '+message);};
  function fields(model) {
    const omit={ 'product.pricelist':['item_ids'], 'product.attribute':['template_value_ids','attribute_line_ids'], 'product.product':['optional_product_ids'], 'pos.category':['child_ids'], 'uom.category':['uom_ids'] };
    return (schema[model]?.fields || ['id']).filter(f=>!(omit[model]||[]).includes(f));
  }
  async function readPage(orm,model,domain,limit=state.pageSize,offset=0,order='id asc') {
    const started=performance.now();
    const result=await orm.silent.searchRead(model,domain,fields(model),{limit,offset,order,load:false,context:{...rpcContext,bin_size:true,display_default_code:false,active_test:model==='product.product'?false:true}});
    if(result.length>limit) fail('Server returned an unbounded page for '+model);
    if(model==='product.product')normalizeProducts(result);
    state.requests.push({model,rows:result.length,ms:Math.round(performance.now()-started)});
    if(state.requests.length>100)state.requests.shift();
    return result;
  }
  async function readAllSmall(orm,model,domain) {
    let after=0;const rows=[];
    while(true){
      const priced=model==='product.pricelist.item';
      const page=await readPage(orm,model,priced?domain:[...domain,['id','>',after]],100,priced?rows.length:0,priced?'applied_on, min_quantity desc, categ_id desc, id desc':'id asc');
      if(rows.length+page.length>MAX_REFS)fail('Reference model '+model+' exceeds preview limit; no full-load fallback.');
      rows.push(...page);if(page.length<100)break;after=page.at(-1).id;await tick();
    }
    return rows;
  }
  function productDomain(config) {
    const domain=[['active','=',true],['available_in_pos','=',true],['sale_ok','=',true],['company_id','in',[false,config.company_id]]];
    if(config.limit_categories&&config.iface_available_categ_ids?.length)domain.push(['pos_categ_ids','in',catalogCategoryIds||config.iface_available_categ_ids]);
    return domain;
  }
  function idsDomain(ids){return [['id','in',ids]];}
  function priceDomain(products,pricelistIds) {
    return [['pricelist_id','in',pricelistIds],'|',['product_tmpl_id','=',false],['product_tmpl_id','in',products.map(p=>p.product_tmpl_id)],'|',['product_id','=',false],['product_id','in',products.map(p=>p.id)]];
  }
  function normalizeProducts(rows){
    for(const row of rows){
      // Native loader also converts images to presence flags. Variant exclusions
      // require a server-side product processor not exposed by search_read.
      if(row.attribute_line_ids?.length||row.product_template_variant_value_ids?.length)fail('Configurable product variants require an additional adapter; product '+row.id);
      row.image_128=Boolean(row.image_128);
    }
  }
  const canonical=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
  async function loadPrices(products,pricelistIds,orm,has){
    const data={};const done=new Set();let pending=pricelistIds;
    while(pending.length){
      if(done.size+pending.length>100)fail('Pricelist dependency limit exceeded.');
      for(const id of pending)done.add(id);
      const rules=await readAllSmall(orm,'product.pricelist.item',priceDomain(products,pending));
      const resolved=await resolve({'product.pricelist.item':rules},(m,id)=>has(m,id)||data[m]?.some(r=>r.id===id),orm);
      for(const[m,rows]of Object.entries(resolved)){
        data[m]??=[];for(const row of rows)if(!data[m].some(r=>r.id===row.id))data[m].push(row);
      }
      pending=[...new Set(rules.filter(r=>r.base==='pricelist').map(r=>r.base_pricelist_id).filter(id=>id&&!done.has(id)))];
    }
    return data;
  }
  // Follow only forward dependencies. Reverse one2many links can enumerate an entire catalog.
  const forward = {
    'product.product':['pos_categ_ids','taxes_id','categ_id','uom_id','product_tag_ids','all_product_tag_ids','attribute_line_ids','product_template_variant_value_ids','combo_ids'],
    'product.template.attribute.line':['attribute_id','product_template_value_ids'],
    'product.template.attribute.value':['attribute_id'],
    'product.combo':['combo_item_ids'], 'product.combo.item':['product_id','combo_id'],
    'product.category':['parent_id'], 'pos.category':['parent_id'],
    'res.partner':['country_id','state_id','property_account_position_id'],
    'product.pricelist.item':['base_pricelist_id','pricelist_id','categ_id'],
    'pos.order.line':['product_id','tax_ids','attribute_value_ids','custom_attribute_value_ids','combo_item_id','pack_lot_ids','combo_line_ids','combo_parent_id','refunded_orderline_id','sale_order_origin_id','sale_order_line_id'],
    'pos.order':['partner_id','pricelist_id','lines','payment_ids','fiscal_position_id'],
    'sale.order':['partner_id','pricelist_id','fiscal_position_id'],
    'sale.order.line':['product_id','tax_id'],
    'product.attribute.custom.value':['custom_product_template_attribute_value_id'],
    'res.users':['partner_id'],
    'product.packaging':['product_id'],
    'loyalty.program':['pricelist_ids','trigger_product_ids','rule_ids','reward_ids'],
    // valid_product_ids is a raw membership list, not a request to load the catalog.
    'loyalty.rule':['program_id','currency_id'],
    'loyalty.reward':['program_id','currency_id','discount_line_product_id','reward_product_id','reward_product_ids','reward_product_uom_id','tax_ids'],
    'loyalty.card':['program_id','partner_id'],
  };
  async function resolve(data,has,orm,maxRecords=MAX_OPERATION_RECORDS) {
    const collected={};let pending=data,total=0;
    while(Object.keys(pending).length){
      const requests={};
      for(const[model,rows]of Object.entries(pending)){
        collected[model]??=[];
        for(const row of rows){
          if(collected[model].some(r=>r.id===row.id))continue;
          collected[model].push(row);if(++total>maxRecords)fail('Dependency expansion exceeds the preview limit.');
          for(const name of forward[model]||[]){
            const relation=schema[model]?.relations[name];if(!relation?.relation||!schema[relation.relation])continue;
            const values=Array.isArray(row[name])?row[name]:[row[name]];
            for(const id of values){if(typeof id!=='number'||has(relation.relation,id)||collected[relation.relation]?.some(r=>r.id===id))continue;(requests[relation.relation]??=new Set()).add(id);}
          }
        }
      }
      pending={};
      for(const[model,set]of Object.entries(requests)){
        const ids=[...set].filter(id=>!has(model,id)&&!collected[model]?.some(r=>r.id===id));
        for(let i=0;i<ids.length;i+=100){
          const rows=await readPage(orm,model,idsDomain(ids.slice(i,i+100)),100);
          if(rows.length!==ids.slice(i,i+100).length)fail('Required records are inaccessible: '+model);
          (pending[model]??=[]).push(...rows);
        }
      }
    }
    return collected;
  }
  async function bootstrap() {
    state.stage='bootstrap';service=this;
    let response=await this.orm.call('pos.session','load_data',[odoo.pos_session_id,bootstrapModels]);
    const line=response?.['pos.order.line'];
    const loyalty=loyaltySchema&&canonical(line?.fields)===canonical(loyaltySchema['pos.order.line'].fields)&&canonical(line?.relations)===canonical(loyaltySchema['pos.order.line'].relations);
    if(loyalty){
      schema={...schema,...loyaltySchema};
      // Keep native program/rule processing. Never request loyalty.card here:
      // its native loader can return tens of thousands of customer cards.
      response=await this.orm.call('pos.session','load_data',[odoo.pos_session_id,[...bootstrapModels,'loyalty.program','loyalty.rule','loyalty.reward']]);
      state.loyalty=true;
    }
    if(!response?.['pos.config']?.data?.[0])fail('Unsupported bootstrap response.');
    const config=response['pos.config'].data[0];
    const session=response['pos.session']?.data?.[0];
    const requested=new URLSearchParams(location.search).get('config_id');
    if(!session||session.config_id!==config.id||(requested&&Number(requested)!==config.id))fail('Register/session mismatch.');
    if(session._server_version?.server_version_info?.[0]!==18)fail('Only the inspected Odoo 18 contract is supported.');
    for(const[model,meta]of Object.entries(response)){
      if(meta.error)fail('Server denied bootstrap model '+model);
      if(!schema[model]||canonical(meta.fields)!==canonical(schema[model].fields)||canonical(meta.relations)!==canonical(schema[model].relations))fail('Model contract changed: '+model);
    }
    if(loyalty){
      for(const model of ['loyalty.program','loyalty.rule','loyalty.reward'])if(!response[model]||response[model].data.length>MAX_REFS)fail('Loyalty reference limit exceeded: '+model);
      forward['pos.order.line']=[...forward['pos.order.line'],'reward_id','coupon_id'];
    }
    rpcContext={allowed_company_ids:[config.company_id]};
    const companies=await this.orm.silent.searchRead('res.company',[['id','=',config.company_id]],['id','parent_id','currency_id'],{limit:1,load:false,context:rpcContext});
    if(!companies[0]||companies[0].parent_id||companies[0].currency_id!==config.currency_id)fail('Parent-company/currency conversion needs an additional adapter.');
    if(response['account.tax'].data.some(t=>!['percent','fixed','division','group'].includes(t.amount_type)))fail('Formula taxes require native product defaults; unsupported in this adapter.');
    config._product_default_values ??= {}; 
    state.configId=config.id;state.sessionId=session.id;
    for(const[model,meta]of Object.entries(schema))response[model]??={...meta,data:[]};
    for(const model of referenceModels){
      response[model].data=await readAllSmall(this.orm,model,[]);
    }
    if(config.limit_categories&&config.iface_available_categ_ids?.length){
      const allowed=new Set(config.iface_available_categ_ids);let changed=true;
      while(changed){changed=false;for(const row of response['pos.category'].data)if(allowed.has(row.parent_id)&&!allowed.has(row.id)){allowed.add(row.id);changed=true;}}
      catalogCategoryIds=[...allowed];
      response['pos.category'].data=response['pos.category'].data.filter(c=>allowed.has(c.id));
    }
    const pricelistIds=[...new Set([config.pricelist_id,...(config.use_pricelist?config.available_pricelist_ids||[]:[])].filter(Boolean))];
    response['product.pricelist'].data=pricelistIds.length?await readAllSmall(this.orm,'product.pricelist',idsDomain(pricelistIds)):[];
    response['res.partner'].data=await readPage(this.orm,'res.partner',[['company_id','in',[false,config.company_id]]],30);
    response['product.product'].data=await readPage(this.orm,'product.product',productDomain(config));
    state.catalogIds=response['product.product'].data.map(p=>p.id);
    const specialIds=[...new Set([...(session._pos_special_products_ids||[]),config.tip_product_id,config.down_payment_product_id].filter(Boolean))];
    const special=await readPage(this.orm,'product.product',idsDomain(specialIds),100);
    if(special.length!==specialIds.length)fail('Special register products are inaccessible.');
    for(const row of special)if(!response['product.product'].data.some(p=>p.id===row.id))response['product.product'].data.push(row);
    const initial=Object.fromEntries(Object.entries(response).map(([m,v])=>[m,v.data]));
    const seen=new Map(Object.entries(initial).map(([m,rows])=>[m,new Set(rows.map(r=>r.id))]));
    if(loyalty){
      const loyaltyData=await resolve(Object.fromEntries(['loyalty.program','loyalty.rule','loyalty.reward'].map(m=>[m,response[m].data])),(m,id)=>seen.get(m)?.has(id),this.orm,MAX_REFS);
      for(const[m,rows]of Object.entries(loyaltyData))for(const row of rows)if(!seen.get(m)?.has(row.id)){response[m].data.push(row);seen.get(m).add(row.id);}
      for(const row of loyaltyData['product.product']||[])loyaltyProductIds.add(row.id);
      for(const program of response['loyalty.program'].data)for(const id of program.trigger_product_ids||[])loyaltyProductIds.add(id);
      for(const reward of response['loyalty.reward'].data)for(const id of [reward.discount_line_product_id,reward.reward_product_id,...(reward.reward_product_ids||[])].filter(Boolean))loyaltyProductIds.add(id);
      state.loyaltyProducts=loyaltyProductIds.size;
    }
    const dependencies=await resolve(Object.fromEntries(['product.product','res.partner','pos.order','pos.order.line','res.users'].map(m=>[m,response[m].data])),(m,id)=>seen.get(m)?.has(id),this.orm);
    for(const[m,rows]of Object.entries(dependencies))for(const row of rows)if(!seen.get(m)?.has(row.id)){response[m].data.push(row);seen.get(m).add(row.id);}
    const prices=await loadPrices(response['product.product'].data,response['product.pricelist'].data.map(r=>r.id),this.orm,(m,id)=>seen.get(m)?.has(id));
    for(const[m,rows]of Object.entries(prices))for(const row of rows)if(!response[m].data.some(r=>r.id===row.id))response[m].data.push(row);
    state.stage='models';state.initialProducts=response['product.product'].data.length;
    return response;
  }
  function detachRewardProducts(products,rewards,productFields) {
    const inverse='<-loyalty.reward.all_discount_product_ids';
    const field=productFields?.[inverse];
    if(!field?.dummy||field.type!=='many2many'||field.inverse_name!=='all_discount_product_ids')return;
    const removed=new Set(products.map(product=>product.id));
    // Compact the derived membership once per reward instead of native delete
    // repeatedly scanning/splicing the same large reactive arrays per product.
    for(const reward of rewards){
      const cache=reward.getCacheMap('all_discount_product_ids');
      if(!products.some(product=>cache.has(product.id)))continue;
      reward.all_discount_product_ids=reward.all_discount_product_ids.filter(product=>!removed.has(product.id));
      for(const id of removed)cache.delete(id);
    }
    for(const product of products){
      product[inverse]=[];product.getCacheMap(inverse).clear();
    }
  }
  function prune() {
    if(!service?.models?.['product.product'])return;
    const products=service.models['product.product'];const all=products.getAll();
    // Reserved loyalty products must not consume the ordinary catalog cache.
    const cacheLimit=state.productLimit+loyaltyProductIds.size;
    state.cacheLimit=cacheLimit;
    state.productsInMemory=all.length;
    if(all.length<=cacheLimit)return;
    const protectedIds=new Set([...visibleIds,...recentBarcodeIds,...loyaltyProductIds]);
    for(const line of service.models['pos.order.line'].getAll())if(line.product_id)protectedIds.add(line.product_id.id);
    for(const id of service.models['pos.session'].getFirst()?.raw._pos_special_products_ids||[])protectedIds.add(id);
    for(const key of ['tip_product_id','down_payment_product_id'])if(store?.config?.[key])protectedIds.add(store.config[key].id);
    // A product used by an active order or combo must survive cache eviction.
    let changed=true;
    while(changed){changed=false;
      for(const product of all){if(!protectedIds.has(product.id))continue;
        for(const combo of product.combo_ids||[])for(const item of combo.combo_item_ids||[]){
          if(item.product_id&&!protectedIds.has(item.product_id.id)){protectedIds.add(item.product_id.id);changed=true;}
        }
      }
    }
    const evicted=all.filter(product=>!protectedIds.has(product.id)).slice(0,Math.max(0,all.length-cacheLimit));
    if(service.models['loyalty.reward'])detachRewardProducts(evicted,service.models['loyalty.reward'].getAll(),products.modelFields);
    let remaining=all.length;
    for(const product of evicted){
      const id=product.id;
      products.delete(product,{silent:true});delete product.baseData[id];
      if(store?.mainProductVariant)delete store.mainProductVariant[id];
      remaining--;
    }
    const keptTemplates=new Set(products.getAll().map(p=>p.raw.product_tmpl_id));
    const keptIds=new Set(products.getAll().map(p=>p.id));
    for(const rule of service.models['product.pricelist.item'].getAll()){
      const raw=rule.raw;
      if((raw.product_id&&!keptIds.has(raw.product_id))||(raw.product_tmpl_id&&!keptTemplates.has(raw.product_tmpl_id))){
        const id=rule.id;service.models['product.pricelist.item'].delete(rule,{silent:true});delete rule.baseData[id];
      }
    }
    state.productsInMemory=remaining;
  }
  function patch(name,exports,require) {
    if(!Number.isSafeInteger(odoo.pos_session_id)||odoo.pos_session_id<=0)return;
    if(patched.has(name))return;patched.add(name);
    if(name==='@pos_loyalty/overrides/models/pos_store'){
      const proto=require('@point_of_sale/app/store/pos_store').PosStore.prototype;
      const {Domain}=require('@web/core/domain');
      const computeAll=proto.computeDiscountProductIdsForAllRewards;
      const computeOne=proto.compute_discount_product_ids;
      let serialized;
      proto.computeDiscountProductIdsForAllRewards=function(...args){
        const previous=serialized;serialized=new Map();
        try{return computeAll.apply(this,args);}finally{serialized=previous;}
      };
      proto.compute_discount_product_ids=function(reward,products){
        try{
          const expression=JSON.parse(reward.reward_product_domain);
          if(!expression)return;
          const domain=new Domain(expression);
          const matches=Array.isArray(expression)&&expression.length===0?products:products.filter(product=>{
            let data=serialized?.get(product.id);
            if(!data){data=product.serialize();serialized?.set(product.id,data);}
            return domain.contains(data);
          });
          reward.update({all_discount_product_ids:[['link',...matches]]});
        }catch(error){
          // Preserve native handling of invalid domains, including its dialog.
          return computeOne.call(this,reward,products);
        }
      };
    }
    if(name==='@point_of_sale/app/models/data_service'){
      const proto=exports.PosData.prototype;
      proto.loadInitialData=bootstrap;
      // Catalog reads use local status only: avoid toggling the navbar loading
      // indicator and use silent RPCs for background catalog requests.
      const execute=proto.execute;
      proto.execute=async function(params){
        if(params.type!=='search_read'||params.model!=='product.product')return execute.call(this,params);
        const options=params.options||{};
        const limit=Math.min(options.limit||state.pageSize,100);
        const rows=await this.orm.silent.searchRead(params.model,params.args,params.fields?.length?params.fields:fields(params.model),{...options,limit,load:false,context:{...rpcContext,bin_size:true,display_default_code:false,...options.context}});
        if(rows.length>limit)fail('Catalog page exceeded its requested limit.');
        normalizeProducts(rows);
        const data=await this.missingRecursive({[params.model]:rows});
        return this.models.loadData(data)[params.model]||[];
      };
      proto.missingRecursive=async function(data){return resolve(data,(m,id)=>Boolean(this.models[m]?.get(id)),this.orm);};
      state.stage='hooked';
    }
    if(name==='@point_of_sale/app/store/pos_store'){
      const proto=exports.PosStore.prototype;
      const original=proto.processServerData;
      proto.processServerData=async function(...args){store=this;await original.apply(this,args);state.stage='ready';state.productsInMemory=this.models['product.product'].getAll().length;};
      const originalAdd=proto.addLineToOrder;
      proto.addLineToOrder=async function(vals,...args){
        const product=typeof vals.product_id==='number'?this.models['product.product'].get(vals.product_id):vals.product_id;
        if(product)await this._loadMissingPricelistItems([product]);
        return originalAdd.call(this,vals,...args);
      };
      const priceLoads=new Map();
      proto._loadMissingPricelistItems=async function(products){
        const valid=products.filter(p=>typeof p.id==='number');if(!valid.length)return;
        const raw=valid.map(p=>p.raw);
        const key=valid.map(p=>p.id).sort((a,b)=>a-b).join(',');
        if(priceLoads.has(key))return priceLoads.get(key);
        const pending=(async()=>{
        const dependencies=await loadPrices(raw,this.models['product.pricelist'].getAll().map(p=>p.id),this.data.orm,(m,id)=>Boolean(this.models[m]?.get(id)));
        this.models.loadData(dependencies);this.computeProductPricelistCache();
        })();
        priceLoads.set(key,pending);
        try{return await pending;}finally{priceLoads.delete(key);}
      };
    }
    if(name==='@point_of_sale/app/screens/product_screen/product_screen'){
      const proto=exports.ProductScreen.prototype;
      const barcode=proto._getProductByBarcode;
      proto._getProductByBarcode=async function(...args){
        const product=await barcode.apply(this,args);
        if(product){
          normalizeProducts([product.raw]);
          recentBarcodeIds.clear();recentBarcodeIds.add(product.id);
          await this.pos._loadMissingPricelistItems([product]);prune();
        }
        return product;
      };
      const owl=require('@odoo/owl');const setup=proto.setup;
      Object.defineProperty(proto,'productsToDisplay',{configurable:true,get(){
        const ids=this.litePage?.ids;
        if(!ids)return this.pos.models['product.product'].getAll().slice(0,state.pageSize);
        return ids.map(id=>this.pos.models['product.product'].get(id)).filter(p=>p&&p.canBeDisplayed&&!this.pos.hiddenProductIds.has(p.id)&&!this.pos.session._pos_special_products_ids.includes(p.id));
      }});
      const pagination=globalThis.__POS_LITE_PAGINATION__;
      if(!pagination)fail('Pagination module unavailable. Reload the extension and POS.');
      proto.loadProductFromDB=async function(direction='reset'){
        if(typeof direction==='number'&&!Number.isSafeInteger(direction))return [];
        const word=this.pos.searchProductWord.trim(),category=this.pos.selectedCategory;
        const generation=++this.liteGeneration;
        const priorPage=this.litePage.page;
        const requestedPage=typeof direction==='number'?direction:direction==='next'?priorPage+1:direction==='previous'?priorPage-1:direction==='last'?Infinity:0;
        this.litePage.busy=true;
        return serial(async()=>{
          if(generation!==this.liteGeneration)return [];
          const domain=productDomain(this.pos.config.raw);
          const hidden=[...this.pos.hiddenProductIds,...this.pos.session._pos_special_products_ids];
          if(hidden.length)domain.push(['id','not in',hidden]);
          if(word)domain.push('|','|',['name','ilike',word],['default_code','ilike',word],['barcode','ilike',word]);
          if(category?.id)domain.push(['pos_categ_ids','in',[category.id,...category.getAllChildren().map(c=>c.id)]]);
          const key=JSON.stringify(domain),now=Date.now();
          let total=this.liteCount?.key===key&&now-this.liteCount.time<30000?this.liteCount.total:null;
          const count=async()=>{
            const value=await this.pos.data.orm.silent.call('product.product','search_count',[domain],{context:rpcContext});
            if(!Number.isSafeInteger(value)||value<0)fail('Invalid product count.');
            this.liteCount={key,time:Date.now(),total:value};return value;
          };
          if(total===null)total=await count();
          if(generation!==this.liteGeneration)return [];
          const sameQuery=this.liteActiveQuery===key;
          const makePlan=adjacent=>pagination.plan({total,size:state.pageSize,current:priorPage,target:direction==='last'?Math.max(0,pagination.pages(total,state.pageSize)-1):requestedPage,firstId:this.litePage.firstId,lastId:this.litePage.lastId,adjacent});
          let plan=makePlan(sameQuery&&(direction==='next'||direction==='previous'));
          const fetchPage=async()=>{
            if(!total)return [];
            const pageDomain=plan.boundary?[...domain,plan.boundary]:domain;
            const result=await this.pos.data.searchRead('product.product',pageDomain,fields('product.product'),{limit:plan.limit,offset:plan.offset,order:plan.order,context:{bin_size:true,display_default_code:false}});
            if(plan.reverse)result.reverse();return result;
          };
          let rows=await fetchPage();
          if(generation!==this.liteGeneration)return [];
          // A catalog can change while browsing. Recount once if a formerly
          // valid page has disappeared, then clamp to the new last page.
          if(!rows.length&&total){
            total=await count();plan=makePlan(false);rows=await fetchPage();
          }
          if(generation!==this.liteGeneration)return [];
          await this.pos._loadMissingPricelistItems(rows);
          if(generation===this.liteGeneration){
            visibleIds.clear();for(const r of rows)visibleIds.add(r.id);
            this.liteActiveQuery=key;
            this.litePage.ids=rows.map(r=>r.id);this.litePage.firstId=rows[0]?.id||0;this.litePage.lastId=rows.at(-1)?.id||0;
            this.litePage.page=plan.page;this.litePage.total=total;this.litePage.hasNext=plan.page+1<pagination.pages(total,state.pageSize);this.litePage.busy=false;
          }
          prune();return rows;
        }).catch(error=>{if(generation===this.liteGeneration){this.litePage.busy=false;state.error=String(error);this.pos.notification.add(String(error),{type:'danger'});}throw error;});
      };
      proto.onPressEnterKey=async function(){
        if(this.litePage.busy)return;
        if(this.litePage.hasNext)await this.loadProductFromDB('next');
      };
      proto.setup=function(...args){
        setup.apply(this,args);
        this.liteGeneration=0;
        const initialIds=state.catalogIds||[];
        this.litePage=owl.useState({page:0,ids:initialIds,hasNext:initialIds.length===state.pageSize,total:null,busy:false,firstId:initialIds[0]||0,lastId:initialIds.at(-1)||0});
        visibleIds.clear();for(const id of this.litePage.ids)visibleIds.add(id);
        let timer;
        owl.useEffect(()=>{
          clearTimeout(timer);this.liteGeneration++;this.litePage.busy=true;
          timer=setTimeout(()=>this.loadProductFromDB().catch(()=>{}),350);
          return()=>clearTimeout(timer);
        },()=>[this.pos.searchProductWord,this.pos.selectedCategory?.id]);
        let toolbar;
        owl.onMounted(()=>{
          toolbar=pagination.toolbar(target=>{if(!this.litePage.busy)this.loadProductFromDB(target).catch(()=>{});});
          const list=document.querySelector('.product-list');
          if(list)list.insertAdjacentElement('afterend',toolbar.root);
          toolbar.update(this.litePage,state.pageSize);
        });
        owl.useEffect(()=>{
          toolbar?.update(this.litePage,state.pageSize);
        },()=>[this.litePage.page,this.litePage.total,this.litePage.busy,this.litePage.ids]);
        owl.onWillUnmount(()=>{clearTimeout(timer);this.liteGeneration++;toolbar?.root.remove();visibleIds.clear();});
      };
    }
  }

  state.inspect=()=>({stage:state.stage,products:service?.models?.['product.product']?.getAll().length,rules:service?.models?.['product.pricelist.item']?.getAll().length,orders:service?.models?.['pos.order']?.getAll().length,heap:performance.memory?.usedJSHeapSize});
  const names=new Set(['@point_of_sale/app/models/data_service','@point_of_sale/app/store/pos_store','@point_of_sale/app/screens/product_screen/product_screen','@pos_loyalty/overrides/models/pos_store']);
  function intercept(object){
    let define=object.define;
    const wrap=fn=>function(name,deps,factory,...rest){
      if(names.has(name)){
        const original=factory;
        factory=function(require){const exports=original(require);patch(name,exports,require);return exports;};
      }
      return fn.call(this,name,deps,factory,...rest);
    };
    Object.defineProperty(object,'define',{configurable:true,enumerable:true,get(){return define;},set(fn){define=wrap(fn);}});
    if(define)define=wrap(define);
    return object;
  }
  let odoo=intercept(globalThis.odoo||{});
  Object.defineProperty(globalThis,'odoo',{configurable:true,enumerable:true,get(){return odoo;},set(value){odoo=intercept(value);}});
})();
