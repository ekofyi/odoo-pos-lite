import fs from 'node:fs';
import path from 'node:path';
export async function run({context,write,rawDir,origin}) {
 const rpc=async(model,method,args=[],kwargs={})=>{
  const res=await context.request.post(`${origin}/web/dataset/call_kw/${model}/${method}`,{data:{id:1,jsonrpc:'2.0',method:'call',params:{model,method,args,kwargs}},timeout:60000});
  const data=await res.json();if(data.error)throw new Error(data.error.data?.message||data.error.message);return data.result;
 };
 for(const file of ['addons/point_of_sale/models/account_fiscal_position.py','addons/point_of_sale/controllers/main.py']){
  const res=await context.request.get('https://raw.githubusercontent.com/odoo/odoo/18.0/'+file);
  if(res.ok())fs.writeFileSync(path.join(rawDir,'odoo18-'+path.basename(file)),await res.body(),{mode:0o600});
 }
 const models=['pos.config','res.company','account.tax','account.tax.group','account.cash.rounding','account.fiscal.position','account.fiscal.position.tax','ir.module.module'];
 const data=await rpc('pos.session','load_data',[6998,models]);
 fs.writeFileSync(path.join(rawDir,'reference-bootstrap.json'),JSON.stringify(data),{mode:0o600});
 write('reference-contract',{models:Object.fromEntries(Object.entries(data).map(([m,v])=>[m,{rows:v.data?.length,error:!!v.error}])),taxTypes:[...new Set(data['account.tax'].data.map(t=>t.amount_type))],fiscalPositions:data['account.fiscal.position'].data.map(p=>({id:p.id,hasMap:!!p.tax_map})),companyCurrency:data['res.company'].data.map(c=>({id:c.id,currency:c.currency_id})),modules:data['ir.module.module'].data.map(m=>m.name)});
 const company=await rpc('res.company','search_read',[],{domain:[],fields:['id','parent_id','currency_id'],limit:100,load:false});
 write('company-structure',{companies:company});
 const all=await rpc('pos.config','search_read',[],{domain:[],fields:['id','name','current_session_id','company_id','currency_id','use_pricelist','available_pricelist_ids','pricelist_id','module_pos_hr','iface_tipproduct','tip_product_id'],limit:100,load:false});
 fs.writeFileSync(path.join(rawDir,'registers-current.json'),JSON.stringify(all),{mode:0o600});
 write('register-count',{total:all.length,withSession:all.filter(c=>c.current_session_id).length});
}
