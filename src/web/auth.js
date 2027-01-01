import { randomBytes, timingSafeEqual } from 'crypto';

// Who may use `backdrop web` (docs/specs/web.md, D5). Any local program and any page open in the browser can reach a
// loopback port, so each run has a random token (kept by `backdrop restart`), which the URL printed at start carries once. The page keeps it in
// localStorage, which only this origin (this port) can read, and sends it in a header on every request; the event
// stream and pictures, which cannot send headers, carry it as ?token= on a GET. There is no cookie: browsers send
// 127.0.0.1 cookies to every port, so any other local server the browser visits would get it. A form or fetch from
// another site cannot set the header without a CORS preflight this server never answers (CSRF). The pages and their
// scripts and styles hold no secret and need no token. Host and Origin must name this server, which stops DNS
// rebinding.

export const HEADER = 'x-backdrop-token';
const SAFE_METHODS = new Set(['GET', 'HEAD']);

export function createToken() {
  return randomBytes(24).toString('base64url');
}

export function sameToken(given, token) {
  if (typeof given !== 'string' || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

// The hosts this server answers to: loopback names with its port
export function allowedHosts(port) {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
}

// The pages and their files: no secret in them, so no token (the page reads it from the first URL)
export const PUBLIC_PATH = /^\/(?:|library|history|visualizer|config|status|search|static\/[\w.-]+)$/;

// Why a request is refused, or null when it may go on. url is the parsed request URL.
export function refusal(request, url, { token, port }) {
  const hosts = allowedHosts(port);
  // A tunnel from another local port arrives with that port: say what to use instead
  if (!hosts.has(request.headers.host)) return { status: 403, error: `Unknown host; use 127.0.0.1:${port} (an SSH tunnel needs this same port at both ends)` };
  const { origin } = request.headers;
  if (origin && !hosts.has(origin.replace(/^http:\/\//, ''))) return { status: 403, error: 'Requests from other sites are refused' };
  const safe = SAFE_METHODS.has(request.method);
  if (safe && PUBLIC_PATH.test(url.pathname)) return null;
  if (sameToken(request.headers[HEADER], token)) return null;
  if (safe && sameToken(url.searchParams.get('token'), token)) return null;
  return { status: 401, error: 'Open the address `backdrop web` printed (it carries this run\'s token)' };
}
