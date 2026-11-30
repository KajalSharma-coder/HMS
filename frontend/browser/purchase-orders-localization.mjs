import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url)),base='http://127.0.0.1:5196',hospitalId='po-localization-hospital'
const statuses=['draft','submitted','partially_received','received','cancelled','awaiting_review']
const statusRows=statuses.map((status,index)=>({_id:`status-${index}`,orderNumber:`ST-${index}`,status,supplier:{name:'Stored Supplier'},items:[]}))
const order=(id,status)=>({_id:id,orderNumber:id,supplier:{name:'Stored Supplier'},items:[],status})
const json=(body,status=200)=>({status,contentType:'application/json',body:JSON.stringify(body)})
async function startServer(){const s=spawn(process.execPath,[path.join(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5196','--strictPort'],{cwd:root,stdio:'ignore',windowsHide:true});const start=Date.now();while(Date.now()-start<20000){try{if((await fetch(`${base}/src/main.jsx`)).ok)return s}catch{}await new Promise(r=>setTimeout(r,150))}throw Error('Vite startup timeout')}
const labels={en:['Draft','Submitted','Partially Received','Received','Cancelled','awaiting_review'],hi:['मसौदा','जमा किया गया','आंशिक रूप से प्राप्त','प्राप्त','रद्द','awaiting_review']}
const messages={en:{nav:'Purchase Orders',cancel:'Cancel order',first:'Cancel this purchase order?',second:'Cancel this purchase order before receipt?',success:'Purchase order cancelled.'},hi:{nav:'खरीद आदेश',cancel:'आदेश रद्द करें',first:'इस खरीद आदेश को रद्द करें?',second:'प्राप्ति से पहले इस खरीद आदेश को रद्द करें?',success:'खरीद आदेश रद्द किया गया।'}}

test('Purchase Order statuses and both cancellation dialogs render and behave in English/Hindi', {timeout:180000}, async()=>{
 const server=await startServer(),browser=await chromium.launch({headless:true}),shots=path.join(root,'test-results','phase8a','suppliers-purchase-orders');await fs.mkdir(shots,{recursive:true})
 try{for(const language of ['en','hi'])for(const mode of ['light','dark'])for(const width of [1440,390]){
  const context=await browser.newContext({viewport:{width,height:width<500?844:1000}});await context.addInitScript(({hospitalId,language,mode})=>localStorage.setItem(`hms-customization:${hospitalId}`,JSON.stringify({theme:'care-teal',layout:'classic-sidebar',mode,language,defaultLanguage:'en'})),{hospitalId,language,mode})
  const page=await context.newPage();let orders=[order('PO-DRAFT','draft'),order('PO-SUBMITTED','submitted'),order('PO-FAIL','submitted'),...statusRows];let cancelRequests=0,failNext=false,listGets=0
  await page.route('**/api/v1/**',async route=>{const req=route.request(),ep=new URL(req.url()).pathname.replace('/api/v1',''),user={id:'po-admin',name:'PO Admin',role:'hospital_admin',hospital:{id:hospitalId,name:'Example Hospital',settings:{timezone:'Asia/Kolkata',currency:'INR'}},permissions:['purchase:view','purchase:manage','purchase:approve']};if(ep==='/auth/me')return route.fulfill(json({success:true,data:{user}}));if(ep.includes('/appearance'))return route.fulfill(json({success:true,data:{appearance:{theme:'care-teal',layout:'classic-sidebar',language},defaults:{theme:'care-teal',layout:'classic-sidebar',language:'en'},availableThemes:['care-teal'],availableLayouts:['classic-sidebar']}}));if(ep==='/operations/purchase-orders'&&req.method()==='GET'){listGets++;return route.fulfill(json({success:true,items:orders,total:orders.length,limit:100}))}if(ep==='/operations/suppliers'||ep==='/operations/warehouses'||ep==='/operations/medicines'||ep==='/operations/stock'||ep==='/operations/inventory-items')return route.fulfill(json({success:true,items:[]}));if(ep.endsWith('/cancel')){cancelRequests++;if(failNext){failNext=false;return route.fulfill(json({success:false,message:'Received orders cannot be cancelled'},409))}const id=ep.split('/').at(-2);orders=orders.map(x=>x._id===id?{...x,status:'cancelled'}:x);return route.fulfill(json({success:true,item:orders.find(x=>x._id===id)}))}return route.fulfill(json({success:true,data:{},items:[],total:0}))})
  await page.goto(`${base}/dashboard`);await page.setViewportSize({width:1440,height:1000});await page.getByRole('button',{name:messages[language].nav,exact:true}).click();await page.getByRole('heading',{name:messages[language].nav,exact:true}).waitFor();await page.setViewportSize({width,height:width<500?844:1000})
  for(const label of labels[language])assert.ok(await page.getByText(label,{exact:false}).count()>0,`missing ${language} status ${label}`)
  const workflow=()=>page.locator('section.panel').last();const row=(id)=>workflow().locator('div').filter({hasText:id}).filter({hasText:'Stored Supplier'}).last();
  for(const [id,dialogMessage] of [['PO-DRAFT',messages[language].first],['PO-SUBMITTED',messages[language].second]]){
   if(await page.getByText(messages[language].success,{exact:true}).count())await page.getByText(messages[language].success,{exact:true}).waitFor({state:'hidden',timeout:6000})
   // Cancel choice must leave status and request count unchanged.
   let dialogText='';const beforeDismissRequests=cancelRequests;page.once('dialog',async d=>{dialogText=d.message();await d.dismiss()});await row(id).getByRole('button',{name:messages[language].cancel,exact:true}).click();assert.equal(dialogText,dialogMessage);assert.equal(cancelRequests,beforeDismissRequests);assert.ok(await page.getByText(new RegExp(`${id}.*${id==='PO-DRAFT'?'draft':'submitted'}`,'i')).count()>0);assert.equal(await page.getByText(messages[language].success,{exact:true}).count(),0)
   // Confirm success produces one request, reload and localized toast.
   const beforeGets=listGets,beforeConfirmRequests=cancelRequests;page.once('dialog',async d=>{dialogText=d.message();await d.accept()});await row(id).getByRole('button',{name:messages[language].cancel,exact:true}).click();assert.equal(dialogText,dialogMessage);await page.getByText(messages[language].success,{exact:true}).waitFor();assert.equal(cancelRequests,beforeConfirmRequests+1);assert.ok(listGets>beforeGets);assert.ok(await page.getByText(new RegExp(`${id}.*${language==='hi'?'रद्द':'cancelled'}`,'i')).count()>0)
   await page.screenshot({path:path.join(shots,`cancel-success-${id}-${language}-${mode}-${width}.png`),fullPage:true})
  }
  // Failure path on a fresh submitted row: alert uses the translated fallback and no success toast is emitted.
  if(await page.getByText(messages[language].success,{exact:true}).count())await page.getByText(messages[language].success,{exact:true}).waitFor({state:'hidden',timeout:6000});failNext=true;page.once('dialog',async d=>d.accept());const beforeFail=cancelRequests;await row('PO-FAIL').getByRole('button',{name:messages[language].cancel,exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(cancelRequests,beforeFail+1);assert.equal(await page.getByText(messages[language].success,{exact:true}).count(),0);assert.ok(await page.getByText(new RegExp(`PO-FAIL.*${language==='hi'?'जमा किया गया':'submitted'}`,'i')).count()>0)
  await page.screenshot({path:path.join(shots,`cancel-failure-${language}-${mode}-${width}.png`),fullPage:true});assert.ok(await page.locator('html').evaluate(el=>el.scrollWidth<=innerWidth+1));await context.close()
 }}finally{await browser.close();server.kill()}
})
