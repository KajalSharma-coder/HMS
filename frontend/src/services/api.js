import axios from 'axios';
import { invalidateDashboard } from '../utils/dashboardRefresh';

const phase8bMode = import.meta.env.MODE === 'phase8b';
const configuredBase = import.meta.env.VITE_API_URL;
const expectedPhase8bBase = 'http://127.0.0.1:5100/api/v1';
if (phase8bMode && configuredBase !== expectedPhase8bBase) {
  throw new Error('Phase 8B API target is missing or does not match the guarded local backend');
}
if (phase8bMode) window.__HMS_API_BASE_URL__ = configuredBase;

const api = axios.create({
  baseURL: phase8bMode ? configuredBase : '/api/v1',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.response.use(
  (response) => {
    if (response.config?.responseType !== 'blob') {
      const contentType = String(response.headers?.['content-type'] || '').toLowerCase();
      const isHtmlBody =
        typeof response.data === 'string' && /^\s*(<!doctype|<html)/i.test(response.data);
      if (contentType.includes('text/html') || isHtmlBody) {
        const isWarmup =
          typeof response.data === 'string' && response.data.includes('Starting Server');
        const err = new Error(
          isWarmup
            ? 'The server or database is currently unavailable (received warmup HTML instead of JSON).'
            : 'Unexpected HTML response received from the API instead of JSON.'
        );
        err.code = 'ERR_UNEXPECTED_HTML_RESPONSE';
        return Promise.reject(err);
      }
    }
    const method = String(response.config?.method || 'get').toLowerCase();
    const url = String(response.config?.url || '');
    if (['post', 'put', 'patch', 'delete'].includes(method) && !/^\/?(auth|notifications\/inbox|public)\b/i.test(url)) {
      invalidateDashboard(url);
    }
    return response;
  },
  (error) => {
    if (error.response?.status === 401) {
      const url = String(error.config?.url || '');
      if (window.location.pathname.startsWith('/portal/')) {
        const hasBearer = Boolean(error.config?.headers?.Authorization || error.config?.headers?.authorization);
        const isPortalAuth = url.includes('/patient/login') || url.includes('/patients/login') || url.includes('/otp/verify') || url.includes('/patients/verify-otp') || url.includes('/password-') || url.includes('/patients/forgot-password') || url.includes('/patients/reset-password');
        if (hasBearer && !isPortalAuth && !url.includes('/auth/me') && !url.includes('/auth/login')) {
          window.dispatchEvent(new Event('patient-portal-session-expired'));
        }
      } else {
        const isExcluded =
          url.includes('/auth/login') || url.includes('/auth/me') || url.includes('/public/');
        if (!isExcluded && window.location.pathname !== '/login') {
          window.dispatchEvent(new Event('hms-session-expired'));
        }
      }
    }
    return Promise.reject(error);
  }
);

export default api;
