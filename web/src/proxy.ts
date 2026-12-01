import { NextResponse, type NextRequest } from 'next/server';
import { LONDON_AREAS } from '@/lib/londonServicePages';
import { LONDON_ZONES } from '@/lib/londonZones';

// Unknown /locations slugs must return a real 404. The location pages are partly prerendered, so a
// notFound() inside them would still send a 200 to the first visitor (a soft 404 search engines index).
// This checks the slugs before rendering and rewrites unknown ones to a path that does not exist,
// which Next answers with a genuine 404.
const AREAS = new Set(LONDON_AREAS.map((a) => a.slug));
const ZONES = new Set(Object.keys(LONDON_ZONES));
const SERVICES = new Set(['delivery', 'parcel', 'pharmacy', 'food']);
const NOT_FOUND_PATH = '/__no_such_page/unknown/unknown';

// Common bot/scanner probe patterns
const SCANNER_PATH_RE = /(\.php|\.asp|\.aspx|\.jsp|\.cgi|\.env|\.git|\.sql|\.bak|\.tar|\.gz|wp-admin|wp-login|wp-content|xmlrpc\.php|phpmyadmin|adminer)/i;
const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

// Lightweight per-instance sliding-window rate limiter for expensive/abuse-prone endpoints
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 60;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(ip);
  if (!entry || now > entry.resetAt) {
    if (rateBuckets.size > 5000) rateBuckets.clear();
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT_MAX;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (!ALLOWED_METHODS.has(request.method)) {
    return new NextResponse('Method Not Allowed', { status: 405 });
  }

  if (SCANNER_PATH_RE.test(pathname)) {
    return new NextResponse('Not Found', { status: 404 });
  }

  // Rate limit public API endpoints (leave Stripe payment verification untouched)
  if (
    pathname.startsWith('/api/v1/') &&
    !pathname.startsWith('/api/v1/payments/')
  ) {
    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';
    if (isRateLimited(ip)) {
      return NextResponse.json(
        { error: 'Too many requests. Please slow down and try again.' },
        { status: 429, headers: { 'Retry-After': '60' } }
      );
    }
  }

  const [root, first, second, ...rest] = pathname.split('/').filter(Boolean);
  if (root !== 'locations' || !first || rest.length > 0) return NextResponse.next();

  const known = second === undefined ? AREAS.has(first) || ZONES.has(first) : AREAS.has(first) && SERVICES.has(second);
  if (known) return NextResponse.next();

  return NextResponse.rewrite(new URL(NOT_FOUND_PATH, request.url));
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
