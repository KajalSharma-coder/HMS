const { Router } = require('express')
const express = require('express')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const MedicalTest = require('../models/MedicalTest')
const TestBooking = require('../models/TestBooking')
const Appointment = require('../models/Appointment')
const Hospital = require('../models/Hospital')
const Patient = require('../models/Patient')
const { protect, requirePermission, requireRoles } = require('../middleware/auth')
const { enforceSubscriptionEntitlement } = require('../middleware/licenseEntitlement')
const { hospitalFilter, resolveHospital } = require('../services/tenant')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')
const { createTextPdf } = require('../utils/pdf')
const { notifyEvent } = require('../services/notifications')
const { notifyStaff } = require('../services/staffNotifications')

const router = Router(); router.use(protect); router.use(enforceSubscriptionEntitlement({ featureModule: 'tests' }))
const categories = ['Blood Tests','Urine Tests','Imaging Tests','Heart Tests','Hormone Tests','Other Tests']
const statuses = ['pending','confirmed','sample_collected','processing','completed','cancelled','rejected']
const reportUpload = express.raw({ type: 'application/pdf', limit: '4mb' })
const sampleTests = [
  ['CBC','CBC','Blood Tests'],['WBC','WBC Count','Blood Tests'],['RBC','RBC Count','Blood Tests'],['HGB','Hemoglobin','Blood Tests'],['PLT','Platelet Count','Blood Tests'],['BS','Blood Sugar','Blood Tests'],['LIPID','Lipid Profile','Blood Tests'],
  ['XRAY','X-Ray','Imaging Tests'],['CT','CT Scan','Imaging Tests'],['MRI','MRI','Imaging Tests'],['USG','Ultrasound','Imaging Tests'],['ECG','ECG','Heart Tests'],['ECHO','Echocardiography','Heart Tests'],['THYROID','Thyroid Profile','Hormone Tests'],['LFT','Liver Function Test','Other Tests'],['KFT','Kidney Function Test','Other Tests'],['URINE','Urine Routine','Urine Tests'],
]
async function ensureSampleCatalog(hospital) {
  await MedicalTest.bulkWrite(sampleTests.map(([code,name,category])=>({updateOne:{filter:{hospital,code},update:{$setOnInsert:{hospital,code,name,category,price:0,isActive:false,description:'Sample catalog entry. Set the hospital price and activate before offering to patients.'}},upsert:true}})))
}
async function bookingFilter(req) {
  const filter = hospitalFilter(req, req.query.hospital)
  if (req.user.role === 'nursing_staff') {
    const { assignedPatientIdsForNurse } = require('../services/nursingScope')
    filter.patient = { $in: await assignedPatientIdsForNurse(filter.hospital, req.user) }
  }
  if (req.user.role === 'doctor') {
    const patientIds = await Appointment.distinct('patient', { hospital: req.user.hospital?._id, doctor: req.user.doctorProfileId })
    filter.$or = [{ patient: { $in: patientIds } }, { referringDoctor: req.user.doctorProfileId }]
  }
  return filter
}
function populateBooking(query) {
  return query
    .populate('patient', 'patientId fullName mobile')
    .populate('hospital', 'name logoUrl address phone')
    .populate('referringDoctor', 'doctorId fullName user')
    .populate('items.test', 'code name sampleType preparationInstructions')
    .populate('results.verifiedBy', 'name')
    .populate('resultRevisions.results.verifiedBy', 'name')
}
function computeAbnormal(value, referenceRange) {
  const num = Number(value)
  if (!Number.isFinite(num) || !referenceRange) return { isAbnormal: false, abnormalFlag: '' }
  const match = String(referenceRange).match(/(-?\d+(?:\.\d+)?)\s*[-–to]+\s*(-?\d+(?:\.\d+)?)/i)
  if (!match) return { isAbnormal: false, abnormalFlag: '' }
  const min = Number(match[1]); const max = Number(match[2])
  if (num < min) return { isAbnormal: true, abnormalFlag: 'low' }
  if (num > max) return { isAbnormal: true, abnormalFlag: 'high' }
  return { isAbnormal: false, abnormalFlag: '' }
}
function verifiedResults(row) { const candidates = [row.results, ...(row.resultRevisions || []).slice().reverse().map(revision => revision.results)]; return candidates.find(results => results?.length && results.every(result => result.verificationStatus === 'verified' && result.value)) || [] }
function latestVerifiedReport(row) { return (row.reportRevisions || []).filter(revision => revision.status === 'verified').sort((a,b) => b.version-a.version)[0] || null }
function safeBooking(row) { const booking=row.toObject?row.toObject():{...row};delete booking.resultRevisions;booking.reportRevisions=(booking.reportRevisions||[]).map(({file,...revision})=>revision);return booking }
function storedReportBytes(value) { if(Buffer.isBuffer(value))return value;if(value?._bsontype==='Binary'&&typeof value.value==='function')return Buffer.from(value.value(true));if(value?.type==='Buffer'&&Array.isArray(value.data))return Buffer.from(value.data);if(value?.buffer)return Buffer.from(value.buffer).subarray(0,value.position||value.buffer.length);if(typeof value==='string')return Buffer.from(value,'base64');return Buffer.from(value||[]) }
function validDate(value) { if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false; const [year,month,day]=value.split('-').map(Number); const parsed=new Date(Date.UTC(year,month-1,day)); return parsed.getUTCFullYear()===year&&parsed.getUTCMonth()===month-1&&parsed.getUTCDate()===day }
function localInstant(day,time,timezone) { const [year,month,date]=day.split('-').map(Number);const [hour,minute]=time.split(':').map(Number);const utc=Date.UTC(year,month-1,date,hour,minute);const parts=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(utc));const p=Object.fromEntries(parts.map(item=>[item.type,item.value]));const represented=Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute));return new Date(utc-(represented-utc)) }
function resultAccess(req,res,next) { if(!['doctor','lab_staff'].includes(req.user.role)) return res.status(403).json({success:false,message:'Test results are restricted to doctors and laboratory personnel'}); return requirePermission('tests:view')(req,res,next) }

