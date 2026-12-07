/* Odoo 18 adapter preview. RPCs use the current user's normal Odoo permissions. */
(() => {
  'use strict';
  // The POS endpoint may be mounted below a reverse-proxy/database prefix.
  // Detect the endpoint path itself; do not couple activation to a hostname
  // or to the path being rooted at '/'.
  if (!/(?:^|\/)pos\/(?:ui|web)\/?$/.test(location.pathname) || globalThis.__POS_LITE__) return;
  let schema = globalThis.__POS_LITE_SCHEMA__;
  const loyaltySchema = globalThis.__POS_LITE_LOYALTY_SCHEMA__;
  const state = globalThis.__POS_LITE__ = {version:'0.5.8',stage:'installing',requests:[],productLimit:200,pageSize:60};
  const bootstrapModels = ['pos.session','pos.config','pos.order','pos.order.line','pos.pack.operation.lot','pos.payment','pos.payment.method','pos.printer','pos.bill','res.company','account.tax','account.tax.group','res.users','hr.employee','decimal.precision','uom.uom','uom.category','res.country','res.country.state','res.lang','stock.picking.type','res.currency','pos.note','ir.ui.view','ir.module.module','account.cash.rounding','account.fiscal.position','account.fiscal.position.tax'];
  const referenceModels = ['pos.category','product.category'];
  const MAX_REFS = 5000, MAX_OPERATION_RECORDS = 1500, MAX_FINALIZED_ORDERS = 5, PRUNE_HYSTERESIS = 40;
  const patched = new Set();
  let service, store, rpcContext={}, catalogCategoryIds, catalogCache;
  let currentContext=()=>rpcContext, database;
  let diskCatalog, catalogContext, Domain, lastInteraction=0, syncStopped=false,catalogBlocked=false;
  let orderSyncs=0, suppressPriceCache=false, priceRebuildCount=0, rebuildPrices=null;
  const countCache=new Map();
  let refreshCatalogView;
  const localReady=()=>!catalogBlocked&&diskCatalog?.ready()&&catalogContext===canonical(currentContext());
  function localContext(options={}){
    const known={...currentContext(),...rpcContext,bin_size:true,display_default_code:false,active_test:false};
    return Object.entries(options).every(([key,value])=>key==='active_test'||canonical(value)===canonical(known[key]));
  }
  function localDomain(model,domain){
    const stored=new Set([...fields(model),'id',...(model==='product.product'?['sale_ok','company_id']:[]),...(model==='product.pricelist.item'?['applied_on']:[])]);
    return Array.isArray(domain)&&domain.every(token=>{
      if(!Array.isArray(token))return ['&','|','!'].includes(token);
      const [field,operator,value]=token;
      if(typeof field!=='string'||!stored.has(field)||!['=','!=','>','<','>=','<=','in','not in','ilike'].includes(operator))return false;
      if(['many2many','one2many'].includes(schema[model]?.relations?.[field]?.type)&&!['in','not in'].includes(operator))return false;
      return operator!=='ilike'||!String(value).includes('_');
    });
  }
  async function localRead(...args){
    try{return await readLocal(...args);}catch(error){state.catalog={...state.catalog,stage:'error',error:String(error)};return null;}
  }
  async function readLocal(model,domain,limit,offset=0,order='id asc',requested=fields(model)){
    if(!localReady()||!diskCatalog.hasModel(model))return null;
    const stored=new Set([...fields(model),'id',...(model==='product.product'?['sale_ok','company_id']:[]),...(model==='product.pricelist.item'?['applied_on']:[])]);
    if(requested.some(field=>!stored.has(field)))return null;
    if(!localDomain(model,domain))return null;
    if(order==='id asc'||order==='id desc'){
      const isId=token=>Array.isArray(token)&&token.length===3&&token[0]==='id'&&['=','in'].includes(token[1]);
      const isActive=token=>Array.isArray(token)&&token.length===3&&token[0]==='active'&&token[1]==='='&&token[2]===true;
      const idToken=domain.length===1&&isId(domain[0])?domain[0]:domain.length===2&&isId(domain[0])&&isActive(domain[1])?domain[0]:domain.length===2&&isActive(domain[0])&&isId(domain[1])?domain[1]:null;
      if(idToken){
        const values=idToken[1]==='='?[idToken[2]]:Array.isArray(idToken[2])?idToken[2]:null;
        if(values&&values.every(id=>Number.isSafeInteger(id)&&id>0)){
          const ids=[...new Set(values)];
          const rows=await diskCatalog.readIds(model,ids);
          // A dependency outside this snapshot must still use the server.
          if(rows.length!==ids.length)return null;
          const filtered=domain.length===2?rows.filter(row=>row.active===true):rows;
          filtered.sort((a,b)=>order==='id asc'?a.id-b.id:b.id-a.id);
          return filtered.slice(offset,offset+limit);
        }
        return null;
      }
      const rows=await diskCatalog.scan(model,domain,{limit,offset,order});
      return rows;
    }
    if(model==='product.pricelist.item'&&order==='applied_on, min_quantity desc, categ_id desc, id desc'){
      const rows=await diskCatalog.scan(model,domain,{limit:MAX_REFS+1});
      if(rows.length>MAX_REFS)return null;
      rows.sort((a,b)=>String(a.applied_on).localeCompare(String(b.applied_on))||b.min_quantity-a.min_quantity||(b.categ_id||0)-(a.categ_id||0)||b.id-a.id);
      return rows.slice(offset,offset+limit);
    }
    return null;
  }
  async function startCatalog(response,config){
    const uid=currentContext().uid;
    if(!uid||!database||!Domain||!globalThis.__POS_LITE_CATALOG__||!globalThis.__POS_LITE_CATALOG_SYNC__)return;
    catalogContext=canonical(currentContext());
    const domain=productDomain(config);
    const initial=Object.fromEntries(Object.entries(response).map(([model,meta])=>[model,meta.data]));
    // Retain the compatible stored catalog identity across adapter updates.
    const scope=canonical({version:'0.5.0',database,uid,company:config.company_id,config:config.id,domain,context:currentContext(),schema,taxes:initial['account.tax'],programs:initial['loyalty.program'],rewards:initial['loyalty.reward'],rules:initial['loyalty.rule'],pricelists:initial['product.pricelist']});
    try{
      diskCatalog=await globalThis.__POS_LITE_CATALOG__.open({scope,prepare:filter=>{const domain=new Domain(filter);return row=>domain.contains(row);}});
      if(!diskCatalog)throw Error('IndexedDB tidak tersedia');
      state.catalog={stage:'syncing',products:diskCatalog.info()?.counts?.['product.product']||0};
      const guard={models:['pos.config','account.tax','uom.uom','product.category','pos.category',...(state.loyalty?['loyalty.program','loyalty.rule','loyalty.reward']:[])]};
      const refresh=async()=>{
        if(syncStopped||catalogBlocked||catalogContext!==canonical(currentContext()))return;
        try{
          const sync=async()=>{
            if(syncStopped||catalogContext!==canonical(currentContext()))return;
            await diskCatalog.reload();
            await globalThis.__POS_LITE_CATALOG_SYNC__.refresh({catalog:diskCatalog,orm:service.orm,domain,fields,initial,context:rpcContext,guard,pricelistIds:initial['product.pricelist'].map(row=>row.id),normalize:rows=>{
              for(const row of rows){if(row.attribute_line_ids?.length||row.product_template_variant_value_ids?.length)throw Error('Katalog lokal belum mendukung varian yang dapat dikonfigurasi');row.image_128=Boolean(row.image_128);}
            },active:()=>!syncStopped&&catalogContext===canonical(currentContext()),idle:()=>orderSyncs>0||Date.now()-lastInteraction<400,onProgress:value=>{state.catalog=value;if(value.stage==='reload')catalogBlocked=true;}});
            countCache.clear();priceFresh.clear();hydratedGen.clear();hydratedPackGen.clear();refreshCatalogView?.();
          };
          if(globalThis.navigator?.locks){
            state.catalog={...state.catalog,stage:'waiting'};
            await globalThis.navigator.locks.request('odoo-pos-lite-catalog-sync',sync);
          }
          else throw Error('Browser tidak mendukung koordinasi sinkronisasi');
        }catch(error){state.catalog={...state.catalog,stage:catalogBlocked?'reload':'error',error:String(error)};}
        // One refresh per page load. Reload POS to fetch the next snapshot.
      };
      globalThis.addEventListener?.('pagehide',()=>{syncStopped=true;diskCatalog.close?.();},{once:true});
      setTimeout(refresh,1000);
    }catch(error){state.catalog={stage:'error',error:String(error)};}
  }
  const PRICE_TTL=30000;
  const priceFresh=new Map();
  const productFresh=new Map();
  const hydratedGen=new Map();
  const hydratedPackGen=new Map();
  function markHydratedMap(map,records,generation){
    for(const rec of records||[]){
      if(!rec||typeof rec.id!=='number')continue;
      if(generation){map.delete(rec.id);map.set(rec.id,generation);}
      else map.delete(rec.id);
    }
    while(map.size>2000)map.delete(map.keys().next().value);
  }
  const markHydrated=(products,generation)=>markHydratedMap(hydratedGen,products,generation);
  const markHydratedPack=(packs,generation)=>markHydratedMap(hydratedPackGen,packs,generation);
  const productKey=id=>canonical([id,currentContext()]);
  function markProducts(rows,time=Date.now()){
    for(const row of rows)productFresh.set(productKey(row.id),time);
    while(productFresh.size>2000)productFresh.delete(productFresh.keys().next().value);
  }
  const parseDate=Date.parse;
  function ruleTransitionAt(rules,now){
    if(typeof parseDate!=='function')return Infinity;
    let next=Infinity;
    for(const rule of rules||[]){
      for(const [raw,offset] of [[rule.date_start,0],[rule.date_end,1]]){
        if(!raw||typeof raw!=='string')continue;
        const utcStr=raw.includes('T')?raw:raw.replace(' ','T')+'Z';
        for(const base of [parseDate(utcStr),parseDate(raw)]){
          const ts=base+offset;
          if(Number.isFinite(ts)&&ts>now&&ts<next)next=ts;
        }
      }
    }
    return next;
  }
  const priceKey=(product,ids)=>canonical([product.id,product.raw?.write_date,ids,currentContext(),localReady()?diskCatalog.info().generation:null]);
  function markPrices(products,ids,rules,time=Date.now()){
    const ruleIds=(rules||[]).map(rule=>rule.id);
    const nextTransitionAt=ruleTransitionAt(rules,time);
    for(const product of products)priceFresh.set(priceKey(product,ids),{time,ruleIds,productId:product.id,nextTransitionAt});
    while(priceFresh.size>2000)priceFresh.delete(priceFresh.keys().next().value);
  }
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
    const result=await localRead(model,domain,limit,offset,order)??await orm.silent.searchRead(model,domain,fields(model),{limit,offset,order,load:false,context:{...rpcContext,bin_size:true,display_default_code:false,active_test:model==='product.product'?false:true}});
    if(result.length>limit) fail('Server returned an unbounded page for '+model);
    if(model==='product.product'){normalizeProducts(result);markProducts(result);}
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
  async function readPricelistRules(orm,products,pricelistIds){
    if(localReady()&&diskCatalog.hasModel('product.pricelist.item')&&typeof diskCatalog.pricelistItems==='function'){
      const started=performance.now();
      try{
        const rows=await diskCatalog.pricelistItems({
          productIds:products.map(p=>p.id),
          templateIds:products.map(p=>p.product_tmpl_id),
          pricelistIds,
        });
        if(rows!==null){
          if(rows.length>MAX_REFS)fail('Reference model product.pricelist.item exceeds preview limit; no full-load fallback.');
          rows.sort((a,b)=>String(a.applied_on).localeCompare(String(b.applied_on))||b.min_quantity-a.min_quantity||(b.categ_id||0)-(a.categ_id||0)||b.id-a.id);
          state.requests.push({model:'product.pricelist.item',rows:rows.length,ms:Math.round(performance.now()-started)});
          if(state.requests.length>100)state.requests.shift();
          return rows;
        }
      }catch(error){state.catalog={...state.catalog,stage:'error',error:String(error)};}
    }
    return readAllSmall(orm,'product.pricelist.item',priceDomain(products,pricelistIds));
  }
  async function loadPrices(products,pricelistIds,orm,has){
    const data={};const done=new Set();let pending=pricelistIds;
    while(pending.length){
      if(done.size+pending.length>100)fail('Pricelist dependency limit exceeded.');
      for(const id of pending)done.add(id);
      const rules=await readPricelistRules(orm,products,pending);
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
    markPrices(response['product.product'].data.map(raw=>({id:raw.id,raw})),response['product.pricelist'].data.map(r=>r.id),prices['product.pricelist.item']);
    if(globalThis.__POS_LITE_CACHE__){
      const uid=response['res.users'].data[0]?.id;
      // Origin isolates databases physically. Identity/session, company, config,
      // contract and business references isolate snapshots within that origin.
      if(uid&&database)catalogCache=await globalThis.__POS_LITE_CACHE__.create({scope:canonical({version:state.version,database,uid,session:session.id,company:config.company_id,config,schema,taxes:response['account.tax'].data,programs:response['loyalty.program']?.data,rewards:response['loyalty.reward']?.data,context:currentContext()})});
    }
    state.stage='models';state.initialProducts=response['product.product'].data.length;
    // Opening storage and background synchronization must not delay startup.
    void startCatalog(response,config);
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
  function pruneFinalizedOrders() {
    if(!service?.models?.['pos.order']||!store)return;
    if(store.mainScreen?.component?.name==='TicketScreen')return;
    const orderModel=service.models['pos.order'];
    const orders=orderModel.getAll();
    const finalized=orders.filter(order=>order?.finalized&&typeof order.id==='number'&&order.id>0);
    if(finalized.length<=MAX_FINALIZED_ORDERS)return;
    const protectedOrderIds=new Set();
    for(const order of orders){
      if(order?.finalized)continue;
      if(order?.originalSplittedOrder?.id)protectedOrderIds.add(order.originalSplittedOrder.id);
      for(const line of order?.lines||[]){
        const refOrderId=line?.refunded_orderline_id?.order_id?.id;
        if(refOrderId)protectedOrderIds.add(refOrderId);
      }
    }
    finalized.sort((a,b)=>b.id-a.id);
    const lineModel=service.models['pos.order.line'];
    const paymentModel=service.models['pos.payment'];
    const lotModel=service.models['pos.pack.operation.lot'];
    const customAttrModel=service.models['product.attribute.custom.value'];
    let evicted=0;
    for(const order of finalized.slice(MAX_FINALIZED_ORDERS)){
      if(order.uuid&&order.uuid===store.selectedOrderUuid)continue;
      if(protectedOrderIds.has(order.id))continue;
      const screenName=order.get_screen_data?.()?.name||'';
      if(screenName==='ReceiptScreen'||screenName==='TipScreen')continue;
      if(store.pendingOrder?.create?.has(order.id)||store.pendingOrder?.write?.has(order.id)||store.pendingOrder?.delete?.has(order.id))continue;
      if(store.syncingOrders?.has(order.id))continue;
      if(order.uiState?.lineToRefund&&Object.keys(order.uiState.lineToRefund).length>0)continue;
      if(order.payment_ids?.some(p=>typeof p?.is_done==='function'&&!p.is_done()))continue;
      for(const line of [...(order.lines||[])]){
        for(const lot of [...(line.pack_lot_ids||[])]){
          lotModel?.delete(lot,{silent:true});if(lot.baseData)delete lot.baseData[lot.id];
        }
        for(const attr of [...(line.custom_attribute_value_ids||[])]){
          const refs=attr['<-pos.order.line.custom_attribute_value_ids'];
          if(!refs||refs.length<=1){customAttrModel?.delete(attr,{silent:true});if(attr.baseData)delete attr.baseData[attr.id];}
        }
        if(line.uuid){
          if(store.couponByLineUuidCache)delete store.couponByLineUuidCache[line.uuid];
          if(store.rewardProductByLineUuidCache)delete store.rewardProductByLineUuidCache[line.uuid];
        }
        lineModel?.delete(line,{silent:true});if(line.baseData)delete line.baseData[line.id];
      }
      for(const payment of [...(order.payment_ids||[])]){
        paymentModel?.delete(payment,{silent:true});if(payment.baseData)delete payment.baseData[payment.id];
      }
      orderModel.delete(order,{silent:true});if(order.baseData)delete order.baseData[order.id];
      evicted++;
    }
    if(evicted){
      if(store.ticketScreenState?.offsetByDomain)for(const k of Object.keys(store.ticketScreenState.offsetByDomain))delete store.ticketScreenState.offsetByDomain[k];
      state.prunedOrders=(state.prunedOrders||0)+evicted;
    }
  }
  function prune() {
    pruneWithHysteresis(0);
  }
  function pruneWithHysteresis(hysteresis=0) {
    pruneFinalizedOrders();
    if(!service?.models?.['product.product'])return;
    const products=service.models['product.product'];const all=products.getAll();
    // Reserved loyalty products must not consume the ordinary catalog cache.
    const cacheLimit=state.productLimit+loyaltyProductIds.size;
    state.cacheLimit=cacheLimit;
    state.productsInMemory=all.length;
    if(all.length<=cacheLimit+hysteresis)return;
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
    if(!evicted.length)return;
    if(service.models['loyalty.reward'])detachRewardProducts(evicted,service.models['loyalty.reward'].getAll(),products.modelFields);
    const evictedIds=new Set(evicted.map(product=>product.id));
    for(const id of evictedIds)hydratedGen.delete(id);
    for(const [key,entry] of priceFresh)if(evictedIds.has(entry.productId))priceFresh.delete(key);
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
      const rewardDomainCache=new Map();
      let serialized;
      proto.computeDiscountProductIdsForAllRewards=function(...args){
        const previous=serialized;serialized=new Map();
        try{return computeAll.apply(this,args);}finally{serialized=previous;}
      };
      proto.compute_discount_product_ids=function(reward,products){
        const raw=reward.reward_product_domain;
        if(!raw||raw==='null')return;
        try{
          let compiled=rewardDomainCache.get(raw);
          if(compiled===undefined){
            const expression=JSON.parse(raw);
            if(!expression){if(rewardDomainCache.size<1000)rewardDomainCache.set(raw,null);return;}
            compiled=Array.isArray(expression)&&expression.length===0?true:new Domain(expression);
            if(rewardDomainCache.size<1000)rewardDomainCache.set(raw,compiled);
          }
          if(compiled===null)return;
          const matches=compiled===true?products:products.filter(product=>{
            let data=serialized?.get(product.id);
            if(!data){data=product.serialize();serialized?.set(product.id,data);}
            return compiled.contains(data);
          });
          if(matches.length)reward.update({all_discount_product_ids:[['link',...matches]]});
        }catch(error){
          rewardDomainCache.delete(raw);
          // Preserve native handling of invalid domains, including its dialog.
          return computeOne.call(this,reward,products);
        }
      };
    }
    if(name==='@point_of_sale/app/models/data_service'){
      const proto=exports.PosData.prototype;
      const user=require('@web/core/user').user;
      Domain=require('@web/core/domain').Domain;
      if(user)currentContext=()=>user.context;
      database=require('@web/session').session?.db;
      proto.loadInitialData=bootstrap;
      // Catalog reads use local status only: avoid toggling the navbar loading
      // indicator and use silent RPCs for background catalog requests.
      const execute=proto.execute;
      proto.execute=async function(params){
        // Stop new background catalog RPCs while the native transaction call
        // is pending. Preserve its arguments, result and error handling.
        if(params.type==='call'&&params.model==='pos.order'&&params.method==='sync_from_ui'){
          orderSyncs++;
          try{return await execute.call(this,params);}
          finally{orderSyncs--;}
        }
        if(params.type!=='search_read'||params.model!=='product.product')return execute.call(this,params);
        const options=params.options||{};
        const limit=Math.min(options.limit||state.pageSize,100);
        const queryFields=[...new Set([...fields(params.model),...(params.fields||[])])];
        const queryOptions={...options,limit,load:false,context:{...rpcContext,bin_size:true,display_default_code:false,...options.context}};
        lastInteraction=Date.now();
        const activeDomain=options.context?.active_test===false?params.args:[...params.args,['active','=',true]];
        const localGen=localReady()?diskCatalog.info().generation:null;
        const local=localGen&&localContext(options.context)?await localRead(params.model,activeDomain,limit,options.offset||0,options.order||'id asc',queryFields):null;
        let rows,time;
        if(local){
          rows=local;time=Date.now();
          if(rows.length>limit)fail('Catalog page exceeded its requested limit.');
          normalizeProducts(rows);
        }else{
          const key=canonical(['query',params.args,queryFields,queryOptions,currentContext(),localGen]);
          const cached=await catalogCache?.get(key);
          rows=cached?.data??await this.orm.silent.searchRead(params.model,params.args,queryFields,queryOptions);
          if(rows.length>limit)fail('Catalog page exceeded its requested limit.');
          normalizeProducts(rows);
          time=cached?.time??Date.now();
          if(!cached)await catalogCache?.put(key,{data:rows,time});
        }
        markProducts(rows,time);
        const data=await this.missingRecursive({[params.model]:rows});
        const loaded=this.models.loadData(data)[params.model]||[];
        markHydrated(loaded,local&&localReady()&&diskCatalog.info().generation===localGen?localGen:null);
        return loaded;
      };
      const callRelated=proto.callRelated;
      const catalogModels=new Set(['product.product','product.packaging','product.category','pos.category','product.tag','product.attribute','product.template.attribute.line','product.template.attribute.value','product.combo','product.combo.item','product.pricelist','product.pricelist.item','uom.uom','uom.category','account.tax','account.tax.group']);
      proto.callRelated=async function(model,method,args=[],...rest){
        if(model!=='pos.session'||method!=='find_product_by_barcode')return callRelated.call(this,model,method,args,...rest);
        lastInteraction=Date.now();
        if(localReady()&&localContext(rest[0]?.context)){
          const localGen=diskCatalog.info().generation;
          const local=await diskCatalog.barcode(args[1]).catch(()=>null);
          if(local){
            normalizeProducts(local['product.product']);markProducts(local['product.product']);
            const loaded=this.models.loadData(await this.missingRecursive(local),[],true);
            const activeGen=localReady()&&diskCatalog.info().generation===localGen?localGen:null;
            markHydrated(loaded['product.product'],activeGen);
            markHydratedPack(loaded['product.packaging'],activeGen);
            return loaded;
          }
        }
        if(!catalogCache){
          const result=await callRelated.call(this,model,method,args,...rest);
          markHydrated(result?.['product.product'],null);
          markHydratedPack(result?.['product.packaging'],null);
          return result;
        }
        const key=canonical(['barcode',args,rest,currentContext(),localReady()?diskCatalog.info().generation:null]);
        const cached=await catalogCache.get(key);
        if(cached){
          normalizeProducts(cached.data['product.product']||[]);markProducts(cached.data['product.product']||[],cached.time);
          const resolved=await this.missingRecursive(cached.data);
          const loaded=this.models.loadData(resolved,[],true);
          markHydrated(loaded['product.product'],null);
          markHydratedPack(loaded['product.packaging'],null);
          return loaded;
        }
        const result=await callRelated.call(this,model,method,args,...rest);
        markProducts((result?.['product.product']||[]).map(row=>row.raw));
        markHydrated(result?.['product.product'],null);
        markHydratedPack(result?.['product.packaging'],null);
        // Cache only the server-authorized barcode result and catalog models.
        // Raw records are cloned by the cache before Odoo can mutate them.
        if(result?.['product.product']?.length&&Object.keys(result).every(name=>catalogModels.has(name))){
          const raw=Object.fromEntries(Object.entries(result).map(([name,rows])=>[name,rows.map(row=>row.raw)]));
          await catalogCache.put(key,{data:raw,time:Date.now()});
        }
        return result;
      };
      proto.missingRecursive=async function(data){return resolve(data,(m,id)=>Boolean(this.models[m]?.get(id)),this.orm);};
      state.stage='hooked';
    }
    if(name==='@point_of_sale/app/store/pos_store'){
      const proto=exports.PosStore.prototype;
      const original=proto.processServerData;
      proto.processServerData=async function(...args){store=this;await original.apply(this,args);state.stage='ready';state.productsInMemory=this.models['product.product'].getAll().length;};
      if(proto.add_new_order){
        const originalAddOrder=proto.add_new_order;
        proto.add_new_order=function(...args){const order=originalAddOrder.apply(this,args);prune();return order;};
      }
      if(proto.selectNextOrder){
        const originalSelectNext=proto.selectNextOrder;
        proto.selectNextOrder=function(...args){const res=originalSelectNext.apply(this,args);prune();return res;};
      }
      const originalAdd=proto.addLineToOrder;
      proto.addLineToOrder=async function(vals,...args){
        let product=typeof vals.product_id==='number'?this.models['product.product'].get(vals.product_id):vals.product_id;
        const localGen=localReady()?diskCatalog.info().generation:null;
        if(product&&localGen&&!(this.models['product.product'].get(product.id)&&hydratedGen.get(product.id)===localGen)){
          const rows=await localRead('product.product',idsDomain([product.id]),1);
          if(rows?.length){
            normalizeProducts(rows);
            product=this.models.loadData(await this.data.missingRecursive({'product.product':rows}))['product.product'][0];
            markHydrated([product],localReady()&&diskCatalog.info().generation===localGen?localGen:null);
            vals={...vals,product_id:product};
          }
        }
        if(product)await this._loadMissingPricelistItems([product]);
        return originalAdd.call(this,vals,...args);
      };
      const computePrices=proto.computeProductPricelistCache;
      const appliedOrder=row=>row.applied_on||(row.product_id?'0_product_variant':row.product_tmpl_id?'1_product':row.categ_id?'2_product_category':'3_global');
      const sortRules=rules=>rules.sort((a,b)=>String(appliedOrder(a.raw)).localeCompare(String(appliedOrder(b.raw)))||(b.raw.min_quantity||0)-(a.raw.min_quantity||0)||(b.raw.categ_id||0)-(a.raw.categ_id||0)||b.id-a.id);
      rebuildPrices=(pos,targetProducts)=>{
        const productModel=pos.models['product.product'],getAllProducts=productModel.getAll;
        const products=targetProducts??getAllProducts.call(productModel);
        if(!products.length)return;
        priceRebuildCount++;
        // Native Odoo merges new rules into this cache. Rebuild affected products
        // so removed, expired and reordered rules cannot continue determining the price.
        for(const product of products)product.cachedPricelistRules={};
        const ruleModel=pos.models['product.pricelist.item'],getAllRules=ruleModel.getAll;
        let filteredRules;
        if(targetProducts){
          const pids=new Set(products.map(p=>p.id));
          const tmpls=new Set(products.map(p=>p.raw?.product_tmpl_id));
          filteredRules=sortRules(getAllRules.call(ruleModel).filter(r=>{
            const raw=r.raw||{};
            if(raw.product_id&&!pids.has(raw.product_id))return false;
            if(raw.product_tmpl_id&&!tmpls.has(raw.product_tmpl_id))return false;
            return true;
          }));
        }else{
          filteredRules=sortRules(getAllRules.call(ruleModel));
        }
        productModel.getAll=()=>products;
        ruleModel.getAll=()=>filteredRules;
        try{return computePrices.call(pos);}finally{productModel.getAll=getAllProducts;ruleModel.getAll=getAllRules;}
      };
      proto.computeProductPricelistCache=function(data){
        if(suppressPriceCache)return;
        if(data?.model==='product.product'&&Array.isArray(data.ids)){
          const targets=data.ids.map(id=>this.models['product.product'].get(id)).filter(Boolean);
          if(targets.length)return rebuildPrices(this,targets);
          return;
        }
        if(data?.model==='product.pricelist.item'&&Array.isArray(data.ids)){
          const changed=data.ids.map(id=>this.models['product.pricelist.item'].get(id)).filter(Boolean);
          if(!changed.length)return;
          const broad=changed.some(r=>!r.raw?.product_id&&!r.raw?.product_tmpl_id);
          if(!broad){
            const pids=new Set(changed.map(r=>r.raw.product_id).filter(Boolean));
            const tmpls=new Set(changed.map(r=>r.raw.product_tmpl_id).filter(Boolean));
            const targets=this.models['product.product'].getAll().filter(p=>pids.has(p.id)||tmpls.has(p.raw?.product_tmpl_id));
            if(targets.length)return rebuildPrices(this,targets);
            return;
          }
        }
        return rebuildPrices(this,null);
      };
      const priceLoads=new Map();
      proto._loadMissingPricelistItems=async function(products){
        const ids=this.models['product.pricelist'].getAll().map(p=>p.id);
        const isLocalPrice=localReady()&&diskCatalog.hasModel('product.pricelist.item');
        const now=Date.now();
        const valid=[],datedRebuild=[];
        for(const p of products){
          if(typeof p.id!=='number')continue;
          const fresh=priceFresh.get(priceKey(p,ids));
          if(!fresh||(!isLocalPrice&&now-fresh.time>=PRICE_TTL)||fresh.ruleIds.some(id=>!this.models['product.pricelist.item'].get(id))){
            valid.push(p);
          }else if(isLocalPrice&&now>=fresh.nextTransitionAt){
            datedRebuild.push({product:p,fresh});
          }
        }
        if(datedRebuild.length){
          rebuildPrices(this,datedRebuild.map(entry=>entry.product));
          for(const {fresh} of datedRebuild){
            const rows=fresh.ruleIds.map(id=>this.models['product.pricelist.item'].get(id)?.raw).filter(Boolean);
            fresh.nextTransitionAt=ruleTransitionAt(rows,now);
          }
        }
        if(!valid.length)return;
        const raw=valid.map(p=>p.raw);
        const key=canonical(valid.map(product=>priceKey(product,ids)).sort());
        if(priceLoads.has(key))return priceLoads.get(key);
        const pending=(async()=>{
        const has=(m,id)=>Boolean(this.models[m]?.get(id));
        let dependencies,time;
        if(isLocalPrice){
          dependencies=await loadPrices(raw,ids,this.data.orm,has);
          time=Date.now();
        }else{
          const cacheKey=canonical(['prices',valid.map(product=>priceKey(product,ids)).sort(),localReady()?diskCatalog.info().generation:null]);
          const cached=await catalogCache?.get(cacheKey);
          dependencies=cached?await resolve(cached.data,has,this.data.orm):await loadPrices(raw,ids,this.data.orm,has);
          time=cached?.time??Date.now();
          if(!cached)await catalogCache?.put(cacheKey,{data:dependencies,time});
        }
        // Refresh replaces the relevant rule set, including deleted rules.
        const nextRules=dependencies['product.pricelist.item']||[];
        const nextIds=new Set(nextRules.map(rule=>rule.id));
        const productIds=new Set(raw.map(product=>product.id)),templates=new Set(raw.map(product=>product.product_tmpl_id));
        let broadChange=false;
        const beforeBroad=new Map();
        for(const rule of this.models['product.pricelist.item'].getAll()){
          const row=rule.raw;
          const isBroad=!row.product_id&&!row.product_tmpl_id;
          if(ids.includes(row.pricelist_id)&&(!row.product_id||productIds.has(row.product_id))&&(!row.product_tmpl_id||templates.has(row.product_tmpl_id))){
            if(!nextIds.has(row.id)){
              if(isBroad)broadChange=true;
              const id=rule.id;this.models['product.pricelist.item'].delete(rule,{silent:true});delete rule.baseData[id];
            }else if(isBroad){
              beforeBroad.set(row.id,canonical(row));
            }
          }
        }
        if(!broadChange){
          for(const row of nextRules){
            if(!row.product_id&&!row.product_tmpl_id){
              const prev=beforeBroad.get(row.id);
              if(prev===undefined||prev!==canonical(row)){broadChange=true;break;}
            }
          }
        }
        suppressPriceCache=true;
        try{this.models.loadData(dependencies);}finally{suppressPriceCache=false;}
        if(broadChange)rebuildPrices(this,null);
        else rebuildPrices(this,this.models['product.product'].getAll().filter(p=>productIds.has(p.id)||templates.has(p.raw?.product_tmpl_id)));
        markPrices(valid,ids,nextRules,time);
        })();
        priceLoads.set(key,pending);
        try{return await pending;}finally{priceLoads.delete(key);}
      };
    }
    if(name==='@point_of_sale/app/screens/product_screen/product_screen'){
      const proto=exports.ProductScreen.prototype;
      const barcode=proto._getProductByBarcode;
      proto._getProductByBarcode=async function(...args){
        const code=args[0];
        lastInteraction=Date.now();
        const localProd=this.pos.models['product.product'].getBy('barcode',code.base_code);
        const localPack=localProd?null:this.pos.models['product.packaging'].getBy('barcode',code.base_code);
        const local=localProd||(localPack?.product_id&&this.pos.models['product.product'].get(localPack.product_id.id));
        const localGen=localReady()&&localContext()?diskCatalog.info().generation:null;
        const warmHit=Boolean(local&&localGen&&hydratedGen.get(local.id)===localGen&&(!localPack||hydratedPackGen.get(localPack.id)===localGen));
        let product,suppressed=false,beforeRebuilds=priceRebuildCount;
        if(warmHit){
          product=local;
        }else if(localReady()||local&&Date.now()-(productFresh.get(productKey(local.id))||0)>=PRICE_TTL){
          suppressed=true;suppressPriceCache=true;
          let result;
          try{
            result=await this.pos.data.callRelated('pos.session','find_product_by_barcode',[odoo.pos_session_id,code.base_code,this.pos.config.id]);
          }finally{suppressPriceCache=false;}
          product=result?.['product.product']?.[0];
          if(product?.product_template_variant_value_ids?.length)await this.pos.processProductAttributes();
        }else product=await barcode.apply(this,args);
        if(product){
          normalizeProducts([product.raw]);
          recentBarcodeIds.delete(product.id);recentBarcodeIds.add(product.id);
          while(recentBarcodeIds.size>16)recentBarcodeIds.delete(recentBarcodeIds.values().next().value);
          await this.pos._loadMissingPricelistItems([product]);
          if(suppressed&&priceRebuildCount===beforeRebuilds)rebuildPrices?.(this.pos,[product]);
          pruneWithHysteresis(PRUNE_HYSTERESIS);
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
          const key=canonical([domain,currentContext(),localReady()?diskCatalog.info().generation:null]),now=Date.now();
          let firstPageRows;
          let total=this.liteCount?.key===key&&now-this.liteCount.time<30000?this.liteCount.total:null;
          const count=async(fresh=false)=>{
            if(localReady()&&localDomain('product.product',domain)){
              try{
              lastInteraction=Date.now();
              const localKey=canonical([domain,currentContext(),diskCatalog.info().generation]);
              let total=fresh?undefined:countCache.get(localKey);
              if(total===undefined){
                // Count and collect the first page in one bounded scan.
                if(requestedPage===0&&!fresh){
                  const found=await diskCatalog.scan('product.product',domain,{count:true,collect:state.pageSize});
                  total=found.total;firstPageRows=found.rows;
                }else total=await diskCatalog.scan('product.product',domain,{count:true});
                countCache.set(localKey,total);while(countCache.size>32)countCache.delete(countCache.keys().next().value);
              }
              this.liteCount={key,time:Date.now(),total};return total;
              }catch(error){state.catalog={...state.catalog,stage:'error',error:String(error)};}
            }
            const cacheKey=canonical(['count',domain,currentContext()]);
            const cached=fresh?null:await catalogCache?.get(cacheKey);
            if(cached){this.liteCount={key,time:cached.time,total:cached.total};return cached.total;}
            const value=await this.pos.data.orm.silent.call('product.product','search_count',[domain],{context:rpcContext});
            if(!Number.isSafeInteger(value)||value<0)fail('Invalid product count.');
            this.liteCount={key,time:Date.now(),total:value};
            await catalogCache?.put(cacheKey,{time:this.liteCount.time,total:value});return value;
          };
          if(total===null)total=await count();
          if(generation!==this.liteGeneration)return [];
          const sameQuery=this.liteActiveQuery===key;
          const makePlan=adjacent=>pagination.plan({total,size:state.pageSize,current:priorPage,target:direction==='last'?Math.max(0,pagination.pages(total,state.pageSize)-1):requestedPage,firstId:this.litePage.firstId,lastId:this.litePage.lastId,adjacent});
          let plan=makePlan(sameQuery&&(direction==='next'||direction==='previous'));
          const fetchPage=async()=>{
            if(!total)return [];
            if(firstPageRows&&localReady()&&key===canonical([domain,currentContext(),diskCatalog.info().generation])&&plan.offset===0&&!plan.boundary&&plan.order==='id asc'){
              lastInteraction=Date.now();
              const localGen=diskCatalog.info().generation;
              const rows=firstPageRows;firstPageRows=null;
              normalizeProducts(rows);markProducts(rows);
              const data=await this.pos.data.missingRecursive({'product.product':rows});
              const loaded=this.pos.models.loadData(data)['product.product']||[];
              markHydrated(loaded,localReady()&&diskCatalog.info().generation===localGen?localGen:null);
              return loaded;
            }
            const pageDomain=plan.boundary?[...domain,plan.boundary]:domain;
            const result=await this.pos.data.searchRead('product.product',pageDomain,fields('product.product'),{limit:plan.limit,offset:plan.offset,order:plan.order,context:{bin_size:true,display_default_code:false}});
            if(plan.reverse)result.reverse();return result;
          };
          let rows=await fetchPage();
          if(generation!==this.liteGeneration)return [];
          // A catalog can change while browsing. Recount once if a formerly
          // valid page has disappeared, then clamp to the new last page.
          if(!rows.length&&total){
            total=await count(true);plan=makePlan(false);rows=await fetchPage();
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
        let toolbar,statusTimer,readyShownAt;
        const refreshView=()=>this.loadProductFromDB(this.litePage.page).catch(()=>{});
        owl.onMounted(()=>{
          refreshCatalogView=refreshView;
          toolbar=pagination.toolbar(target=>{if(!this.litePage.busy)this.loadProductFromDB(target).catch(()=>{});});
          const pane=document.querySelector('.product-screen .rightpane > .position-relative');
          if(pane){pane.append(toolbar.root);pane.classList.add('pos-lite-paged');}
          else document.querySelector('.product-list')?.insertAdjacentElement('afterend',toolbar.root);
          toolbar.update(this.litePage,state.pageSize);
          const syncStatus=document.createElement('span');syncStatus.className='pl-sync';syncStatus.setAttribute('role','status');toolbar.root.append(syncStatus);
          const updateStatus=()=>{const sync=state.catalog;const ready=sync?.stage==='ready'&&localReady();if(ready&&readyShownAt===undefined)readyShownAt=Date.now();if(!ready)readyShownAt=undefined;syncStatus.hidden=ready&&Date.now()-readyShownAt>=5000;syncStatus.textContent=!sync?'Katalog: server':sync.stage==='ready'&&localReady()?'Katalog lokal siap':sync.stage==='syncing'?`Sinkronisasi katalog: ${sync.products||0}${sync.total?' / '+sync.total:''} produk`:sync.stage==='reload'?'Perubahan pengaturan · muat ulang POS':sync.stage==='waiting'?'Menunggu sinkronisasi katalog':localReady()?'Katalog lokal · pembaruan tertunda':'Katalog: server · sinkronisasi tertunda';syncStatus.title=sync?.error||'';};
          updateStatus();statusTimer=setInterval(updateStatus,1000);
        });
        owl.useEffect(()=>{
          toolbar?.update(this.litePage,state.pageSize);
        },()=>[this.litePage.page,this.litePage.total,this.litePage.busy,this.litePage.ids]);
        owl.onWillUnmount(()=>{if(refreshCatalogView===refreshView)refreshCatalogView=null;clearTimeout(timer);clearInterval(statusTimer);this.liteGeneration++;toolbar?.root.closest('.pos-lite-paged')?.classList.remove('pos-lite-paged');toolbar?.root.remove();visibleIds.clear();});
      };
    }
  }

  state.inspect=()=>({stage:state.stage,products:service?.models?.['product.product']?.getAll().length,rules:service?.models?.['product.pricelist.item']?.getAll().length,orders:service?.models?.['pos.order']?.getAll().length,cache:catalogCache?.stats,catalog:state.catalog,heap:performance.memory?.usedJSHeapSize});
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
