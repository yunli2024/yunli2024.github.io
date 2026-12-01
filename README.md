# Yunzang Li · 李允臧

个人学术主页，使用 [AcadHomepage](https://github.com/RayeRen/acad-homepage.github.io) 的静态布局。根目录的 `index.html` 是英文首页，`zh/index.html` 是中文版，`old-website/index.html` 保留原来的个人网站。博客、文章、课程项目与研究演示沿用已有地址。

直接编辑两份 HTML 即可更新内容。完整简历或成绩单可通过主页上的邮箱索取。

在仓库目录运行 `python3 -m http.server 8000 --bind 127.0.0.1` 后，可在浏览器打开 [本地预览](http://127.0.0.1:8000/)，包括通过 HTTP 加载文章的旧博客。

## 首页访客统计

中英文首页的页脚共用一个累计访客数。浏览器在本站保存随机标识，同一浏览器切换语言只增加相应首页的浏览量。站主可在 [访客记录](https://hot100-sync.12410922.workers.dev/visitors/) 登录 GitHub，查看北京时间的当天统计、中英文浏览量和最近七天的访问明细。

统计从发布后开始。公网 IP 在 Cloudflare KV 中逐条到期，D1 保留汇总和去重标识。本地预览、Do Not Track 和 Global Privacy Control 跳过记录，浏览器存储不可用时只读取累计数。[Worker 配置与验证](workers/hot100/README.md#主页访客统计)

## 模板与图片

导航、个人栏、研究条目及基础样式取自 [AcadHomepage 的此版本](https://github.com/RayeRen/acad-homepage.github.io/tree/2cc1577eeaf2f74dede6d016a70722dbd409ea2f)。`academic/css/acad-homepage.css` 为模板发布的编译样式，`academic/css/site.css` 包含本站的双语排版、小屏及打印样式。模板、Minimal Mistakes 与 Font Awesome 的许可证保存在 `academic/licenses/`。

南科大校徽来自本人的介绍材料。教育经历里的新加坡国立大学标识取自 [NUS 官网原图](https://www.nus.edu.sg/images/default-source/base/logo.png)。

ScribErase 研究条目附有方法图和论文链接。点击方法图可查看原图。
