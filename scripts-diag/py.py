import urllib.request, urllib.parse, urllib.error
# stdlib only, with the srpenergy library's headers
h = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
     "Accept": "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9",
     "Referer": "https://myaccount.srpnet.com/myaccountapi/api/"}
data = urllib.parse.urlencode({"username": "nobody@example.com", "password": "not-a-real-password"}).encode()
req = urllib.request.Request("https://myaccount.srpnet.com/myaccountapi/api/login/authorize", data=data, headers=h)
try:
    r = urllib.request.urlopen(req, timeout=30); print(r.status, r.read()[:400])
except urllib.error.HTTPError as e:
    print(e.code, e.read()[:400])
