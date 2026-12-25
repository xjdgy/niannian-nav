# Niannian Nav · Personal Navigation Site

[中文](README.md) | [English](README.en.md)

![Niannian Nav](screenshot.png)

**Niannian Nav** is a frosted-glass personal navigation site: link directory + guestbook + photo gallery + visit stats. Built with Node.js built-ins only — **zero dependencies**, no `npm install`.

Features: categorized searchable links with auto-counted stats, Light/Auto/Dark themes, adjustable background blur & overlay, admin-uploadable background, guestbook with likes, photo gallery, editable announcement/quotes/site name, admin-only visit analytics, hidden admin entry (`Ctrl+Shift+A` or tap the avatar 5 times) with brute-force lockout.

Quick start (Node.js 18+):

```bash
ADMIN_PASSWORD=your-strong-password node server.js
# open http://localhost:3000
```

Data lives in `data.json` and `uploads/` (auto-created, back them up, never commit them). Deploy behind Caddy/Nginx with HTTPS and set `TRUST_PROXY=1`.

Layout inspired by Heluowen Nav and ACG-style sidebars; code is an original implementation. MIT licensed.
