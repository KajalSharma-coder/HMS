const mongoose=require('mongoose')
const schema=new mongoose.Schema({eventId:{type:String,required:true,unique:true},provider:{type:String,enum:['meta','msg91','resend'],required:true},processedAt:{type:Date,default:Date.now},outcome:{type:String,default:'processed'}},{versionKey:false})
module.exports=mongoose.models.NotificationWebhookEvent||mongoose.model('NotificationWebhookEvent',schema)
