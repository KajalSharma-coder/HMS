const {Router}=require('express')
const crypto=require('node:crypto')
const {body,validationResult}=require('express-validator')
const {protect,requirePermission,requireRoles}=require('../middleware/auth')
const {resolveHospital,hospitalFilter}=require('../services/tenant')
const {eventCategory,renderTemplate,enqueueNotification,enqueueTestNotification,updateDelivery}=require('../services/notifications')
const {getProviderCapabilities,getWhatsAppConfig,resolveHospitalWhatsAppConfig,verifyHospitalWhatsAppWithMeta,isLiveWhatsAppEnabled,getResendConfig,getEmailQuotaSnapshot,maskPhone,isValidE164Phone}=require('../services/notificationProviders')
const {encryptSecret,decryptSecret}=require('../utils/secretCrypto')
const {listWhatsAppTemplateCatalog}=require('../services/defaultWhatsAppTemplates')
const {releaseDocumentForWhatsApp,getDocumentDeliveryStatus,resendDocumentNotification,verifySignedDocumentAccessToken}=require('../services/whatsappDocumentService')
const {isPushEnabled,getPublicVapidKey,registerPushSubscription,revokePushSubscription,sendWebPushNotification}=require('../services/webPush')
const Hospital=require('../models/Hospital')
const Patient=require('../models/Patient')
const Notification=require('../models/Notification')
const StaffNotification=require('../models/StaffNotification')
const PushSubscription=require('../models/PushSubscription')
const Template=require('../models/NotificationTemplate')
const Preference=require('../models/NotificationPreference')
const WebhookEvent=require('../models/NotificationWebhookEvent')
const AuditLog=require('../models/AuditLog')
const {requirePatientPortal}=require('../middleware/patientPortal')
const router=Router()
const patientRouter=Router()
const languages=['en','hi'],channels=['sms','whatsapp','email','push']
function validTemplate(bodyText,variables){try{renderTemplate(bodyText,variables,Object.fromEntries(variables.map(v=>[v,'Preview'])));return true}catch{return false}}
function verifyHmac(raw,provided,secret,prefix=''){if(!secret||!Buffer.isBuffer(raw))return false;let value=String(provided||'');if(prefix){if(!value.startsWith(prefix))return false;value=value.slice(prefix.length)}if(!/^[a-f\d]{64}$/i.test(value))return false;const expected=crypto.createHmac('sha256',secret).update(raw).digest(),supplied=Buffer.from(value,'hex');return supplied.length===expected.length&&crypto.timingSafeEqual(expected,supplied)}
router.get('/webhooks/meta',(req,res)=>{const mode=req.query['hub.mode'],token=req.query['hub.verify_token'],challenge=req.query['hub.challenge'];const waCfg=getWhatsAppConfig();if(mode==='subscribe'&&waCfg.webhookVerifyToken&&token===waCfg.webhookVerifyToken)return res.status(200).send(String(challenge||''));return res.sendStatus(403)})
router.post('/webhooks/meta',async(req,res)=>{const raw=req.body,signature=req.get('x-hub-signature-256');const waCfg=getWhatsAppConfig();if(!verifyHmac(raw,signature,waCfg.appSecret,'sha256='))return res.sendStatus(401);await handleWebhook('meta',raw,req,res)})
function verifyResendWebhookSignature({raw,svixId,svixTimestamp,svixSignature,secret}){
  if(!secret||!Buffer.isBuffer(raw)||!svixId||!svixTimestamp||!svixSignature)return false
  const ts=Number(svixTimestamp)
  if(!Number.isFinite(ts)||Math.abs(Math.floor(Date.now()/1000)-ts)>300)return false
  const rawSecret=String(secret).startsWith('whsec_')?String(secret).slice(6):String(secret)
  const key=Buffer.from(rawSecret,'base64')
  if(!key.length)return false
  const signedContent=`${svixId}.${svixTimestamp}.${raw.toString('utf8')}`
  const expected=crypto.createHmac('sha256',key).update(signedContent).digest()
  const parts=String(svixSignature).split(' ').map(s=>s.trim()).filter(Boolean)
  for(const part of parts){
    const [ver,sigB64]=part.split(',')
    if(ver!=='v1'||!sigB64)continue
    const supplied=Buffer.from(sigB64,'base64')
    if(supplied.length===expected.length&&crypto.timingSafeEqual(expected,supplied))return true
  }
  return false
}
router.post('/webhooks/resend',async(req,res)=>{
  const raw=req.body
  const cfg=getResendConfig()
  const svixId=req.get('svix-id')
  const svixTimestamp=req.get('svix-timestamp')
  const svixSignature=req.get('svix-signature')
  if(!verifyResendWebhookSignature({raw,svixId,svixTimestamp,svixSignature,secret:cfg.webhookSecret}))return res.sendStatus(401)
  let receipt
  try{
    const event=JSON.parse(raw.toString('utf8'))
    const eventType=String(event?.type||'').toLowerCase()
    const emailId=String(event?.data?.email_id||event?.data?.id||'')
    if(!eventType||!emailId)return res.status(400).json({success:false,message:'Invalid Resend webhook event'})
    const dedupeKey=svixId||crypto.createHash('sha256').update(raw).digest('hex')
    receipt=await WebhookEvent.create({eventId:`resend:${dedupeKey}`,provider:'resend'})
    const statusMap={'email.sent':'sent','email.delivered':'delivered','email.bounced':'bounced','email.complained':'complained','email.delivery_failed':'failed','email.failed':'failed'}
    const mapped=statusMap[eventType]
    if(mapped){
      const reason=event?.data?.bounce?.message||event?.data?.reason||''
      await updateDelivery(emailId,mapped,'resend',reason)
    }
    receipt.outcome='processed'
    await receipt.save()
    return res.sendStatus(200)
  }catch(error){
    if(error.code===11000)return res.sendStatus(200)
    if(receipt)await WebhookEvent.deleteOne({_id:receipt._id}).catch(()=>{})
    if(error instanceof SyntaxError)return res.status(400).json({success:false,message:'Invalid Resend webhook event'})
    console.error('Notification webhook processing failed (resend)')
    return res.sendStatus(500)
  }
})
router.post('/webhooks/msg91',(_req,res)=>res.status(503).json({success:false,message:'MSG91 delivery callbacks are disabled until their authentication contract is verified'}))
async function handleWebhook(provider,raw,req,res){let receipt;try{const event=JSON.parse(raw.toString('utf8'));if(provider!=='meta'||event?.object!=='whatsapp_business_account'||!Array.isArray(event.entry)||!event.entry.every(entry=>Array.isArray(entry.changes)&&entry.changes.every(change=>change.value&&typeof change.value==='object'&&(change.value.statuses===undefined||Array.isArray(change.value.statuses)))))return res.status(400).json({success:false,message:'Invalid provider event'});const eventId=req.get('x-provider-event-id')||crypto.createHash('sha256').update(raw).digest('hex');const changes=[];const phoneNumberIds=new Set();for(const entry of event.entry)for(const change of entry.changes){const pid=String(change.value?.metadata?.phone_number_id||'').trim();if(pid)phoneNumberIds.add(pid);for(const item of change.value.statuses||[])if(typeof item.id==='string'&&typeof item.status==='string')changes.push({ref:item.id,status:item.status.toLowerCase(),phoneNumberId:pid})}const matchedHospitals=phoneNumberIds.size?await Hospital.find({'settings.notifications.whatsappBusiness.phoneNumberId':{$in:[...phoneNumberIds]}}).select('_id settings.notifications.whatsappBusiness.phoneNumberId').lean():[];const hospByPhoneId=new Map(matchedHospitals.map(h=>[String(h.settings?.notifications?.whatsappBusiness?.phoneNumberId||''),h._id]));const firstPhoneId=[...phoneNumberIds][0]||'';const firstHospitalId=firstPhoneId?(hospByPhoneId.get(firstPhoneId)||null):null;receipt=await WebhookEvent.create({eventId:`${provider}:${eventId}`,provider,hospital:firstHospitalId,phoneNumberId:firstPhoneId});for(const item of changes){const status=item.status==='read'?'read':item.status==='delivered'?'delivered':['failed','undelivered','rejected'].includes(item.status)?'failed':['sent','accepted'].includes(item.status)?'sent':null;if(status){const targetHospitalId=item.phoneNumberId?hospByPhoneId.get(item.phoneNumberId):null;if(item.phoneNumberId&&!targetHospitalId)continue;await updateDelivery(item.ref,status,provider,'',targetHospitalId)}}receipt.outcome='processed';await receipt.save();return res.sendStatus(200)}catch(error){if(error.code===11000)return res.sendStatus(200);if(receipt)await WebhookEvent.deleteOne({_id:receipt._id}).catch(()=>{});if(error instanceof SyntaxError)return res.status(400).json({success:false,message:'Invalid provider event'});console.error(`Notification webhook processing failed (${provider})`);return res.sendStatus(500)}}
patientRouter.get('/:slug/preferences',requirePatientPortal,async(req,res,next)=>{try{const pref=await Preference.findOne({hospital:req.patientPortal.hospitalId,patient:req.patientPortal.patientId}).lean();return res.json({success:true,data:{preferences:pref||{sms:false,whatsapp:false,email:false,push:false,categories:{},language:'en'}}})}catch(e){next(e)}})
patientRouter.put('/:slug/preferences',requirePatientPortal,[body('sms').optional().isBoolean(),body('whatsapp').isBoolean(),body('whatsappOptOut').optional().isBoolean(),body('whatsappNumber').optional().isString().trim().isLength({max:24}),body('whatsappCountryCode').optional().isString().trim().isLength({max:8}),body('email').optional().isBoolean(),body('push').optional().isBoolean(),body('categories').isObject(),body('language').isIn(languages),...['appointments','tests','admission','discharge','payments','revisits'].map(k=>body(`categories.${k}`).isBoolean())],async(req,res,next)=>{try{if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Invalid communication preferences'});const patient=req.patientPortal.patientId,hospital=req.patientPortal.hospitalId,sms=Boolean(req.body.sms),whatsappOptOut=Boolean(req.body.whatsappOptOut),whatsapp=whatsappOptOut?false:Boolean(req.body.whatsapp),email=Boolean(req.body.email),push=req.body.push===undefined?undefined:Boolean(req.body.push),hasConsent=sms||whatsapp||email||Boolean(push);const countryCode=req.body.whatsappCountryCode||'+91';const waNum=String(req.body.whatsappNumber||'').trim();if(waNum&&!isValidE164Phone(waNum,countryCode))return res.status(400).json({success:false,message:'Invalid WhatsApp phone number'});const updateFields={sms,whatsapp,whatsappOptOut,whatsappOptOutAt:whatsappOptOut?new Date():null,email,categories:req.body.categories,language:req.body.language,consentSource:'patient_portal',consentedAt:hasConsent?new Date():null,updatedByPatientAt:new Date()};if(waNum){updateFields.whatsappNumber=waNum;updateFields.whatsappCountryCode=countryCode}if(push!==undefined)updateFields.push=push;const pref=await Preference.findOneAndUpdate({hospital,patient},{$set:updateFields},{returnDocument: 'after',upsert:true,setDefaultsOnInsert:true});const patientSync={whatsappOptOut,preferredLanguage:req.body.language};if(waNum){patientSync.whatsappNumber=waNum;patientSync.whatsappCountryCode=countryCode}await Patient.updateOne({_id:patient,hospital},{$set:patientSync});await AuditLog.create({hospital,action:'notifications.patient_consent.update',resource:'NotificationPreference',resourceId:String(pref._id),metadata:{sms:pref.sms,whatsapp:pref.whatsapp,whatsappOptOut:pref.whatsappOptOut,email:pref.email,push:pref.push,language:pref.language}});return res.json({success:true,data:{preferences:pref}})}catch(e){next(e)}})
patientRouter.get('/:slug/document-access/:token',requirePatientPortal,async(req,res,next)=>{try{const check=verifySignedDocumentAccessToken(req.params.token,req.patientPortal.hospitalId,{patientId:req.patientPortal.patientId});if(!check.valid)return res.status(403).json({success:false,message:check.reason||'Invalid or expired document link'});return res.json({success:true,data:{documentType:check.payload.t,documentId:check.payload.d,documentVersion:check.payload.v,expiresAt:new Date(check.payload.exp)}})}catch(e){next(e)}})
patientRouter.get('/:slug/history',requirePatientPortal,async(req,res,next)=>{try{const items=await Notification.find({hospital:req.patientPortal.hospitalId,patient:req.patientPortal.patientId}).select('channel eventType category referenceId targetUrl status createdAt statusUpdatedAt failureReason isTest').sort({createdAt:-1}).limit(100).lean();return res.json({success:true,data:{notifications:items}})}catch(e){next(e)}})
patientRouter.get('/:slug/push/status',requirePatientPortal,async(req,res,next)=>{try{const [hospital,subs]=await Promise.all([Hospital.findById(req.patientPortal.hospitalId).select('settings.notifications.pushEnabled').lean(),PushSubscription.find({hospital:req.patientPortal.hospitalId,subjectType:'patient',patient:req.patientPortal.patientId,isActive:true}).select('_id deviceLabel endpointHash lastUsedAt createdAt').sort({updatedAt:-1}).lean()]);return res.json({success:true,data:{pushAvailable:isPushEnabled(),hospitalPushEnabled:hospital?.settings?.notifications?.pushEnabled!==false,vapidPublicKey:getPublicVapidKey(),subscriptions:subs}})}catch(e){next(e)}})
patientRouter.post('/:slug/push/subscribe',requirePatientPortal,async(req,res,next)=>{try{const sub=await registerPushSubscription({hospitalId:req.patientPortal.hospitalId,subjectType:'patient',patientId:req.patientPortal.patientId,subscription:req.body?.subscription,deviceLabel:req.body?.deviceLabel,userAgent:req.get('user-agent')});await Preference.findOneAndUpdate({hospital:req.patientPortal.hospitalId,patient:req.patientPortal.patientId},{$set:{push:true,consentedAt:new Date(),updatedByPatientAt:new Date()},$setOnInsert:{categories:{appointments:true,tests:true,admission:true,discharge:true,payments:true,revisits:true}}},{upsert:true,setDefaultsOnInsert:true});return res.status(201).json({success:true,data:{subscription:{_id:sub._id,deviceLabel:sub.deviceLabel,isActive:sub.isActive}}})}catch(e){if(/Invalid|HTTPS|Private|not allowed|credentials/i.test(e.message))return res.status(400).json({success:false,message:e.message});next(e)}})
patientRouter.delete('/:slug/push/subscribe',requirePatientPortal,async(req,res,next)=>{try{await revokePushSubscription({hospitalId:req.patientPortal.hospitalId,subjectType:'patient',patientId:req.patientPortal.patientId,endpoint:req.body?.endpoint||req.query?.endpoint||'',subscriptionId:req.body?.subscriptionId||req.query?.subscriptionId||'',reason:'user_disabled'});const remaining=await PushSubscription.countDocuments({hospital:req.patientPortal.hospitalId,subjectType:'patient',patient:req.patientPortal.patientId,isActive:true});if(remaining===0)await Preference.updateOne({hospital:req.patientPortal.hospitalId,patient:req.patientPortal.patientId},{$set:{push:false}});return res.json({success:true,data:{remainingDevices:remaining}})}catch(e){next(e)}})
router.use('/portal',patientRouter)
router.use(protect)
function inboxQueryFor(req){
  if(req.user.role==='super_admin'||!req.user.hospital?._id)return null
  const hospital=req.user.hospital._id
  if(req.user.role==='doctor')return {hospital,recipientUser:req.user._id}
  const perms=req.user.effectivePermissions||[]
  const orClauses=[{recipientUser:req.user._id},{recipientUser:null,targetRoles:req.user.role}]
  if(req.user.role==='hospital_admin')orClauses.push({recipientUser:null})
  if(perms.includes('*'))orClauses.push({recipientUser:null})
  else if(perms.length)orClauses.push({recipientUser:null,requiredPermission:{$in:perms}})
  return {hospital,$or:orClauses}
}
router.get('/inbox',async(req,res,next)=>{try{const q=inboxQueryFor(req);if(!q)return res.json({success:true,data:{notifications:[],unreadCount:0}});const rows=await StaffNotification.find(q).sort({createdAt:-1}).limit(40).lean();const uid=String(req.user._id);const notifications=rows.map(r=>({...r,read:(r.readBy||[]).some(id=>String(id)===uid)}));const unreadCount=notifications.filter(n=>!n.read).length;return res.json({success:true,data:{notifications,unreadCount}})}catch(e){next(e)}})
router.patch('/inbox/read-all',async(req,res,next)=>{try{const q=inboxQueryFor(req);if(!q)return res.json({success:true});await StaffNotification.updateMany(q,{$addToSet:{readBy:req.user._id}});return res.json({success:true})}catch(e){next(e)}})
router.patch('/inbox/:id/read',async(req,res,next)=>{try{const q=inboxQueryFor(req);if(!q)return res.status(403).json({success:false,message:'Hospital workspace required'});const updated=await StaffNotification.findOneAndUpdate({_id:req.params.id,...q},{$addToSet:{readBy:req.user._id}},{returnDocument: 'after'});if(!updated)return res.status(404).json({success:false,message:'Notification not found'});return res.json({success:true,data:{id:updated._id,read:true}})}catch(e){next(e)}})
router.get('/push/status',async(req,res,next)=>{try{if(!req.user.hospital?._id)return res.json({success:true,data:{pushAvailable:isPushEnabled(),hospitalPushEnabled:false,vapidPublicKey:'',preferences:{push:false,categories:{staff:true}},subscriptions:[]}});const [hospital,pref,subs]=await Promise.all([Hospital.findById(req.user.hospital._id).select('settings.notifications.pushEnabled').lean(),Preference.findOne({hospital:req.user.hospital._id,staffUser:req.user._id}).lean(),PushSubscription.find({hospital:req.user.hospital._id,subjectType:'staff',staffUser:req.user._id,isActive:true}).select('_id deviceLabel endpointHash lastUsedAt createdAt').sort({updatedAt:-1}).lean()]);return res.json({success:true,data:{pushAvailable:isPushEnabled(),hospitalPushEnabled:hospital?.settings?.notifications?.pushEnabled!==false,vapidPublicKey:getPublicVapidKey(),preferences:pref||{push:false,categories:{staff:true},language:'en'},subscriptions:subs}})}catch(e){next(e)}})
router.post('/push/subscribe',async(req,res,next)=>{try{if(!req.user.hospital?._id)return res.status(403).json({success:false,message:'Hospital workspace required'});const sub=await registerPushSubscription({hospitalId:req.user.hospital._id,subjectType:'staff',staffUserId:req.user._id,subscription:req.body?.subscription,deviceLabel:req.body?.deviceLabel,userAgent:req.get('user-agent')});await Preference.findOneAndUpdate({hospital:req.user.hospital._id,staffUser:req.user._id},{$set:{push:true,consentedAt:new Date()},$setOnInsert:{categories:{staff:true}}},{upsert:true,setDefaultsOnInsert:true});return res.status(201).json({success:true,data:{subscription:{_id:sub._id,deviceLabel:sub.deviceLabel,isActive:sub.isActive}}})}catch(e){if(/Invalid|HTTPS|Private|not allowed|credentials/i.test(e.message))return res.status(400).json({success:false,message:e.message});next(e)}})
router.delete('/push/subscribe',async(req,res,next)=>{try{if(!req.user.hospital?._id)return res.json({success:true,data:{remainingDevices:0}});await revokePushSubscription({hospitalId:req.user.hospital._id,subjectType:'staff',staffUserId:req.user._id,endpoint:req.body?.endpoint||req.query?.endpoint||'',subscriptionId:req.body?.subscriptionId||req.query?.subscriptionId||'',reason:'user_disabled'});const remaining=await PushSubscription.countDocuments({hospital:req.user.hospital._id,subjectType:'staff',staffUser:req.user._id,isActive:true});if(remaining===0)await Preference.updateOne({hospital:req.user.hospital._id,staffUser:req.user._id},{$set:{push:false}});return res.json({success:true,data:{remainingDevices:remaining}})}catch(e){next(e)}})
router.put('/push/preferences',[body('push').optional().isBoolean(),body('staffCategory').optional().isBoolean(),body('language').optional().isIn(languages)],async(req,res,next)=>{try{if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Invalid notification preferences'});if(!req.user.hospital?._id)return res.status(403).json({success:false,message:'Hospital workspace required'});const update={};if(req.body.push!==undefined)update.push=Boolean(req.body.push);if(req.body.staffCategory!==undefined)update['categories.staff']=Boolean(req.body.staffCategory);if(req.body.language!==undefined)update.language=req.body.language;const pref=await Preference.findOneAndUpdate({hospital:req.user.hospital._id,staffUser:req.user._id},{$set:update},{returnDocument: 'after',upsert:true,setDefaultsOnInsert:true});return res.json({success:true,data:{preferences:pref}})}catch(e){next(e)}})
router.post('/push/test-self',requirePermission('notifications:manage'),async(req,res,next)=>{try{if(!req.user.hospital?._id)return res.status(403).json({success:false,message:'Hospital workspace required'});const result=await sendWebPushNotification({hospitalId:req.user.hospital._id,subjectType:'staff',staffUserId:req.user._id,payload:{title:'Careflow HMS',body:'Test notification from Hospital Settings. Mobile push is active.',tag:'careflow-test',url:'/?nav=Dashboard'}});return res.json({success:true,data:result})}catch(e){if(/No active push subscriptions/i.test(e.message))return res.status(400).json({success:false,message:e.message});next(e)}})
router.get('/dashboard',requirePermission('notifications:view'),async(req,res,next)=>{try{const filter=hospitalFilter(req,req.query.hospitalId);const rows=await Notification.aggregate([{$match:filter},{$group:{_id:'$status',count:{$sum:1}}}]);const counts=Object.fromEntries(rows.map(r=>[r._id,r.count]));const total=Object.values(counts).reduce((a,b)=>a+b,0),read=counts.read||0,delivered=(counts.delivered||0)+read;return res.json({success:true,data:{total,sent:counts.sent||0,delivered,read,failed:counts.failed||0,pending:(counts.queued||0)+(counts.processing||0),cancelled:counts.cancelled||0,deliveryRate:total?Math.round(delivered/total*100):0}})}catch(e){next(e)}})
router.get('/',requirePermission('notifications:view'),async(req,res,next)=>{try{const filter=hospitalFilter(req,req.query.hospitalId);if(req.query.channel&&channels.includes(req.query.channel))filter.channel=req.query.channel;if(req.query.status&&['queued','processing','sent','delivered','read','bounced','complained','failed','cancelled','skipped'].includes(req.query.status))filter.status=req.query.status;if(req.query.eventType)filter.eventType=String(req.query.eventType).slice(0,80);if(req.query.from||req.query.to){filter.createdAt={};if(req.query.from&&!Number.isNaN(Date.parse(req.query.from)))filter.createdAt.$gte=new Date(req.query.from);if(req.query.to&&!Number.isNaN(Date.parse(req.query.to)))filter.createdAt.$lte=new Date(req.query.to)}if(req.query.search){const s=String(req.query.search).trim().slice(0,50).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');const patients=await Patient.find({...hospitalFilter(req,req.query.hospitalId),patientId:new RegExp(s,'i')}).select('_id');filter.$or=[{_id:/^[a-f\d]{24}$/i.test(s)?s:null},{patient:{$in:patients.map(p=>p._id)}},{referenceId:new RegExp(s,'i')},{documentId:new RegExp(s,'i')},{renderedText:new RegExp(s,'i')}]}const page=Math.max(1,Number(req.query.page)||1),limit=Math.min(100,Math.max(1,Number(req.query.limit)||25));const [rawItems,total]=await Promise.all([Notification.find(filter).select('+recipientPhone -renderedText -templateParameters').populate('patient','patientId fullName').populate('staffUser','name employeeId').sort({createdAt:-1}).skip((page-1)*limit).limit(limit).lean(),Notification.countDocuments(filter)]);const items=rawItems.map(({recipientPhone,...rest})=>({...rest,maskedPhone:recipientPhone?maskPhone(recipientPhone):''}));return res.json({success:true,data:{notifications:items,pagination:{page,limit,total,pages:Math.ceil(total/limit)}}})}catch(e){next(e)}})
router.get('/status-by-reference',requirePermission('notifications:view'),async(req,res,next)=>{try{const scope=await resolveHospital(req,req.query.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error});const status=await getDocumentDeliveryStatus({hospitalId:scope.hospitalId,referenceId:req.query.referenceId||'',documentId:req.query.documentId||'',documentType:req.query.documentType||''});return res.json({success:true,data:{delivery:status}})}catch(e){next(e)}})
router.get('/whatsapp/templates/catalog',requirePermission('notifications:view'),(_req,res)=>res.json({success:true,data:{templates:listWhatsAppTemplateCatalog()}}))
router.get('/detail/:id',requirePermission('notifications:view'),async(req,res,next)=>{try{const notification=await Notification.findOne({_id:req.params.id,...hospitalFilter(req,req.query.hospitalId)}).select('+renderedText -recipientPhone +templateParameters').populate('patient','patientId fullName').lean();if(!notification)return res.status(404).json({success:false,message:'Notification not found'});return res.json({success:true,data:{notification}})}catch(e){next(e)}})
router.get('/templates/list',requirePermission('notifications:view'),async(req,res,next)=>{try{const scope=await resolveHospital(req,req.query.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error});const templates=await Template.find({hospital:scope.hospitalId}).sort({eventType:1,channel:1,language:1}).lean();return res.json({success:true,data:{templates:templates.map(({history,...t})=>t)}})}catch(e){next(e)}})
router.post('/templates',requirePermission('notifications:manage'),[body('eventType').isIn(Object.keys(eventCategory)),body('channel').isIn(channels),body('language').isIn(languages),body('subject').optional().isString().trim().isLength({max:200}),body('body').isString().trim().isLength({min:3,max:1000}),body('variables').isArray({max:12}),body('variables.*').isString(),body('essential').optional().isBoolean(),body('whatsappTemplateName').optional().matches(/^[a-z0-9_]{1,512}$/),body('msg91TemplateId').optional().isString().trim().isLength({max:120}),body('dltTemplateId').optional().isString().trim().isLength({max:120})],async(req,res,next)=>{try{if(!validationResult(req).isEmpty()||!validTemplate(req.body.body,req.body.variables))return res.status(400).json({success:false,message:'Template text or variables are invalid'});if(req.body.channel==='whatsapp'&&!req.body.whatsappTemplateName)return res.status(400).json({success:false,message:'Approved Meta template name is required for WhatsApp'});const scope=await resolveHospital(req,req.body.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error});const t=await Template.create({hospital:scope.hospitalId,eventType:req.body.eventType,channel:req.body.channel,language:req.body.language,subject:req.body.subject||'',body:req.body.body,variables:[...new Set(req.body.variables)],whatsappTemplateName:req.body.whatsappTemplateName||'',msg91TemplateId:req.body.msg91TemplateId||'',dltTemplateId:req.body.dltTemplateId||'',essential:Boolean(req.body.essential),active:false,updatedBy:req.user._id});await audit(req,'notifications.template.create',scope.hospitalId,t._id);return res.status(201).json({success:true,data:{template:t}})}catch(e){next(e)}})
router.put('/templates/:id',requirePermission('notifications:manage'),[body('subject').optional().isString().trim().isLength({max:200}),body('body').isString().trim().isLength({min:3,max:1000}),body('variables').isArray({max:12}),body('variables.*').isString(),body('whatsappTemplateName').optional().matches(/^[a-z0-9_]{1,512}$/),body('msg91TemplateId').optional().isString().trim().isLength({max:120}),body('dltTemplateId').optional().isString().trim().isLength({max:120})],async(req,res,next)=>{try{if(!validationResult(req).isEmpty()||!validTemplate(req.body.body,req.body.variables))return res.status(400).json({success:false,message:'Template text or variables are invalid'});const template=await Template.findOne({_id:req.params.id,...hospitalFilter(req,req.body.hospitalId)});if(!template)return res.status(404).json({success:false,message:'Template not found'});template.history.push({version:template.version,body:template.body,subject:template.subject,whatsappTemplateName:template.whatsappTemplateName,msg91TemplateId:template.msg91TemplateId,dltTemplateId:template.dltTemplateId,updatedBy:template.updatedBy,updatedAt:template.updatedAt});template.version+=1;if(req.body.subject!==undefined)template.subject=req.body.subject;template.body=req.body.body;template.variables=[...new Set(req.body.variables)];template.whatsappTemplateName=req.body.whatsappTemplateName||template.whatsappTemplateName;if(req.body.msg91TemplateId!==undefined)template.msg91TemplateId=req.body.msg91TemplateId;if(req.body.dltTemplateId!==undefined)template.dltTemplateId=req.body.dltTemplateId;template.updatedBy=req.user._id;await template.save();await audit(req,'notifications.template.update',template.hospital,template._id);return res.json({success:true,data:{template}})}catch(e){next(e)}})
router.patch('/templates/:id/active',requirePermission('notifications:manage'),[body('active').isBoolean()],async(req,res,next)=>{try{if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Invalid template status'});const template=await Template.findOne({_id:req.params.id,...hospitalFilter(req,req.body.hospitalId)});if(!template)return res.status(404).json({success:false,message:'Template not found'});if(req.body.active&&template.channel==='whatsapp'&&!template.whatsappTemplateName)return res.status(400).json({success:false,message:'Approved WhatsApp template name is required'});template.active=req.body.active;template.updatedBy=req.user._id;await template.save();await audit(req,'notifications.template.status',template.hospital,template._id);return res.json({success:true,data:{template}})}catch(e){next(e)}})
router.get('/settings/current',requirePermission('notifications:view'),async(req,res,next)=>{try{const scope=await resolveHospital(req,req.query.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error});const [hospital,quota]=await Promise.all([Hospital.findById(scope.hospitalId).select('settings.notifications').lean(),getEmailQuotaSnapshot()]);const n=hospital?.settings?.notifications||{};if(n.whatsappBusiness)delete n.whatsappBusiness.encryptedAccessToken;const hospitalWa=resolveHospitalWhatsAppConfig(hospital);const caps=getProviderCapabilities();const activeEmailProvider=caps.email.provider;const emailConfigured=(n.emailProvider==='mock')?false:caps.email.configured;return res.json({success:true,data:{settings:n,providerStatus:{mode:caps.mode,emailMode:caps.emailMode,whatsappMode:caps.whatsappMode,pushAvailable:isPushEnabled(),pushEnabled:n.pushEnabled!==false,sms:'inactive_optional',whatsapp:n.whatsappProvider==='meta'?(hospitalWa.connectionStatus==='connected'&&n.whatsappBusiness?.tokenConfigured?'configured':'missing_credentials'):'mock',hospitalWhatsapp:{connectionStatus:n.whatsappBusiness?.connectionStatus||'disconnected',tokenConfigured:Boolean(n.whatsappBusiness?.tokenConfigured),liveApproved:Boolean(n.whatsappBusiness?.liveApproved),templateApprovalStatus:n.whatsappBusiness?.templateApprovalStatus||'not_submitted',embeddedSignupStatus:n.whatsappBusiness?.embeddedSignupStatus||'not_started'},meta:caps.meta,email:(n.emailProvider||'mock')==='mock'?'mock':(emailConfigured?'configured':'missing_credentials'),emailProvider:activeEmailProvider,senderDomain:caps.email.senderDomain,fromEmail:caps.email.fromEmail,emailWebhookConfigured:caps.email.webhookConfigured,quota,smsOtp:'inactive_optional',whatsappOtp:caps.meta.otpConfigured?'configured':'missing_credentials',emailOtp:caps.email.otpConfigured?'configured':'missing_credentials',graphVersion:caps.meta.graphVersion}}})}catch(e){next(e)}})
router.post('/:id/retry',requirePermission('notifications:manage'),async(req,res,next)=>{try{const filter={_id:req.params.id,...hospitalFilter(req,req.body?.hospitalId||req.query.hospitalId),status:'failed'};const doc=await Notification.findOne(filter);if(!doc)return res.status(404).json({success:false,message:'Failed notification not found'});doc.status='queued';doc.nextAttemptAt=new Date();doc.failureReason='';doc.maxAttempts=Math.max(doc.maxAttempts||3,(doc.attemptCount||0)+1);doc.statusUpdatedAt=new Date();await doc.save();await audit(req,'notifications.retry',doc.hospital,doc._id);return res.json({success:true,data:{notification:{_id:doc._id,status:doc.status}}})}catch(e){next(e)}})
router.post('/:id/resend',requirePermission('notifications:manage'),async(req,res,next)=>{try{const scope=await resolveHospital(req,req.body?.hospitalId||req.query.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error});const existing=await Notification.findOne({_id:req.params.id,hospital:scope.hospitalId}).select('+recipientPhone +recipientEmail +renderedText +renderedSubject +templateParameters').lean();if(!existing)return res.status(404).json({success:false,message:'Notification not found'});if(existing.channel==='whatsapp'){const clone=await resendDocumentNotification({hospitalId:scope.hospitalId,notificationId:req.params.id,actorId:req.user._id});if(!clone)return res.status(404).json({success:false,message:'WhatsApp notification not found'});return res.status(201).json({success:true,data:{notification:{_id:clone._id,status:clone.status}}})}if(existing.channel==='email'){if(!existing.recipientEmail)return res.status(400).json({success:false,message:'Recipient email is unavailable for resend'});const clone=await Notification.create({hospital:scope.hospitalId,patient:existing.patient||null,staffUser:existing.staffUser||null,eventType:existing.eventType,category:existing.category||eventCategory[existing.eventType]||'payments',channel:'email',provider:existing.provider||'mock',language:existing.language||'en',template:existing.template||null,templateVersion:existing.templateVersion||1,recipientEmail:existing.recipientEmail,renderedSubject:existing.renderedSubject||'',renderedText:existing.renderedText||'',templateParameters:existing.templateParameters||{},documentType:existing.documentType||'',documentId:existing.documentId||'',documentVersion:existing.documentVersion||1,referenceId:existing.referenceId||'',deliveryMode:existing.deliveryMode||'',status:'queued',nextAttemptAt:new Date(),maxAttempts:existing.maxAttempts||3,idempotencyKey:`resend:${existing._id}:${Date.now()}:${crypto.randomUUID().slice(0,8)}`});await audit(req,'notifications.resend',scope.hospitalId,clone._id);return res.status(201).json({success:true,data:{notification:{_id:clone._id,status:clone.status}}})}return res.status(400).json({success:false,message:'Resend is supported for WhatsApp and Email notifications only'})}catch(e){next(e)}})
router.post('/documents/release',requirePermission('notifications:manage'),[body('documentType').isString().trim().notEmpty(),body('documentId').isString().trim().notEmpty(),body('releaseStatus').isString().trim().notEmpty(),body('patientId').optional({values:'falsy'}).isMongoId(),body('staffUserId').optional({values:'falsy'}).isMongoId(),body('title').optional().isString().trim().isLength({max:160}),body('documentVersion').optional().isInt({min:1,max:999})],async(req,res,next)=>{try{if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Invalid document release payload'});const scope=await resolveHospital(req,req.body.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error});const fileBuffer=req.body.fileBase64?Buffer.from(String(req.body.fileBase64),'base64'):null;const result=await releaseDocumentForWhatsApp({hospitalId:scope.hospitalId,patientId:req.body.patientId||null,staffUserId:req.body.staffUserId||null,documentType:req.body.documentType,documentId:req.body.documentId,documentVersion:Number(req.body.documentVersion||1),releaseStatus:req.body.releaseStatus,uploaderId:req.user._id,uploaderRole:req.user.role,uploaderPermissions:req.user.effectivePermissions||[],title:req.body.title||'',fileBuffer,mimeType:req.body.mimeType||'',filename:req.body.filename||'',variables:req.body.variables&&typeof req.body.variables==='object'?req.body.variables:{},forceDirectAttachment:Boolean(req.body.forceDirectAttachment)});return res.status(result.delivered?201:200).json({success:true,data:result})}catch(e){next(e)}})
router.put('/settings/current',requirePermission('notifications:manage'),[body('enabled').isBoolean(),body('smsEnabled').optional().isBoolean(),body('whatsappEnabled').isBoolean(),body('emailEnabled').optional().isBoolean(),body('pushEnabled').optional().isBoolean(),body('smsProvider').optional().isIn(['mock','msg91']),body('whatsappProvider').isIn(['mock','meta']),body('whatsappMode').optional().isIn(['secure_link','direct_attachment']),body('whatsappDirectAttachmentApproved').optional().isBoolean(),body('whatsappLinkExpiryHours').optional().isInt({min:1,max:720}),body('whatsappCategories').optional().isObject(),body('emailProvider').optional().isIn(['mock','smtp','resend','gmail_api']),...['appointments','tests','admission','discharge','payments','revisits'].map(k=>body(`categories.${k}`).isBoolean()),body('senderId').optional().isString().trim().isLength({max:20}).matches(/^[A-Za-z0-9]*$/),body('testRecipient').optional().isString().trim().matches(/^$|^\+?[\d\s().-]{7,24}$/),body('testEmail').optional({values:'falsy'}).isEmail().normalizeEmail(),body('defaultLanguage').isIn(languages),body('retryLimit').isInt({min:1,max:8}),body('appointmentReminderMinutes').isInt({min:0,max:10080}),body('secondaryReminderMinutes').optional().isInt({min:0,max:10080}),body('testBookingReminderMinutes').isInt({min:0,max:10080})],async(req,res,next)=>{try{if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Invalid notification settings'});const scope=await resolveHospital(req,req.body.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error});const hospital=await Hospital.findById(scope.hospitalId);const n=req.body;const waCats=n.whatsappCategories||{};const prevWaCats=hospital.settings?.notifications?.whatsappCategories||{};const prevWaBusiness=hospital.settings?.notifications?.whatsappBusiness?.toObject?.()||hospital.settings?.notifications?.whatsappBusiness||{};hospital.settings.notifications={enabled:n.enabled,smsEnabled:Boolean(n.smsEnabled),whatsappEnabled:n.whatsappEnabled,emailEnabled:Boolean(n.emailEnabled),pushEnabled:n.pushEnabled===undefined?true:Boolean(n.pushEnabled),smsProvider:n.smsProvider||'mock',whatsappProvider:n.whatsappProvider,whatsappMode:n.whatsappMode||hospital.settings?.notifications?.whatsappMode||'secure_link',whatsappDirectAttachmentApproved:n.whatsappDirectAttachmentApproved!==undefined?Boolean(n.whatsappDirectAttachmentApproved):Boolean(hospital.settings?.notifications?.whatsappDirectAttachmentApproved),whatsappLinkExpiryHours:n.whatsappLinkExpiryHours!==undefined?Number(n.whatsappLinkExpiryHours):Number(hospital.settings?.notifications?.whatsappLinkExpiryHours||72),whatsappCategories:Object.fromEntries(['prescriptions','labReports','appointments','billing','admissionDischarge','documents','employeeDuty','announcements','leaveAndTasks'].map(k=>[k,waCats[k]!==undefined?Boolean(waCats[k]):prevWaCats[k]!==false])),whatsappBusiness:prevWaBusiness,emailProvider:n.emailProvider||'mock',categories:Object.fromEntries(['appointments','tests','admission','discharge','payments','revisits'].map(k=>[k,n.categories[k]])),senderId:n.senderId||'',testRecipient:n.testRecipient||'',testEmail:n.testEmail||'',defaultLanguage:n.defaultLanguage,retryLimit:Number(n.retryLimit),appointmentReminderMinutes:Number(n.appointmentReminderMinutes),secondaryReminderMinutes:n.secondaryReminderMinutes===undefined?60:Number(n.secondaryReminderMinutes),testBookingReminderMinutes:Number(n.testBookingReminderMinutes)};await hospital.save();await audit(req,'notifications.settings.update',hospital._id,hospital._id);return res.json({success:true,data:{settings:hospital.settings.notifications}})}catch(e){next(e)}})
router.put('/whatsapp/account',requirePermission('notifications:manage'),[
  body('businessPhoneNumber').isString().trim().matches(/^\+?[1-9]\d{7,14}$/),
  body('wabaId').isString().trim().isLength({min:4,max:80}),
  body('phoneNumberId').isString().trim().isLength({min:4,max:80}),
  body('displayName').optional().isString().trim().isLength({max:120}),
  body('accessToken').optional().isString().trim().isLength({min:10,max:500}),
  body('templateApprovalStatus').optional().isIn(['not_submitted','pending','approved','rejected']),
  body('liveApproved').optional().isBoolean(),
],async(req,res,next)=>{
  try{
    if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Invalid WhatsApp Business Account details'})
    const scope=await resolveHospital(req,req.body.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error})
    const hospital=await Hospital.findById(scope.hospitalId).select('+settings.notifications.whatsappBusiness.encryptedAccessToken')
    const prev=hospital.settings?.notifications?.whatsappBusiness?.toObject?.()||{}
    const nextEncrypted=req.body.accessToken?encryptSecret(req.body.accessToken):prev.encryptedAccessToken||''
    const tokenConfigured=Boolean(nextEncrypted)
    const connectionStatus='pending_verification'
    hospital.settings.notifications=hospital.settings.notifications||{}
    hospital.settings.notifications.whatsappBusiness={
      ...prev,
      connectionStatus,
      businessPhoneNumber:req.body.businessPhoneNumber.trim(),
      wabaId:req.body.wabaId.trim(),
      phoneNumberId:req.body.phoneNumberId.trim(),
      displayName:String(req.body.displayName??prev.displayName??'').trim(),
      encryptedAccessToken:nextEncrypted,
      tokenConfigured,
      templateApprovalStatus:req.body.templateApprovalStatus||prev.templateApprovalStatus||'not_submitted',
      metaVerified:false,
      verificationError:'',
      liveApproved:false,
      embeddedSignupStatus:prev.embeddedSignupStatus||'not_started',
      lastVerifiedAt:null,
    }
    await hospital.save()
    await audit(req,'notifications.whatsapp.connect',hospital._id,hospital._id)
    const safeWb={...hospital.settings.notifications.whatsappBusiness.toObject?.()||hospital.settings.notifications.whatsappBusiness}
    delete safeWb.encryptedAccessToken
    return res.json({success:true,data:{whatsappBusiness:safeWb}})
  }catch(e){
    if(e.code===11000)return res.status(409).json({success:false,message:'This WhatsApp Phone Number ID is already connected to another hospital'})
    if(/WHATSAPP_CREDENTIAL_KEY/.test(e.message))return res.status(503).json({success:false,message:'WhatsApp credential encryption key is not configured on the server'})
    next(e)
  }
})

router.post('/whatsapp/verify',requirePermission('notifications:manage'),async(req,res,next)=>{
  try{
    const scope=await resolveHospital(req,req.body.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error})
    const hospital=await Hospital.findById(scope.hospitalId).select('+settings.notifications.whatsappBusiness.encryptedAccessToken')
    const wb=hospital?.settings?.notifications?.whatsappBusiness
    if(!wb||!wb.wabaId||!wb.phoneNumberId||!wb.encryptedAccessToken){
      return res.status(400).json({success:false,message:'Save hospital WABA ID, Phone Number ID, and access token before verifying'})
    }
    const accessToken=decryptSecret(wb.encryptedAccessToken)
    try{
      const verified=await verifyHospitalWhatsAppWithMeta({
        wabaId:wb.wabaId,
        phoneNumberId:wb.phoneNumberId,
        businessPhoneNumber:wb.businessPhoneNumber,
        accessToken,
      })
      wb.connectionStatus='connected'
      wb.metaVerified=true
      wb.verificationError=''
      wb.connectedAt=wb.connectedAt||new Date()
      wb.lastVerifiedAt=new Date()
      if(verified.verifiedName&&!wb.displayName)wb.displayName=verified.verifiedName
      await hospital.save()
      await audit(req,'notifications.whatsapp.verify',hospital._id,hospital._id)
      const safeWb={...wb.toObject?.()||wb};delete safeWb.encryptedAccessToken
      return res.json({success:true,data:{whatsappBusiness:safeWb}})
    }catch(metaErr){
      wb.connectionStatus='pending_verification'
      wb.metaVerified=false
      wb.liveApproved=false
      wb.verificationError=String(metaErr.message||'Meta verification failed').slice(0,240)
      await hospital.save()
      return res.status(400).json({success:false,message:wb.verificationError})
    }
  }catch(e){
    if(/WHATSAPP_CREDENTIAL_KEY/.test(e.message))return res.status(503).json({success:false,message:'WhatsApp credential encryption key is not configured on the server'})
    next(e)
  }
})

router.post('/whatsapp/live-approval',requirePermission('notifications:manage'),[body('liveApproved').isBoolean()],async(req,res,next)=>{
  try{
    if(req.user.role!=='super_admin')return res.status(403).json({success:false,message:'Only Super Admin can approve Live WhatsApp delivery'})
    if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Invalid approval payload'})
    const scope=await resolveHospital(req,req.body.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error})
    const hospital=await Hospital.findById(scope.hospitalId)
    const wb=hospital?.settings?.notifications?.whatsappBusiness
    if(req.body.liveApproved&&(!wb?.metaVerified||wb?.connectionStatus!=='connected')){
      return res.status(400).json({success:false,message:'Hospital WhatsApp account must be verified with Meta before approving live delivery'})
    }
    wb.liveApproved=Boolean(req.body.liveApproved)
    await hospital.save()
    await audit(req,'notifications.whatsapp.live_approval',hospital._id,hospital._id)
    return res.json({success:true,data:{liveApproved:wb.liveApproved}})
  }catch(e){next(e)}
})

router.post('/whatsapp/disconnect',requirePermission('notifications:manage'),async(req,res,next)=>{
  try{
    const scope=await resolveHospital(req,req.body.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error})
    const hospital=await Hospital.findById(scope.hospitalId).select('+settings.notifications.whatsappBusiness.encryptedAccessToken')
    const prev=hospital.settings?.notifications?.whatsappBusiness?.toObject?.()||{}
    hospital.settings.notifications=hospital.settings.notifications||{}
    hospital.settings.notifications.whatsappProvider='mock'
    hospital.settings.notifications.whatsappBusiness={
      ...prev,
      connectionStatus:'disconnected',
      encryptedAccessToken:'',
      tokenConfigured:false,
      liveApproved:false,
      disconnectedAt:new Date(),
    }
    await hospital.save()
    await audit(req,'notifications.whatsapp.disconnect',hospital._id,hospital._id)
    const safeWb={...hospital.settings.notifications.whatsappBusiness.toObject?.()||hospital.settings.notifications.whatsappBusiness}
    delete safeWb.encryptedAccessToken
    return res.json({success:true,data:{whatsappBusiness:safeWb}})
  }catch(e){next(e)}
})

router.post('/whatsapp/test-message',requirePermission('notifications:manage'),[
  body('recipientPhone').optional().isString().trim().matches(/^\+?[1-9]\d{7,14}$/),
  body('templateId').optional().isMongoId(),
],async(req,res,next)=>{
  try{
    if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Enter a valid E.164 WhatsApp recipient number'})
    const scope=await resolveHospital(req,req.body.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error})
    const hospital=await Hospital.findById(scope.hospitalId).select('+settings.notifications.whatsappBusiness.encryptedAccessToken')
    const wb=hospital?.settings?.notifications?.whatsappBusiness
    if(!wb||!wb.tokenConfigured||!['connected','pending_verification'].includes(wb.connectionStatus)){
      return res.status(400).json({success:false,message:'Save this hospital WhatsApp Business Account before sending a test message'})
    }
    const targetPhone=req.body.recipientPhone||hospital.settings?.notifications?.testRecipient
    if(!targetPhone||!isValidE164Phone(targetPhone))return res.status(400).json({success:false,message:'Configure a valid E.164 test WhatsApp recipient number first'})
    let tmpl=req.body.templateId?await Template.findOne({_id:req.body.templateId,hospital:scope.hospitalId,channel:'whatsapp'}):null
    if(!tmpl)tmpl=await Template.findOne({hospital:scope.hospitalId,channel:'whatsapp',active:true})
    const notification=await Notification.create({
      hospital:scope.hospitalId,
      recipientPhone:targetPhone,
      maskedPhone:maskPhone(targetPhone),
      channel:'whatsapp',
      eventType:tmpl?.eventType||'appointment_booked',
      category:'appointments',
      template:tmpl?._id||null,
      language:hospital.settings?.notifications?.defaultLanguage||'en',
      renderedText:`Test WhatsApp message from ${wb.displayName||hospital.name} (${wb.businessPhoneNumber||wb.phoneNumberId})`,
      idempotencyKey:`wa-test:${scope.hospitalId}:${crypto.randomUUID()}`,
      status:'queued',
      provider:'mock',
      maxAttempts:1,
      isTest:true,
    })
    await audit(req,'notifications.whatsapp.test',scope.hospitalId,notification._id)
    const saved=await Notification.findById(notification._id).select('-recipientPhone -renderedText -templateParameters').lean()
    return res.status(201).json({success:true,data:{notification:saved}})
  }catch(e){next(e)}
})

router.post('/test',requirePermission('notifications:manage'),[body('channel').isIn(channels),body('templateId').isMongoId()],async(req,res,next)=>{try{if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Select a valid test channel and template'});const scope=await resolveHospital(req,req.body.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error});const notification=await enqueueTestNotification(scope.hospitalId,req.body.channel,req.body.templateId);await audit(req,'notifications.test.queued',scope.hospitalId,notification._id);const saved=await Notification.findById(notification._id).select('-recipientPhone -renderedText -templateParameters').lean();return res.status(201).json({success:true,data:{notification:saved}})}catch(e){if(/Configure|Select|Template|Missing/.test(e.message))return res.status(400).json({success:false,message:e.message});next(e)}})

router.post('/billing/send-reminder', requirePermission('notifications:manage'), [
  body('patientId').isMongoId(),
  body('amount').isString().trim().isLength({ min: 1, max: 40 }),
  body('serviceName').optional().isString().trim().isLength({ max: 120 }),
  body('referenceId').optional().isString().trim().isLength({ max: 80 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Valid patientId and amount are required' })
    const scope = await resolveHospital(req, req.body.hospitalId)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const dayKey = new Date().toISOString().slice(0, 10)
    const refKey = String(req.body.referenceId || 'general').replace(/[^A-Za-z0-9_-]/g, '')
    const result = await enqueueNotification({
      hospitalId: scope.hospitalId,
      patientId: req.body.patientId,
      eventType: 'payment_reminder',
      idempotencyKey: `payment_reminder:${scope.hospitalId}:${req.body.patientId}:${refKey}:${dayKey}`,
      variables: {
        amount: req.body.amount,
        serviceName: req.body.serviceName || 'Hospital Balance',
        invoiceNumber: refKey,
      },
    })
    await audit(req, 'notifications.whatsapp.bill_reminder', scope.hospitalId, req.body.patientId)
    return res.status(201).json({ success: true, data: result })
  } catch (e) { return next(e) }
})

router.get('/whatsapp/super-admin-overview', requireRoles('super_admin'), async (_req, res, next) => {
  try {
    const waCfg = getWhatsAppConfig()
    const [hospitals, aggStats, recentFailed, auditHistory] = await Promise.all([
      Hospital.find({}).select('name code settings.notifications.whatsappEnabled settings.notifications.whatsappProvider settings.notifications.whatsappBusiness').sort({ name: 1 }).lean(),
      Notification.aggregate([
        { $match: { channel: 'whatsapp' } },
        {
          $group: {
            _id: '$hospital',
            total: { $sum: 1 },
            sent: { $sum: { $cond: [{ $eq: ['$status', 'sent'] }, 1, 0] } },
            delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
            read: { $sum: { $cond: [{ $eq: ['$status', 'read'] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
            pending: { $sum: { $cond: [{ $in: ['$status', ['queued', 'retrying', 'processing']] }, 1, 0] } },
          },
        },
      ]),
      Notification.find({ channel: 'whatsapp', status: 'failed' })
        .populate('hospital', 'name code')
        .select('hospital maskedPhone eventType failureReason attemptCount maxAttempts createdAt')
        .sort({ createdAt: -1 })
        .limit(25)
        .lean(),
      AuditLog.find({ action: /^notifications\.whatsapp\./ })
        .populate('hospital', 'name code')
        .populate('actor', 'name email role')
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
    ])

    const statsMap = new Map(aggStats.map((s) => [String(s._id), s]))
    const hospitalRows = hospitals.map((h) => {
      const wb = h.settings?.notifications?.whatsappBusiness || {}
      const st = statsMap.get(String(h._id)) || { total: 0, sent: 0, delivered: 0, read: 0, failed: 0, pending: 0 }
      return {
        hospitalId: String(h._id),
        name: h.name,
        code: h.code,
        whatsappEnabled: Boolean(h.settings?.notifications?.whatsappEnabled),
        provider: h.settings?.notifications?.whatsappProvider || 'mock',
        connectionStatus: wb.connectionStatus || 'disconnected',
        metaVerified: Boolean(wb.metaVerified),
        liveApproved: Boolean(wb.liveApproved),
        templateApprovalStatus: wb.templateApprovalStatus || 'not_submitted',
        displayName: wb.displayName || '',
        businessPhoneNumber: wb.businessPhoneNumber || '',
        wabaId: wb.wabaId || '',
        phoneNumberId: wb.phoneNumberId || '',
        tokenConfigured: Boolean(wb.tokenConfigured),
        stats: { total: st.total, sent: st.sent, delivered: st.delivered, read: st.read, failed: st.failed, pending: st.pending },
      }
    })

    const totals = hospitalRows.reduce((acc, row) => ({
      total: acc.total + row.stats.total,
      delivered: acc.delivered + row.stats.delivered,
      read: acc.read + row.stats.read,
      failed: acc.failed + row.stats.failed,
      connectedHospitals: acc.connectedHospitals + (row.connectionStatus !== 'disconnected' ? 1 : 0),
    }), { total: 0, delivered: 0, read: 0, failed: 0, connectedHospitals: 0 })

    return res.json({
      success: true,
      data: {
        integrationHealth: {
          credentialKeyConfigured: Boolean(String(process.env.WHATSAPP_CREDENTIAL_KEY || '').trim()),
          liveGloballyEnabled: isLiveWhatsAppEnabled(),
          metaWebhookConfigured: Boolean(waCfg.webhookVerifyToken && waCfg.appSecret),
          graphVersion: waCfg.graphVersion,
        },
        totals,
        hospitals: hospitalRows,
        recentFailed,
        auditHistory,
      },
    })
  } catch (e) { return next(e) }
})
async function audit(req,action,hospital,resourceId){await AuditLog.create({actor:req.user._id,hospital,action,resource:'Notification',resourceId:String(resourceId),ip:req.ip})}
module.exports=router
