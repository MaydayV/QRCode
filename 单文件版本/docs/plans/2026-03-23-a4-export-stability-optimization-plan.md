# A4 Export Stability Optimization Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 为大批量标签导出提供稳定可控的后台导出能力，降低前端与后端内存峰值，并在界面实时展示导出进度，避免超大请求导致失败或卡死。

**Architecture:** 保留当前小批量同步 `/api/export-pdf-a4` 路径，同时新增“后台任务导出”路径：前端分片上传图片到后端任务会话，后端将图片落盘到临时目录并异步生成 PDF/ZIP，前端轮询任务状态并展示进度，完成后下载最终文件。通过阈值策略在前端和后端双重限流，避免一次性超大 multipart 请求。

**Tech Stack:** Flask, sqlite3（现有）, tempfile/pathlib/threading, reportlab, 原生 JS + Fetch + FormData, Python unittest。

## API Contract（联调基线）

### 同步导出（小批量）

- `POST /api/export-pdf-a4`（multipart）
  - form: `mode=box|p2`
  - files: `images`（可多文件）
- 成功：
  - 单份：`application/pdf`
  - 多份：`application/zip`
- 超限（>160）：`413` JSON
  - `{\"ok\": false, \"error\": \"标签数量超过同步导出上限，请使用后台导出。\", \"limit\": 160}`

### 后台导出任务（大批量）

1. `POST /api/export-pdf-a4/jobs/start`
   - json: `{\"mode\":\"box|p2\",\"total\":1000}`
   - resp: `{\"ok\":true,\"jobId\":\"...\",\"chunkSize\":30,\"syncLimit\":160}`
2. `POST /api/export-pdf-a4/jobs/{jobId}/append`
   - multipart: files=`images`
   - resp: `{\"ok\":true,\"uploaded\":300,\"total\":1000,\"progress\":30}`
3. `POST /api/export-pdf-a4/jobs/{jobId}/seal`
   - resp: `{\"ok\":true,\"status\":\"processing\"}`
4. `GET /api/export-pdf-a4/jobs/{jobId}/status`
   - resp: `{\"ok\":true,\"status\":\"uploading|processing|ready|error|aborted\",\"uploaded\":...,\"total\":...,\"processed\":...,\"progress\":0-100,\"message\":\"...\"}`
5. `GET /api/export-pdf-a4/jobs/{jobId}/download`
   - `ready` 时返回 `application/pdf` 或 `application/zip`
6. `POST /api/export-pdf-a4/jobs/{jobId}/abort`
   - resp: `{\"ok\":true}`

## Scope / 非功能约束

- 同步导出只用于小批量（默认 <= 160 张，可配置）。
- 超过阈值时必须走后台任务导出。
- 后台任务导出支持：
  - `box`：每 8 张一份 PDF；
  - `p2`：每 32 张一份 PDF；
  - 产生多份时打包 ZIP。
- 后台任务必须有 TTL 清理，避免临时文件泄漏。
- 出错要可观测：任务状态 `error` + 文本原因。

## Task 1: 后端后台导出任务与落盘流式处理

**Files:**
- Create: `app/pdf_export_job.py`
- Modify: `app/main.py`
- Modify: `app/pdf_export.py`（新增基于文件路径的导出函数）
- Test: `tests/test_export_pdf_job_api.py`
- Test: `tests/test_export_pdf_a4.py`

**Step 1: 写失败测试（后台任务主流程）**
- 新增测试覆盖：
  - `POST /api/export-pdf-a4/jobs/start` 创建任务；
  - `POST /api/export-pdf-a4/jobs/<id>/append` 分片上传；
  - `POST /api/export-pdf-a4/jobs/<id>/seal` 启动处理；
  - `GET /api/export-pdf-a4/jobs/<id>/status` 进度变化；
  - `GET /api/export-pdf-a4/jobs/<id>/download` 下载结果（pdf 或 zip）。

**Step 2: 实现任务管理器（最小可用）**
- 在 `app/pdf_export_job.py` 实现：
  - `PdfExportJob`：状态、计数、临时目录、输出路径；
  - `PdfExportJobStore`：create/get/pop/abort/ttl cleanup；
  - 线程安全锁与状态枚举：`uploading/processing/ready/error/aborted`。
- 上传 append 时将 PNG 逐个写入临时目录，不保存在内存列表。

**Step 3: 实现落盘导出函数**
- 在 `app/pdf_export.py` 新增：
  - `build_a4_pdf_from_paths(mode, image_paths, options=None)`。
- 使用 `ImageReader(path)` 绘制，按页分批处理，不一次性加载所有 bytes。

**Step 4: 接入 Flask API**
- 在 `app/main.py` 新增 API：
  - `POST /api/export-pdf-a4/jobs/start`
  - `POST /api/export-pdf-a4/jobs/<job_id>/append`
  - `POST /api/export-pdf-a4/jobs/<job_id>/seal`
  - `GET /api/export-pdf-a4/jobs/<job_id>/status`
  - `GET /api/export-pdf-a4/jobs/<job_id>/download`
  - `POST /api/export-pdf-a4/jobs/<job_id>/abort`
