# 物料箱单标签工具（Python 本地版）

该版本保留原始页面的坐标与绘图逻辑，仅将条形码/二维码改为本地 Python 依赖生成，并新增一键导出 ZIP。

## 功能

- 保持原页面输入、校验、拼接逻辑（`BB||P||Q||1P||4L`）
- 标签绘图比例与坐标沿用原前端 Canvas 逻辑
- 条码：本地 `python-barcode` 生成 Code128 PNG
- 二维码：本地 `qrcode` + `Pillow` 生成 PNG
- 一键导出：将当前生成的全部标签打包为 ZIP

## 本地运行

1. 安装依赖

```bash
python3 -m pip install -r requirements.txt
```

2. 启动

```bash
python3 run.py
```

程序会自动打开默认浏览器。

可选参数：

```bash
python3 run.py --gui      # 使用 pywebview 窗口模式
python3 run.py --no-browser
python3 run.py --port 8080
```

## 双击启动（源码态）

- macOS：双击 `双击启动.command`
- Windows：双击 `双击启动.bat`

## 打包

### Windows EXE

在 Windows 环境执行：

```bat
build\build_windows.bat
```

输出：`dist\Box Label Generator.exe`

### macOS DMG

在 macOS 环境执行：

```bash
bash build/build_macos.sh
```

输出：`dist/Box Label Generator.app` 和 `dist/Box Label Generator.dmg`

## 说明

- `app/templates/index.html` 为当前运行页面。
- 原始历史 HTML 文件（`双击运行直接使用.html`、`index_v*.html`）保留用于对照与回退。
