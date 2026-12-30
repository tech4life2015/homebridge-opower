// Temporary: which request headers make www.pse.com/en/login answer normally. No login is sent.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const variants = {
  'node default': { 'user-agent': UA },
  'accept-language en-US': { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' },
  'browser-like': { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
  'accept-language * explicit': { 'user-agent': UA, 'accept-language': '*' },
};
for (const [name, headers] of Object.entries(variants)) {
  for (const url of ['https://www.pse.com/en/login', 'https://www.pse.com/']) {
    try {
      const r = await fetch(url, { headers, redirect: 'manual' });
      const text = await r.text();
      const title = /<title>([^<]*)/i.exec(text)?.[1]?.trim();
      const token = /__RequestVerificationToken/.test(text);
      console.log(`${name} | ${url} -> ${r.status} loc=${r.headers.get('location') ?? '-'} title=${title ?? '-'} token=${token} len=${text.length}`);
    } catch (e) {
      console.log(`${name} | ${url} -> error ${e.message}`);
    }
  }
}
