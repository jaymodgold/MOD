import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { AuthProvider } from '@/auth/auth';
import { makeQueryClient } from '@/lib/query';
import App from '@/App';
import { ThemeProvider } from '@/components/theme/theme-provider';

const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Fake API: routes is { 'POST /auth/login': (body) => [status, json] }. `prefix` answers every
// request starting with it (for URLs that carry a timestamp).
export function mockApi(routes, prefix) {
  const fetchMock = vi.fn(async (url, opts = {}) => {
    const key = `${opts.method ?? 'GET'} ${url.replace(/^\/api/, '')}`;
    const handler = routes[key] ?? (prefix && key.startsWith(prefix.prefix) ? prefix.reply : undefined);
    if (!handler) return json(404, { error: { code: 'NOT_FOUND', message: key } });
    const [status, body] = handler(opts.body instanceof FormData ? opts.body : opts.body ? JSON.parse(opts.body) : undefined);
    return json(status, body);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export function renderApp(path = '/') {
  const qc = makeQueryClient();
  return render(
    <ThemeProvider>
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
    </ThemeProvider>,
  );
}

// The full-page form shown in place of a list (Agents, Categories, Currencies, ...).
export const findForm = () => waitFor(() => { const f = document.querySelector('form[data-form-page]'); if (!f) throw new Error('no form page'); return f; });
