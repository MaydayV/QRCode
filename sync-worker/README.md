# 物料箱标生成器 — 轻量同步防重服务（Cloudflare Workers + D1）

本服务只同步轻量 JSON 编码与批次记录（不传任何图片或 PDF），用于多台桌面客户端之间的**原子防重、共享流水号续号与历史批次补打同步**。

## 部署步骤（人工确认后执行）

1. 安装依赖并登录 Cloudflare：
   ```bash
   cd sync-worker
   npm install
   npx wrangler login
   ```
2. 创建 D1 数据库并把返回的 `database_id` 填入 `wrangler.jsonc`：
   ```bash
   npx wrangler d1 create box-label-sync-db
   npx wrangler d1 migrations apply box-label-sync-db --remote
   ```
3. 设置团队口令（通过 Secret，绝不写入仓库）：
   ```bash
   npx wrangler secret put TEAM_TOKEN
   ```
4. 部署 Worker：
   ```bash
   npx wrangler deploy
   ```
5. 在桌面客户端「设置 → 团队同步」填入部署后的 `https://<worker>.workers.dev`、团队口令与操作人名称，点击「测试连接」即可。
