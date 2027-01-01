import http2 from 'node:http2';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const body = new URLSearchParams({ username: 'nobody@example.com', password: 'not-a-real-password' }).toString();
const go = (headers, path = '/myaccountapi/api/login/authorize', send = body) => new Promise((done) => {
  const session = http2.connect('https://myaccount.srpnet.com');
  session.on('error', (e) => done({ status: 'error ' + e.message, t: '' }));
  const q = session.request({ ':method': send ? 'POST' : 'GET', ':path': path, ...headers });
  let t = '', status = 0, h = {};
  q.on('response', (x) => { status = x[':status']; h = x; });
  q.on('data', (c) => { t += c; });
  q.on('end', () => { session.close(); done({ status, t, h }); });
  q.end(send || undefined);
});
const sleep = () => new Promise((d) => setTimeout(d, 4000));
const minimal = { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded' };
for (let i = 1; i <= 3; i++) {
  const r = await go(minimal);
  console.log(`h2 minimal POST try ${i} ->`, r.status, r.t.slice(0, 80));
  if (r.status === 403 && i === 1) console.log('FULL 403', JSON.stringify(r.h), r.t.replace(/<style[\s\S]*?<\/style>/, '').replace(/\s+/g, ' ').slice(0, 1500));
  await sleep();
}
const g = await go({ 'user-agent': UA }, '/myaccountapi/api/login/antiforgerytoken', null);
console.log('h2 minimal GET antiforgerytoken ->', g.status, g.t.slice(0, 80));
if (g.status === 403) console.log('FULL 403', JSON.stringify(g.h), g.t.replace(/<style[\s\S]*?<\/style>/, '').replace(/\s+/g, ' ').slice(0, 1500));
