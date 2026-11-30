import api from './api'
export const patientService = {
  list: (params) => api.get('/patients', { params }),
  get: (id, params) => api.get(`/patients/${encodeURIComponent(id)}`, { params }),
  create: (data) => api.post('/patients', data),
  update: (id, data, params) => api.put(`/patients/${encodeURIComponent(id)}`, data, { params }),
  toggleStatus: (id, params) => api.patch(`/patients/${encodeURIComponent(id)}/toggle-status`, {}, { params }),
}
