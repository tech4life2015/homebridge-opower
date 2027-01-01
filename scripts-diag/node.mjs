const A = 'https://myaccount.srpnet.com/myaccountapi/api/login/authorize';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const body = new URLSearchParams({ username: 'nobody@example.com', password: 'not-a-real-password' }).toString();
const variants = {
  'node, plugin headers now': { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json, text/plain, */*', 'accept-language': 'en-US,en;q=0.9', referer: 'https://myaccount.srpnet.com/myaccountapi/api/' },
  'node, plus origin and login-page referer': { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json, text/plain, */*', 'accept-language': 'en-US,en;q=0.9', origin: 'https://myaccount.srpnet.com', referer: 'https://myaccount.srpnet.com/power/login', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' },
};
for (const [name, headers] of Object.entries(variants)) {
  const r = await fetch(A, { method: 'POST', headers, body, redirect: 'manual' });
  const text = await r.text();
  console.log(name, '->', r.status, text.slice(0, 300).replace(/\s+/g, ' '));
  await new Promise((done) => setTimeout(done, 3000));
}
