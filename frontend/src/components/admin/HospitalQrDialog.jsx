import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Download, ExternalLink } from 'lucide-react'
import { hospitalService } from '../../services/hospital.service'
import { Modal } from '../ui/Modal'
import { useCustomization } from '../../customization/useCustomization'

export default function HospitalQrDialog({ hospitalId, onClose }) {
  const { t } = useCustomization()
  const [qr,setQr]=useState(null);const [error,setError]=useState('')
  useEffect(()=>{let live=true;hospitalService.getQr(hospitalId).then(async({data})=>{const item=data.data;const image=await QRCode.toDataURL(item.url,{width:320,margin:2,color:{dark:'#123b45',light:'#ffffff'}});if(live)setQr({...item,image})}).catch((e)=>live&&setError(e.response?.data?.message||t('Could not generate QR code')));return()=>{live=false}},[hospitalId,t])
  return <Modal isOpen onClose={onClose} title={t('Patient portal QR code')}><div className="qr-dialog">{qr?<>{qr.logoUrl&&<img className="qr-hospital-logo" src={qr.logoUrl} alt={`${qr.hospitalName} logo`}/>}<b>{qr.hospitalName}</b><img src={qr.image} alt={`QR code for ${qr.hospitalName} patient portal`}/><a href={qr.url} target="_blank" rel="noreferrer"><ExternalLink size={15}/>{qr.url}</a><a className="primary-btn" href={qr.image} download={`${qr.hospitalName.toLowerCase().replace(/[^a-z0-9]+/g,'-')}-patient-portal-qr.png`}><Download size={16}/> {t('Download QR')}</a></>:<p>{error||t('Preparing QR code…')}</p>}</div></Modal>
}