- 保留现有 `POST /api/export-pdf-a4`，并加同步阈值保护（超限返回 413 + 指引走后台任务）。

**Step 5: 运行测试**
- `python -m unittest tests/test_export_pdf_job_api.py -v`
- `python -m unittest tests/test_export_pdf_a4.py -v`

---

## Task 2: 前端大批量导出流程与进度条 UI

**Files:**
- Modify: `app/templates/index.html`
- Modify: `app/static/css/app.css`
- Modify: `app/static/js/app.js`
- Test: `tests/test_frontend_template.py`

**Step 1: 写失败测试（DOM 标记 + JS 流程入口）**
- 在 `tests/test_frontend_template.py` 增加断言：
  - 进度区域容器存在（`exportProgress`）；
  - 进度条存在（`exportProgressBar`）；
  - 新函数存在（如 `startBackgroundPdfExport`, `pollPdfJobStatus`）。

**Step 2: 增加进度 UI（简洁）**
- `index.html` 增加导出进度块（默认隐藏）：文本 + 进度条 + 百分比。
- `app.css` 增加轻量样式，不破坏现有蓝色主题。

**Step 3: 前端导出策略切换**
- 在 `app.js` 增加阈值常量：`PDF_ASYNC_THRESHOLD = 160`（可调）。
- 当待导出标签数超过阈值：
  - 显示提示“已切换后台导出”；
  - 调用后台任务 API 分片上传（复用现有 chunk 模式）；
  - seal 后轮询 status，更新进度条；
  - ready 后调用 download 并触发下载。
- 小批量继续使用现有同步接口。

**Step 4: 异常与中止处理**
- 导出按钮在处理期间禁用；
- 出错时显示错误并恢复按钮状态；
- 用户取消/页面离开时调用 abort（best-effort）。

**Step 5: 运行测试**
- `python -m unittest tests/test_frontend_template.py -v`

---

## Task 3: 集成稳定性、阈值策略与文档

**Files:**
- Modify: `docs/plans/2026-03-23-a4-export-stability-optimization-plan.md`（验收勾选）
- Create: `tests/test_export_pdf_limits.py`
- Modify: `tests/test_code_api.py`

**Step 1: 写失败测试（阈值策略）**
- 覆盖：
  - 同步接口超阈值返回 `413` + 友好错误信息；
  - 后台任务接口在大批量下可完整导出。

**Step 2: 集成回归测试**
- 关键回归：
  - BOX/P2 现有导出行为不回退；
  - 多 PDF ZIP 分片数量正确；
  - 下载文件类型与文件名后缀匹配。

**Step 3: 压测脚本与结果记录（轻量）**
- 通过 unittest 内可执行案例（不引入新框架）记录：
  - 2000 张分片上传不失败；
  - 状态轮询在超时前完成。

**Step 4: 全量测试**
- `python -m unittest tests/test_packaging_scripts.py tests/test_import_table_api.py tests/test_export_zip_session.py tests/test_frontend_template.py tests/test_code_registry.py tests/test_code_api.py tests/test_export_pdf_a4.py tests/test_export_pdf_job_api.py tests/test_export_pdf_limits.py -v`

**验收勾选（测试契约已补，待实现后复核）**
- [ ] `tests/test_export_pdf_job_api.py` 覆盖 `start/append/seal/status/download/abort` 全流程
- [ ] `tests/test_export_pdf_limits.py` 覆盖同步接口 `413` 与大批量导出 `zip/pdf` 份数
- [ ] `tests/test_frontend_template.py` 覆盖导出进度 UI 与后台任务函数标记
- [ ] 后端与前端实现完成后，回填本计划中的最终验收结果

---

## 并行执行分工（Subagent Ownership）

- **Subagent A（后端核心）**
  - 负责 `app/pdf_export_job.py`, `app/main.py`, `app/pdf_export.py`
  - 不修改前端文件。

- **Subagent B（前端流程）**
  - 负责 `app/templates/index.html`, `app/static/css/app.css`, `app/static/js/app.js`
  - 不修改后端服务代码。

- **Subagent C（测试与验收）**
  - 负责 `tests/test_export_pdf_job_api.py`, `tests/test_export_pdf_limits.py`, `tests/test_frontend_template.py` 增量测试
  - 可按需要小幅调整 `tests/test_code_api.py` 断言。

> 所有 subagent 需遵守：你不是唯一编辑者，不要回滚其他人的改动；若发现他人变更冲突，按当前最新代码进行适配。

## 验收标准

- 超大导出不会因单请求字符串/内存限制失败。
- 用户可见导出进度（上传、处理中、完成）。
- 结果下载正确（单 PDF 或 ZIP 内多 PDF）。
- 测试全通过。
