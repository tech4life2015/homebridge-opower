import http2 from 'node:http2';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const body = new URLSearchParams({ username: 'nobody@example.com', password: 'not-a-real-password' }).toString();
const post = (headers) => new Promise((done) => {
  const session = http2.connect('https://myaccount.srpnet.com');
  session.on('error', (e) => done(`error ${e.message}`));
  const q = session.request({ ':method': 'POST', ':path': '/myaccountapi/api/login/authorize', ...headers });
  let t = '', status = 0;
  q.on('response', (h) => { status = h[':status']; });
  q.on('data', (c) => { t += c; });
  q.on('end', () => { session.close(); done(`${status} ${t.slice(0, 100).replace(/\s+/g, ' ')}`); });
  q.end(body);
});
const sleep = () => new Promise((d) => setTimeout(d, 3000));
console.log('h2, only user-agent + content-type (plugin before) ->', await post({ 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded' }));
await sleep();
console.log('h2, node fetch default headers (accept */*, accept-language *, sec-fetch-mode cors) ->', await post({ 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded', accept: '*/*', 'accept-language': '*', 'sec-fetch-mode': 'cors', 'accept-encoding': 'gzip, deflate' }));
await sleep();
console.log('h2, srpenergy headers ->', await post({ 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json, text/plain, */*', 'accept-language': 'en-US,en;q=0.9', referer: 'https://myaccount.srpnet.com/myaccountapi/api/' }));
await sleep();
// Sign-in's next step and the usage API, unauthenticated: should be a clean 401, not 403
const get = (path) => new Promise((done) => {
  const session = http2.connect('https://myaccount.srpnet.com');
  const q = session.request({ ':path': path, 'user-agent': UA, accept: 'application/json, text/plain, */*', 'accept-language': 'en-US,en;q=0.9' });
  let status = 0; q.on('response', (h) => { status = h[':status']; }); q.resume(); q.on('end', () => { session.close(); done(status); });
});
console.log('h2 GET antiforgerytoken ->', await get('/myaccountapi/api/login/antiforgerytoken'));
