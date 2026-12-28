import { auth } from '@/lib/auth';
import { getAppHomeHref } from '@/lib/fortnight-calendar';
import { buildAuthorizePath, buildOAuthLoginPath } from '@/lib/oauth-consent';
import { resolveConsentDocument } from '@/lib/server/mcp-oauth/consent-document-csp';
import { NextResponse } from 'next/server';
import { OWNER_HINT_COOKIE, ownerQueryFromHint } from '@/lib/owner-hint';

/** Routes that must stay reachable without a session (landing + auth + legal). */
const PUBLIC_PATHS = new Set([
  '/',
  '/login',
  '/register',
  '/privacy',
  '/terms',
  '/offline',
]);

/**
 * Owner params for a logged-in redirect to the Panel, so the first server
 * render already has the owner and the client never re-renders to add them.
 * The cookie is a hint: the page validates membership like any query param.
 */
function homeOwnerQuery(
  hintValue: string | undefined,
  userId: string | undefined,
): URLSearchParams {
  const id = Number(userId);
  if (!Number.isSafeInteger(id) || id <= 0) return new URLSearchParams();
  return ownerQueryFromHint(hintValue, id);
}

const proxy = auth(async (req) => {
  const isLoggedIn = !!req.auth;
  const { pathname } = req.nextUrl;
  const ownerHint = req.cookies.get(OWNER_HINT_COOKIE)?.value;

  // Document CSP for the no-JS consent form: form-action is 'self' plus the
  // origin of the redirect_uri only after that URI is allowed for the client.
  // A rejected redirect_uri stays on form-action 'self' (no foreign origin).
  if (pathname === '/oauth/consent') {
    if (!req.auth?.user?.id) {
      const authorizePath = buildAuthorizePath({
        client_id: req.nextUrl.searchParams.get('client_id') ?? undefined,
        redirect_uri: req.nextUrl.searchParams.get('redirect_uri') ?? undefined,
        state: req.nextUrl.searchParams.get('state') ?? undefined,
        scope: req.nextUrl.searchParams.get('scope') ?? undefined,
        code_challenge: req.nextUrl.searchParams.get('code_challenge') ?? undefined,
        code_challenge_method:
          req.nextUrl.searchParams.get('code_challenge_method') ?? undefined,
        resource: req.nextUrl.searchParams.get('resource') ?? undefined,
      });
      const loginPath = authorizePath ? buildOAuthLoginPath(authorizePath) : '/login';
      return NextResponse.redirect(new URL(loginPath, req.url));
    }

    const response = NextResponse.next();
    try {
      const document = await resolveConsentDocument(
        req.nextUrl.searchParams.get('client_id') ?? undefined,
        req.nextUrl.searchParams.get('redirect_uri') ?? undefined,
      );
      if (document.csp) {
        response.headers.set('Content-Security-Policy', document.csp);
      }
    } catch (error) {
      console.error('OAuth consent CSP:', error);
    }
    return response;
  }

  // OAuth DCR at issuer root: GET /register stays the signup page; POST/OPTIONS → DCR handler.
  if (
    pathname === '/register' &&
    (req.method === 'POST' || req.method === 'OPTIONS')
  ) {
    return NextResponse.rewrite(new URL('/api/oauth/register', req.url));
  }

  // Landing, auth forms, and legal pages are always public for guests.
  if (!isLoggedIn && PUBLIC_PATHS.has(pathname)) {
    if (pathname === '/') {
      const requestHeaders = new Headers(req.headers);
      requestHeaders.set('x-micasa-pathname', pathname);
      return NextResponse.next({ request: { headers: requestHeaders } });
    }
    return NextResponse.next();
  }

  if (
    !isLoggedIn &&
    (pathname.startsWith('/dashboard') ||
      pathname.startsWith('/monthly') ||
      pathname.startsWith('/admin'))
  ) {
    return Response.redirect(new URL('/login', req.nextUrl));
  }

  // Right after signup the primeros pasos may be unfinished: go there first.
  // That page sends a finished account on to its panel.
  if (isLoggedIn && pathname === '/register') {
    const target = new URL('/onboarding', req.nextUrl);
    target.search = homeOwnerQuery(ownerHint, req.auth?.user?.id).toString();
    return Response.redirect(target);
  }

  if (isLoggedIn && pathname === '/login') {
    return Response.redirect(
      new URL(
        getAppHomeHref(homeOwnerQuery(ownerHint, req.auth?.user?.id)),
        req.nextUrl,
      ),
    );
  }

  // PWA start_url: redirect before any HTML streams so the launch loader
  // renders once (a redirect from the page would reload it mid-animation).
  // The (app) layout still sends unfinished onboarding to /onboarding.
  if (isLoggedIn && pathname === '/') {
    const query = homeOwnerQuery(ownerHint, req.auth?.user?.id);
    const quick = req.nextUrl.searchParams.get('quick');
    if (quick === 'expense' || quick === 'income') {
      query.set('quick', quick);
    }
    return Response.redirect(new URL(getAppHomeHref(query), req.nextUrl));
  }

  // Legacy Inicio bookmarks → Panel financiero (preserve owner query).
  if (
    isLoggedIn &&
    (pathname === '/dashboard' || pathname.startsWith('/dashboard/'))
  ) {
    const ownerType = req.nextUrl.searchParams.get('ownerType');
    const ownerId = req.nextUrl.searchParams.get('ownerId');
    const query =
      ownerType && ownerId
        ? new URLSearchParams({ ownerType, ownerId })
        : homeOwnerQuery(ownerHint, req.auth?.user?.id);
    return Response.redirect(new URL(getAppHomeHref(query), req.nextUrl));
  }

  // The root loading screen reads the path to say "primeros pasos" here,
  // since a new account has no panel yet.
  if (pathname === '/onboarding') {
    const requestHeaders = new Headers(req.headers);
    requestHeaders.set('x-micasa-pathname', pathname);
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  return NextResponse.next();
});

export default proxy;

// Exclude static brand assets; keep app routes matched so auth redirects still run.
// Public routes are listed in PUBLIC_PATHS.
export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|icon.ico|icon|apple-touch-icon.png|apple-icon|sw.js|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
