import axios from 'axios';

export const api = axios.create({ baseURL: '/api', headers: { 'Content-Type': 'application/json' } });

export function errorText(e: unknown): string {
  if (axios.isAxiosError(e)) {
    const body = e.response?.data as { error?: string } | undefined;
    return body?.error ?? e.message;
  }
  return e instanceof Error ? e.message : String(e);
}
