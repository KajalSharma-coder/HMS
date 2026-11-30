function pdfText(value) {
  return String(value ?? '').normalize('NFKD').replace(/[^\x20-\x7E]/g, '?').replace(/[\\()]/g, '\\$&').slice(0, 180)
}
function createTextPdf(title, lines, logo = null) {
  const body = Array.isArray(lines) ? lines : []
  const pageLines = []
  for (let index = 0; index < body.length || index === 0; index += 41) pageLines.push(body.slice(index, index + 41))
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  let logoRef=''
  if(logo?.data&&logo.width&&logo.height&&['jpeg','png'].includes(logo.type)){
    let maskRef=''
    if(logo.maskData){const maskId=objects.length+1;maskRef=`/SMask ${maskId} 0 R`;objects.push(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 1 /BitsPerComponent 8 /Columns ${logo.width} >> /Length ${logo.maskData.length} >>\nstream\n`,'ascii'),logo.maskData,Buffer.from('\nendstream','ascii')]))}
    const id=objects.length+1;logoRef=`/XObject << /Logo ${id} 0 R >>`
    const dict=logo.type==='jpeg'?`/ColorSpace /DeviceRGB /Filter /DCTDecode`:`/ColorSpace ${logo.colors===1?'/DeviceGray':'/DeviceRGB'} /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${logo.colors||3} /BitsPerComponent 8 /Columns ${logo.width} >>`
    objects.push(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /BitsPerComponent 8 ${dict} ${maskRef} /Length ${logo.data.length} >>\nstream\n`,'ascii'),logo.data,Buffer.from('\nendstream','ascii')]))
  }
  const pageRefs = []
  for (const page of pageLines) {
    const pageId = objects.length + 1
    const contentId = pageId + 1
    pageRefs.push(`${pageId} 0 R`)
    const text = [...(logoRef?['q','90 0 0 55 455 765 cm','/Logo Do','Q']:[]),'BT', '/F1 16 Tf', '50 790 Td', `(${pdfText(title)}) Tj`, '/F1 10 Tf', ...page.map((line) => `0 -17 Td (${pdfText(line)}) Tj`), 'ET'].join('\n')
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> ${logoRef} >> /Contents ${contentId} 0 R >>`)
    objects.push(`<< /Length ${Buffer.byteLength(text, 'ascii')} >>\nstream\n${text}\nendstream`)
  }
  objects[1] = `<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pageRefs.length} >>`
  const chunks=[Buffer.from('%PDF-1.4\n','ascii')],offsets=[0];let length=chunks[0].length
  objects.forEach((object,index)=>{offsets.push(length);const head=Buffer.from(`${index+1} 0 obj\n`,'ascii'),body=Buffer.isBuffer(object)?object:Buffer.from(object,'ascii'),tail=Buffer.from('\nendobj\n','ascii');chunks.push(head,body,tail);length+=head.length+body.length+tail.length})
  const xref=length;const trailer=Buffer.from(`xref\n0 ${objects.length+1}\n0000000000 65535 f \n${offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`,'ascii');chunks.push(trailer);return Buffer.concat(chunks)
}
module.exports = { createTextPdf }
