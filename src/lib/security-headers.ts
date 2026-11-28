/**
 * The app's Content-Security-Policy, one value for every response. Both src/proxy.ts (on every request it lets
 * through) and next.config.ts headers() send it: a response carries one Content-Security-Policy header and the proxy's
 * replaces the config's, so two different values would silently drop one of them. Keep every directive here.
 *
 * - frame-ancestors 'none': no other site may frame the app (clickjacking: a framed page's clicks send same-origin API
 *   requests the proxy can't tell from the user's own). The app frames none of its own pages.
 * - img-src / media-src / font-src: only this origin or local data:/blob: URLs. Model output is untrusted, and
 *   Mermaid's strict mode still lets a diagram point at other hosts (image shapes, <img> in labels, CSS url() in
 *   classDef/style/themeCSS) and loads them while it renders, so the browser must refuse those fetches. Every page
 *   carries it: a client-side navigation keeps the policy of the document first loaded.
 *
 * Scripts and styles are left unrestricted (Next's inline scripts, dev mode and HMR need them).
 */
export const CONTENT_SECURITY_POLICY = [
  "frame-ancestors 'none'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
].join('; ');
