export interface ApiResponse<T = any> {
  success: boolean;
  message?: string;
  data: T;
  errors?: any[];
}

const BASE_URL = ((import.meta as any).env?.VITE_API_URL as string) || '/api';

export class ApiError extends Error {
  statusCode: number;
  errors?: any[];

  constructor(message: string, statusCode: number, errors?: any[]) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.errors = errors;
  }
}

let onUnauthorizedCallback: (() => void) | null = null;

export function registerUnauthorizedHandler(callback: () => void) {
  onUnauthorizedCallback = callback;
}

async function request<T = any>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const token = localStorage.getItem('medicare_token');

  const headers: HeadersInit = {
    ...(options.headers || {}),
  };

  if (!(options.body instanceof FormData)) {
    (headers as Record<string, string>)['Content-Type'] = 'application/json';
  }

  if (token && token !== 'undefined' && token !== 'null' && token.trim() !== '') {
    (headers as Record<string, string>)['Authorization'] = `Bearer ${token}`;
  }

  const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${BASE_URL}${normalizedEndpoint}`;

  const response = await fetch(url, {
    ...options,
    headers,
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    if (response.status === 401) {
      const isAuthExempt =
        normalizedEndpoint.startsWith('/auth/login') ||
        normalizedEndpoint.startsWith('/auth/register') ||
        normalizedEndpoint.startsWith('/auth/forgot-password') ||
        normalizedEndpoint.startsWith('/auth/verify-reset-otp') ||
        normalizedEndpoint.startsWith('/auth/reset-password');

      if (!isAuthExempt && token) {
        localStorage.removeItem('medicare_token');
        if (onUnauthorizedCallback) {
          onUnauthorizedCallback();
        }
      }
    }

    let errorMsg = data?.message || `Request failed with status ${response.status}`;
    if (data?.errors && Array.isArray(data.errors) && data.errors.length > 0) {
      const detailedErrors = data.errors.map((e: any) => e.message || e).filter(Boolean);
      if (detailedErrors.length > 0) {
        errorMsg = detailedErrors.join('. ');
      }
    }
    throw new ApiError(errorMsg, response.status, data?.errors);
  }

  return (data?.data ?? data) as T;
}

export const api = {
  get: <T = any>(url: string, params?: Record<string, any>) => {
    let finalUrl = url;
    if (params) {
      const searchParams = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') {
          searchParams.append(k, String(v));
        }
      });
      const qs = searchParams.toString();
      if (qs) {
        finalUrl += (url.includes('?') ? '&' : '?') + qs;
      }
    }
    return request<T>(finalUrl, { method: 'GET' });
  },

  post: <T = any>(url: string, body?: any) => {
    return request<T>(url, {
      method: 'POST',
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  },

  patch: <T = any>(url: string, body?: any) => {
    return request<T>(url, {
      method: 'PATCH',
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  },

  delete: <T = any>(url: string) => {
    return request<T>(url, { method: 'DELETE' });
  },

  upload: <T = any>(url: string, formData: FormData) => {
    return request<T>(url, {
      method: 'POST',
      body: formData,
    });
  },
};

/**
 * Fetches an authenticated binary/document endpoint using the stored Bearer JWT
 * and triggers a browser file view/download without triggering 401 navigation errors.
 */
export async function downloadAuthenticatedFile(
  endpoint: string,
  fallbackFilename: string = 'document'
): Promise<void> {
  const token = localStorage.getItem('medicare_token');
  const headers: Record<string, string> = {};
  if (token && token !== 'undefined' && token !== 'null' && token.trim() !== '') {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const normalized = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const cleanEndpoint = normalized.startsWith('/api/') ? normalized.slice(4) : normalized;
  const response = await fetch(`${BASE_URL}${cleanEndpoint}`, { headers });

  if (!response.ok) {
    const errJson = await response.json().catch(() => null);
    throw new ApiError(errJson?.message || `Download failed (${response.status})`, response.status);
  }

  const blob = await response.blob();
  const contentDisposition = response.headers.get('content-disposition');
  let filename = fallbackFilename;
  const match = contentDisposition?.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/i);
  if (match?.[1]) {
    filename = match[1].replace(/['"]/g, '');
  }

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
}
