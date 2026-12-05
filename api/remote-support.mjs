// Remote support download: the /remote-support/ page POSTs the technician's code here.
// We pass it to StartControl (N-able Take Control) and hand the support agent back.
//
// The page script (public/_next/static/.../1avnofjcbceud.js) accepts either:
//   - JSON { ok: true, url }      -> browser goes to url (a direct download link)
//   - JSON { ok: false, message } -> message is shown under the form
//   - any other body              -> saved as a file, name from Content-Disposition

const PHONE = '734-707-1122';
const STARTCONTROL = 'https://startcontrol.com/pin.php?Lang=en';
const FIELDS = ['pincode', 'conn_op', 'part1', 'part2', 'part3', 'part4', 'isMac', 'isLinux', 'linuxType'];
const FILE_LINK = /\.(exe|msi|zip|dmg|pkg|rpm|deb)(\?|$)|download/i;

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const fail = (status, message) => json(status, { ok: false, message });

// Find a download link in an HTML reply (meta refresh, JS redirect or a plain link).
function linkIn(html, base) {
  const found = [
    /http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"'>\s]+)/i,
    /(?:window\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i,
    /href=["']([^"']+\.(?:exe|msi|zip|dmg|pkg|rpm|deb)(?:\?[^"']*)?)["']/i,
  ].map((re) => re.exec(html)?.[1]).find(Boolean);
  if (!found) return null;
  try {
    const url = new URL(found.replace(/&amp;/g, '&'), base);
    return url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

const BAD_CODE = `That code didn't work. It may be mistyped or expired: check the digits, or ask your technician for a new code. Need help? Call ${PHONE}.`;

// Text of StartControl's error box ("Invalid or expired pin number."), if it shows one.
export function startControlError(html) {
  const box = /class=["'][^"']*sw-error-container[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(html)?.[1] || '';
  const text = box.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return /invalid|expired|not valid|incorrect|not found/i.test(text) ? text : null;
}

// StartControl's own code-entry page (has the code box), as opposed to a download page.
export function isPortalPage(html) {
  return /name=["']?pincode["']?/i.test(html);
}

// A Mac file must never go to a Windows/Linux customer, and the other way round.
function rightPlatform(link, form) {
  const isMacFile = /\/mac\/|\.(dmg|pkg)(\?|$)|_mac_/i.test(link);
  return isMacFile === Boolean(form.get('isMac'));
}

// Only our own pages may use this helper (browsers always send Origin on a POST).
const OWN_SITES = new Set(['https://arborcomputers.com', 'https://www.arborcomputers.com']);
export function allowedOrigin(origin) {
  if (!origin) return true; // not a browser cross-site request (e.g. our uptime check)
  if (OWN_SITES.has(origin)) return true;
  return /^https:\/\/arborcomputers-[a-z0-9-]+\.vercel\.app$/.test(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
}

// Best-effort per-IP limit so nobody can use us to guess codes (each instance keeps its own counts).
// A real customer enters a code once or twice.
const hits = new Map();
export function tooMany(ip, now = Date.now(), max = 15, windowMs = 10 * 60 * 1000) {
  const recent = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > max;
}

export async function POST(request) {
  if (!allowedOrigin(request.headers.get('origin') || '')) return fail(403, `Please use the form on arborcomputers.com/remote-support, or call ${PHONE}.`);
  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return fail(429, `Too many attempts. Please wait a few minutes, or call ${PHONE}.`);

  let form;
  try { form = await request.formData(); } catch { return fail(400, 'Please enter the code from your technician.'); }

  const body = new URLSearchParams();
  for (const k of FIELDS) {
    const v = form.get(k);
    if (typeof v === 'string' && v.trim()) body.set(k, v.trim().slice(0, 20));
  }
  if (body.has('pincode')) body.set('pincode', body.get('pincode').replace(/\D/g, ''));
  const hasPin = /^\d{9}$/.test(body.get('pincode') || '');
  const hasCard = ['part1', 'part2', 'part3', 'part4'].every((k) => body.has(k));
  if (!hasPin && !hasCard) return fail(400, 'Enter the complete code provided by your technician.');

  let res;
  try {
    res = await fetch(STARTCONTROL, {
      method: 'POST',
      body,
      redirect: 'follow',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': request.headers.get('user-agent') || 'Mozilla/5.0',
        'accept-language': request.headers.get('accept-language') || 'en',
      },
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    console.error('remote-support: StartControl unreachable', e.message);
    return fail(502, `We couldn't reach the remote support service. Please try again or call ${PHONE}.`);
  }

  const type = res.headers.get('content-type') || '';
  const disposition = res.headers.get('content-disposition') || '';
  const isFile = /attachment|filename=/i.test(disposition) || (type && !/text\/html|application\/json/i.test(type));

  if (res.ok && isFile) {
    // Landed on a plain download link: let the browser fetch it straight from StartControl.
    if (res.redirected && res.url && res.url.startsWith('https://')) {
      if (!rightPlatform(res.url, form)) {
        res.body?.cancel();
        console.error('remote-support: StartControl sent a file for the wrong computer type', res.url);
        return fail(502, `Opening StartControl directly. If nothing downloads, call ${PHONE}.`);
      }
      res.body?.cancel();
      return json(200, { ok: true, url: res.url });
    }
    const headers = { 'content-type': type || 'application/octet-stream', 'cache-control': 'no-store' };
    if (disposition) headers['content-disposition'] = disposition;
    const length = res.headers.get('content-length');
    if (length) headers['content-length'] = length;
    return new Response(res.body, { status: 200, headers });
  }

  const html = await res.text().catch(() => '');

  // Wrong, mistyped or expired code: StartControl shows its portal page again with an
  // error box. Tell the customer plainly instead of handing them a file.
  const error = startControlError(html);
  if (res.ok && error) {
    console.warn('remote-support: StartControl rejected the code:', error);
    return fail(400, BAD_CODE);
  }

  // StartControl's normal portal page always carries generic links (for example the Mac
  // applet zip). Never take a link from it: that sent Windows customers a Mac file.
  // Only a page that is NOT the portal (a redirect page) may hand us a download link.
  const link = res.ok && !isPortalPage(html) ? linkIn(html, res.url || STARTCONTROL) : null;
  if (link && FILE_LINK.test(new URL(link).pathname + new URL(link).search) && rightPlatform(link, form)) {
    return json(200, { ok: true, url: link });
  }

  // Anything else (a wrong or expired code, an outage, or a reply we don't recognise):
  // answer 502 so the page sends the customer straight to StartControl's own page,
  // which shows its own message or starts the download.
  console.error('remote-support: no download from StartControl', res.status, res.url, html.replace(/\s+/g, ' ').slice(0, 500));
  return fail(502, `Opening StartControl directly. If nothing downloads, call ${PHONE}.`);
}

export function GET() {
  return fail(405, 'Method not allowed');
}
