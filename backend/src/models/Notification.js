const mongoose=require('mongoose')
const attemptSchema=new mongoose.Schema({at:{type:Date,default:Date.now},provider:String,status:{type:String,enum:['sent','delivered','failed']},providerReference:String,failureReason:String},{_id:false})
const schema=new mongoose.Schema({
 hospital:{type:mongoose.Schema.Types.ObjectId,ref:'Hospital',required:true,index:true},patient:{type:mongoose.Schema.Types.ObjectId,ref:'Patient',default:null,index:true},
 recipientPhone:{type:String,required:true,select:false},channel:{type:String,enum:['sms','whatsapp'],required:true,index:true},eventType:{type:String,required:true,index:true},category:{type:String,required:true},essential:{type:Boolean,default:false},
 template:{type:mongoose.Schema.Types.ObjectId,ref:'NotificationTemplate',default:null},templateVersion:{type:Number,default:1},language:{type:String,enum:['en','hi'],default:'en'},templateParameters:{type:[String],default:[],select:false},renderedText:{type:String,required:true,select:false},
 idempotencyKey:{type:String,required:true,unique:true},status:{type:String,enum:['queued','processing','sent','delivered','failed','cancelled'],default:'queued',index:true},provider:{type:String,default:'mock'},providerReference:{type:String,default:''},attemptCount:{type:Number,default:0},maxAttempts:{type:Number,default:3},nextAttemptAt:{type:Date,default:Date.now,index:true},lockedAt:{type:Date,default:null},isTest:{type:Boolean,default:false},failureReason:{type:String,default:''},attempts:{type:[attemptSchema],default:[]},statusUpdatedAt:{type:Date,default:Date.now}
},{timestamps:true})
schema.index({hospital:1,createdAt:-1});schema.index({status:1,nextAttemptAt:1,createdAt:1});schema.index({hospital:1,patient:1,createdAt:-1})
module.exports=mongoose.models.Notification||mongoose.model('Notification',schema)
