import api from './api'
export const doctorService = {
  list: (params) => api.get('/doctors', { params }),
  get: (id, params) => api.get(`/doctors/${encodeURIComponent(id)}`, { params }),
  create: (data) => api.post('/doctors', data),
  update: (id, data, params) => api.put(`/doctors/${encodeURIComponent(id)}`, data, { params }),
  toggleStatus: (id, params) => api.patch(`/doctors/${encodeURIComponent(id)}/toggle-status`, {}, { params }),
  createLoginAccount: (id, data, params) => api.post(`/doctors/${encodeURIComponent(id)}/login-account`, data, { params }),
}
