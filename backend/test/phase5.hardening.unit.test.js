const {test}=require('node:test')
const assert=require('node:assert/strict')
const {createTextPdf}=require('../src/utils/pdf')
const {loadReceiptLogo,pngImage}=require('../src/utils/receiptLogo')

test('receipt PDFs embed supported PNG logo data and retain receipt text',()=>{
  const encoded='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
  const png=Buffer.from(encoded,'base64'),logo=pngImage(png)
  const pdf=createTextPdf('Synthetic Hospital',['Receipt R-1','Amount paid: INR 1.00'],logo)
  assert.equal(logo.width,1);assert.equal(logo.height,1);assert.match(pdf.toString('latin1'),/\/Subtype \/Image/);assert.match(pdf.toString('latin1'),/Receipt R-1/)
})

test('receipt logo loader rejects arbitrary, local, and unallowlisted URLs without fetching',async()=>{
  const original=process.env.RECEIPT_LOGO_ALLOWED_HOSTS
  delete process.env.RECEIPT_LOGO_ALLOWED_HOSTS
  try { assert.equal(await loadReceiptLogo('file:///etc/passwd'),null);assert.equal(await loadReceiptLogo('http://127.0.0.1/logo.png'),null);assert.equal(await loadReceiptLogo('https://example.com/logo.svg'),null) }
  finally { if(original===undefined)delete process.env.RECEIPT_LOGO_ALLOWED_HOSTS;else process.env.RECEIPT_LOGO_ALLOWED_HOSTS=original }
})

test('unsupported PNG encodings are rejected gracefully',()=>{
  assert.throws(()=>pngImage(Buffer.from('not png')))
})
