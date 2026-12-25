# Niannian Nav · Personal Navigation Site

[中文](README.md) | [English](README.en.md)

A frosted-glass personal navigation site: link directory + guestbook + photo gallery + visit stats.
Built with Node.js built-ins only — **zero dependencies**, no `npm install`.

![Niannian Nav](screenshot.png)

## Features

- Link directory: categories, search, favorites / show-all toggle, auto-counted stats
- Light / Auto / Dark themes; Auto follows your system
- Background settings: adjustable blur and overlay, admin can upload a new site-wide background
- Guestbook: visitors can post and like; admin can filter by date and delete
- Photo gallery: admin uploads, visitors browse, like, and save originals
- Announcement, quotes, site name, and owner name editable in the admin panel
- Visit analytics visible to admin only (PV/UV, 30-day trend, recent visits)
- Hidden admin entry (`Ctrl+Shift+A` or tap the avatar 5 times), lockout after 3 wrong passwords

## Quick Start

Requires Node.js 18+.

```bash
ADMIN_PASSWORD=your-strong-password node server.js
# open http://localhost:3000
```

Data lives in `data.json` and `uploads/`, created on first run. Back them up regularly and never commit them to a public repo.

## Permissions

| Action | Visitor | Admin |
|---|---|---|
| Browse / search links | ✅ | ✅ |
| Add / delete links | ❌ | ✅ |
| Post / like guestbook messages | ✅ | ✅ |
| Delete guestbook messages | ❌ | ✅ |
| Upload / delete gallery photos | ❌ | ✅ |
| Change background, announcement, quotes, site name | ❌ | ✅ |
| View visit analytics | ❌ | ✅ |

## Deployment

Copy the folder to your server, run `node server.js` under systemd or pm2, and put Caddy / Nginx in front for HTTPS. Set `TRUST_PROXY=1` when behind a reverse proxy. See `.env.example` for environment variables.

### systemd example

```ini
[Unit]
Description=Niannian Nav
After=network.target

[Service]
WorkingDirectory=/opt/nav
Environment=ADMIN_PASSWORD=your-strong-password
Environment=TRUST_PROXY=1
ExecStart=/usr/bin/node server.js
Restart=always

[Install]
WantedBy=multi-user.target
```

### Caddy example

```
your-domain.top, www.your-domain.top {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy obtains and renews HTTPS certificates automatically.

## Customization

- Links: edit the `DATA` array in `index.html`; `f:1` marks a default favorite
- Avatar / background: replace the placeholder images in `index.html`, or upload a background in the admin panel
- Social icons: point the three sidebar links to your own profiles
- Site name / owner name / tagline / headline: change them in Admin Settings, no code edits needed

## Notes

- Layout inspired by Heluowen Nav and ACG-style sidebars; the code is an original implementation.
- The bundled links are the author's own collection; edit them freely.

## License

MIT
