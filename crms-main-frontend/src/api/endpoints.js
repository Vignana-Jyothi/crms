import client from './client';

export const authApi = {
  logout: () => client.post(`${import.meta.env.VITE_AUTH_URL || 'https://auth.vjstartup.com'}/logout`).then(r => r.data),
  // Record SSO sign-in / sign-out in the Activity Log (best effort).
  recordSignIn: () => client.post('/auth/sso-login', null, { skipAuthRedirect: true }),
  recordSignOut: () => client.post('/auth/sso-logout', null, { skipAuthRedirect: true }),
};

export const usersApi = {
  me: (config) => client.get('/users/me', config).then((r) => r.data),
  list: (departmentId) => client.get('/users', { params: { departmentId } }).then((r) => r.data),
  create: (payload) => client.post('/users', payload).then((r) => r.data),
  updateRole: (userId, roleId, departmentId, managedDepartmentIds = []) =>
    client.patch(`/users/${userId}/role`, { roleId, departmentId, managedDepartmentIds }).then((r) => r.data),
  updateStatus: (userId, status) =>
    client.patch(`/users/${userId}/status`, { status }).then((r) => r.data),
  update: (userId, data) => 
    client.put(`/users/${userId}`, data).then((r) => r.data),
  updateProfile: (data) =>
    client.patch('/users/me', data).then((r) => r.data),
  remove: (userId) =>
    client.delete(`/users/${userId}`).then((r) => r.data),
};

export const masterDataApi = {
  roles: () => client.get('/roles').then((r) => r.data),
  departments: () => client.get('/departments').then((r) => r.data),
  blocks: () => client.get('/blocks').then((r) => r.data),
  resourceTypes: () => client.get('/resource-types').then((r) => r.data),
  faculty: () => client.get('/faculty').then((r) => r.data),
  sections: () => client.get('/sections').then((r) => r.data),
};

export const resourcesApi = {
  list: (params) => client.get('/resources', { params }).then((r) => r.data),
  liveStatus: (date, startTime, endTime) => client.get('/resources/live-status', { params: { date, startTime, endTime } }).then((r) => r.data),
  aiRecommend: (params) => client.get('/resources/ai-recommend', { params }).then((r) => r.data),
  availability: (resourceId, date) => client.get(`/resources/${resourceId}/availability`, { params: { date } }).then((r) => r.data),
  get: (resourceId) => client.get(`/resources/${resourceId}`).then((r) => r.data),
  create: (payload) => client.post('/resources', payload).then((r) => r.data),
  update: (id, data) => client.patch(`/resources/${id}`, data).then((r) => r.data),
};

export const bookingsApi = {
  mine: () => client.get(`/bookings/my?_t=${Date.now()}`).then((r) => r.data),
  list: (params) => client.get('/bookings', { params: { ...params, _t: Date.now() } }).then((r) => r.data),
  create: (payload) => client.post('/bookings', payload).then((r) => r.data),
  cancel: (id, data) => client.post(`/bookings/${id}/cancel`, data).then((r) => r.data),
};

export const approvalsApi = {
  pending: () => client.get(`/approvals/pending?_t=${Date.now()}`).then((r) => r.data),
  approve: (approvalId, remarks) => client.post(`/approvals/${approvalId}/approve`, { remarks }).then((r) => r.data),
  reject: (approvalId, remarks) => client.post(`/approvals/${approvalId}/reject`, { remarks }).then((r) => r.data),
};

export const auditApi = {
  // { items, total }: one page (newest first) and how many records match.
  list: (params) =>
    client.get('/audit-logs', { params }).then((r) => ({
      items: r.data,
      total: Number(r.headers['x-total-count'] ?? r.data.length),
    })),
};

export const timetableApi = {
  list: (params) => client.get('/timetable', { params }).then((r) => r.data),
  sync: () => client.post('/timetable/sync').then((r) => r.data),
  create: (data) => client.post('/timetable', data).then((r) => r.data),
  update: (id, data) => client.put(`/timetable/${id}`, data).then((r) => r.data),
  extract: (formData) => client.post('/timetable/extract', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }).then((r) => r.data),
  batch: (entries, replaceExisting = false) =>
    client.post('/timetable/batch', { entries, replaceExisting }).then((r) => r.data),
};
