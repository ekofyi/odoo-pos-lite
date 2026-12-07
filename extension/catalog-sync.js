/* A refresh checks membership/write_date; unchanged products are copied on disk. */
(() => {
  'use strict';
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function refresh({catalog,orm,domain,fields,initial,pricelistIds,normalize,onProgress,context={},guard={},active=()=>true,idle=()=>false}){
    const size=200,status={stage:'syncing',products:0,total:0,downloaded:0,model:'product.product'};
    const update=values=>{Object.assign(status,values);onProgress({...status});};
    const checkActive=()=>{if(!active())throw Error('Sinkronisasi dibatalkan karena halaman/konteks berubah');};
    const waitForIdle=async()=>{
      checkActive();while(idle()){await pause(100);checkActive();}
    };
    const read=async(model,filter,names)=>{
      await waitForIdle();
      const rows=await orm.silent.searchRead(model,filter,names,{limit:size,order:'id asc',load:false,context:{...context,bin_size:true,display_default_code:false,active_test:false}});
      checkActive();
      if(rows.length>size)throw Error('Server mengembalikan batch melebihi batas');
      return rows;
    };
    async function stream(model,filter,names,process=rows=>rows){
      let after=0;
      while(true){
        const rows=await read(model,[...filter,['id','>',after]],names);
        if(rows.some((row,index)=>!Number.isSafeInteger(row.id)||row.id<=(index?rows[index-1].id:after)))throw Error('Urutan batch katalog tidak valid');
        const data=await process(rows);await waitForIdle();await catalog.put(model,data);
        if(rows.length<size)break;
        after=rows.at(-1).id;await pause(25);
      }
    }
    const fingerprint=async()=>{
      const result=[];
      for(const model of guard.models||['pos.config','account.tax','uom.uom','product.category','pos.category','loyalty.program','loyalty.rule','loyalty.reward']){
        if(!guard.models&&!initial[model]?.length)continue;
        let after=0;
        while(true){
          const filter=model==='pos.config'?[['id','in',initial[model].map(row=>row.id)]]:[];
          const rows=await read(model,[...filter,['id','>',after]],['id','write_date']);
          result.push([model,rows]);
          if(rows.length<size)break;
          after=rows.at(-1).id;
          if(result.length>100)throw Error('Referensi pengaturan melampaui batas');
        }
      }
      return JSON.stringify(result);
    };
    const generation=await catalog.begin();
    try{
      const signature=await fingerprint();
      if(guard.value&&guard.value!==signature){guard.changed=true;throw Error('Pengaturan pajak/kategori/loyalty berubah; muat ulang POS');}
      guard.value=signature;
      await waitForIdle();
      update({total:await orm.silent.call('product.product','search_count',[domain],{context})});
      await stream('product.product',domain,['id','write_date','product_tmpl_id'],async summaries=>{
        const templateIds=[...new Set(summaries.map(row=>row.product_tmpl_id).filter(Boolean))];
        const templates=templateIds.length?await read('product.template',[['id','in',templateIds]],['id','write_date']):[];
        const templateDates=new Map(templates.map(row=>[row.id,row.write_date]));
        const previous=await catalog.readIds('product.product',summaries.map(row=>row.id));
        const byId=new Map(previous.map(row=>[row.id,row]));
        const changed=summaries.filter(row=>!byId.has(row.id)||row.write_date!==byId.get(row.id).write_date||templateDates.get(row.product_tmpl_id)!==byId.get(row.id)._lite_template_write_date);
        let fresh=[];
        if(changed.length)fresh=await read('product.product',[...domain,['id','in',changed.map(row=>row.id)]],[...new Set([...fields('product.product'),'sale_ok','company_id'])]);
        normalize(fresh);for(const row of fresh)row._lite_template_write_date=templateDates.get(row.product_tmpl_id);
        const downloaded=new Map(fresh.map(row=>[row.id,row]));
        const result=summaries.flatMap(row=>downloaded.has(row.id)?[downloaded.get(row.id)]:changed.some(item=>item.id===row.id)?[]:[byId.get(row.id)]);
        update({products:status.products+result.length,downloaded:status.downloaded+fresh.length});
        return result;
      });
      // Native loaders may require tip/reward products outside the sale catalog.
      // Keep them for dependency reads; the catalog domain filters the UI list.
      const initialProducts=initial['product.product']||[];
      for(let offset=0;offset<initialProducts.length;offset+=size){
        const ids=initialProducts.slice(offset,offset+size).map(row=>row.id);
        const present=new Set((await catalog.readIds('product.product',ids,generation)).map(row=>row.id));
        const missing=ids.filter(id=>!present.has(id));
        if(missing.length){const extras=await read('product.product',[['id','in',missing]],[...new Set([...fields('product.product'),'sale_ok','company_id'])]);normalize(extras);await waitForIdle();await catalog.put('product.product',extras);}
      }
      const references=['product.category','pos.category','product.tag','product.combo','product.combo.item'];
      for(const model of references){
        update({model});await stream(model,[],fields(model));
      }
      // Existing tax/uom/pricelist records come from the validated bootstrap.
      for(const model of ['account.tax','account.tax.group','uom.uom','uom.category'])if(initial[model])await catalog.put(model,initial[model]);
      const done=new Set();let pending=[...pricelistIds];
      while(pending.length){
        if(done.size+pending.length>100)throw Error('Terlalu banyak dependensi pricelist');
        const current=pending;pending=[];for(const id of current)done.add(id);
        const lists=await read('product.pricelist',[['id','in',current]],fields('product.pricelist'));
        if(lists.length!==current.length)throw Error('Pricelist tidak dapat diakses');
        await catalog.put('product.pricelist',lists);update({model:'product.pricelist.item'});
        const next=new Set();
        await stream('product.pricelist.item',[['pricelist_id','in',current]],[...new Set([...fields('product.pricelist.item'),'applied_on'])],rows=>{
          for(const row of rows)if(row.base==='pricelist'&&row.base_pricelist_id&&!done.has(row.base_pricelist_id))next.add(row.base_pricelist_id);
          return rows;
        });pending=[...next];
      }
      // Packaging lookup only covers products in this register's sale domain.
      update({model:'product.packaging'});
      await stream('product.packaging',domain.map(([name,op,value])=>['product_id.'+name,op,value]),fields('product.packaging'));
      if(await fingerprint()!==signature){guard.changed=true;throw Error('Pengaturan berubah selama sinkronisasi; muat ulang POS');}
      checkActive();const manifest=await catalog.commit();
      update({stage:'ready',time:manifest.time,model:null});return status;
    }catch(error){await catalog.abort().catch(()=>{});update({stage:guard.changed?'reload':'error',error:String(error)});throw error;}
  }
  globalThis.__POS_LITE_CATALOG_SYNC__={refresh};
})();
