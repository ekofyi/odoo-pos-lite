import fs from 'node:fs';
import path from 'node:path';
export async function run({context,write,rawDir,origin}) {
 const rpc=async(model,method,args=[],kwargs={})=>{
  const res=await context.request.post(`${origin}/web/dataset/call_kw/${model}/${method}`,{data:{id:1,jsonrpc:'2.0',method:'call',params:{model,method,args,kwargs}},timeout:60000});
  const data=await res.json();if(data.error)throw new Error(data.error.data?.message||data.error.message);return data.result;
 };
 const version=await context.request.post(origin+'/web/webclient/version_info',{data:{id:1,jsonrpc:'2.0',method:'call',params:{}}});
 write('odoo-version',await version.json());
 const definitions=await rpc('pos.config','fields_get',[],{attributes:['string','type','relation','required','readonly','selection','help']});
 fs.writeFileSync(path.join(rawDir,'pos-config-fields.json'),JSON.stringify(definitions,null,2),{mode:0o600});
 const groups={};for(const[k,v]of Object.entries(definitions)){const key=v.relation||v.type;(groups[key]??=[]).push(k);}
 write('register-field-map',{count:Object.keys(definitions).length,groups});
 try { const views=await rpc('pos.config','get_views',[],{views:[[false,'form']],options:{toolbar:false}});fs.writeFileSync(path.join(rawDir,'pos-config-view.json'),JSON.stringify(views),{mode:0o600});write('register-view',{viewKeys:Object.keys(views),archBytes:views.views?.form?.arch?.length});}catch(e){write('register-view-error',{message:String(e)});}
 const files=['addons/point_of_sale/models/pos_config.py','addons/point_of_sale/models/pos_session.py','addons/point_of_sale/models/product.py','addons/point_of_sale/models/pos_load_mixin.py','addons/point_of_sale/models/res_partner.py','addons/point_of_sale/models/product_pricelist.py','addons/pos_hr/models/pos_config.py','addons/pos_hr/models/hr_employee.py','addons/account/models/account_tax.py'];
 for(const file of files){const res=await context.request.get('https://raw.githubusercontent.com/odoo/odoo/18.0/'+file,{timeout:30000});if(res.ok()){const body=await res.body();fs.writeFileSync(path.join(rawDir,'odoo18-'+path.basename(file).replace('.py','')+'-'+file.split('/')[1]+'.py'),body,{mode:0o600});write('source-reference',{file,bytes:body.length});}else write('source-missing',{file,status:res.status()});}
}
