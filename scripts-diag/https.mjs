import https from 'node:https';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const body = new URLSearchParams({ username: 'nobody@example.com', password: 'not-a-real-password' }).toString();
const base = { 'user-agent': UA, accept: 'application/json, text/plain, */*', 'accept-language': 'en-US,en;q=0.9', referer: 'https://myaccount.srpnet.com/myaccountapi/api/', 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) };
const post = (headers) => new Promise((done) => {
  const q = https.request('https://myaccount.srpnet.com/myaccountapi/api/login/authorize', { method: 'POST', headers }, (r) => {
    let t = ''; r.on('data', (c) => { t += c; }); r.on('end', () => done(`${r.statusCode} ${t.slice(0, 160).replace(/\s+/g, ' ')}`));
  });
  q.on('error', (e) => done(`error ${e.message}`)); q.end(body);
});
console.log('https, plugin headers ->', await post(base));
await new Promise((d) => setTimeout(d, 3000));
console.log('https, accept-encoding identity ->', await post({ ...base, 'accept-encoding': 'identity' }));
await new Promise((d) => setTimeout(d, 3000));
const r = await fetch('https://myaccount.srpnet.com/myaccountapi/api/login/authorize', { method: 'POST', headers: { ...base, 'content-length': undefined, 'accept-encoding': 'identity' }, body });
console.log('fetch, accept-encoding identity ->', r.status, (await r.text()).slice(0, 100).replace(/\s+/g, ' '));
