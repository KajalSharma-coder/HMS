import api from './api'
export const staffService = {
  list: (params) => api.get('/users', { params }),
  get: (id, params) => api.get(`/users/${id}`, { params }),
  create: (data) => api.post('/users', data),
  update: (id, data, params) => api.put(`/users/${id}`, data, { params }),
  toggleStatus: (id, params) => api.patch(`/users/${id}/toggle-status`, {}, { params }),
}
