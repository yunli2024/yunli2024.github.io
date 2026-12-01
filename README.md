# Yunzang Li · 李允臧

个人学术主页，使用 AcadHomepage 的静态布局。编辑 [英文首页](homepage/index.html) 或 [中文首页](homepage/zh/index.html) 即可更新网页。完整简历或成绩单可通过主页邮箱索取。

| 仓库目录 | 内容 | 线上入口 |
| --- | --- | --- |
| `homepage/` | 双语首页、头像、研究插图、字体和访客统计脚本 | [英文](https://yunli2024.github.io/) · [中文](https://yunli2024.github.io/zh/) |
| `old-website/` | 原个人站、博客文章、课程项目和各页的图片与样式 | [旧站](https://yunli2024.github.io/old-website/) · [博客](https://yunli2024.github.io/blog.html) |
| `research/coErase/` | 项目介绍和各版结果图册 | [coErase](https://yunli2024.github.io/coErase/) |
| `research/RolloutRemover/` | 交互演示、论文示例和两套正式问卷 | [演示](https://yunli2024.github.io/RolloutRemover/interactive/) · [问卷一](https://yunli2024.github.io/survey/1/) · [问卷二](https://yunli2024.github.io/survey/2/) |
| `apps/hot100/` | Hot 100 复习手记和访客后台的前端 | [Hot 100](https://yunli2024.github.io/hot100/) |
| `workers/hot100/` | Cloudflare 服务、数据库结构和测试 | [部署说明](workers/hot100/README.md) |

在仓库根目录运行 `python3 scripts/site.py serve --open` 即可预览。运行 `python3 scripts/site.py build <空目录>` 可生成完整静态网站。GitHub Actions 使用同一份 [网址映射](scripts/site.py) 发布 `main` 分支。站内链接、博客点赞使用的文章路径和已发出的问卷地址沿用原值。

## 首页访客统计

中英文首页的页脚共用一个累计访客数。浏览器在本站保存随机标识，同一浏览器切换语言只增加相应首页的浏览量。站主可在 [访客记录](https://hot100-sync.12410922.workers.dev/visitors/) 登录 GitHub，查看北京时间的当天统计、中英文浏览量和最近七天的访问明细。

统计从发布后开始。公网 IP 在 Cloudflare KV 中逐条到期，D1 保留汇总和去重标识。本地预览、Do Not Track 和 Global Privacy Control 跳过记录，浏览器存储不可用时只读取累计数。[Worker 配置与验证](workers/hot100/README.md#主页访客统计)

## 模板与图片

导航、个人栏、研究条目及基础样式来自 AcadHomepage。`homepage/assets/css/acad-homepage.css` 是模板发布的样式，`homepage/assets/css/site.css` 包含本站的双语排版、小屏及打印样式。[模板版本](https://github.com/RayeRen/acad-homepage.github.io/tree/2cc1577eeaf2f74dede6d016a70722dbd409ea2f) · [模板和字体许可证](homepage/assets/licenses/)

南科大校徽来自本人的介绍材料。教育经历里的新加坡国立大学标识取自 [NUS 官网原图](https://www.nus.edu.sg/images/default-source/base/logo.png)。

ScribErase 研究条目附有方法图和论文链接。点击方法图可查看原图。