router.get('/', requirePermission('tests:view'), async(req,res,next)=>{try{
  if(req.user.role==='super_admin'&&req.query.hospital&&!mongoose.isValidObjectId(req.query.hospital))return res.status(400).json({success:false,message:'Invalid hospital id'})
  const scope=await resolveHospital(req,req.query.hospital);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error});await ensureSampleCatalog(scope.hospitalId)
  const filter={...hospitalFilter(req,req.query.hospital)};if(categories.includes(req.query.category))filter.category=req.query.category;if(['active','inactive'].includes(req.query.status))filter.isActive=req.query.status==='active'
  const term=String(req.query.search||'').trim().slice(0,80);if(term){const re=new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');filter.$or=[{name:re},{code:re},{laboratorySection:re}]}
  const tests=await MedicalTest.find(filter).populate('department','name').sort({category:1,name:1}).limit(200);return res.json({success:true,data:{tests}})
}catch(error){return next(error)}})
router.post('/',requirePermission('tests:create'),[body('code').trim().isLength({min:2,max:40}).matches(/^[A-Za-z0-9_-]+$/),body('name').trim().isLength({min:2,max:120}),body('category').isIn(categories),body('price').isFloat({min:0,max:10000000}).toFloat(),body('description').optional().trim().isLength({max:1000}),body('preparationInstructions').optional().trim().isLength({max:2000}),body('department').optional({values:'falsy'}).isMongoId(),body('laboratorySection').optional().trim().isLength({max:100})],async(req,res,next)=>{try{
  if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Check the test details and price'})
  const scope=await resolveHospital(req,req.body.hospital);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error})
  if(req.body.department&&!await require('../models/Department').exists({_id:req.body.department,hospital:scope.hospitalId,isActive:true}))return res.status(400).json({success:false,message:'Select an active department from this hospital'})
  const allowed=['name','code','category','price','description','preparationInstructions','department','laboratorySection'];const payload=Object.fromEntries(Object.entries(req.body).filter(([k])=>allowed.includes(k)))
  const test=await MedicalTest.create({...payload,code:req.body.code.toUpperCase(),hospital:scope.hospitalId});await recordAudit(req,{action:'test.create',hospital:scope.hospitalId,resource:'MedicalTest',resourceId:test._id});return res.status(201).json({success:true,data:{test}})
}catch(error){if(error.code===11000)return res.status(409).json({success:false,message:'Test code already exists in this hospital'});return next(error)}})
router.put('/:id',requirePermission('tests:edit'),[body('name').optional().trim().isLength({min:2,max:120}),body('code').optional().trim().isLength({min:2,max:40}).matches(/^[A-Za-z0-9_-]+$/),body('category').optional().isIn(categories),body('price').optional().isFloat({min:0,max:10000000}).toFloat(),body('description').optional().trim().isLength({max:1000}),body('preparationInstructions').optional().trim().isLength({max:2000}),body('department').optional({values:'falsy'}).isMongoId(),body('laboratorySection').optional().trim().isLength({max:100})],async(req,res,next)=>{try{
  if(!mongoose.isValidObjectId(req.params.id)||!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Invalid test details'})
  const scope=await resolveHospital(req,req.body.hospital||req.query.hospital);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error})
  const allowed=['name','code','category','price','description','preparationInstructions','department','laboratorySection'];const changes=Object.fromEntries(Object.entries(req.body).filter(([k])=>allowed.includes(k)));if(changes.code)changes.code=changes.code.toUpperCase()
  if(changes.department&&!await require('../models/Department').exists({_id:changes.department,hospital:scope.hospitalId,isActive:true}))return res.status(400).json({success:false,message:'Select an active department from this hospital'})
  const test=await MedicalTest.findOneAndUpdate({_id:req.params.id,hospital:scope.hospitalId},{$set:changes},{returnDocument: 'after',runValidators:true});if(!test)return res.status(404).json({success:false,message:'Test not found'})
  await recordAudit(req,{action:'test.update',hospital:scope.hospitalId,resource:'MedicalTest',resourceId:test._id});return res.json({success:true,data:{test}})
}catch(error){if(error.code===11000)return res.status(409).json({success:false,message:'Test code already exists'});return next(error)}})
router.patch('/:id/toggle-status',requirePermission('tests:manage'),async(req,res,next)=>{try{const scope=await resolveHospital(req,req.body?.hospital||req.query.hospital);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error});const test=await MedicalTest.findOne({_id:req.params.id,hospital:scope.hospitalId});if(!test)return res.status(404).json({success:false,message:'Test not found'});test.isActive=!test.isActive;await test.save();await recordAudit(req,{action:test.isActive?'test.activate':'test.deactivate',hospital:scope.hospitalId,resource:'MedicalTest',resourceId:test._id});return res.json({success:true,data:{test}})}catch(error){return next(error)}})

