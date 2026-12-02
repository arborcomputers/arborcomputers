// Runs as Vercel's build step (vercel.json "buildCommand"). If anything the site
// needs to work is missing, the deploy fails and the live site stays as it was.
//
// Remote support: /remote-support/ sends the technician's code to
// /api/remote-support/, which fetches the StartControl agent. If that function is
// missing, customers can't download the agent (this happened in Nov 2026).
import fs from 'node:fs';

const problems = [];
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);

for (const fn of ['api/forms.mjs', 'api/remote-support.mjs']) {
  const src = read(fn);
  if (!src) problems.push(`${fn} is missing`);
  else if (!/export\s+async\s+function\s+POST\b/.test(src)) problems.push(`${fn} has no POST handler`);
}

const page = read('public/remote-support/index.html');
if (!page) {
  problems.push('public/remote-support/index.html is missing');
} else {
  if (!page.includes('https://startcontrol.com/pin.php')) problems.push('remote support page no longer posts to StartControl');
  const scripts = [...new Set(page.match(/\/_next\/static\/[^"\\]+\.js/g) || [])];
  for (const s of scripts) if (!fs.existsSync(`public${s}`)) problems.push(`remote support page loads ${s}, which is missing`);
  const handler = scripts.map((s) => read(`public${s}`) || '').find((js) => js.includes('/api/remote-support/'));
  if (!handler) problems.push('no script on the remote support page sends codes to /api/remote-support/');
  else if (!handler.includes('HTMLFormElement.prototype.submit')) problems.push('remote support script lost its direct-to-StartControl fallback');
  else if (!handler.includes('sc-backup')) problems.push('remote support script lost the backup StartControl link');
}

const config = JSON.parse(read('vercel.json'));
const csp = config.headers?.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy')?.value || '';
if (!/form-action[^;]*https:\/\/startcontrol\.com/.test(csp)) problems.push('security headers block forms posting to startcontrol.com');
if (!config.rewrites?.some((r) => r.source === '/api/remote-support/')) problems.push('vercel.json is missing the /api/remote-support/ rewrite');

// Run the download helper against StartControl's real replies (saved copies, no network),
// so a change that hands customers the wrong file can't be deployed.
{
  const { POST } = await import('../api/remote-support.mjs');
  const portal = (error) => `<html><form action="pin.php"><input name="pincode"></form>
    <div class="sw-error-container ">${error}</div>
    <a href="https://swi-rc.cdn-sw.net/dre/mac/sw_mac_support.zip">Download Applet</a></html>`;
  const call = async (reply, fields = { pincode: '123456789' }) => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => reply();
    try {
      const body = new FormData();
      for (const [k, v] of Object.entries(fields)) body.set(k, v);
      const res = await POST(new Request('https://arborcomputers.com/api/remote-support/', { method: 'POST', body }));
      const type = res.headers.get('content-type') || '';
      return { status: res.status, json: type.includes('json') ? await res.json() : null, type };
    } finally { globalThis.fetch = realFetch; }
  };
  const html = (s) => () => new Response(s, { headers: { 'content-type': 'text/html' } });
  const quiet = console.error, warn = console.warn;
  console.error = console.warn = () => {};
  try {
    let r = await call(html(portal('Invalid or expired pin number.')));
    if (r.status !== 400 || r.json?.ok !== false || !/code/i.test(r.json?.message || '')) problems.push(`remote support: a wrong code should show an error, got ${r.status} ${JSON.stringify(r.json)}`);
    r = await call(html(portal('')));
    if (r.json?.ok) problems.push(`remote support: took a link from StartControl's portal page (${r.json.url})`);
    r = await call(html(portal('')), { pincode: '123456789', isMac: '1' });
    if (r.json?.ok) problems.push('remote support: took a link from StartControl\'s portal page on Mac');
    r = await call(() => new Response('MZ', { headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="agent.exe"' } }));
    if (r.status !== 200 || !r.type.includes('octet-stream')) problems.push(`remote support: a real agent file was not passed through (${r.status})`);
    r = await call(html('<meta http-equiv="refresh" content="0;url=https://swi-rc.cdn-sw.net/dre/win/agent_123.exe">'));
    if (r.json?.url !== 'https://swi-rc.cdn-sw.net/dre/win/agent_123.exe') problems.push(`remote support: a download redirect was not followed (${JSON.stringify(r.json)})`);
    r = await call(html('<meta http-equiv="refresh" content="0;url=https://swi-rc.cdn-sw.net/dre/mac/sw_mac_support.zip">'));
    if (r.json?.ok) problems.push('remote support: sent a Mac file to a Windows customer');
    r = await call(() => { throw new Error('offline'); });
    if (r.status !== 502) problems.push(`remote support: StartControl being down should hand off to StartControl's page (got ${r.status})`);
  } finally { console.error = quiet; console.warn = warn; }
}

// AI summary file (llms.txt): must exist and every link in it must be a real page.
{
  const llms = read('public/llms.txt');
  if (!llms) problems.push('public/llms.txt is missing');
  else for (const [, path] of llms.matchAll(/https:\/\/arborcomputers\.com(\/[^)\s]*)/g)) {
    const file = path.endsWith('/') ? `public${path}index.html` : `public${path}`;
    if (!fs.existsSync(file)) problems.push(`llms.txt links to ${path}, which doesn't exist`);
  }
}

if (problems.length) {
  console.error('Site check FAILED, not deploying:\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log('Site check passed.');
