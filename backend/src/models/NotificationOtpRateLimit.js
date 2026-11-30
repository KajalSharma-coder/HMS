const mongoose=require('mongoose')
const schema=new mongoose.Schema({key:{type:String,required:true,unique:true},hospital:{type:mongoose.Schema.Types.ObjectId,ref:'Hospital',required:true},count:{type:Number,default:0},expiresAt:{type:Date,required:true,expires:0}},{versionKey:false})
module.exports=mongoose.models.NotificationOtpRateLimit||mongoose.model('NotificationOtpRateLimit',schema)
