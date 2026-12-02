<p align="center">
  <img src="public/brand/wordmark.svg" alt="FRAME product studio" width="440">
</p>

# FRAME 商品图 Agent

可在本地运行或部署到 Cloudflare Pages 的商品图创作工作台。上传一张商品图，选择画幅和场景，就能生成商品展示图或使用场景图。

![FRAME 商品图工作室首页预览](frame-studio-preview.png)

一个创作输入框、Chat 对话流、真实 Dify 节点进度、图片墙预览和逐张下载。页面里没有 Dify iframe。本机密钥加密保存，线上密钥由 Cloudflare Secret 管理。两者都留在服务端。

## 功能

- 上传商品图，或使用自带的样张快速试跑
- 选择画幅（1:1、3:4、4:3、2:3、3:2、16:9、9:16）和场景（商品展示、使用场景，或两种都要）
- 一次生成 1–4 张，默认 2 张
- 生成过程显示真实 Dify 节点和经过时间，而不是假进度
- 结果以图片墙展示，支持大图预览和原图下载
- 刷新页面可恢复本浏览器的会话与任务；连接中断后会尝试恢复已有结果，避免重复扣费

## 环境要求

- Node.js 24 或更高版本
- 你自己的 Dify Chatflow 应用，以及对应的 App API Key

本应用使用的输入字段是 `product_image`、`ratio`、`scene`、`count`。商品图放在 `inputs.product_image`，不是对话附件 `files`。

## 安装与启动

```bash
git clone https://github.com/AndreasChoii88/frame-product-studio.git
cd frame-product-studio
npm install
npm run key:setup
npm run dev
```

`npm run key:setup` 会在终端隐藏输入 Dify App API Key，并加密保存到本地 `.secrets/` 目录。不要把密钥写进浏览器环境变量、前端代码或 Git。

然后在本机打开 http://localhost:3000 。前端和后端共用 3000 端口，仅绑定 `127.0.0.1`。

生产构建并本地运行：

```bash
npm run build
npm start
```

## 在 Cloudflare Pages 部署

在与 GitHub 关联的 **Pages** 项目中进入 **Settings → Build & deployments**，编辑构建配置。

| 设置 | 值 |
| --- | --- |
| Production branch | `main` |
| Framework preset | None |
| Root directory | 留空，使用仓库根目录 |
| Build command | `npm run build:cloudflare` |
| Build output directory | `dist/cloudflare-pages` |

构建目录包含 Vite 编译后的页面与 `_worker.js`。`.node-version` 为构建指定 Node.js 24。不要把仓库根目录作为发布目录，否则 Pages 会把尚未编译的 `index.html` 当作首页。

在线生图需要在 Pages 的**生产环境**配置以下绑定：

1. 创建 D1 数据库，将其绑定为 `DB`，并在 D1 控制台执行 [`drizzle/0000_hot_bruce_banner.sql`](drizzle/0000_hot_bruce_banner.sql)。
2. 创建私有 R2 桶，将其绑定为 `BUCKET`。
3. 在 **Variables and Secrets** 中以加密 Secret 设置 `DIFY_API_KEY` 和 `FRAME_ACCESS_CODE`。访问码可以用 `openssl rand -hex 24` 生成。
4. 保存后重新部署 `main`。打开生产网址，确认 `/api/health` 返回 JSON 且 `ready` 为 `true`，再在首页输入访问码，使用示例照片生成一张并下载。

主页可以公开浏览，生图需要访问码。默认每个浏览器会话每天最多生成 8 张，全站每天最多 40 张。上传的商品图与提示词由 Dify 处理，图片和历史分别保存在私有 R2 与 D1 中。 [Pages 构建设置](https://developers.cloudflare.com/pages/configuration/build-configuration/) · [存储绑定和 Secret](https://developers.cloudflare.com/pages/functions/bindings/)

## 使用说明

1. 打开页面，上传商品图，也可点击“试试这张相机商品图”。样张位于 `public/assets/nikon-camera.png`。
2. 浏览器会显示预览和优化后的体积。超过 3 MB 的图片会自动降低尺寸或质量。支持 JPG、PNG、WebP、AVIF；HEIC/HEIF 优先使用浏览器解码。最大输入文件 60 MB。
3. 选择画幅、场景和数量，可补充画面要求，然后点击“生成”。
4. 生成中会锁定重复提交；“查看实时步骤”可展开执行记录。
5. 点击结果图可预览大图，点击“下载”保存原图。
6. 如果服务中断，可先点“恢复生成结果”查询原任务；真正需要再次生成时，再用“填回参数后重试”。
7. 本机地址只能在当前电脑访问。若要在手机上打开，需要另行配置网络入口。

每次生成会调用与图片数量相同次数的 Chatflow，费用按实际上游调用计算。2 张通常约 1–2 分钟。上游如果一次多图请求只返回一张或回显原图，服务端会改成 1–4 个单张任务（最多 2 个并行），并排除原图后汇总成图片墙。

## 密钥与数据

- API Key 通过 AES-256-GCM 加密存入 `.secrets/dify.enc`，独立主密钥位于 `.secrets/master.key`。目录权限 700，文件权限 600，均已被 `.gitignore` 排除。
- 只有后端会解密并在 HTTPS 请求中发送 Dify Bearer Token。前端不包含密钥或解密材料。
- `.data/` 保存生成记录、商品原图和结果，不会提交到 Git。
- 服务端不暴露 `.secrets/`、`.data/`、服务器源码和环境文件。
- 远端结果只允许公开 HTTPS 地址，并拒绝私有网络和危险重定向。
- 线上生成使用访问码和签名会话，不需要提供邮箱。

## 项目结构

- `src/main.jsx`：Chat 界面和交互
- `src/compress.js`：浏览器图片解码与压缩
- `src/style.css`、`DESIGN.md`：视觉样式和设计规范
- `public/brand/`：Logo 与仓库封面图
- `server/index.mjs`：本地服务、任务记录、SSE、恢复和结果下载
- `server/dify.mjs`：Dify API 和事件解析
- `server/generation.mjs`：单张任务编排、并行生成和断线恢复
- `scripts/setup-secret.mjs`：加密配置 API Key

Dify 接口说明见官方文档：[Chatflow 概览](https://docs.dify.ai/en/api-reference/guides/chatflow)、[上传文件](https://docs.dify.ai/en/api-reference/files/upload-file)、[发送聊天消息](https://docs.dify.ai/en/api-reference/chat-messages/send-chat-message)、[SSE 与断线恢复](https://docs.dify.ai/en/api-reference/guides/streaming)。

## 说明

按当前需求没有编写自动化测试，主要依靠真实 API 和浏览器操作验收。本地启动会启用 Node.js 的 `--use-env-proxy`，沿用电脑已有代理设置。
