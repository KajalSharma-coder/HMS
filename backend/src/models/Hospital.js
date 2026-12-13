const mongoose = require('mongoose')
const crypto = require('node:crypto')
const portalAppearanceSchema = new mongoose.Schema({
  theme: { type: String, maxlength: 40, default: undefined },
  layout: { type: String, maxlength: 40, default: undefined },
  defaultLanguage: { type: String, enum: ['en', 'hi'], default: undefined },
}, { _id: false })
const appearancePortalSchema = new mongoose.Schema({
  draft: { type: portalAppearanceSchema, default: undefined },
  published: { type: portalAppearanceSchema, default: undefined },
}, { _id: false })
const hospitalSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  code: { type: String, required: true, trim: true, uppercase: true, unique: true, index: true },
  publicSlug: { type: String, trim: true, unique: true, sparse: true, index: true },
  logoUrl: { type: String, trim: true, maxlength: 1000, default: '' },
  email: { type: String, trim: true, lowercase: true }, phone: { type: String, trim: true },
  address: { type: String, trim: true, maxlength: 400 },
  isActive: { type: Boolean, default: true, index: true },
  settings: { modules: { type: mongoose.Schema.Types.Mixed, default: {} }, roomCategories: [{ key: { type: String, trim: true, lowercase: true, match: /^[a-z][a-z0-9_]{1,39}$/ }, label: { type: String, trim: true, maxlength: 60 }, labelHi: { type: String, trim: true, maxlength: 60, default: '' }, description: { type: String, trim: true, maxlength: 300, default: '' }, dailyCharge: { type: Number, min: 0, max: 10000000, default: 0 }, isActive: { type: Boolean, default: true }, requiresClinicalApproval: { type: Boolean, default: false } }], revisitFreeDays: { type: Number, default: 30, min: 0, max: 365 }, appointmentCancellationCutoffHours: { type: Number, default: 2, min: 0, max: 168 }, timezone: { type: String, default: 'Asia/Kolkata', maxlength: 80 }, admissionRequiresDoctorApproval: { type: Boolean, default: true }, requireBillingClearance: { type: Boolean, default: true }, allowBillingOverride: { type: Boolean, default: false }, bedReleaseStatus: { type: String, enum: ['cleaning','available'], default: 'cleaning' }, appearance: { theme: { type: String, default: undefined, maxlength: 40 }, layout: { type: String, default: undefined, maxlength: 40 }, defaultLanguage: { type: String, enum: ['en','hi'], default: undefined }, adminPortal: { type: appearancePortalSchema, default: undefined }, patientPortal: { type: appearancePortalSchema, default: undefined } }, branding: { displayName: { type: String, trim: true, maxlength: 120, default: '' }, primaryColor: { type: String, default: '#176c75', maxlength: 7 }, secondaryColor: { type: String, default: '#56b6a5', maxlength: 7 }, welcomeMessage: { type: String, trim: true, maxlength: 300, default: '' }, logoFile: { type: String, default: '', maxlength: 80 }, bannerFile: { type: String, default: '', maxlength: 80 } }, notifications: { enabled:{type:Boolean,default:false},smsEnabled:{type:Boolean,default:false},whatsappEnabled:{type:Boolean,default:false},emailEnabled:{type:Boolean,default:false},pushEnabled:{type:Boolean,default:true},smsProvider:{type:String,enum:['mock','msg91'],default:'mock'},whatsappProvider:{type:String,enum:['mock','meta'],default:'mock'},emailProvider:{type:String,enum:['mock','smtp'],default:'mock'},categories:{appointments:{type:Boolean,default:true},tests:{type:Boolean,default:true},admission:{type:Boolean,default:true},discharge:{type:Boolean,default:true},payments:{type:Boolean,default:true},revisits:{type:Boolean,default:true}},senderId:{type:String,default:'',maxlength:20},testRecipient:{type:String,default:'',maxlength:24},testEmail:{type:String,default:'',maxlength:254},defaultLanguage:{type:String,enum:['en','hi'],default:'en'},retryLimit:{type:Number,min:1,max:8,default:3},appointmentReminderMinutes:{type:Number,min:0,max:10080,default:1440},secondaryReminderMinutes:{type:Number,min:0,max:10080,default:60},testBookingReminderMinutes:{type:Number,min:0,max:10080,default:1440} }, payment: { enabled: { type: Boolean, default: false }, mode: { type: String, enum: ['test'], default: 'test' }, currency: { type: String, enum: ['INR'], default: 'INR' }, invoicePrefix: { type: String, default: 'INV', maxlength: 12 }, refundApprovalRequired: { type: Boolean, default: true }, admissionAdvance: { type: { type: String, enum: ['fixed','percentage'], default: undefined }, value: { type: Number, min: 0, default: undefined } } },
} }, { timestamps: true })
hospitalSchema.pre('validate', function ensurePublicSlug(next) {
  if (!this.publicSlug) this.publicSlug = crypto.randomBytes(18).toString('base64url')
  next()
})
module.exports = mongoose.models.Hospital || mongoose.model('Hospital', hospitalSchema)
