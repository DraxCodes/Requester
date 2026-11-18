# Reverse proxy notes

**The `Secure` flag on the session cookie comes from `BASE_URL` and nothing else.** Better Auth
computes it once at startup from `BASE_URL.startsWith("https://")`; `trustedProxyHeaders` is not
enabled, so the app never reads `X-Forwarded-Proto` to make that decision. Set `BASE_URL` to the exact
`https://` origin a browser uses and the cookies are correct whatever the proxy sends.

If `BASE_URL` says `http://` while users arrive over `https://`, sessions are issued without the
`Secure` flag and the browser will still work — but the app is now lying about its own transport, and
anyone who can get a plaintext request onto the wire can replay the cookie. Set it correctly once and
leave it.

Forwarding `Host` and `X-Forwarded-Proto` is still worth doing: it is correct proxy hygiene, and it is
what a later release needs if per-request scheme detection is ever turned on. It is just not what
decides anything today, so do not go hunting through proxy headers for a cookie bug — check `BASE_URL`
first.

## nginx

```nginx
server {
    listen 443 ssl;
    server_name requester.example.com;

    # ssl_certificate / ssl_certificate_key as usual

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host  $host;
    }
}
```

A missing `X-Forwarded-Proto` does not change cookie flags in this release — `BASE_URL` decides those.
The header block above is still the right configuration to keep, because it is what a future release
would need and because it keeps logs and redirects honest.

## Nginx Proxy Manager

Proxy Host → Edit:

| Field | Value |
| --- | --- |
| Domain Names | `requester.example.com` |
| Scheme | `http` |
| Forward Hostname / IP | the Docker host's LAN address, or the container name on a shared network |
| Forward Port | `3000` |
| Block Common Exploits | on |
| Websockets Support | not required |

Then **Advanced** → Custom Nginx Configuration:

```nginx
proxy_set_header Host              $host;
proxy_set_header X-Real-IP         $remote_addr;
proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
```

NPM sets `X-Forwarded-Scheme` on its own but does not always set `X-Forwarded-Proto`, so set it
explicitly as above. This app does not read either one today (see the top of this page) — the block
is there so the configuration stays correct if that changes.

## Caddy

```caddyfile
requester.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy sends `X-Forwarded-Proto` and `Host` with no extra configuration.

## Health check

Every proxy configuration above can health-check `GET /api/health`, which returns
`{"ok":true,"version":"..."}` and a 503 when the database is unreachable.