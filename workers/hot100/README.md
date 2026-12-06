# Hot 100 登录与同步

刷题页面位于 `/hot100/`，从主页的 Projects 进入。未连接 Worker 时，题序、收藏和备注保存在当前浏览器。首次登录会把本机的修改合并进个人账号。

## 在 Cloudflare 建库

在 Windows PowerShell 中进入仓库的 `workers/hot100` 目录，运行以下命令。Wrangler 通过 npx 运行，静态网页无需构建。

```powershell
npx.cmd --yes wrangler@4.158.0 login
npx.cmd --yes wrangler@4.158.0 d1 create hot100
Copy-Item -LiteralPath wrangler.toml.example -Destination wrangler.toml
```

把创建结果中的数据库 ID 填入 `wrangler.toml` 的 `database_id`。确认 `SITE_URL` 是正式页面的完整地址，示例已填写 `https://yunli2024.github.io/hot100/`。模板中的 `OWNER_GITHUB_ID` 是公开账号 yunli2024 的数字 ID。Worker 使用这个 ID 限制私人记录的访问。[D1 创建指南](https://developers.cloudflare.com/d1/get-started/)

## 创建 GitHub OAuth App

在 [GitHub Developer settings](https://github.com/settings/developers) 的 **OAuth Apps** 中创建应用。若 Worker 名称沿用 `hot100-sync`，Cloudflare 子域沿用现有博客点赞服务的 `12410922`，对应配置如下。实际地址以 Cloudflare 为准。

| GitHub 设置 | 值 |
| --- | --- |
| Application name | Hot 100 复习手记 |
| Homepage URL | `https://yunli2024.github.io/hot100/` |
| Authorization callback URL | `https://hot100-sync.12410922.workers.dev/auth/callback` |

将 Client ID 填入本地 `wrangler.toml` 的 `GITHUB_CLIENT_ID`，生成的 Client Secret 留到下一步在 Wrangler 提示中输入。登录仅使用公开账号标识。[GitHub OAuth App 指南](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app)

## 启用同步

```powershell
npx.cmd --yes wrangler@4.158.0 d1 execute hot100 --remote --file schema.sql
npx.cmd --yes wrangler@4.158.0 deploy
npx.cmd --yes wrangler@4.158.0 secret put GITHUB_CLIENT_SECRET
```

在 `apps/hot100/config.mjs` 将 `workerOrigin` 设为上一步部署显示的 Worker 源地址，例如 `https://hot100-sync.12410922.workers.dev`。把静态页面、Projects 入口和这个公开地址一同发布到 GitHub Pages。Client Secret 只保存在 Worker secrets。[Cloudflare secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

电脑登录后收藏一道题、写备注，并在「我的顺序」拖动它。看到「已同步」后，用手机登录同一个 GitHub 账号检查三项记录。离线修改会在联网后重试。跨设备分别修改不同字段会合并，同一条备注的两个版本以服务端最后收到的编辑为准。页面回到前台时立即拉取，停留在前台时每 20 秒检查一次。

## Cloudflare 页面入口

Worker 的静态资源绑定同时提供 `https://hot100-sync.12410922.workers.dev/` 入口，资源来自仓库的 `apps/hot100/` 目录。它与 GitHub Pages 使用同一个 D1 数据库，登录后读取相同的个人记录。`READER_SITE_URL` 和 `SITE_URL` 是登录返回地址的完整白名单，OAuth 回调地址仍为 Worker 的 `/auth/callback`。

已部署旧版数据库时，先检查 `PRAGMA table_info(login_attempts)`，仅在缺少 `return_to` 列时执行一次下面的迁移，再部署 Worker：

```powershell
npx.cmd --yes wrangler@4.158.0 d1 execute hot100 --remote --command "ALTER TABLE login_attempts ADD COLUMN return_to TEXT;"
```

## 中文题面

登录后点开题目，可以在页内阅读完整中文题面，继续点「一句提示」才会显示复习提示。`catalog.mjs` 保存官方题号和中文标题，`statements.mjs` 固定 Doocs 上游提交并按题号对应来源文件。读取范围为源文件的 `description:start` 至 `description:end`，正文 HTML 保持原样。页面标注题面快照出处和 CC BY-SA 4.0 许可，并保留力扣官方链接。[Doocs 中文题面快照](https://github.com/doocs/leetcode/tree/8c8da55de17fd7ce04f0cc3f84cf82fc56e7e3d1) · [上游许可](https://github.com/doocs/leetcode/blob/8c8da55de17fd7ce04f0cc3f84cf82fc56e7e3d1/LICENSE)

Worker 的 `GET /statements/{题号}` 校验登录身份后读取 D1 私有缓存，缺失时拉取上游快照。浏览器也按账号缓存已阅读的题面，已缓存内容可以离线阅读。切换登录状态时，页面清除已展开的题面。来源读取失败时可以原地重试。缓存表中的语言字段保留为 `zh-CN`，以后可按语言扩展，个人记录仍使用稳定题号。

## 主页访客统计

访客页在 Worker 的 `/visitors/`，复用已有 GitHub OAuth 应用和所有者校验。公开的 `/api/visits` 只返回累计人数。受保护的 `/api/visits/report` 提供统计及分页明细。管理员日期按北京时间计算。

部署到已有 Worker 时保留原有配置、绑定和 secrets。在同一账号创建 KV 命名空间（一次即可），将其 ID 填入 `wrangler.toml` 的 `VISIT_IPS` 绑定，按示例补上定时触发器。依次应用可重复执行的迁移、发布 Worker，最后发布主页的统计脚本。

```sh
npx wrangler@4.158.0 kv namespace create homepage-visit-ips
npx wrangler@4.158.0 d1 execute hot100 --remote --file visits.sql
npx wrangler@4.158.0 deploy --keep-vars
```

登录访客后台后，点「将此浏览器标记为本人」。浏览器会到主页读取原有的随机标识，再返回后台完成标记。每个常用浏览器各标记一次。标记会应用到最近七天内同一浏览器的旧记录，也可以在后台撤销。筛选项作用于访问明细，汇总仍包含全部访问。

公网 IP 存在带七天到期时间的 KV 中。D1 保存随机引用、页面、时间、去重摘要、Cloudflare 提供的出口 IP 属地和网络，以及浏览器上报的可见时长估算。切到后台时暂停计时，页面可见期间每 30 秒同步一次，切走时再尝试同步。旧记录和未收到测量的记录对应字段显示为「—」。每小时清理七天前的明细，查询也按七天窗口过滤。汇总和本人浏览器的标记独立保留，后台明细要求已验证的本人会话。

## 本地验证

从仓库根目录运行 `python scripts/site.py serve`，然后访问 `http://localhost:8000/projects.html`。在 Node.js 24 下运行 `node --test workers/hot100/worker.test.mjs` 可验证账号限制、一次性交接、双设备合并及重复提交。正式 Worker 校验 Pages 来源，本地联调可使用独立的 Worker 配置、D1 本地数据库及匹配的 OAuth 回调。
