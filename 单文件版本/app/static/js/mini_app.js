(() => {
  const fields = [
    { key: 'pn', label: 'PN', placeholder: 'PN（每行一条）' },
    { key: 'qty', label: 'QTY', placeholder: 'QTY（每行一条）' },
    { key: 'mpn', label: 'MPN (QVL)', placeholder: 'MPN (QVL)（每行一条）' }
  ];

  const MAX_PREVIEW_CARDS = 40;
  const ZIP_CHUNK_SIZE = 30;
  const PDF_CHUNK_SIZE = 30;
  const PDF_SYNC_LIMIT = 160;
  const ESTIMATE_BASE_SECONDS = 1;
  const ESTIMATE_PER_ROW_SECONDS = 0.032;

  const miniForm = document.getElementById('miniForm');
  const miniInputs = document.getElementById('miniInputs');
  const miniInputTemplate = document.getElementById('miniInputTemplate');
  const miniMessage = document.getElementById('miniMessage');
  const miniResults = document.getElementById('miniResults');
  const miniEstimateText = document.getElementById('miniEstimateText');
  const miniPreviewSummary = document.getElementById('miniPreviewSummary');
  const miniImportDataBtn = document.getElementById('miniImportDataBtn');
  const miniImportTemplateLink = document.getElementById('miniImportTemplateLink');
  const miniImportFileInput = document.getElementById('miniImportFileInput');
  const miniExportZipBtn = document.getElementById('miniExportZipBtn');
  const miniExportPdfBtn = document.getElementById('miniExportPdfBtn');

  /** @type {{filename:string, blob:Blob, previewUrl:string, pill:string}[]} */
  let latestGeneratedLabels = [];

  renderInputs();
  bindEvents();
  updateEstimateText();
  updateExportButtonsState();

  function renderInputs() {
    miniInputs.innerHTML = '';
    fields.forEach(field => {
      const fragment = miniInputTemplate.content.cloneNode(true);
      const label = fragment.querySelector('label');
      const strong = fragment.querySelector('strong');
      const textarea = fragment.querySelector('textarea');
      if (!label || !strong || !textarea) return;
      strong.textContent = field.label;
      textarea.placeholder = field.placeholder;
      textarea.dataset.key = field.key;
      textarea.classList.add('data-textarea');
      textarea.addEventListener('input', () => {
        textarea.classList.remove('input-invalid');
        updateEstimateText();
      });
      miniInputs.appendChild(fragment);
    });
  }

  function bindEvents() {
    miniForm.addEventListener('submit', async event => {
      event.preventDefault();
      clearMessage();
      clearResults();

      const textareas = getTextareas();
      textareas.forEach(area => area.classList.remove('input-invalid'));

      const columns = textareas.map(area => splitLines(area.value));
      const rowCount = columns[0].length;

      if (!rowCount) {
        textareas[0]?.classList.add('input-invalid');
        showError('请至少填写一条 PN 数据。');
        return;
      }

      const invalid = columns
        .map((col, idx) => ({ idx, col }))
        .filter(item => item.col.length !== rowCount);
      if (invalid.length) {
        invalid.forEach(item => textareas[item.idx]?.classList.add('input-invalid'));
        showError('三列输入的行数必须完全一致（PN / QTY / MPN）。');
        return;
      }

      try {
        await renderMiniLabels(columns);
        updateExportButtonsState();
      } catch (err) {
        console.error(err);
        showError(err.message || '生成标签失败，请稍后重试。');
        clearResults();
      }
    });

    miniImportDataBtn.addEventListener('click', () => {
      miniImportFileInput.value = '';
      miniImportFileInput.click();
    });

    miniImportFileInput.addEventListener('change', handleImportFileSelected);
    miniImportTemplateLink.addEventListener('click', downloadImportTemplate);

    miniExportZipBtn.addEventListener('click', exportZip);
    miniExportPdfBtn.addEventListener('click', exportPdfA4);
  }

  async function handleImportFileSelected(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    const defaultLabel = '<span class="icon">📥</span>导入 Excel/CSV';
    miniImportDataBtn.disabled = true;
    miniImportDataBtn.innerHTML = '<span class="icon">⏳</span>导入中...';

    try {
      const formData = new FormData();
      formData.append('mode', 'mini');
      formData.append('file', file, file.name || 'mini-import');

      const response = await fetch('/api/import-table', {
        method: 'POST',
        body: formData
      });
      const payload = await response.json();
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || '导入失败，请稍后重试。');
      }

      applyImportedColumns(payload.columns || []);
      clearMessage();
    } catch (err) {
      console.error(err);
      showError(err.message || '导入失败，请稍后重试。');
    } finally {
      miniImportDataBtn.innerHTML = defaultLabel;
      miniImportDataBtn.disabled = false;
      miniImportFileInput.value = '';
    }
  }

  function applyImportedColumns(columns) {
    const textareas = getTextareas();
    textareas.forEach((textarea, idx) => {
      const values = Array.isArray(columns[idx]) ? columns[idx] : [];
      textarea.value = values.map(v => String(v ?? '').trim()).filter(Boolean).join('\n');
      textarea.classList.remove('input-invalid');
    });
    clearResults();
    clearMessage();
    updateEstimateText();
  }

  function downloadImportTemplate() {
    const headers = ['PN', 'QTY', 'MPN (QVL)'];
    const row = ['271061220106', '4000', 'RC0402FR-0722RL'];
    const csvText = [headers.map(csvEscape).join(','), row.map(csvEscape).join(',')].join('\n');
    const blob = new Blob([`\ufeff${csvText}`], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, 'mini-label-import-template.csv');
  }

  async function renderMiniLabels(columns) {
    const [pnCol, qtyCol, mpnCol] = columns;
    const rowCount = pnCol.length;

    const W = 3000;
    const H = 2000;
    const margin = 130;
    const innerW = W - margin * 2;
    const innerH = H - margin * 2;

    clearResults();

    for (let i = 0; i < rowCount; i += 1) {
      const pn = String(pnCol[i] || '').trim();
      const qty = String(qtyCol[i] || '').trim();
      const mpn = String(mpnCol[i] || '').trim();
      if (!pn || !qty || !mpn) {
        throw new Error(`第 ${i + 1} 行存在空值，请检查 PN / QTY / MPN。`);
      }

      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = '#222';
      ctx.lineWidth = 3;
      ctx.strokeRect(margin, margin, innerW, innerH);

      const section1H = Math.round(innerH * 0.50);
      const section2H = Math.round(innerH * 0.18);
      const section3H = innerH - section1H - section2H;
      const split1Y = margin + section1H;
      const split2Y = split1Y + section2H;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(margin, split1Y);
      ctx.lineTo(margin + innerW, split1Y);
      ctx.stroke();

      ctx.fillStyle = '#111';
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';

      drawLine(ctx, `(P)PN : ${pn}`, margin + 70, margin + section1H * 0.33, innerW - 140, 152);
      const pnBarcode = await makeBarcode(pn, { scale: 6, height: 22 });
      drawBarcodeNoStretch(
        ctx,
        pnBarcode,
        margin + 70,
        margin + Math.round(section1H * 0.46),
        innerW - 140,
        Math.round(section1H * 0.42)
      );

      drawLine(ctx, `(Q)QTY:${qty}`, margin + 70, split1Y + section2H * 0.68, innerW - 140, 144);
      drawLine(ctx, `(1P)MPN(QVL) : ${mpn}`, margin + 70, split2Y + section3H * 0.60, innerW - 140, 142);

      const pngBlob = await canvasToBlob(canvas);
      const previewUrl = URL.createObjectURL(pngBlob);
      const pillText = `${pn}||${qty}||${mpn}`;
      const filename = `${sanitizeFilename(pn) || `mini-${i + 1}`}.png`;

      latestGeneratedLabels.push({ filename, blob: pngBlob, previewUrl, pill: pillText });
      appendResultCard(i, previewUrl, pillText);
    }

    updatePreviewSummary(latestGeneratedLabels.length);
  }

  function drawLine(ctx, text, x, baselineY, maxWidth, initialSize) {
    let size = initialSize;
    while (size > 56) {
      ctx.font = `700 ${size}px Arial, sans-serif`;
      if (ctx.measureText(text).width <= maxWidth) break;
      size -= 2;
    }
    let output = text;
    const ellipsis = '...';
    while (ctx.measureText(output).width > maxWidth && output.length > 1) {
      output = output.slice(0, -1);
    }
    if (output !== text) output = `${output}${ellipsis}`;
    ctx.fillText(output, x, baselineY);
  }

  function normalizeBarcodeText(text) {
    const source = String(text ?? '').trim();
    if (!source) return '';
    let normalized = source;
    if (typeof normalized.normalize === 'function') {
      normalized = normalized.normalize('NFKC');
    }
    return normalized
      .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
      .replace(/[–—−‐‑]/g, '-')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'");
  }

  async function makeBarcode(text, options = {}) {
    const scale = Number.isFinite(options.scale) ? options.scale : 8;
    const height = Number.isFinite(options.height) ? options.height : 28;
    const source = normalizeBarcodeText(text);
    if (!source) {
      throw new Error('PN 为空，无法生成条码。');
    }

    const src = `/api/barcode?text=${encodeURIComponent(source)}&scale=${scale}&height=${height}`;
    const response = await fetch(src);
    if (!response.ok) {
      let detail = '';
      try {
        const payload = await response.json();
        detail = String(payload?.error || '').trim();
      } catch (_) {
        // ignore parse failure
      }
      throw new Error(detail || 'PN 条码生成失败，请检查内容。');
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      return await loadImage(objectUrl);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  function drawBarcodeNoStretch(ctx, img, x, y, maxWidth, targetHeight) {
    const naturalW = img.naturalWidth || img.width || maxWidth;
    const naturalH = img.naturalHeight || img.height || targetHeight;
    const scale = Math.min(targetHeight / naturalH, maxWidth / naturalW);
    const drawW = Math.max(1, Math.round(naturalW * scale));
    const drawH = Math.max(1, Math.round(naturalH * scale));
    const drawY = y + Math.round((targetHeight - drawH) / 2);
    ctx.drawImage(img, x, drawY, drawW, drawH);
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  function appendResultCard(index, previewUrl, pillText) {
    if (index >= MAX_PREVIEW_CARDS) return;

    const card = document.createElement('div');
    card.className = 'card';

    const title = document.createElement('div');
    title.className = 'card-title';
    title.textContent = `第 ${index + 1} 条`;

    const pill = document.createElement('div');
    pill.className = 'card-pill';
    pill.textContent = shortenCodeDisplay(pillText);
    pill.title = pillText;
    pill.addEventListener('click', () => {
      copyToClipboard(pillText).catch(() => {});
    });

    const img = document.createElement('img');
    img.src = previewUrl;
    img.alt = `小标签预览 ${index + 1}`;

    card.append(title, pill, img);
    miniResults.appendChild(card);
  }

  async function exportZip() {
    if (!latestGeneratedLabels.length) {
      showError('请先生成标签，再导出 ZIP。');
      return;
    }

    const defaultLabel = '<span class="icon">🗜️</span>一键导出 ZIP';
    setExportBusy(true);
    miniExportZipBtn.innerHTML = '<span class="icon">⏳</span>导出中...';

    let sessionId = '';
    try {
      const start = await fetch('/api/export-zip/session/start', { method: 'POST' });
      const startPayload = await start.json();
      if (!start.ok || !startPayload.sessionId) {
        throw new Error(startPayload?.error || '导出会话启动失败。');
      }
      sessionId = String(startPayload.sessionId);

      let uploaded = 0;
      while (uploaded < latestGeneratedLabels.length) {
        const chunk = latestGeneratedLabels.slice(uploaded, uploaded + ZIP_CHUNK_SIZE);
        const formData = new FormData();
        chunk.forEach(item => formData.append('files', item.blob, item.filename));

        const append = await fetch(`/api/export-zip/session/${encodeURIComponent(sessionId)}/append`, {
          method: 'POST',
          body: formData
        });
        const appendPayload = await append.json();
        if (!append.ok || !appendPayload.ok) {
          throw new Error(appendPayload?.error || '导出分片上传失败。');
        }
        uploaded += chunk.length;
      }

      const finish = await fetch(`/api/export-zip/session/${encodeURIComponent(sessionId)}/finish`, {
        method: 'POST'
      });
      if (!finish.ok) {
        const payload = await finish.json().catch(() => null);
        throw new Error(payload?.error || 'ZIP 导出失败，请稍后重试。');
      }
      const blob = await finish.blob();
      const filename = extractDownloadFilename(finish.headers.get('content-disposition')) || buildZipName();
      downloadBlob(blob, filename);
    } catch (err) {
      console.error(err);
      showError(err.message || 'ZIP 导出失败，请稍后重试。');
      if (sessionId) {
        await fetch(`/api/export-zip/session/${encodeURIComponent(sessionId)}/abort`, { method: 'POST' }).catch(() => {});
      }
    } finally {
      miniExportZipBtn.innerHTML = defaultLabel;
      setExportBusy(false);
    }
  }

  async function exportPdfA4() {
    if (!latestGeneratedLabels.length) {
      showError('请先生成标签，再导出 A4 PDF。');
      return;
    }

    const defaultLabel = '<span class="icon">📑</span>A4 PDF 导出';
    setExportBusy(true);
    miniExportPdfBtn.innerHTML = '<span class="icon">⏳</span>导出中...';

    try {
      if (latestGeneratedLabels.length <= PDF_SYNC_LIMIT) {
        const formData = new FormData();
        formData.append('mode', 'mini');
        latestGeneratedLabels.forEach(item => formData.append('images', item.blob, item.filename));
        const response = await fetch('/api/export-pdf-a4', {
          method: 'POST',
          body: formData
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error(payload?.error || 'A4 PDF 导出失败。');
        }
        const blob = await response.blob();
        const filename = extractDownloadFilename(response.headers.get('content-disposition')) || buildPdfName();
        downloadBlob(blob, filename);
      } else {
        await exportPdfInBackground();
      }
    } catch (err) {
      console.error(err);
      showError(err.message || 'A4 PDF 导出失败，请稍后重试。');
    } finally {
      miniExportPdfBtn.innerHTML = defaultLabel;
      setExportBusy(false);
    }
  }

  async function exportPdfInBackground() {
    const start = await fetch('/api/export-pdf-a4/jobs/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'mini', total: latestGeneratedLabels.length })
    });
    const startPayload = await start.json();
    if (!start.ok || !startPayload?.ok || !startPayload.jobId) {
      throw new Error(startPayload?.error || '后台导出任务创建失败。');
    }

    const jobId = String(startPayload.jobId);
    let uploaded = 0;
    while (uploaded < latestGeneratedLabels.length) {
      const chunk = latestGeneratedLabels.slice(uploaded, uploaded + PDF_CHUNK_SIZE);
      const formData = new FormData();
      chunk.forEach(item => formData.append('images', item.blob, item.filename));

      const append = await fetch(`/api/export-pdf-a4/jobs/${encodeURIComponent(jobId)}/append`, {
        method: 'POST',
        body: formData
      });
      const appendPayload = await append.json();
      if (!append.ok || !appendPayload?.ok) {
        throw new Error(appendPayload?.error || '后台导出上传失败。');
      }
      uploaded += chunk.length;
    }

    const seal = await fetch(`/api/export-pdf-a4/jobs/${encodeURIComponent(jobId)}/seal`, {
      method: 'POST'
    });
    const sealPayload = await seal.json();
    if (!seal.ok || !sealPayload?.ok) {
      throw new Error(sealPayload?.error || '后台导出封存失败。');
    }

    let status = '';
    const deadline = Date.now() + 5 * 60 * 1000;
    while (Date.now() < deadline) {
      await wait(900);
      const statusResponse = await fetch(`/api/export-pdf-a4/jobs/${encodeURIComponent(jobId)}/status`);
      const statusPayload = await statusResponse.json();
      if (!statusResponse.ok || !statusPayload?.ok) {
        throw new Error(statusPayload?.error || '后台导出状态查询失败。');
      }
      status = String(statusPayload.status || '');
      if (status === 'ready') break;
      if (status === 'error') {
        throw new Error(statusPayload.error || '后台导出失败。');
      }
      if (status === 'aborted') {
        throw new Error('后台导出已取消。');
      }
    }
    if (status !== 'ready') {
      throw new Error('后台导出超时，请稍后重试。');
    }

    const download = await fetch(`/api/export-pdf-a4/jobs/${encodeURIComponent(jobId)}/download`);
    if (!download.ok) {
      const payload = await download.json().catch(() => null);
      throw new Error(payload?.error || '后台导出文件下载失败。');
    }
    const blob = await download.blob();
    const filename = extractDownloadFilename(download.headers.get('content-disposition')) || buildPdfName();
    downloadBlob(blob, filename);
  }

  function clearResults() {
    latestGeneratedLabels.forEach(item => URL.revokeObjectURL(item.previewUrl));
    latestGeneratedLabels = [];
    miniResults.innerHTML = '';
    updatePreviewSummary(0);
    updateExportButtonsState();
  }

  function updatePreviewSummary(totalCount) {
    if (totalCount > MAX_PREVIEW_CARDS) {
      miniPreviewSummary.hidden = false;
      miniPreviewSummary.textContent = `为保证浏览器流畅，默认仅显示前 ${MAX_PREVIEW_CARDS} 张标签预览；其余标签已生成，可直接导出。`;
      return;
    }
    miniPreviewSummary.hidden = true;
    miniPreviewSummary.textContent = '';
  }

  function updateEstimateText() {
    const rowCount = splitLines(getTextareas()[0]?.value || '').length;
    if (!rowCount) {
      miniEstimateText.textContent = '预计生成：-';
      return;
    }
    const seconds = Math.max(1, Math.round(ESTIMATE_BASE_SECONDS + rowCount * ESTIMATE_PER_ROW_SECONDS));
    if (seconds >= 60) {
      miniEstimateText.textContent = `预计生成：${Math.round(seconds / 60)} 分钟（${rowCount} 条）`;
      return;
    }
    miniEstimateText.textContent = `预计生成：${seconds} 秒（${rowCount} 条）`;
  }

  function updateExportButtonsState() {
    const enabled = latestGeneratedLabels.length > 0;
    miniExportZipBtn.disabled = !enabled;
    miniExportPdfBtn.disabled = !enabled;
  }

  function setExportBusy(busy) {
    miniExportZipBtn.disabled = busy || !latestGeneratedLabels.length;
    miniExportPdfBtn.disabled = busy || !latestGeneratedLabels.length;
  }

  function showError(text) {
    miniMessage.hidden = false;
    miniMessage.textContent = String(text || '发生错误，请稍后重试。');
  }

  function clearMessage() {
    miniMessage.hidden = true;
    miniMessage.textContent = '';
  }

  function getTextareas() {
    return Array.from(miniInputs.querySelectorAll('.data-textarea'));
  }

  function splitLines(text) {
    return String(text || '')
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
  }

  function sanitizeFilename(value) {
    return String(value || '')
      .trim()
      .replace(/[^\w\-.()\u4e00-\u9fff]+/g, '_')
      .replace(/^[_\.\s]+|[_\.\s]+$/g, '');
  }

  function shortenCodeDisplay(text, maxLength = 15) {
    const source = String(text || '');
    if (source.length <= maxLength) return source;
    return `${source.slice(0, maxLength)}...`;
  }

  function csvEscape(value) {
    const text = String(value ?? '');
    if (/[",\r\n]/.test(text)) {
      return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  }

  async function canvasToBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error('图像编码失败'));
      }, 'image/png');
    });
  }

  async function copyToClipboard(text) {
    const value = String(text || '');
    if (!value) return;
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', 'readonly');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    document.body.removeChild(area);
  }

  function extractDownloadFilename(contentDisposition) {
    const header = String(contentDisposition || '');
    const utf8 = header.match(/filename\*=UTF-8''([^;]+)/i);
    if (utf8?.[1]) {
      try {
        return decodeURIComponent(utf8[1].trim());
      } catch (_) {
        return utf8[1].trim();
      }
    }
    const plain = header.match(/filename=\"?([^\";]+)\"?/i);
    return plain?.[1] ? plain[1].trim() : '';
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function buildZipName() {
    const now = new Date();
    const p = n => String(n).padStart(2, '0');
    return `mini-labels-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.zip`;
  }

  function buildPdfName() {
    const now = new Date();
    const p = n => String(n).padStart(2, '0');
    return `mini-labels-a4-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.pdf`;
  }

  function wait(ms) {
    return new Promise(resolve => window.setTimeout(resolve, ms));
  }
})();
