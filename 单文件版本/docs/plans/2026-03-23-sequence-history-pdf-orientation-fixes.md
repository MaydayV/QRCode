# Sequence/History/PDF Orientation Fixes Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 修复规则流水交互可编辑性、补齐历史记录清理能力、修正 BOX A4 导出方向，并将 Vendor Code 规则升级为最多 6 位。

**Architecture:** 前端负责交互状态与可视化历史管理，后端 `CodeRegistry + API` 提供历史查询/删除/清链能力，PDF 导出层在绘制阶段做按模式的旋转适配。通过单元测试覆盖 API 与核心行为，避免回归。

**Tech Stack:** Flask, SQLite, 原生 JS, ReportLab, unittest

### Task 1: 先写失败测试（API/模板/PDF）

**Files:**
- Modify: `tests/test_code_api.py`
- Modify: `tests/test_frontend_template.py`
- Modify: `tests/test_export_pdf_a4.py`

**Steps:**
1. 增加历史 API 用例：查询历史、删除批次、清除当前链。
2. 增加模板标记用例：`vendorCodeInput maxlength=6` 与历史按钮存在。
3. 增加 PDF 导出用例：BOX 纵向图在 A4 单元中不应保持纵向缩小（通过内容流旋转指令断言）。

### Task 2: 实现后端历史能力与规则参数

**Files:**
- Modify: `app/code_registry.py`
- Modify: `app/main.py`

**Steps:**
1. 在 `CodeRegistry` 添加 `list_batches`、`delete_batch`、`clear_chain`。
2. 在 `main.py` 增加 `/api/code/history`、`/api/code/history/delete-batch`、`/api/code/history/clear-chain`。
3. 保持与现有 `preview/check/commit` 兼容，返回统一 JSON 字段。

### Task 3: 实现前端交互修复与历史面板

**Files:**
- Modify: `app/templates/index.html`
- Modify: `app/static/js/app.js`
- Modify: `app/static/css/app.css`

**Steps:**
1. 将 `Vendor Code` 输入约束改为最多 6 位（UI + 清洗函数调用）。
2. 去掉 `seedSerialInput` 的实时预览触发，改为提交时触发。
3. 重置按钮改为仅重置链状态与可编辑状态，不立即预览锁定。
4. 增加“历史记录”“清除当前链”按钮及面板交互。
5. 冲突原因码映射中文文案（含 duplicate-in-history）。

### Task 4: 实现 PDF 导出方向优化

**Files:**
- Modify: `app/pdf_export.py`

**Steps:**
1. 在绘制图片时获取图像原始宽高。
2. BOX 模式遇到纵向源图时自动旋转 90° 后居中铺入 100x60mm 单元。
3. P2 保持原方向绘制。

### Task 5: 回归测试与发布

**Files:**
- Modify: `README.md`（如有必要补充历史功能说明）

**Steps:**
1. 运行目标测试集并确认全部通过。
2. `git add/commit`（中文提交说明，分点）。
3. `git push origin python`。
4. 用 `gh run` 检查 Windows EXE 与 macOS DMG 构建状态。