router.post('/bookings',requirePermission('tests:create'),[body('patientId').trim().matches(/^HMS-\d{4}-\d{6}$/i),body('testCodes').isArray({min:1,max:20}),body('testCodes.*').trim().isLength({min:2,max:40}),body('date').matches(/^\d{4}-\d{2}-\d{2}$/),body('slotStart').matches(/^([01]\d|2[0-3]):[0-5]\d$/)],async(req,res,next)=>{try{
  if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Choose a patient, tests, date and time'})
  const scope=await resolveHospital(req,req.body.hospital);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error})
  const patient=await Patient.findOne({hospital:scope.hospitalId,patientId:req.body.patientId.toUpperCase(),isActive:true}).select('_id');if(!patient)return res.status(404).json({success:false,message:'Patient not found'})
  const codes=[...new Set(req.body.testCodes.map(code=>code.toUpperCase()))];const tests=await MedicalTest.find({hospital:scope.hospitalId,isActive:true,code:{$in:codes}});if(tests.length!==codes.length)return res.status(400).json({success:false,message:'One or more tests are unavailable'})
  const hospital=await Hospital.findById(scope.hospitalId).select('settings.timezone settings.labSlotCapacity');const timezone=hospital?.settings?.timezone||'Asia/Kolkata';const day=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const offset=Math.round((new Date(`${req.body.date}T00:00:00Z`)-new Date(`${day}T00:00:00Z`))/86400000);const minute=Number(req.body.slotStart.slice(0,2))*60+Number(req.body.slotStart.slice(3));const instant=localInstant(req.body.date,req.body.slotStart,timezone)
  if(!validDate(req.body.date)||offset<0||offset>90||minute<480||minute>=1020||minute%30||instant<=new Date())return res.status(400).json({success:false,message:'Choose an available future laboratory time slot'})
  const labs=[...new Set(tests.map(test=>test.laboratorySection).filter(Boolean))];const assignedLab=labs.length===1?labs[0]:'';const preferredDate=localInstant(req.body.date,'00:00',timezone);const slotCapacity=Math.max(1,Number(hospital?.settings?.labSlotCapacity||5));const activeSlots=await TestBooking.find({hospital:scope.hospitalId,assignedLab,preferredDate,slotStart:req.body.slotStart,slotReserved:true}).select('slotNumber').lean();if(activeSlots.length>=slotCapacity)return res.status(409).json({success:false,message:'This laboratory slot is full. Select another time.'});const usedSlots=new Set(activeSlots.map(s=>Number(s.slotNumber||1)));let slotNumber=1;while(usedSlots.has(slotNumber))slotNumber+=1;
  const orderSource=['doctor','receptionist','portal','inpatient'].includes(req.body.orderSource)?req.body.orderSource:(req.user.role==='doctor'?'doctor':'receptionist');const referringDoctor=req.user.role==='doctor'?req.user.doctorProfileId:(mongoose.isValidObjectId(req.body.referringDoctor)?req.body.referringDoctor:null);const booking=await TestBooking.create({bookingId:await nextIdentifier('LAB'),hospital:scope.hospitalId,patient:patient._id,orderSource,referringDoctor,sourceAppointment:mongoose.isValidObjectId(req.body.sourceAppointment)?req.body.sourceAppointment:null,sourceAdmission:mongoose.isValidObjectId(req.body.sourceAdmission)?req.body.sourceAdmission:null,sampleType:String(req.body.sampleType||tests.find(t=>t.sampleType)?.sampleType||'').trim().slice(0,60),items:tests.map(test=>({test:test._id,name:test.name,category:test.category,price:test.price,requiresSample:test.category!=='Imaging Tests'})),totalAmount:tests.reduce((sum,test)=>sum+test.price,0),paymentStatus:'pending',preferredDate,slotStart:req.body.slotStart,slotNumber,assignedLab})
  await recordAudit(req,{action:'test_booking.manual_create',hospital:scope.hospitalId,resource:'TestBooking',resourceId:booking._id});void notifyEvent({hospitalId:scope.hospitalId,patientId:patient._id,eventType:'test_booking_confirmation',idempotencyKey:`test-booking:${booking._id}:confirmed`,variables:{serviceName:booking.bookingId,date:req.body.date,time:booking.slotStart}})
  return res.status(201).json({success:true,data:{booking}})
}catch(error){if(error.code===11000)return res.status(409).json({success:false,message:'This laboratory slot was just booked. Select another time.'});return next(error)}})

