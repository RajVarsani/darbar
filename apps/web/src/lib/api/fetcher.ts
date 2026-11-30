import { api } from './client';

// one generic fetcher for every SWR key; keys are paths under /api
export const fetcher = <T>(path: string): Promise<T> => api.get<T>(path).then(r => r.data);

export const post = <T>(path: string, body: unknown): Promise<T> => api.post<T>(path, body).then(r => r.data);
export const patch = <T>(path: string, body: unknown): Promise<T> => api.patch<T>(path, body).then(r => r.data);
