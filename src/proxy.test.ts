import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

const { proxy } = await import('./proxy');

afterEach(() => vi.clearAllMocks());

function request(path: string, authenticated = false) {
  const result = new NextRequest(`https://app.test${path}`);
  if (authenticated) {
    result.cookies.set('better-auth.session_token', 'opaque-session');
  }
  return result;
}

describe('proxy — optimistic session-cookie redirects', () => {
  it('redirects signed-in users away from login', () => {
    const response = proxy(request('/login', true));
    expect(response.headers.get('location')).toContain('/dashboard');
  });

  it('routes an authenticated invite link to its join page', () => {
    const response = proxy(request('/login?invite=token123', true));
    expect(response.headers.get('location')).toContain('/join/token123');
  });

  it('redirects unauthenticated visitors from protected pages', () => {
    const response = proxy(request('/dashboard'));
    expect(new URL(response.headers.get('location')!).pathname).toBe('/login');
  });

  it('passes requests with an auth cookie through for authoritative checks', () => {
    const response = proxy(request('/dashboard', true));
    expect(response.headers.get('location')).toBeNull();
  });
});

describe('proxy — every dashboard route requires a session cookie', () => {
  const dashboardRoutes = readdirSync(join(__dirname, 'app', '(dashboard)'), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `/${entry.name}`);

  it('finds the dashboard route group', () => {
    expect(dashboardRoutes).toContain('/dashboard');
  });

  it.each(dashboardRoutes)(
    'redirects a signed-out visitor from %s to /login',
    (route) => {
      const response = proxy(request(route));
      expect(response.status).toBe(307);
      expect(new URL(response.headers.get('location')!).pathname).toBe(
        '/login'
      );
    }
  );
});
