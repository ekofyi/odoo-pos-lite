import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
export async function run({context,write,rawDir,origin}) {
 const rpc=async(model,method,args=[],kwargs={})=>{
  const st=Date.now();const res=await context.request.post(`${origin}/web/dataset/call_kw/${model}/${method}`,{data:{id:1,jsonrpc:'2.0',method:'call',params:{model,method,args,kwargs}},timeout:60000});
  const body=await res.body();const data=JSON.parse(body);if(data.error)throw new Error(data.error.data?.message||data.error.message);return {result:data.result,bytes:body.length,ms:Date.now()-st};
 };
 const source=fs.readFileSync('extension/pos-lite.js','utf8');
 const bootstrapModels=JSON.parse(source.match(/const bootstrapModels = (\[[^;]+\]);/)[1].replaceAll("'",'"'));
 const schemaSource=fs.readFileSync('extension/schema.js','utf8');
 const metadata={};vm.runInNewContext(schemaSource,metadata);const schema=metadata.__POS_LITE_SCHEMA__;
 const report=[];
 for(const [id,session]of [[46,7773],[47,7761],[59,7774]]){
  const r=await rpc('pos.session','load_data',[session,bootstrapModels]);const c=r.result['pos.config'].data[0];
  const diffs=[];
  for(const[m,v]of Object.entries(r.result))if(JSON.stringify(v.relations)!==JSON.stringify(schema[m]?.relations)||JSON.stringify(v.fields)!==JSON.stringify(schema[m]?.fields))diffs.push(m);
  const row={config:id,returnedConfig:c.id,bytes:r.bytes,ms:r.ms,models:Object.keys(r.result).length,metadataDifferences:diffs,orderCount:r.result['pos.order'].data.length,orderLineCount:r.result['pos.order.line'].data.length,employeeCount:r.result['hr.employee']?.data.length,pricelists:c.available_pricelist_ids,defaultPricelist:c.pricelist_id,specialProducts:r.result['pos.session'].data[0]._pos_special_products_ids,hasTaxDefaults:Object.hasOwn(c,'_product_default_values')};
  report.push(row);write('register-bootstrap-check',row);
 }
 const p=await rpc('product.pricelist','read',[[1,9,10],['id','currency_id','company_id']],{load:false});
 const rules=await rpc('product.pricelist.item','search_read',[],{domain:[['pricelist_id','=',10]],fields:['id','pricelist_id','base','base_pricelist_id','compute_price','product_id','product_tmpl_id','categ_id'],limit:10,load:false});
 write('additional-pricelist',{pricelists:p.result,sampleRules:rules.result});
 const tip=await rpc('product.product','read',[[238801],['id','available_in_pos','sale_ok','active','company_id']],{load:false});
 write('tip-product-check',{products:tip.result});
 fs.writeFileSync(path.join(rawDir,'register-bootstrap-check.json'),JSON.stringify({report,pricelists:p.result,rules:rules.result,tip:tip.result},null,2),{mode:0o600});
}
