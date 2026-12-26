# 物料箱标生成器 v2.0（Pion + Invar 原生桌面版 + Cloudflare Workers/D1 轻量防重同步）

将原 Python/Flask + 浏览器 Canvas 版本全面升级为规范的企业级原生桌面软件：

- **原生跨平台客户端**：基于 `Pion` + `Invar`（与 `ADB-Tool` 同构），双线程严格隔离（`#render_thread` + 后台 `World` 线程），零 Python/Node 运行时依赖、无端口冲突与心跳断连、无倒计时弹窗。
- **1:1 严格复刻 3 套现有排版**：完整保留 `BOX ID`、`P2`、`普通小标签` 坐标、字号、线条、MSD/RoHS 与扫码载荷，全部升级为**纯矢量渲染**（自研 ISO/IEC 15417 Code 128 + `qrcode` + `pdf` + `NotoSansSC` 字体子集）。
- **原生热敏打印 & 单文件多页 A4 PDF**：
  - 热敏连续页矢量 PDF（BOX `100×60mm` / `60×100mm`、P2 `50×30mm`、Mini `60×40mm`），支持 X/Y 偏移（mm）微调、旋转与一键热敏直打。
  - A4 拼版输出单个连续多页矢量 PDF（不再拆分成 ZIP 里多个单页 PDF），同时保留高清 PNG ZIP 导出。
- **类 Excel 表格工作台**：支持直接从 Excel 整块粘贴（TSV）、导入 `.xlsx / .csv`（自动识别 UTF-8 / GB18030）、点击行号右侧实时预览。
- **本地 SQLite 账本 + Cloudflare Workers/D1 多人防重同步**：
  - 本地纯 Pion `sqlite` 保存完整批次明细，支持**历史批次一键热敏/A4 补打**（不重复占号）与**作废释放号段**。
  - 联网启用 `sync-worker/` 后实现多人并发原子防重、共享规则续号、冲突操作人溯源，且支持幂等重试与旧版 `label_history.db` 一键迁移。

## 目录结构

- `packages/model`：3 套标签模板规则、校验、流水号解析与双线程协议
- `packages/barcode`：纯 Pion ISO/IEC 15417 Code 128 编码与自检解码器
- `packages/render`：1:1 矢量排版引擎（热敏 PDF / A4 多页 PDF / PNG / ZIP）
- `packages/importer`：纯 Pion `.xlsx` / `.csv` / Excel 剪贴板解析器
- `packages/store`：纯 Pion SQLite 本地账本、旧版 `label_history.db` 迁移器与同步客户端
- `packages/engine`：后台 `World` 线程引擎（渲染、本地/云端防重提交、热敏系统打印调度）
- `packages/screens`：`Invar` 原生桌面界面（工作台 / 历史与补打 / 打印与同步设置）
- `sync-worker/`：Cloudflare Workers + D1 超轻量防重同步服务端与迁移 SQL
- `scripts/` & `packaging/`：macOS `.app`/`.dmg` 与 Windows 打包脚本
- `baselines/`：旧版 v1 导出样张基线

## 本地开发与验证

```bash
pionc check --workspace --include-tests --json .
pionc lint --workspace --json .
pionc fmt --check .
pionc test --workspace --json .
bash scripts/package_macos.sh

cd sync-worker && node --test test/worker.test.mjs
```