router.get('/bookings',requirePermission('tests:view'),async(req,res,next)=>{try{
  if(req.user.role==='super_admin'&&req.query.hospital&&!mongoose.isValidObjectId(req.query.hospital))return res.status(400).json({success:false,message:'Invalid hospital id'})
  const filter=await bookingFilter(req);if(statuses.includes(req.query.status))filter.bookingStatus=req.query.status
  if(typeof req.query.search==='string'&&req.query.search.trim()){const term=req.query.search.trim().slice(0,80).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');const patients=await Patient.find({...hospitalFilter(req,req.query.hospital),$or:[{patientId:new RegExp(`^${term}$`,'i')},{fullName:new RegExp(term,'i')},{mobile:new RegExp(term,'i')}] }).select('_id').limit(100);filter.$and=[...(filter.$and||[]),{$or:[{bookingId:new RegExp(`^${term}$`,'i')},{patient:{$in:patients.map(p=>p._id)}}]}]}
  if(categories.includes(req.query.category))filter['items.category']=req.query.category
  if(req.query.date){if(!validDate(req.query.date))return res.status(400).json({success:false,message:'Invalid booking date'});const start=new Date(`${req.query.date}T00:00:00+05:30`);filter.preferredDate={$gte:start,$lt:new Date(start.getTime()+86400000)}}
  const bookings=await populateBooking(TestBooking.find(filter).select('-results -resultRevisions -reportRevisions.file').sort({createdAt:-1}).limit(100));return res.json({success:true,data:{bookings}})
}catch(error){return next(error)}})
router.get('/bookings/:id',requirePermission('tests:view'),resultAccess,async(req,res,next)=>{try{const row=await populateBooking(TestBooking.findOne({bookingId:String(req.params.id).toUpperCase(),...await bookingFilter(req)}).select('-resultRevisions -reportRevisions.file'));if(!row)return res.status(404).json({success:false,message:'Test booking not found'});return res.json({success:true,data:{booking:row}})}catch(error){return next(error)}})
router.patch('/bookings/:id/status',requirePermission('tests:edit'),requireRoles('super_admin','hospital_admin','lab_staff'),async(req,res,next)=>{try{
  const allowedByStatus={pending:['confirmed','sample_collected','processing','cancelled','rejected'],confirmed:['sample_collected','processing','cancelled','rejected'],sample_collected:['processing','cancelled','rejected'],processing:['completed','rejected'],rejected:['sample_collected']};if(!statuses.includes(req.body.status))return res.status(400).json({success:false,message:'Invalid test booking status'})
  const row=await TestBooking.findOne({bookingId:String(req.params.id).toUpperCase(),...await bookingFilter(req)}).populate('referringDoctor','user fullName').populate('patient','patientId fullName');if(!row)return res.status(404).json({success:false,message:'Test booking not found'});if(!allowedByStatus[row.bookingStatus]?.includes(req.body.status))return res.status(409).json({success:false,message:'Invalid test booking status transition'})
  const needsSample=row.items.some(item=>item.requiresSample!==false&&item.category!=='Imaging Tests')
  if(req.body.status==='sample_collected'&&!needsSample)return res.status(400).json({success:false,message:'Imaging bookings do not require physical sample collection'})
  if(req.body.status==='processing'&&needsSample&&row.bookingStatus!=='sample_collected')return res.status(409).json({success:false,message:'Collect the required physical sample first'})
  if(req.body.status==='rejected'&&req.body.reason!==undefined&&(typeof req.body.reason!=='string'||req.body.reason.trim().length<3||req.body.reason.length>500))return res.status(400).json({success:false,message:'Provide a valid rejection reason'})
  if(req.body.status==='completed'&&!verifiedResults(row).length&&!latestVerifiedReport(row))return res.status(409).json({success:false,message:'Verified results or an approved uploaded report are required before completion'})
  const update={bookingStatus:req.body.status};const mongoOp={$set:update}
  if(['cancelled','rejected'].includes(req.body.status)){
    update.slotReserved=false;update.statusReason=req.body.reason?.trim()||''
    if(req.body.status==='rejected'&&row.sampleId){mongoOp.$push={sampleHistory:{sampleId:row.sampleId,collectedAt:row.sampleCollectedAt,collectedBy:row.sampleCollectedBy,status:'rejected',reason:update.statusReason,rejectedAt:new Date(),rejectedBy:req.user._id}}}
  }
  if(req.body.status==='sample_collected'){
    update.sampleId=await nextIdentifier('SMP');update.sampleCollectedAt=new Date();update.sampleCollectedBy=req.user._id;update.statusReason=''
    if(req.body.sampleType)update.sampleType=String(req.body.sampleType).trim().slice(0,60)
  }
  const updated=await TestBooking.findOneAndUpdate({_id:row._id,bookingStatus:row.bookingStatus},mongoOp,{returnDocument: 'after'});if(!updated)return res.status(409).json({success:false,message:'Booking status changed. Refresh and try again.'})
  await recordAudit(req,{action:`test_booking.${updated.bookingStatus}`,hospital:updated.hospital,resource:'TestBooking',resourceId:updated._id,details:{sampleId:updated.sampleId||undefined,reason:updated.statusReason||undefined}});if(['sample_collected','processing','rejected'].includes(updated.bookingStatus))void notifyEvent({hospitalId:updated.hospital,patientId:updated.patient._id||updated.patient,eventType:'test_status_update',idempotencyKey:`test-booking:${updated._id}:${updated.bookingStatus}:${updated.sampleId||''}`,variables:{serviceName:updated.bookingId,status:updated.bookingStatus}});if(updated.bookingStatus==='completed'){void notifyEvent({hospitalId:updated.hospital,patientId:updated.patient._id||updated.patient,eventType:'test_results_available',idempotencyKey:`test-booking:${updated._id}:results`,variables:{serviceName:updated.bookingId,portalLink:`${process.env.PUBLIC_PORTAL_URL||process.env.FRONTEND_URL||''}/portal`}});if(row.referringDoctor?.user){void notifyStaff({hospitalId:updated.hospital,recipientUser:row.referringDoctor.user,serviceType:'test_booking',referenceId:updated.bookingId,title:`Verified lab report (${updated.bookingId})`,message:`Verified report ready for ${row.patient?.fullName||'Patient'} (${row.patient?.patientId||''})`,patientName:row.patient?.fullName||'',patientId:row.patient?.patientId||'',doctorName:row.referringDoctor.fullName,serviceStatus:'completed',nextAction:'Review verified report',targetNav:'Laboratory'})}}return res.json({success:true,data:{booking:safeBooking(updated)}})
}catch(error){return next(error)}})

router.get('/bookings/:id/sample-label',requirePermission('tests:view'),requireRoles('super_admin','hospital_admin','lab_staff'),async(req,res,next)=>{try{
  const row=await populateBooking(TestBooking.findOne({bookingId:String(req.params.id).toUpperCase(),...await bookingFilter(req)}).select('bookingId sampleId sampleType sampleCollectedAt patient items hospital'));if(!row)return res.status(404).json({success:false,message:'Test booking not found'});if(!row.sampleId)return res.status(409).json({success:false,message:'Collect sample before printing label'})
  return res.json({success:true,data:{label:{bookingId:row.bookingId,sampleId:row.sampleId,sampleType:row.sampleType||row.items.find(i=>i.test?.sampleType)?.test?.sampleType||'Specimen',patientName:row.patient?.fullName||'',patientId:row.patient?.patientId||'',tests:row.items.map(i=>i.name),collectedAt:row.sampleCollectedAt}}})
}catch(error){return next(error)}})

router.patch('/bookings/:id/results',requirePermission('tests:edit'),requireRoles('lab_staff'),[body('results').isArray({min:1,max:30}),body('results.*.test').isMongoId(),body('results.*.value').trim().isLength({min:1,max:500}),body('results.*.unit').optional().trim().isLength({max:60}),body('results.*.referenceRange').optional().trim().isLength({max:120}),body('results.*.remarks').optional().trim().isLength({max:1000}),body('results.*.isCritical').optional().isBoolean(),body('correctionReason').optional().trim().isLength({min:3,max:500})],async(req,res,next)=>{try{
  if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Enter valid result values'})
  const row=await TestBooking.findOne({bookingId:String(req.params.id).toUpperCase(),...await bookingFilter(req)});if(!row)return res.status(404).json({success:false,message:'Test booking not found'});if(!['sample_collected','processing','completed'].includes(row.bookingStatus))return res.status(409).json({success:false,message:'Results can only be entered while testing is in progress'})
  if(row.bookingStatus==='completed'&&!String(req.body.correctionReason||'').trim())return res.status(409).json({success:false,message:'A correction reason is required to amend a finalized report'})
  if(row.results.length)row.resultRevisions.push({version:(row.resultRevisions.at(-1)?.version||0)+1,reason:String(req.body.correctionReason||'').trim(),results:row.results.map(result=>result.toObject()),savedBy:req.user._id,savedAt:new Date()})
  const resultMap=new Map(row.results.map(r=>[String(r.test),r]));for(const input of req.body.results){const item=row.items.find(i=>String(i.test)===String(input.test));if(!item)return res.status(400).json({success:false,message:'Result test is not part of this booking'});const ab=computeAbnormal(input.value,input.referenceRange||'');const isCrit=Boolean(input.isCritical);resultMap.set(String(input.test),{test:item.test,testName:item.name,value:input.value,unit:input.unit||'',referenceRange:input.referenceRange||'',remarks:input.remarks||'',isAbnormal:isCrit||ab.isAbnormal,abnormalFlag:isCrit?'critical':ab.abnormalFlag,isCritical:isCrit,enteredBy:req.user._id,reportDate:new Date(),verificationStatus:'pending',verifiedBy:null,verifiedAt:null})}
  row.results=[...resultMap.values()];if(row.bookingStatus==='sample_collected'||row.bookingStatus==='completed')row.bookingStatus='processing';await row.save();await recordAudit(req,{action:req.body.correctionReason?'test_booking.results.correct':'test_booking.results.enter',hospital:row.hospital,resource:'TestBooking',resourceId:row._id});return res.json({success:true,data:{booking:safeBooking(row)}})
}catch(error){return next(error)}})

router.put('/bookings/:id/report',requirePermission('tests:edit'),requireRoles('lab_staff'),reportUpload,async(req,res,next)=>{try{
  if(!Buffer.isBuffer(req.body)||req.body.length<8||req.body.subarray(0,5).toString('ascii')!=='%PDF-')return res.status(400).json({success:false,message:'Upload a valid PDF report'})
  const row=await TestBooking.findOne({bookingId:String(req.params.id).toUpperCase(),...await bookingFilter(req)});if(!row)return res.status(404).json({success:false,message:'Test booking not found'});if(!['sample_collected','processing'].includes(row.bookingStatus))return res.status(409).json({success:false,message:'Reports can only be uploaded while testing is in progress'})
  const version=(row.reportRevisions.at(-1)?.version||0)+1;row.reportRevisions.push({version,fileName:`${row.bookingId}-report-v${version}.pdf`,contentType:'application/pdf',file:req.body,size:req.body.length,sha256:crypto.createHash('sha256').update(req.body).digest('hex'),status:'pending',uploadedBy:req.user._id,uploadedAt:new Date()});await row.save();await recordAudit(req,{action:'test_booking.report.upload',hospital:row.hospital,resource:'TestBooking',resourceId:row._id,details:{version,size:req.body.length,sha256:row.reportRevisions.at(-1).sha256}});return res.status(201).json({success:true,data:{version,status:'pending'}})
}catch(error){if(error.type==='entity.too.large')return res.status(413).json({success:false,message:'Report PDF must be smaller than 4 MB'});return next(error)}})

router.patch('/bookings/:id/verify-results',requirePermission('tests:approve'),requireRoles('lab_staff'),async(req,res,next)=>{try{
  const row=await TestBooking.findOne({bookingId:String(req.params.id).toUpperCase(),...await bookingFilter(req)}).populate('referringDoctor','user fullName').populate('patient','patientId fullName');if(!row)return res.status(404).json({success:false,message:'Test booking not found'})
  const hospital=await Hospital.findById(row.hospital).select('settings.labMakerChecker').lean()
  if(hospital?.settings?.labMakerChecker&&row.results.some(r=>r.enteredBy&&String(r.enteredBy)===String(req.user._id)))return res.status(403).json({success:false,message:'Maker-checker policy requires a different verifier'})
  const pendingReports=row.reportRevisions.filter(revision=>revision.status==='pending');if((row.results.length&&row.results.some(r=>!r.value))||(!row.results.length&&!pendingReports.length))return res.status(409).json({success:false,message:'Enter every result or upload a report before verification'})
  row.results.forEach(r=>{r.verificationStatus='verified';r.verifiedBy=req.user._id;r.verifiedAt=new Date()});pendingReports.forEach(revision=>{revision.status='verified';revision.verifiedBy=req.user._id;revision.verifiedAt=new Date()})
  if(req.body?.publish&&row.bookingStatus==='processing'){row.bookingStatus='completed'}
  await row.save();await recordAudit(req,{action:'test_booking.results.verify',hospital:row.hospital,resource:'TestBooking',resourceId:row._id,details:{reportRevisions:pendingReports.map(revision=>revision.version),published:row.bookingStatus==='completed'}})
  if(row.bookingStatus==='completed'){
    const latestPdf=latestVerifiedReport(row)
    if(latestPdf?.file){
      const {releaseDocumentForWhatsApp}=require('../services/whatsappDocumentService')
      void releaseDocumentForWhatsApp({hospitalId:row.hospital,patientId:row.patient._id||row.patient,documentType:'lab_report',documentId:row.bookingId||String(row._id),documentVersion:latestPdf.version||1,releaseStatus:'verified',uploaderId:req.user._id,uploaderRole:req.user.role,uploaderPermissions:req.user.effectivePermissions||[],title:row.bookingId,fileBuffer:latestPdf.file,mimeType:latestPdf.contentType||'application/pdf',filename:latestPdf.fileName||`${row.bookingId}.pdf`,idempotencyKey:`test-booking:${row._id}:results`})
    }else{
      void notifyEvent({hospitalId:row.hospital,patientId:row.patient._id||row.patient,eventType:'test_results_available',documentType:'lab_report',documentId:row.bookingId||String(row._id),deliveryMode:'secure_link',idempotencyKey:`test-booking:${row._id}:results`,variables:{serviceName:row.bookingId,portalLink:`${process.env.PUBLIC_PORTAL_URL||process.env.FRONTEND_URL||''}/portal`}})
    }
    if(row.referringDoctor?.user){void notifyStaff({hospitalId:row.hospital,recipientUser:row.referringDoctor.user,serviceType:'test_booking',referenceId:row.bookingId,title:`Verified lab report (${row.bookingId})`,message:`Verified report ready for ${row.patient?.fullName||'Patient'} (${row.patient?.patientId||''})`,patientName:row.patient?.fullName||'',patientId:row.patient?.patientId||'',doctorName:row.referringDoctor.fullName,serviceStatus:'completed',nextAction:'Review verified report',targetNav:'Laboratory'})}
  }
  if(row.results.some(r=>r.isCritical)){
    if(row.referringDoctor?.user){void notifyStaff({hospitalId:row.hospital,recipientUser:row.referringDoctor.user,serviceType:'test_booking',referenceId:row.bookingId,title:`Critical lab alert (${row.bookingId})`,message:`Critical value flagged for ${row.patient?.fullName||'Patient'} (${row.patient?.patientId||''})`,patientName:row.patient?.fullName||'',patientId:row.patient?.patientId||'',doctorName:row.referringDoctor.fullName,serviceStatus:'critical',nextAction:'Immediate clinical review',targetNav:'Laboratory'})}
    void notifyStaff({hospitalId:row.hospital,targetRoles:['hospital_admin'],requiredPermission:'tests:view',serviceType:'test_booking',referenceId:row.bookingId,title:`Critical lab alert (${row.bookingId})`,message:`Critical lab result flagged for ${row.patient?.fullName||'Patient'}`,patientName:row.patient?.fullName||'',patientId:row.patient?.patientId||'',nextAction:'Escalate to treating doctor',targetNav:'Laboratory'})
  }
  return res.json({success:true,data:{booking:safeBooking(row)}})
}catch(error){return next(error)}})

router.patch('/bookings/:id/doctor-review',requirePermission('tests:view'),requireRoles('doctor'),[body('note').optional().trim().isLength({max:500})],async(req,res,next)=>{try{
  if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Review note must be 500 characters or fewer'})
  const row=await TestBooking.findOne({bookingId:String(req.params.id).toUpperCase(),...await bookingFilter(req)});if(!row)return res.status(404).json({success:false,message:'Test booking not found'})
  if(row.bookingStatus!=='completed')return res.status(409).json({success:false,message:'Only completed verified reports can be acknowledged'})
  row.doctorReviewedAt=new Date();row.doctorReviewedBy=req.user._id;row.doctorReviewNote=String(req.body.note||'').trim()
  await row.save();await recordAudit(req,{action:'test_booking.doctor_reviewed',hospital:row.hospital,resource:'TestBooking',resourceId:row._id})
  return res.json({success:true,data:{booking:safeBooking(row)}})
}catch(error){return next(error)}})
router.get('/bookings/:id/report',requirePermission('tests:view'),resultAccess,async(req,res,next)=>{try{
  const row=await populateBooking(TestBooking.findOne({bookingId:String(req.params.id).toUpperCase(),...await bookingFilter(req)}));if(!row)return res.status(404).json({success:false,message:'Test booking not found'})
  if(row.bookingStatus!=='completed')return res.status(409).json({success:false,message:'Completed testing is required for a report'})
  const attachment=latestVerifiedReport(row);if(attachment){res.set({'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="${attachment.fileName}"`,'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'});return res.send(storedReportBytes(attachment.file))}
  const results=verifiedResults(row);if(!results.length)return res.status(409).json({success:false,message:'Verified completed results are required for a report'})
  const lines=[`Hospital: ${row.hospital.name}`,`Hospital logo: ${row.hospital.logoUrl||'Not configured'}`,`Patient: ${row.patient.fullName}`,`Patient ID: ${row.patient.patientId}`,`Test booking: ${row.bookingId}`,`Report date: ${new Date().toLocaleDateString('en-IN')}`,'']
  for(const result of results)lines.push(`${result.testName}: ${result.value} ${result.unit}`,`Reference range: ${result.referenceRange||'Not provided'}`,`Remarks: ${result.remarks||'-'}`,`Verified by: ${result.verifiedBy?.name||'Laboratory staff'}`,`Report date: ${result.reportDate?.toLocaleDateString('en-IN')||'-'}`,'')
  const pdf=createTextPdf('Medical Test Report',lines);res.set({'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="${row.bookingId}-report.pdf"`,'Cache-Control':'private, no-store'});return res.send(pdf)
}catch(error){return next(error)}})
module.exports=router
