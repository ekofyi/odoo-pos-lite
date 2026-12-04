/** UI-only read verification. Run after the user has entered the cashier PIN. */
export async function run({context,write,rawDir}) {
 const page=context.pages().find(p=>p.url().includes('/pos/ui'));
 if(!page)throw new Error('Open the POS first.');
 const input=page.getByPlaceholder('Search products...',{exact:true});
 if(!await input.count()){write('cashier-login-required',{});return;}
 await input.fill('');
 const next=page.getByRole('button',{name:'Berikutnya',exact:true});
 const samples=[];
 await page.waitForFunction(()=>document.querySelector('.pos-lite-pagination')?.textContent.includes('Halaman 1'),{},{timeout:20000});
 for(let i=0;i<6;i++){
  await next.click();
  await page.waitForFunction(n=>document.querySelector('.pos-lite-pagination')?.textContent.includes('Halaman '+n),i+2,{timeout:20000});
  samples.push(await page.evaluate(()=>({stats:__POS_LITE__.inspect(),label:document.querySelector('.pos-lite-pagination')?.textContent,names:[...document.querySelectorAll('.product-name')].slice(0,2).map(e=>e.textContent)})));
 }
 if(samples.some(s=>s.stats.products>200))throw new Error('Cache exceeded limit with no order products.');
 write('pagination-verification',{samples});
 await page.getByRole('button',{name:'Sebelumnya',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.pos-lite-pagination')?.textContent.includes('Halaman 6'),{},{timeout:20000});
 await input.fill('SUSU');
 await page.waitForFunction(()=>document.querySelector('.pos-lite-pagination')?.textContent.includes('Halaman 1')&&[...document.querySelectorAll('.product-name')].some(e=>e.textContent.includes('SUSU')),{},{timeout:20000});
 write('search-verification',await page.evaluate(()=>({stats:__POS_LITE__.inspect(),names:[...document.querySelectorAll('.product-name')].slice(0,4).map(e=>e.textContent)})));
 await input.fill('');
 await page.getByRole('button',{name:'13-DRINK',exact:true}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('.product-name')].some(e=>e.textContent.includes('BUAVITA')),{},{timeout:20000});
 write('category-verification',await page.evaluate(()=>({stats:__POS_LITE__.inspect(),names:[...document.querySelectorAll('.product-name')].slice(0,4).map(e=>e.textContent)})));
 await page.screenshot({path:rawDir+'/preview.png'});
}
