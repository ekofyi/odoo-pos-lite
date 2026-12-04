import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
export async function run({context,write,rawDir,origin}) {
 const rpc=async(model,method,args=[],kwargs={})=>{
  const started=Date.now();const res=await context.request.post(`${origin}/web/dataset/call_kw/${model}/${method}`,{data:{id:1,jsonrpc:'2.0',method:'call',params:{model,method,args,kwargs}},timeout:60000});
  const body=await res.body();const data=JSON.parse(body);if(data.error)throw new Error(data.error.data?.message||data.error.message);return {data:data.result,bytes:body.length,ms:Date.now()-started};
 };
 const configs=(await rpc('pos.config','search_read',[],{domain:[],fields:['id','name','current_session_id','company_id','currency_id','use_pricelist','module_pos_hr','iface_tipproduct','tip_product_id'],limit:100,load:false})).data;
 const source=fs.readFileSync('extension/pos-lite.js','utf8'),schema=fs.readFileSync('extension/schema.js','utf8');
 const report=[];
 for(const config of configs.filter(c=>c.current_session_id)){
  const requests=[];
  class PosData {}
  const sandbox={location:{pathname:'/pos/ui',search:'?config_id='+config.id},URLSearchParams,performance,setTimeout,console,odoo:{pos_session_id:config.current_session_id,define(name,deps,factory){factory(()=>({}));}}};
  vm.createContext(sandbox);vm.runInContext(schema,sandbox);vm.runInContext(source,sandbox);
  sandbox.odoo.define('@point_of_sale/app/models/data_service',[],()=>({PosData}));
  const orm={call:async(model,method,args)=>{if(model!=='pos.session'||method!=='load_data')throw new Error('Non-read RPC');const r=await rpc(model,method,args);requests.push({model,method,bytes:r.bytes,ms:r.ms});return r.data;},silent:{searchRead:async(model,domain,fields,options)=>{
   if(!(options?.limit>0&&options.limit<=100))throw new Error('Unbounded read');
   const r=await rpc(model,'search_read',[],{domain,fields,...options});requests.push({model,rows:r.data.length,bytes:r.bytes,limit:options.limit});return r.data;
  }}};
  const service=new PosData();service.orm=orm;
  try {
   const result=await service.loadInitialData();
   const products=result['product.product'].data,lines=result['pos.order.line'].data;
   const missingProducts=lines.filter(l=>!products.some(p=>p.id===l.product_id)).map(l=>l.product_id);
   const special=result['pos.session'].data[0]._pos_special_products_ids||[];
   const specialMissing=[...special,config.tip_product_id].filter(Boolean).filter(id=>!products.some(p=>p.id===id));
   const c=result['pos.config'].data[0];
   const row={config:config.id,name:config.name,session:config.current_session_id,ok:!missingProducts.length&&!specialMissing.length,products:products.length,catalog:sandbox.__POS_LITE__.catalogIds.length,rules:result['product.pricelist.item'].data.length,pricelists:result['product.pricelist'].data.map(p=>p.id),defaultPricelist:c.pricelist_id,employees:result['hr.employee'].data.length,orders:result['pos.order'].data.length,lines:lines.length,missingProducts,specialMissing,requests:requests.length,bootstrapBytes:requests[0].bytes,totalBytes:requests.reduce((s,r)=>s+r.bytes,0),maxPageRows:Math.max(...requests.map(r=>r.rows||0)),maxResponseBytes:Math.max(...requests.map(r=>r.bytes))};
   report.push(row);write('universal-bootstrap',row);
   fs.writeFileSync(path.join(rawDir,'universal-bootstrap-'+config.id+'.json'),JSON.stringify(result),{mode:0o600});
  }catch(error){const row={config:config.id,ok:false,error:String(error),requests:requests.length};report.push(row);write('universal-bootstrap',row);}
 }
 fs.writeFileSync(path.join(rawDir,'universal-register-report.json'),JSON.stringify({report,withoutSession:configs.filter(c=>!c.current_session_id).map(c=>({id:c.id,name:c.name,usePricelist:c.use_pricelist,hr:c.module_pos_hr}))},null,2),{mode:0o600});
}
