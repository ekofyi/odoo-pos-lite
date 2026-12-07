/* Persistent catalog generations. Only a bounded page is materialized in RAM. */
(() => {
  'use strict';
  const json = value => JSON.parse(JSON.stringify(value));
  async function open({scope, match, prepare, maxAge=Infinity, maxBytes=150*1024*1024}) {
    if(!globalThis.indexedDB || !globalThis.crypto?.subtle || !globalThis.navigator?.locks)return null;
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(scope));
    const key=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open('odoo-pos-lite-catalog-v1',1);
      let expired=false;
      const timer=setTimeout(()=>{expired=true;reject(Error('Penyimpanan katalog tidak tersedia'));},1500);
      request.onupgradeneeded=()=>{
        const rows=request.result.createObjectStore('rows',{keyPath:['generation','model','id']});
        rows.createIndex('model',['generation','model']);
        rows.createIndex('barcode',['generation','model','barcode']);
        rows.createIndex('generation','generation');
        request.result.createObjectStore('manifests',{keyPath:'key'});
      };
      request.onsuccess=()=>{clearTimeout(timer);if(expired){request.result.close();return;}resolve(request.result);};
      request.onerror=()=>{clearTimeout(timer);reject(request.error);};
      request.onblocked=()=>{clearTimeout(timer);expired=true;reject(Error('Penyimpanan katalog sedang digunakan'));};
    });
    let closed=false, manifest,releaseSnapshot;
    const close=()=>{closed=true;releaseSnapshot?.();releaseSnapshot=null;db.close();};
    db.onversionchange=close;
    const txRequest=(store,mode,action)=>new Promise((resolve,reject)=>{
      const tx=db.transaction(store,mode),request=action(tx.objectStore(store));
      tx.oncomplete=()=>resolve(request?.result);
      tx.onerror=tx.onabort=()=>reject(tx.error||Error('Penyimpanan katalog gagal'));
    });
    // Hold a shared lock for this tab's snapshot. Other tabs may publish a new
    // generation, but cannot collect the one this page still uses.
    async function adopt(next){
      let release;
      if(next)await new Promise((resolve,reject)=>{
        navigator.locks.request('pos-lite-generation:'+next.generation,{mode:'shared'},async()=>{
          const held=new Promise(done=>{release=done;});resolve();await held;
        }).catch(reject);
      });
      releaseSnapshot?.();releaseSnapshot=release;manifest=next;
    }
    await navigator.locks.request('odoo-pos-lite-catalog-sync',async()=>{
      await adopt(await txRequest('manifests','readonly',store=>store.get(key)));
    });
    let building=null;
    function ready(){return !closed&&manifest&&Date.now()>=manifest.time&&Date.now()-manifest.time<maxAge;}
    async function readIds(model,ids,generation=manifest?.generation){
      if(!generation)return [];
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('rows','readonly'),store=tx.objectStore('rows'),result=[];
        for(const id of ids){const r=store.get([generation,model,id]);r.onsuccess=()=>{if(r.result)result.push(r.result.data);};}
        tx.oncomplete=()=>resolve(result);tx.onerror=tx.onabort=()=>reject(tx.error);
      });
    }
    async function scan(model,domain,{offset=0,limit=60,order='id asc',count=false,collect=0,generation}={}){
      generation??=manifest?.generation;
      if(!generation)return count?(collect?{total:0,rows:[]}:0):[];
      const matches=prepare?prepare(domain):row=>match(row,domain);
      return new Promise((resolve,reject)=>{
        // One read transaction pins the generation until the entire query ends.
        const tx=db.transaction('rows','readonly'),store=tx.objectStore('rows');
        const result=[];let total=0,after,failed;
        const descending=order==='id desc';
        const consume=rows=>{
          try{
            for(const row of rows){
              if(matches(row.data)){
                if((!count&&total>=offset)||(count&&result.length<collect))result.push(row.data);
                total++;
                if(!count&&result.length>=limit)return;
              }
            }
            if(rows.length===200){after=rows.at(-1).id;next();}
          }catch(error){failed=error;tx.abort();}
        };
        const next=()=>{
          const lower=[generation,model],upper=[generation,model,[]];
          const bounds=IDBKeyRange.bound(descending?lower:(after===undefined?lower:[generation,model,after]),descending?(after===undefined?upper:[generation,model,after]):upper,!descending&&after!==undefined,descending&&after!==undefined);
          if(descending){
            const batch=[],request=store.openCursor(bounds,'prev');
            request.onsuccess=()=>{const cursor=request.result;if(cursor){batch.push(cursor.value);if(batch.length<200){cursor.continue();return;}}consume(batch);};
          }else{const request=store.getAll(bounds,200);request.onsuccess=()=>consume(request.result);}
        };
        next();
        tx.oncomplete=()=>resolve(count?(collect?{total,rows:result}:total):result);
        tx.onerror=tx.onabort=()=>reject(failed||tx.error||Error('Query katalog gagal'));
      });
    }

    async function barcode(code){
      if(!ready())return null;
      const generation=manifest.generation;
      let row=await txRequest('rows','readonly',store=>store.index('barcode').get([generation,'product.product',code]));
      if(row)return {'product.product':[row.data]};
      const packaging=await txRequest('rows','readonly',store=>store.index('barcode').get([generation,'product.packaging',code]));
      if(!packaging)return null;
      const products=await readIds('product.product',[packaging.data.product_id],generation);
      return products.length?{'product.product':products,'product.packaging':[packaging.data]}:null;
    }
    async function begin(){
      building={generation:key+':'+crypto.randomUUID(),bytes:0,counts:{}};
      return building.generation;
    }
    async function put(model,rows){
      if(!building)throw Error('Sinkronisasi belum dimulai');
      const data=json(rows);const bytes=new TextEncoder().encode(JSON.stringify(data)).byteLength;
      if(building.bytes+bytes>maxBytes)throw Error('Katalog melampaui batas penyimpanan 150 MiB');
      const generation=building.generation;
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('rows','readwrite'),store=tx.objectStore('rows');
        for(const row of data)store.put({generation,model,id:row.id,barcode:typeof row.barcode==='string'?row.barcode:'',data:row});
        tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);
      });
      building.bytes+=bytes;building.counts[model]=(building.counts[model]||0)+rows.length;
    }
    async function cleanup(){
      const manifests=await txRequest('manifests','readonly',store=>store.getAll());
      // Keep at most three recent identity scopes on this origin. Only complete
      // generations are visible; abandoned downloads are collected here too.
      const live=manifests.filter(row=>Date.now()-row.time<86400000).sort((a,b)=>b.time-a.time).slice(0,3);
      const generations=new Set(live.map(row=>row.generation));
      if(building)generations.add(building.generation);
      const stored=await new Promise((resolve,reject)=>{
        const tx=db.transaction('rows','readonly'),found=[];
        const request=tx.objectStore('rows').index('generation').openKeyCursor(null,'nextunique');
        request.onsuccess=()=>{const cursor=request.result;if(cursor){found.push(cursor.key);cursor.continue();}};
        tx.oncomplete=()=>resolve(found);tx.onerror=tx.onabort=()=>reject(tx.error);
      });
      for(const generation of stored){
        if(generations.has(generation))continue;
        await navigator.locks.request('pos-lite-generation:'+generation,{ifAvailable:true},async lock=>{
          if(lock)await txRequest('rows','readwrite',rows=>rows.delete(IDBKeyRange.bound([generation],[generation,[]])));
        });
      }
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('manifests','readwrite');
        for(const row of manifests)if(!live.some(item=>item.key===row.key))tx.objectStore('manifests').delete(row.key);
        tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);
      });
    }

    async function commit(metadata={}){
      if(!building)throw Error('Sinkronisasi belum dimulai');
      const next={key,...building,...metadata,time:Date.now()};
      await txRequest('manifests','readwrite',store=>store.put(next));
      await adopt(next);building=null;await cleanup();return manifest;
    }
    async function abort(){building=null;await cleanup();}
    return {ready,hasModel:model=>Object.hasOwn(manifest?.counts||{},model),readIds,scan,barcode,begin,put,commit,abort,lockKey:key,async reload(){await adopt(await txRequest('manifests','readonly',store=>store.get(key)));},info:()=>manifest,close};
  }
  globalThis.__POS_LITE_CATALOG__={open};
})();
