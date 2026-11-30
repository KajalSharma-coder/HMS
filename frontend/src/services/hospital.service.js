import api from './api';
export const hospitalService = {
  getHospitals: (params) => api.get('/hospitals', { params }),
  getPlatformOverview: () => api.get('/hospitals/platform/overview'),
  getAdministrators: (id) => api.get(`/hospitals/${id}/administrators`),
  createAdministrator: (id, payload) => api.post(`/hospitals/${id}/administrators`, payload),
  setAdministratorStatus: (id, adminId, isActive) => api.patch(`/hospitals/${id}/administrators/${adminId}/status`, { isActive }),
  resetAdministratorPassword: (id, adminId, password) => api.post(`/hospitals/${id}/administrators/${adminId}/reset-password`, { password }),
  updateModules: (id, modules) => api.put(`/hospitals/${id}/modules`, { modules }),
  createHospital: (data) => api.post('/hospitals', data),
  getHospital: (id) => api.get(`/hospitals/${id}`),
  getQr: (id) => api.get(`/hospitals/${id}/qr`),
  updateHospital: (id, data) => api.put(`/hospitals/${id}`, data),
  toggleStatus: (id) => api.patch(`/hospitals/${id}/toggle-status`),
  getAppearance: (id) => api.get(`/hospitals/${id}/appearance`),
  updateAppearance: (id, data) => api.put(`/hospitals/${id}/appearance`, data),
  getBranding: (id) => api.get(`/hospitals/${id}/branding`),
  updateBranding: (id, data) => api.put(`/hospitals/${id}/branding`, data),
  uploadBrandingImage: (id, asset, data, mime) => api.post(`/hospitals/${id}/branding/${asset}`, data, { headers: { 'Content-Type': mime } }),
};

