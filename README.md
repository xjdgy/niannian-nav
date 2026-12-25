# 念念小站 · 个人导航站

透明磨砂玻璃风格的个人导航站：链接导航 + 留言板 + 赏图分享 + 访问统计。
Node.js 内置模块实现，**零第三方依赖**，不用 `npm install`。


![念念小站](screenshot.png)

## 功能

- 链接导航：分类、搜索、默认常用 / 展开全部，数字自动统计
- Light / Auto / Dark 三档主题，Auto 跟随系统
- 背景设置：模糊、遮罩浓度可调，管理员可上传更换整站背景
- 留言板：访客可留言、点赞，管理员可按日期筛选删除
- 赏图区：管理员上传图片，访客浏览、点赞、保存原图
- 公告、一言、站名、站长名均可在后台修改
- 访问统计仅管理员可见（PV/UV、近 30 天趋势、最近访问）
- 管理员入口隐藏（`Ctrl+Shift+A` 或连点头像 5 次），输错 3 次锁定 30 分钟

## 快速开始

需要 Node.js 18+。

```bash
ADMIN_PASSWORD=你的强密码 node server.js
# 打开 http://localhost:3000
```

数据保存在 `data.json` 和 `uploads/`，首次启动自动生成，请定期备份，不要提交到公开仓库。

## 部署

把整个目录传到服务器，用 systemd 或 pm2 守护 `node server.js`，
前面套 Caddy / Nginx 反代并开 HTTPS。反代时设置环境变量 `TRUST_PROXY=1`。

环境变量见 `.env.example`。

## 说明

- 版式灵感来自何洛文导航与 ACG 风格侧边栏，代码为原创实现。
- 内置链接为作者自用收藏，可在 `index.html` 的 `DATA` 数组里增删。
- 头像、背景、社交链接在 `index.html` 里替换成你自己的。

## License

MIT

## 权限一览

| 操作 | 访客 | 管理员 |
|---|---|---|
| 浏览 / 搜索链接 | ✅ | ✅ |
| 添加 / 删除链接 | ❌ | ✅ |
| 留言 / 点赞 | ✅ | ✅ |
| 删除留言 | ❌ | ✅ |
| 上传 / 删除赏图 | ❌ | ✅ |
| 更换背景、公告、一言、站名 | ❌ | ✅ |
| 查看访问统计 | ❌ | ✅ |

## systemd 守护示例

```ini
[Unit]
Description=Niannian Nav
After=network.target

[Service]
WorkingDirectory=/opt/nav
Environment=ADMIN_PASSWORD=你的强密码
Environment=TRUST_PROXY=1
ExecStart=/usr/bin/node server.js
Restart=always

[Install]
WantedBy=multi-user.target
```

## Caddy 反代示例

```
your-domain.top, www.your-domain.top {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy 会自动申请和续期 HTTPS 证书。

## 自定义

- 链接：在 `index.html` 的 `DATA` 数组增删，`f:1` 表示默认常用显示
- 头像 / 背景：替换 `index.html` 里的占位图，或登录后台上传背景
- 社交图标：侧边栏三个图标的链接改成你自己的
- 站名 / 站长名 / 签名 / 大标题：后台「管理员设置」里改，不用动代码

---

## English

**Niannian Nav** is a frosted-glass personal navigation site: link directory + guestbook + photo gallery + visit stats. Built with Node.js built-ins only — **zero dependencies**, no `npm install`.

Features: categorized searchable links with auto-counted stats, Light/Auto/Dark themes, adjustable background blur & overlay, admin-uploadable background, guestbook with likes, photo gallery, editable announcement/quotes/site name, admin-only visit analytics, hidden admin entry (`Ctrl+Shift+A` or tap the avatar 5 times) with brute-force lockout.

Quick start (Node.js 18+):

```bash
ADMIN_PASSWORD=your-strong-password node server.js
# open http://localhost:3000
```

Data lives in `data.json` and `uploads/` (auto-created, back them up, never commit them). Deploy behind Caddy/Nginx with HTTPS and set `TRUST_PROXY=1`.

Layout inspired by Heluowen Nav and ACG-style sidebars; code is an original implementation. MIT licensed.
