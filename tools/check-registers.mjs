import fs from 'node:fs';
import path from 'node:path';
export async function run({context,write,rawDir,origin}) {
 const rpc=async(model,method,args=[],kwargs={})=>{
  const res=await context.request.post(`${origin}/web/dataset/call_kw/${model}/${method}`,{data:{id:1,jsonrpc:'2.0',method:'call',params:{model,method,args,kwargs}},timeout:60000});
  const result=await res.json();if(result.error)throw new Error(result.error.data?.message||result.error.message);return result.result;
 };
 const defs=await rpc('pos.config','fields_get',[],{attributes:['type','relation']});
 const wanted=['id','name','company_id','currency_id','picking_type_id','pricelist_id','available_pricelist_ids','use_pricelist','limit_categories','iface_available_categ_ids','module_pos_hr','module_pos_restaurant','module_pos_discount','module_pos_loyalty','module_pos_sale','iface_tax_included','cash_control','cash_rounding','rounding_method','only_round_cash_method','iface_tipproduct','tip_product_id','down_payment_product_id','current_session_id','current_session_state','iface_printers','printer_ids','iface_fiscal_data_module','pos_session_state','active','is_order_printer','use_proxy','iface_scan_via_proxy','iface_electronic_scale','iface_payment_terminal','restrict_price_control','tax_regime_selection','fiscal_position_ids','default_fiscal_position_id','basic_employee_ids','advanced_employee_ids','trusted_config_ids','limited_products_loading','limited_products_amount'];
 const fields=wanted.filter(f=>defs[f]);
 const configs=await rpc('pos.config','search_read',[],{domain:[],fields,limit:100,order:'id asc',load:false});
 const base=configs.find(c=>c.id===60);
 const ignored=new Set(['id','name','current_session_id','current_session_state','pos_session_state']);
 const comparisons=configs.map(c=>({id:c.id,name:c.name,session:c.current_session_id,differences:Object.fromEntries(fields.filter(f=>!ignored.has(f)&&JSON.stringify(c[f])!==JSON.stringify(base?.[f])).map(f=>[f,{base:base?.[f],value:c[f]}]))}));
 const sessionIds=configs.map(c=>c.current_session_id).filter(Number.isInteger);
 const sessions=sessionIds.length?await rpc('pos.session','read',[sessionIds,['id','config_id','state']],{load:false}):[];
 const report={base,fields,configs,comparisons,sessions,unsupportedFields:wanted.filter(f=>!defs[f])};
 fs.writeFileSync(path.join(rawDir,'register-compatibility.json'),JSON.stringify(report,null,2),{mode:0o600});
 write('register-compatibility',{count:configs.length,base,comparisons,sessions});
}
