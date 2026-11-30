import api from './api'
export const departmentService = {
  list: (params) => api.get('/departments', { params }),
  get: (id, params) => api.get(`/departments/${id}`, { params }),
  create: (data) => api.post('/departments', data),
  update: (id, data, params) => api.put(`/departments/${id}`, data, { params }),
  toggleStatus: (id, params) => api.patch(`/departments/${id}/toggle-status`, {}, { params }),
}
