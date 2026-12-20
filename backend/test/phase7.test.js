require('dotenv').config()
const {describe,test,before,after}=require('node:test')
const assert=require('node:assert/strict')
const mongoose=require('mongoose')
const jwt=require('jsonwebtoken')
const app=require('../src/app')
const {connectDatabase}=require('../src/config/db')
const {resolveTestTarget,verifyConnectedTestDatabase}=require('../src/config/testTarget')
const Hospital=require('../src/models/Hospital')
const User=require('../src/models/User')
const Patient=require('../src/models/Patient')
const Doctor=require('../src/models/Doctor')
const AuditLog=require('../src/models/AuditLog')
const Payment=require('../src/models/Payment')
const Refund=require('../src/models/Refund')
const Appointment=require('../src/models/Appointment')
const Bed=require('../src/models/Bed')
const Room=require('../src/models/Room')
const {Medicine,InventoryItem,InventoryStock,Warehouse,Supplier,StockBatch,PurchaseOrder,StockMovement,Prescription,Dispensing,DispensingEvent,StockTransfer,GeneralInventoryTransfer}=require('../src/models/Operations')

describe('Phase 7 operations integration', {concurrency:1},()=>{
  let hospital,otherHospital,user,limitedUser,doctorAccount,patient,doctor,server,base,prefix
  const secret=process.env.JWT_SECRET
  const cookie=process.env.COOKIE_NAME||'hms_token'
  function token(sub){return jwt.sign({sub},process.env.JWT_SECRET,{expiresIn:'1h',issuer:'careflow-hms',audience:'careflow-users'})}
  async function call(path,{as=user,method='GET',body,headers={}}={}){const response=await fetch(`${base}${path}`,{method,headers:{Origin:'http://localhost:5173',Cookie:`${cookie}=${token(as._id)}`,...(body?{'Content-Type':'application/json'}:{}),...headers},body:body?JSON.stringify(body):undefined});let data={};try{data=await response.json()}catch{}return{response,data}}
  before(async()=>{
    const target=resolveTestTarget(process.env)
    process.env.JWT_SECRET=process.env.JWT_SECRET||'phase7-isolated-test-secret-value-1234567890'
    await connectDatabase();await verifyConnectedTestDatabase(mongoose.connection,target)
    prefix=`P7-${Date.now()}-${Math.random().toString(36).slice(2,7)}`
    hospital=await Hospital.create({name:`${prefix} Hospital`,code:`${prefix}-A`});otherHospital=await Hospital.create({name:`${prefix} Other`,code:`${prefix}-B`})
    user=await User.create({name:'Phase Seven Admin',email:`${prefix.toLowerCase()}@example.test`,password:await User.hashPassword('Synthetic-Test-Password-123'),role:'hospital_admin',hospital:hospital._id})
    limitedUser=await User.create({name:'Phase Seven Limited',email:`limited-${prefix.toLowerCase()}@example.test`,password:await User.hashPassword('Synthetic-Test-Password-123'),role:'pharmacist',hospital:hospital._id,customPermissions:['pharmacy:view']})
    patient=await Patient.create({hospital:hospital._id,patientId:`${prefix}-PAT`,fullName:'Synthetic Patient',gender:'prefer_not_to_say',mobile:'9990001111'})
    const dept=await mongoose.model('Department').create({hospital:hospital._id,name:'Synthetic',slug:`synthetic-${Date.now()}`})
    doctor=await Doctor.create({hospital:hospital._id,department:dept._id,doctorId:`${prefix}-DOC`,fullName:'Synthetic Doctor',qualification:'MBBS',specialization:'General',experience:1,mobile:'9990001112',consultationFees:100})
    doctorAccount=await User.create({name:'Synthetic Doctor Login',email:`doctor-${prefix.toLowerCase()}@example.test`,password:await User.hashPassword('Synthetic-Test-Password-123'),role:'doctor',hospital:hospital._id,customPermissions:['pharmacy:view','pharmacy:manage']});doctor.user=doctorAccount._id;await doctor.save()
    await Promise.all([Appointment.init(),Bed.init(),Room.init(),Medicine.init(),InventoryItem.init(),InventoryStock.init(),Warehouse.init(),Supplier.init(),StockBatch.init(),PurchaseOrder.init(),StockMovement.init(),Prescription.init(),Dispensing.init(),DispensingEvent.init(),StockTransfer.init(),GeneralInventoryTransfer.init()])
    server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${server.address().port}/api/v1`
  })
  after(async()=>{
    if(server)await new Promise(resolve=>server.close(resolve))
    if(hospital){const h=hospital._id;await Promise.all([Refund.deleteMany({hospital:{$in:[h,otherHospital?._id]}}),Payment.deleteMany({hospital:{$in:[h,otherHospital?._id]}}),Appointment.deleteMany({hospital:{$in:[h,otherHospital?._id]}}),Bed.deleteMany({hospital:{$in:[h,otherHospital?._id]}}),Room.deleteMany({hospital:{$in:[h,otherHospital?._id]}}),StockMovement.deleteMany({hospital:{$in:[h,otherHospital?._id]}}),StockBatch.deleteMany({hospital:{$in:[h,otherHospital?._id]}}),InventoryStock.deleteMany({hospital:h}),InventoryItem.deleteMany({hospital:h}),Dispensing.deleteMany({hospital:h}),DispensingEvent.deleteMany({hospital:h}),Prescription.deleteMany({hospital:h}),PurchaseOrder.deleteMany({hospital:h}),StockTransfer.deleteMany({hospital:h}),GeneralInventoryTransfer.deleteMany({hospital:h}),Medicine.deleteMany({hospital:{$in:[h,otherHospital?._id]}}),Warehouse.deleteMany({hospital:h}),Supplier.deleteMany({hospital:h}),AuditLog.deleteMany({hospital:{$in:[h,otherHospital?._id]}}),Doctor.deleteMany({_id:doctor?._id}),mongoose.model('Department').deleteMany({hospital:h}),Patient.deleteMany({hospital:{$in:[h,otherHospital?._id]}}),User.deleteMany({_id:{$in:[user?._id,limitedUser?._id,doctorAccount?._id]}}),Hospital.deleteMany({_id:{$in:[hospital._id,otherHospital?._id]}})])}
    if(secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=secret
    await mongoose.disconnect()
  })

  test('medicine CRUD validates duplicate codes and rejects cross-hospital updates',async()=>{
    let r=await call('/operations/medicines',{method:'POST',body:{code:`${prefix}-MED`,name:'Synthetic medicine',sellingPrice:25,purchasePrice:10}});assert.equal(r.response.status,201);const medicine=r.data.item
    r=await call('/operations/medicines',{method:'POST',body:{code:`${prefix}-MED`,name:'Duplicate',sellingPrice:25}});assert.equal(r.response.status,409)
    const foreign=await Medicine.create({hospital:otherHospital._id,code:`${prefix}-FOREIGN`,name:'Foreign',sellingPrice:1})
    r=await call(`/operations/medicines/${foreign._id}`,{method:'PATCH',body:{name:'stolen'}});assert.equal(r.response.status,404)
    r=await call(`/operations/medicines/${medicine._id}`,{method:'PATCH',body:{isActive:false}});assert.equal(r.response.status,200);assert.equal(r.data.item.isActive,false)
  })

  test('restricted staff cannot dispense and stock corrections are reasoned, idempotent, and append only',async()=>{
    const medicine=await Medicine.create({hospital:hospital._id,code:`${prefix}-ADJ`,name:'Adjustment item',sellingPrice:8})
    const warehouse=await Warehouse.create({hospital:hospital._id,name:'Main',code:`${prefix}-WH`})
    const batch=await StockBatch.create({hospital:hospital._id,medicine:medicine._id,warehouse:warehouse._id,batchNumber:'ADJ-1',expiryDate:new Date(Date.now()+365*86400000),purchaseQuantity:5,availableQuantity:5,purchasePrice:4,sellingPrice:8})
    let r=await call('/operations/dispensings',{as:limitedUser,method:'POST',body:{prescriptionId:new mongoose.Types.ObjectId().toString()},headers:{'Idempotency-Key':`${prefix}-denied`}});assert.equal(r.response.status,403)
    r=await call('/operations/adjustments',{method:'POST',body:{batchId:batch._id,quantityDelta:-1,reason:'Cycle count correction',reference:batch._id},headers:{'Idempotency-Key':`${prefix}-adjust`}});assert.equal(r.response.status,201)
    const movement=r.data.item;assert.equal((await StockBatch.findById(batch._id)).availableQuantity,4)
    r=await call('/operations/adjustments',{method:'POST',body:{batchId:batch._id,quantityDelta:-1,reason:'Cycle count correction'},headers:{'Idempotency-Key':`${prefix}-adjust`}});assert.equal(r.response.status,201);assert.equal(String(r.data.item._id),String(movement._id));assert.equal((await StockBatch.findById(batch._id)).availableQuantity,4)
    r=await call('/operations/adjustments',{method:'POST',body:{batchId:batch._id,quantityDelta:-50,reason:'bad'},headers:{'Idempotency-Key':`${prefix}-negative`}});assert.equal(r.response.status,409)
    r=await call('/operations/adjustments',{method:'POST',body:{batchId:batch._id,quantityDelta:1},headers:{'Idempotency-Key':`${prefix}-no-reason`}});assert.equal(r.response.status,400)
    assert.equal(await StockMovement.countDocuments({hospital:hospital._id,batch:batch._id}),1)
    assert.equal(await AuditLog.countDocuments({hospital:hospital._id,action:'inventory.stock.adjusted'}),2)
  })

  test('purchase receipt supports partial goods delivery and adds inventory only after receipt',async()=>{
    const medicine=await Medicine.create({hospital:hospital._id,code:`${prefix}-PO-MED`,name:'PO medicine',sellingPrice:15})
    const warehouse=await Warehouse.create({hospital:hospital._id,name:'PO Store',code:`${prefix}-PO-WH`})
    let r=await call('/operations/suppliers',{method:'POST',body:{name:'Synthetic supplier',contactPerson:'Store desk',phone:'9000000001'}});assert.equal(r.response.status,201);const supplier=r.data.item
    r=await call('/operations/purchase-orders',{method:'POST',body:{supplier:supplier._id,warehouse:warehouse._id,items:[{medicine:medicine._id,quantity:10,purchasePrice:5}]}});assert.equal(r.response.status,201);const po=r.data.item;const line=po.items[0]
    assert.equal(await StockBatch.countDocuments({purchaseOrder:po._id}),0)
    r=await call(`/operations/purchase-orders/${po._id}/submit`,{method:'POST'});assert.equal(r.response.status,200)
    r=await call(`/operations/purchase-orders/${po._id}/receive`,{method:'POST',body:{receipts:[{lineId:line._id,quantity:4,batchNumber:'LOT-1',expiryDate:new Date(Date.now()+400*86400000),sellingPrice:15}]},headers:{'Idempotency-Key':`${prefix}-receipt-1`}});assert.equal(r.response.status,200);assert.equal(r.data.item.status,'partially_received')
    const stock=await StockBatch.findOne({purchaseOrder:po._id});assert.equal(stock.availableQuantity,4)
    r=await call(`/operations/purchase-orders/${po._id}/receive`,{method:'POST',body:{receipts:[{lineId:line._id,quantity:4,batchNumber:'LOT-1',expiryDate:new Date(Date.now()+400*86400000),sellingPrice:15}]},headers:{'Idempotency-Key':`${prefix}-receipt-1`}});assert.equal(r.response.status,200);assert.equal(await StockBatch.countDocuments({purchaseOrder:po._id}),1)
    r=await call(`/operations/purchase-orders/${po._id}/receive`,{method:'POST',body:{receipts:[{lineId:line._id,quantity:7,batchNumber:'LOT-2',expiryDate:new Date(Date.now()+400*86400000),sellingPrice:15}]},headers:{'Idempotency-Key':`${prefix}-receipt-over`}});assert.equal(r.response.status,400);assert.equal((await StockBatch.findOne({purchaseOrder:po._id,batchNumber:'LOT-2'})),null)
    r=await call(`/operations/purchase-orders/${po._id}/receive`,{method:'POST',body:{receipts:[{lineId:line._id,quantity:6,batchNumber:'LOT-2',expiryDate:new Date(Date.now()+400*86400000),sellingPrice:15}]},headers:{'Idempotency-Key':`${prefix}-receipt-2`}});assert.equal(r.response.status,200);assert.equal(r.data.item.status,'received');assert.equal(await StockBatch.countDocuments({purchaseOrder:po._id}),2)
  })

  test('dispensing uses FEFO, rejects expired lots, prevents duplicates, and writes one movement per capture',async()=>{
    const medicine=await Medicine.create({hospital:hospital._id,code:`${prefix}-RX`,name:'Prescription medicine',sellingPrice:12})
    const warehouse=await Warehouse.create({hospital:hospital._id,name:'Pharmacy Store',code:`${prefix}-RX-WH`})
    const makeBatch=(batchNumber,expiryDate,quantity)=>StockBatch.create({hospital:hospital._id,medicine:medicine._id,warehouse:warehouse._id,batchNumber,expiryDate,purchaseQuantity:quantity,availableQuantity:quantity,purchasePrice:5,sellingPrice:12})
    const expired=await makeBatch('EXPIRED',new Date(Date.now()-86400000),20),soon=await makeBatch('SOON',new Date(Date.now()+30*86400000),2),later=await makeBatch('LATER',new Date(Date.now()+180*86400000),5)
    const prescription=await Prescription.create({hospital:hospital._id,patient:patient._id,doctor:doctor._id,createdBy:user._id,items:[{medicine:medicine._id,medicineName:medicine.name,dosage:'One daily',quantity:4}]})
    let r=await call('/operations/dispensings',{method:'POST',body:{prescriptionId:prescription._id},headers:{'Idempotency-Key':`${prefix}-dispense`}});assert.equal(r.response.status,201)
    assert.equal(await StockBatch.findById(expired._id).then(x=>x.availableQuantity),20);assert.equal(await StockBatch.findById(soon._id).then(x=>x.availableQuantity),0);assert.equal(await StockBatch.findById(later._id).then(x=>x.availableQuantity),3)
    assert.equal(await StockMovement.countDocuments({hospital:hospital._id,reference:String(prescription._id),kind:'dispense'}),2)
    r=await call('/operations/dispensings',{method:'POST',body:{prescriptionId:prescription._id},headers:{'Idempotency-Key':`${prefix}-dispense-duplicate`}});assert.equal(r.response.status,409);assert.equal(await DispensingEvent.countDocuments({prescription:prescription._id}),1)
  })

  test('doctor authors prescriptions and pharmacy records partial immutable dispensing quantities',async()=>{
    const medicine=await Medicine.create({hospital:hospital._id,code:`${prefix}-RX-AUTH`,name:'Authoring medicine',sellingPrice:3}),warehouse=await Warehouse.create({hospital:hospital._id,name:'Authoring store',code:`${prefix}-RX-AUTH-WH`})
    await StockBatch.create({hospital:hospital._id,medicine:medicine._id,warehouse:warehouse._id,batchNumber:'RX-AUTH-LOT',expiryDate:new Date(Date.now()+120*86400000),purchaseQuantity:10,availableQuantity:10,purchasePrice:1,sellingPrice:3})
    let r=await call('/operations/prescriptions',{method:'POST',body:{patient:patient._id,items:[{medicine:medicine._id,dosage:'One daily',quantity:5}]}});assert.equal(r.response.status,403)
    r=await call('/operations/prescriptions',{as:doctorAccount,method:'POST',body:{patient:patient._id,items:[{medicine:medicine._id,dosage:'One daily',quantity:5}]}});assert.equal(r.response.status,201);const prescription=r.data.item
    r=await call(`/operations/prescriptions/${prescription._id}`,{as:doctorAccount,method:'PATCH',body:{items:[{medicine:medicine._id,dosage:'One daily',quantity:6}]}});assert.equal(r.response.status,200)
    r=await call('/operations/dispensings',{method:'POST',body:{prescriptionId:prescription._id,items:[{medicine:medicine._id,quantity:2}]},headers:{'Idempotency-Key':`${prefix}-partial-1`}});assert.equal(r.response.status,201)
    const firstEvent=r.data.item
    r=await call('/operations/dispensings',{method:'POST',body:{prescriptionId:prescription._id,items:[{medicine:medicine._id,quantity:2}]},headers:{'Idempotency-Key':`${prefix}-partial-1`}});assert.equal(r.response.status,200);assert.equal(String(r.data.item._id),String(firstEvent._id))
    r=await call('/operations/dispensings',{method:'POST',body:{prescriptionId:prescription._id,items:[{medicine:medicine._id,quantity:5}]},headers:{'Idempotency-Key':`${prefix}-partial-over`}});assert.equal(r.response.status,409)
    r=await call(`/operations/prescriptions/${prescription._id}`,{as:doctorAccount,method:'PATCH',body:{items:[{medicine:medicine._id,dosage:'Twice daily',quantity:5}]}});assert.equal(r.response.status,409)
    r=await call('/operations/dispensings',{method:'POST',body:{prescriptionId:prescription._id,items:[{medicine:medicine._id,quantity:4}]},headers:{'Idempotency-Key':`${prefix}-partial-2`}});assert.equal(r.response.status,201)
    assert.equal(await DispensingEvent.countDocuments({hospital:hospital._id,prescription:prescription._id}),2);assert.equal(await StockMovement.countDocuments({hospital:hospital._id,medicine:medicine._id,kind:'dispense',reference:String(prescription._id)}),2)
  })

  test('stock transfers are tenant scoped and duplicate dispatch or receipt does not move stock twice',async()=>{
    const medicine=await Medicine.create({hospital:hospital._id,code:`${prefix}-TR-MED`,name:'Transfer medicine',sellingPrice:20}),source=await Warehouse.create({hospital:hospital._id,name:'Transfer source',code:`${prefix}-TR-S`}),destination=await Warehouse.create({hospital:hospital._id,name:'Transfer destination',code:`${prefix}-TR-D`})
    const batch=await StockBatch.create({hospital:hospital._id,medicine:medicine._id,warehouse:source._id,batchNumber:'TRANSFER-LOT',expiryDate:new Date(Date.now()+300*86400000),purchaseQuantity:9,availableQuantity:9,purchasePrice:10,sellingPrice:20})
    let r=await call('/operations/transfers',{method:'POST',body:{source:source._id,destination:destination._id,medicine:medicine._id,batch:batch._id,quantity:3}});assert.equal(r.response.status,201);const id=r.data.item._id
    r=await call(`/operations/transfers/${id}/approve`,{method:'POST'});assert.equal(r.response.status,200)
    r=await call(`/operations/transfers/${id}/dispatch`,{method:'POST'});assert.equal(r.response.status,200);assert.equal((await StockBatch.findById(batch._id)).availableQuantity,6)
    r=await call(`/operations/transfers/${id}/dispatch`,{method:'POST'});assert.equal(r.response.status,200);assert.equal((await StockBatch.findById(batch._id)).availableQuantity,6)
    r=await call(`/operations/transfers/${id}/receive`,{method:'POST'});assert.equal(r.response.status,200);assert.equal(await StockBatch.countDocuments({hospital:hospital._id,warehouse:destination._id,medicine:medicine._id}),1)
    r=await call(`/operations/transfers/${id}/receive`,{method:'POST'});assert.equal(r.response.status,200);assert.equal(await StockBatch.countDocuments({hospital:hospital._id,warehouse:destination._id,medicine:medicine._id}),1)
    const foreign=await StockTransfer.create({hospital:otherHospital._id,transferNumber:`${prefix}-FOREIGN-TR`,source:source._id,destination:destination._id,medicine:medicine._id,batch:batch._id,quantity:1,requestedBy:user._id})
    r=await call(`/operations/transfers/${foreign._id}/approve`,{method:'POST'});assert.equal(r.response.status,404)
  })

  test('returns are quarantined, receipt PDFs are generated, and audit details redact secret and PHI keys',async()=>{
    const medicine=await Medicine.create({hospital:hospital._id,code:`${prefix}-RETURN`,name:'Return medicine',sellingPrice:7}),warehouse=await Warehouse.create({hospital:hospital._id,name:'Return store',code:`${prefix}-RT-WH`})
    const batch=await StockBatch.create({hospital:hospital._id,medicine:medicine._id,warehouse:warehouse._id,batchNumber:'RETURN-LOT',expiryDate:new Date(Date.now()+240*86400000),purchaseQuantity:3,availableQuantity:3,purchasePrice:2,sellingPrice:7})
    const prescription=await Prescription.create({hospital:hospital._id,patient:patient._id,doctor:doctor._id,createdBy:user._id,items:[{medicine:medicine._id,medicineName:medicine.name,dosage:'As directed',quantity:2}]})
    let r=await call('/operations/dispensings',{method:'POST',body:{prescriptionId:prescription._id},headers:{'Idempotency-Key':`${prefix}-return-dispense`}});assert.equal(r.response.status,201);const dispense=r.data.item
    const receipt=await fetch(`${base}/operations/dispensings/${dispense._id}/receipt`,{headers:{Cookie:`${cookie}=${token(user._id)}`}});assert.equal(receipt.status,200);assert.equal(receipt.headers.get('content-type'),'application/pdf');assert.ok((await receipt.arrayBuffer()).byteLength>100)
    r=await call(`/operations/dispensings/${dispense._id}/returns`,{method:'POST',body:{medicine:medicine._id,quantity:1,reason:'Patient returned unopened pack'},headers:{'Idempotency-Key':`${prefix}-return-1`}});assert.equal(r.response.status,201)
    const quarantined=await StockBatch.findById(r.data.item.batch);assert.equal(quarantined.recalled,true);assert.equal(quarantined.availableQuantity,1)
    await AuditLog.create({actor:user._id,hospital:hospital._id,action:'test.audit.redaction',resource:'Synthetic',metadata:{password:'never-return',otp:'123456',diagnosis:'secret',status:'completed'}})
    r=await call('/operations/audit?action=test.audit.redaction');assert.equal(r.response.status,200);const event=r.data.items[0];assert.equal(event.metadata.password,undefined);assert.equal(event.metadata.otp,undefined);assert.equal(event.metadata.diagnosis,undefined);assert.equal(event.metadata.status,'completed')
    r=await call('/operations/analytics?start=2020-01-01&end=2035-01-01');assert.equal(r.response.status,200);assert.ok(r.data.data.totalPatients>=1);assert.ok(Array.isArray(r.data.data.departmentPerformance))
  })

  test('general inventory opening balances and corrections have immutable movement records',async()=>{
    const item=await InventoryItem.create({hospital:hospital._id,code:`${prefix}-MASK`,name:'Synthetic gloves',type:'medical_consumable',category:'PPE',unit:'box',reorderLevel:2}),warehouse=await Warehouse.create({hospital:hospital._id,name:'General store',code:`${prefix}-GEN`})
    let r=await call(`/operations/inventory-items/${item._id}/opening-stock`,{method:'POST',body:{warehouse:warehouse._id,quantity:8,reason:'Verified opening count'},headers:{'Idempotency-Key':`${prefix}-opening`}});assert.equal(r.response.status,201)
    r=await call(`/operations/inventory-items/${item._id}/adjustments`,{method:'POST',body:{warehouse:warehouse._id,quantityDelta:-2,reason:'Damaged stock'},headers:{'Idempotency-Key':`${prefix}-general-adjust`}});assert.equal(r.response.status,201)
    assert.equal((await InventoryStock.findOne({hospital:hospital._id,item:item._id})).quantity,6)
    r=await call('/operations/movements?kind=adjustment');assert.ok(r.data.items.some(x=>String(x.inventoryItem)===String(item._id)))
    r=await call(`/operations/inventory-items/${item._id}/adjustments`,{method:'POST',body:{warehouse:warehouse._id,quantityDelta:-99,reason:'invalid'},headers:{'Idempotency-Key':`${prefix}-general-negative`}});assert.equal(r.response.status,409)
  })

  test('general inventory receiving, issuing, returns and transfers are tenant scoped and append only',async()=>{
    const item=await InventoryItem.create({hospital:hospital._id,code:`${prefix}-FLOW`,name:'Laboratory gloves',type:'laboratory_supply',unit:'box'}),source=await Warehouse.create({hospital:hospital._id,name:'General source',code:`${prefix}-FLOW-S`}),destination=await Warehouse.create({hospital:hospital._id,name:'General destination',code:`${prefix}-FLOW-D`})
    let r=await call('/operations/inventory-items',{as:limitedUser,method:'POST',body:{code:`${prefix}-DENIED`,name:'Denied',type:'general_supply'}});assert.equal(r.response.status,403)
    r=await call(`/operations/inventory-items/${item._id}/opening-stock`,{method:'POST',body:{warehouse:source._id,quantity:12,reason:'Opening count'},headers:{'Idempotency-Key':`${prefix}-flow-open`}});assert.equal(r.response.status,201)
    r=await call(`/operations/inventory-items/${item._id}/issues`,{method:'POST',body:{warehouse:source._id,quantity:4,reason:'Issue to lab'},headers:{'Idempotency-Key':`${prefix}-flow-issue`}});assert.equal(r.response.status,201);const issued=r.data.item
    r=await call(`/operations/inventory-items/${item._id}/returns`,{method:'POST',body:{warehouse:source._id,quantity:2,reason:'Unused supplies returned',reference:issued._id},headers:{'Idempotency-Key':`${prefix}-flow-return`}});assert.equal(r.response.status,201)
    r=await call(`/operations/inventory-items/${item._id}/returns`,{method:'POST',body:{warehouse:source._id,quantity:3,reason:'Over return',reference:issued._id},headers:{'Idempotency-Key':`${prefix}-flow-overreturn`}});assert.equal(r.response.status,409)
    r=await call('/operations/inventory-items/transfers',{method:'POST',body:{item:item._id,source:source._id,destination:destination._id,quantity:5}});assert.equal(r.response.status,201);const transferId=r.data.item._id
    r=await call(`/operations/inventory-items/transfers/${transferId}/approve`,{method:'POST'});assert.equal(r.response.status,200)
    r=await call(`/operations/inventory-items/transfers/${transferId}/dispatch`,{method:'POST'});assert.equal(r.response.status,200)
    const sourceAfterDispatch=await InventoryStock.findOne({hospital:hospital._id,item:item._id,warehouse:source._id});assert.equal(sourceAfterDispatch.quantity,5)
    r=await call(`/operations/inventory-items/transfers/${transferId}/dispatch`,{method:'POST'});assert.equal(r.response.status,200);assert.equal((await InventoryStock.findById(sourceAfterDispatch._id)).quantity,5)
    r=await call(`/operations/inventory-items/transfers/${transferId}/receive`,{method:'POST'});assert.equal(r.response.status,200)
    r=await call(`/operations/inventory-items/transfers/${transferId}/receive`,{method:'POST'});assert.equal(r.response.status,200)
    assert.equal((await InventoryStock.findOne({hospital:hospital._id,item:item._id,warehouse:destination._id})).quantity,5)
    assert.equal(await StockMovement.countDocuments({hospital:hospital._id,inventoryItem:item._id,reference:String(transferId)}),2)
    const concurrentA=await call('/operations/inventory-items/transfers',{method:'POST',body:{item:item._id,source:source._id,destination:destination._id,quantity:3}}),concurrentB=await call('/operations/inventory-items/transfers',{method:'POST',body:{item:item._id,source:source._id,destination:destination._id,quantity:3}});assert.equal(concurrentA.response.status,201);assert.equal(concurrentB.response.status,201)
    await Promise.all([concurrentA,concurrentB].map(async result=>{const id=result.data.item._id;await call(`/operations/inventory-items/transfers/${id}/approve`,{method:'POST'})}))
    const concurrentIds=[concurrentA.data.item._id,concurrentB.data.item._id]
    const dispatches=await Promise.all(concurrentIds.map(id=>call(`/operations/inventory-items/transfers/${id}/dispatch`,{method:'POST'})))
    assert.deepEqual(dispatches.map(result=>result.response.status).sort(),[200,409]);assert.equal((await InventoryStock.findOne({hospital:hospital._id,item:item._id,warehouse:source._id})).quantity,2)
    const foreign=await InventoryItem.create({hospital:otherHospital._id,code:`${prefix}-FOREIGN-GEN`,name:'Foreign supply',type:'general_supply'})
    r=await call(`/operations/inventory-items/${foreign._id}/issues`,{method:'POST',body:{warehouse:source._id,quantity:1,reason:'Cross tenant'},headers:{'Idempotency-Key':`${prefix}-foreign-issue`}});assert.equal(r.response.status,404)
  })

  test('supplier and warehouse management enforces tenant boundaries and analytics safely returns empty ranges',async()=>{
    let r=await call('/operations/suppliers',{method:'POST',body:{name:'Tenant supplier',phone:'9000000000'}});assert.equal(r.response.status,201);const supplier=r.data.item
    r=await call('/operations/warehouses',{method:'POST',body:{name:'Tenant warehouse',code:`${prefix}-TENANT-WH`}});assert.equal(r.response.status,201);const warehouse=r.data.item
    const foreignSupplier=await Supplier.create({hospital:otherHospital._id,name:'Other tenant supplier'})
    const medicine=await Medicine.create({hospital:hospital._id,code:`${prefix}-BADREF`,name:'Bad reference',sellingPrice:1})
    r=await call('/operations/purchase-orders',{method:'POST',body:{supplier:foreignSupplier._id,warehouse:warehouse._id,items:[{medicine:medicine._id,quantity:1,purchasePrice:1}]}});assert.equal(r.response.status,400)
    r=await call(`/operations/suppliers/${supplier._id}`,{method:'PATCH',body:{name:'Edited supplier'}});assert.equal(r.response.status,200)
    r=await call(`/operations/warehouses/${warehouse._id}`,{method:'PATCH',body:{name:'Edited warehouse'}});assert.equal(r.response.status,200)
    r=await call('/operations/analytics?start=2020-01-01&end=2020-01-02',{as:user});assert.equal(r.response.status,200);assert.ok(Number.isFinite(r.data.data.occupiedBeds));assert.ok(Array.isArray(r.data.data.lowStockMedicines))
    r=await call('/operations/audit?format=csv',{as:limitedUser});assert.equal(r.response.status,403)
  })

  test('analytics respects date boundaries, department and hospital filters and reports beds, collections and stock alerts',async()=>{
    const dayStart=new Date('2020-06-10T00:00:00.000Z'),dayEnd=new Date('2020-06-10T23:59:59.000Z'),otherDept=await mongoose.model('Department').create({hospital:hospital._id,name:'Analytics Other',slug:`analytics-other-${Date.now()}`})
    const makeAppointment=(suffix,date,department)=>Appointment.create({appointmentId:`${prefix}-AN-${suffix}`,hospital:hospital._id,patient:patient._id,doctor:doctor._id,department,appointmentDate:date,slotStart:'10:00',tokenNumber:100+suffix.length,bookingStatus:'completed',slotReserved:false})
    await makeAppointment('IN',dayStart,doctor.department);await makeAppointment('NEXT',new Date(dayEnd.getTime()+1000),doctor.department);await makeAppointment('DEPT',dayStart,otherDept._id)
    const room=await Room.create({hospital:hospital._id,roomNumber:`${prefix}-ROOM`,category:'general_ward',capacity:2,perDayCharge:0}),foreignRoom=await Room.create({hospital:otherHospital._id,roomNumber:`${prefix}-ROOM`,category:'general_ward',capacity:1,perDayCharge:0})
    await Bed.create({hospital:hospital._id,room:room._id,bedNumber:`${prefix}-BED`,category:'general_ward',status:'occupied'});await Bed.create({hospital:otherHospital._id,room:foreignRoom._id,bedNumber:`${prefix}-FOREIGN-BED`,category:'general_ward',status:'occupied'})
    const captured=await Payment.create({paymentId:`${prefix}-AN-PAY`,hospital:hospital._id,patient:patient._id,serviceType:'appointment',serviceReference:new mongoose.Types.ObjectId(),amountPaise:10000,description:'Boundary capture',status:'captured',paymentMethod:'card',capturedAt:dayStart}),foreignPayment=await Payment.create({paymentId:`${prefix}-AN-FOREIGN`,hospital:otherHospital._id,patient:patient._id,serviceType:'appointment',serviceReference:new mongoose.Types.ObjectId(),amountPaise:99000,description:'Foreign capture',status:'captured',capturedAt:dayStart})
    await Refund.create({refundId:`${prefix}-AN-REF`,hospital:hospital._id,payment:captured._id,amountPaise:1000,reason:'Boundary refund',status:'processed',processedAt:dayStart})
    await Payment.create({paymentId:`${prefix}-AN-PENDING`,hospital:hospital._id,patient:patient._id,serviceType:'test_booking',serviceReference:new mongoose.Types.ObjectId(),amountPaise:50000,description:'Pending exclusion',status:'pending'})
    const medicine=await Medicine.create({hospital:hospital._id,code:`${prefix}-AN-MED`,name:'Analytics low medicine',sellingPrice:1,reorderLevel:3}),warehouse=await Warehouse.create({hospital:hospital._id,name:'Analytics store',code:`${prefix}-AN-WH`})
    await StockBatch.create({hospital:hospital._id,medicine:medicine._id,warehouse:warehouse._id,batchNumber:`${prefix}-AN-LOT`,expiryDate:new Date(Date.now()+180*86400000),purchaseQuantity:2,availableQuantity:2,purchasePrice:0,sellingPrice:1})
    const inv=await InventoryItem.create({hospital:hospital._id,code:`${prefix}-AN-INV`,name:'Analytics supply',type:'general_supply',reorderLevel:2});await InventoryStock.create({hospital:hospital._id,item:inv._id,warehouse:warehouse._id,quantity:1})
    let r=await call(`/operations/analytics?start=2020-06-10&end=2020-06-10&department=${doctor.department}`);assert.equal(r.response.status,200);const data=r.data.data;assert.equal(data.appointmentVolume,1);assert.equal(data.completedAppointments,1);assert.equal(data.departmentPerformance.length,1);assert.equal(data.occupiedBeds,1);assert.equal(data.bedOccupancy,100);assert.equal(data.capturedRevenuePaise,10000);assert.equal(data.refundsPaise,1000);assert.equal(data.netCollectionsPaise,9000);assert.equal(data.lowStockMedicines.some(x=>x.name===medicine.name),true);assert.equal(data.inventoryAlerts.some(x=>x.name===inv.name),true)
    r=await call('/operations/analytics?start=2020-06-10&end=2020-06-10',{as:user});assert.equal(r.data.data.appointmentVolume,2);assert.equal(r.data.data.capturedRevenuePaise,10000);assert.ok(foreignPayment)
    r=await call(`/operations/analytics?department=${new mongoose.Types.ObjectId()}`);assert.equal(r.response.status,400)
  })

  test('financial reports separate captured, pending, refunds, pharmacy returns and received purchase expenses',async()=>{
    const now=new Date(),payment=await Payment.create({paymentId:`${prefix}-PAY`,hospital:hospital._id,patient:patient._id,serviceType:'appointment',serviceReference:new mongoose.Types.ObjectId(),amountPaise:10000,description:'Synthetic captured payment',status:'captured',paymentMethod:'card',capturedAt:now}),pending=await Payment.create({paymentId:`${prefix}-PENDING`,hospital:hospital._id,patient:patient._id,serviceType:'test_booking',serviceReference:new mongoose.Types.ObjectId(),amountPaise:99000,description:'Synthetic pending payment',status:'pending'})
    await Refund.create({refundId:`${prefix}-REFUND`,hospital:hospital._id,payment:payment._id,amountPaise:2500,reason:'Synthetic test refund',status:'processed',processedAt:now})
    const medicine=await Medicine.create({hospital:hospital._id,code:`${prefix}-FIN`,name:'Financial test medicine',sellingPrice:9}),warehouse=await Warehouse.create({hospital:hospital._id,name:'Financial warehouse',code:`${prefix}-FIN-WH`})
    await StockMovement.create({hospital:hospital._id,medicine:medicine._id,warehouse:warehouse._id,kind:'purchase_receipt',quantityDelta:3,unitPrice:4,reason:'Synthetic received expense',actor:user._id,reference:`${prefix}-po`,idempotencyKey:`${prefix}-expense`})
    let r=await call('/operations/reports/financial?period=monthly');assert.equal(r.response.status,200);const data=r.data.data;assert.equal(data.mode,'database_only');assert.equal(data.capturedPaise,10000);assert.equal(data.pendingAmountPaise,149000);assert.equal(data.refundPaise,2500);assert.equal(data.netCollectionsPaise,7500);assert.equal(data.purchaseExpensePaise,6200);assert.ok(Object.keys(data.collectionsByPeriod).length)
    r=await call('/operations/reports/financial?format=csv',{as:limitedUser});assert.equal(r.response.status,403)
    assert.ok(pending)
  })

  test('purchase cancellation cannot create stock and stops the order from being submitted',async()=>{
    const medicine=await Medicine.create({hospital:hospital._id,code:`${prefix}-CANCEL-MED`,name:'Cancellation item',sellingPrice:11}),warehouse=await Warehouse.create({hospital:hospital._id,name:'Cancel store',code:`${prefix}-CANCEL-WH`}),supplier=await Supplier.create({hospital:hospital._id,name:'Cancellation supplier'})
    let r=await call('/operations/purchase-orders',{method:'POST',body:{supplier:supplier._id,warehouse:warehouse._id,items:[{medicine:medicine._id,quantity:5,purchasePrice:3}]}});assert.equal(r.response.status,201);const order=r.data.item
    r=await call(`/operations/purchase-orders/${order._id}/cancel`,{method:'POST'});assert.equal(r.response.status,200);assert.equal(r.data.item.status,'cancelled');assert.equal(await StockBatch.countDocuments({purchaseOrder:order._id}),0)
    r=await call(`/operations/purchase-orders/${order._id}/submit`,{method:'POST'});assert.equal(r.response.status,409)
  })

  test('concurrent dispensing requests cannot oversell the last unit',async()=>{
    const medicine=await Medicine.create({hospital:hospital._id,code:`${prefix}-CONCURRENT`,name:'Concurrent medicine',sellingPrice:5}),warehouse=await Warehouse.create({hospital:hospital._id,name:'Concurrency store',code:`${prefix}-CONC-WH`})
    await StockBatch.create({hospital:hospital._id,medicine:medicine._id,warehouse:warehouse._id,batchNumber:'ONE-UNIT',expiryDate:new Date(Date.now()+100*86400000),purchaseQuantity:1,availableQuantity:1,purchasePrice:2,sellingPrice:5})
    const prescriptions=await Promise.all([0,1].map(()=>Prescription.create({hospital:hospital._id,patient:patient._id,doctor:doctor._id,createdBy:user._id,items:[{medicine:medicine._id,medicineName:medicine.name,dosage:'Once',quantity:1}]})))
    const results=await Promise.all(prescriptions.map((p,index)=>call('/operations/dispensings',{method:'POST',body:{prescriptionId:p._id},headers:{'Idempotency-Key':`${prefix}-concurrent-${index}`}})))
    assert.deepEqual(results.map(x=>x.response.status).sort(),[201,409]);assert.equal((await StockBatch.findOne({medicine:medicine._id})).availableQuantity,0);assert.equal(await DispensingEvent.countDocuments({hospital:hospital._id,prescription:{$in:prescriptions.map(p=>p._id)}}),1);assert.equal(await StockMovement.countDocuments({hospital:hospital._id,medicine:medicine._id,kind:'dispense'}),1)
  })
})
