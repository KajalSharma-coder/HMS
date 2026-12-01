const crypto=require('node:crypto')
const mongoose=require('mongoose')
const Hospital=require('../models/Hospital')
const Patient=require('../models/Patient')
const NotificationOtp=require('../models/NotificationOtp')
const NotificationOtpRateLimit=require('../models/NotificationOtpRateLimit')
function secret(){return process.env.OTP_HASH_SECRET||process.env.JWT_SECRET||'local-otp-secret-must-be-configured'}
function hmac(value){return crypto.createHmac('sha256',secret()).update(String(value)).digest('hex')}
function generateCode(){return String(crypto.randomInt(0,1000000)).padStart(6,'0')}
function safeEqual(a,b){const x=Buffer.from(a||'','hex'),y=Buffer.from(b||'','hex');return x.length===y.length&&crypto.timingSafeEqual(x,y)}
async function consumeRate(hospitalId,identity,windowMs,limit,now){const bucket=Math.floor(now.getTime()/windowMs),key=hmac(`${hospitalId}:${identity}:${windowMs}:${bucket}`);try{await NotificationOtpRateLimit.findOneAndUpdate({key,count:{$lt:limit}},{$inc:{count:1},$setOnInsert:{hospital:hospitalId,expiresAt:new Date((bucket+2)*windowMs)}},{upsert:true,new:true});return true}catch(error){if(error.code===11000)return false;throw error}}
async function sendCode(patient,code){if(process.env.NODE_ENV==='production'&&process.env.NOTIFICATION_DELIVERY_MODE!=='live')throw new Error('OTP provider is not configured for production');if(process.env.NOTIFICATION_DELIVERY_MODE!=='live')return {provider:'mock',id:`mock_${crypto.randomUUID()}`};if(!process.env.MSG91_AUTH_KEY||!process.env.MSG91_OTP_TEMPLATE_ID)throw new Error('OTP provider is not configured');const mobile=patient.mobile.replace(/\D/g,'');const response=await fetch('https://control.msg91.com/api/v5/flow',{method:'POST',headers:{authkey:process.env.MSG91_AUTH_KEY,'Content-Type':'application/json',accept:'application/json'},body:JSON.stringify({template_id:process.env.MSG91_OTP_TEMPLATE_ID,realTimeResponse:'1',recipients:[{mobiles:mobile,VAR1:code}]}),signal:AbortSignal.timeout(8000)});const payload=await response.json().catch(()=>({}));if(!response.ok||payload.hasError)throw new Error('OTP delivery unavailable');return {provider:'msg91',id:payload.message||payload.message_uuid||''}}
async function requestOtp({hospitalId,patientId,mobile,dateOfBirth,age,ip,deliver=sendCode}){
 const hospital=await Hospital.findOne({_id:hospitalId,isActive:true}).select('_id');const patient=hospital&&await Patient.findOne({hospital:hospitalId,patientId:String(patientId||'').toUpperCase(),mobile,isActive:true}).select('_id mobile dateOfBirth age')
 const matches=patient&&(dateOfBirth?patient.dateOfBirth&&new Date(patient.dateOfBirth).toISOString().slice(0,10)===new Date(dateOfBirth).toISOString().slice(0,10):patient.age===Number(age));const challengeId=crypto.randomUUID()
 if(!matches)return {challengeId,issued:false}
 const now=new Date(),phoneHash=hmac(`${hospitalId}:${patient.mobile}`),ipHash=hmac(ip||'unknown'),allowed=await consumeRate(hospitalId,`ip:${ipHash}`,60*60_000,8,now)&&await consumeRate(hospitalId,`phone:${phoneHash}`,60*60_000,3,now)&&await consumeRate(hospitalId,`patient:${patient._id}`,60_000,1,now)
 if(!allowed){const current=await NotificationOtp.findOne({hospital:hospitalId,patient:patient._id,status:'pending',expiresAt:{$gt:now}}).select('_id');return {challengeId:current?._id||challengeId,issued:false,limited:true}}
 await NotificationOtp.updateMany({hospital:hospitalId,patient:patient._id,status:'pending'},{$set:{status:'expired'}})
 const code=generateCode(),ttl=Math.min(10,Math.max(2,Number(process.env.PATIENT_OTP_TTL_MINUTES)||5));let record
 try{record=await NotificationOtp.create({_id:challengeId,hospital:hospitalId,patient:patient._id,phoneHash,ipHash,codeHash:hmac(`${challengeId}:${code}`),expiresAt:new Date(now.getTime()+ttl*60_000)})}catch(error){if(error.code===11000)return {challengeId,issued:false,limited:true};throw error}
 try{await deliver(patient,code);return {challengeId,issued:true,mockCode:process.env.NODE_ENV!=='production'&&process.env.NOTIFICATION_DELIVERY_MODE!=='live'?code:undefined}}catch(error){await NotificationOtp.updateOne({_id:record._id,status:'pending'},{$set:{status:'expired'}});return {challengeId,issued:false,deliveryFailed:true}}
}
async function verifyOtp({challengeId,code,hospitalId}){
 for(let retry=0;retry<6;retry++){
  const filter={_id:challengeId,status:'pending',expiresAt:{$gt:new Date()},attempts:{$lt:5},...(hospitalId?{hospital:hospitalId}:{})},record=await NotificationOtp.findOne(filter).select('+codeHash');if(!record)return null
  const candidate=hmac(`${challengeId}:${String(code||'')}`)
  if(!safeEqual(record.codeHash,candidate)){const nextAttempts=record.attempts+1,updated=await NotificationOtp.findOneAndUpdate({...filter,attempts:record.attempts,codeHash:record.codeHash},{$inc:{attempts:1},...(nextAttempts>=5?{$set:{status:'locked'}}:{})},{new:true}).select('attempts');if(updated)return null;continue}
  return NotificationOtp.findOneAndUpdate({...filter,attempts:record.attempts,codeHash:record.codeHash},{$set:{status:'verified',consumedAt:new Date()},$inc:{attempts:1}},{new:true}).select('patient hospital')
 }
 return null
}
async function requestRegistrationOtp({hospitalId,mobile,ip,deliver=sendCode}){
 const hospital=await Hospital.findOne({_id:hospitalId,isActive:true}).select('_id');if(!hospital)return {challengeId:crypto.randomUUID(),issued:false}
 const now=new Date(),phoneHash=hmac(`${hospitalId}:${mobile}`),ipHash=hmac(ip||'unknown')
 const allowed=await consumeRate(hospitalId,`ip:${ipHash}`,60*60_000,8,now)&&await consumeRate(hospitalId,`reg-phone:${phoneHash}`,60*60_000,5,now)&&await consumeRate(hospitalId,`reg-cool:${phoneHash}`,60_000,1,now)
 if(!allowed){const current=await NotificationOtp.findOne({hospital:hospitalId,phoneHash,status:'pending',expiresAt:{$gt:now}}).select('_id');return {challengeId:current?._id||crypto.randomUUID(),issued:false,limited:true}}
 await NotificationOtp.updateMany({hospital:hospitalId,phoneHash,status:'pending'},{$set:{status:'expired'}})
 const challengeId=crypto.randomUUID(),code=generateCode(),ttl=Math.min(10,Math.max(2,Number(process.env.PATIENT_OTP_TTL_MINUTES)||5))
 let record
 try{record=await NotificationOtp.create({_id:challengeId,hospital:hospitalId,patient:new mongoose.Types.ObjectId(),phoneHash,ipHash,codeHash:hmac(`${challengeId}:${code}`),expiresAt:new Date(now.getTime()+ttl*60_000)})}catch(error){if(error.code===11000)return {challengeId,issued:false,limited:true};throw error}
 try{await deliver({mobile},code);return {challengeId,issued:true,mockCode:process.env.NODE_ENV!=='production'&&process.env.NOTIFICATION_DELIVERY_MODE!=='live'?code:undefined}}catch(error){await NotificationOtp.updateOne({_id:record._id,status:'pending'},{$set:{status:'expired'}});return {challengeId,issued:false,deliveryFailed:true}}
}
module.exports={requestOtp,requestRegistrationOtp,verifyOtp,generateCode,hmac,sendCode}
