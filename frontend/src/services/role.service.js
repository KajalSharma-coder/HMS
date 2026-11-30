import api from './api'

export const roleService = {
  list: (params) => api.get('/roles', { params }),
  create: (data) => api.post('/roles', data),
  update: (id, data, params) => api.put(`/roles/${id}`, data, { params }),
  toggleStatus: (id, params) => api.patch(`/roles/${id}/toggle-status`, {}, { params }),
}
