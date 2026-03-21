    const MODE_BOX = 'box';
    const MODE_P2 = 'p2';
    const inputsWrapper = document.getElementById('inputs');
    const inputTpl = document.getElementById('inputTemplate');
    const modeTabs = document.getElementById('modeTabs');
    const form = document.getElementById('codeForm');
    const message = document.getElementById('message');
    const results = document.getElementById('results');
    const exportZipBtn = document.getElementById('exportZipBtn');
    const shutdownAppBtn = document.getElementById('shutdownAppBtn');
    const estimateText = document.getElementById('estimateText');
    const previewSummary = document.getElementById('previewSummary');
    const vdWrapper = document.getElementById('vdWrapper');
    const vdInput = document.getElementById('vdInput');
    const importDataBtn = document.getElementById('importDataBtn');
    const importTemplateLink = document.getElementById('importTemplateLink');
    const importFileInput = document.getElementById('importFileInput');
    const policyModal = document.getElementById('policyModal');
    const policyAgreeCheckbox = document.getElementById('policyAgreeCheckbox');
    const acceptPolicyBtn = document.getElementById('acceptPolicyBtn');
    const rejectPolicyBtn = document.getElementById('rejectPolicyBtn');
    const policyCountdownText = document.getElementById('policyCountdownText');
    const VD_STORAGE_KEY = 'vd-code';
    const HEARTBEAT_INTERVAL_MS = 15000;
    const POLICY_TIMEOUT_SECONDS = 30;
    const MAX_PREVIEW_CARDS = 40;
    const EXPORT_CHUNK_SIZE = 30;
    const ESTIMATE_SECONDS_PER_ROW = {
      [MODE_BOX]: 0.084,
      [MODE_P2]: 0.118
    };
    const ESTIMATE_BASE_SECONDS = {
      [MODE_BOX]: 2,
      [MODE_P2]: 3
    };
    const clientId = createClientId();
    let heartbeatTimerId = null;
    let policyCountdownTimerId = null;
    let policySecondsRemaining = POLICY_TIMEOUT_SECONDS;
    let policyGuardResolved = false;
    let policyExitInProgress = false;
    let latestGeneratedLabels = [];
    let activeMode = MODE_BOX;

    const modeDefs = {
      [MODE_BOX]: {
        name: 'BOX ID',
        showVD: true,
        fields: [
          { key: 'box', label: 'BOX ID', placeholder: 'BOX ID', required: true },
          { key: 'pn', label: 'P/N', placeholder: 'P/N', required: true },
          { key: 'qty', label: 'QTY', placeholder: 'QTY', required: true },
          { key: 'mpn', label: 'MPN (QVL)', placeholder: 'MPN (QVL)', required: true },
          { key: 'maker', label: 'Maker', placeholder: 'Maker', required: false },
          { key: 'coo', label: '4L', placeholder: '4L', required: false, upperCase: true },
          {
            key: 'desc',
            label: 'MITAC P/N description',
            placeholder: 'P/N description（可选：中英文规格型号）',
            required: false
          }
        ],
        compliance: 'msd-rohs'
      },
      [MODE_P2]: {
        name: 'P2',
        showVD: false,
        fields: [
          { key: 's', label: 'P2', placeholder: 'P2（输入主体，不含 S 前缀）', required: true, upperCase: true },
          { key: 'p', label: 'Mitac PN', placeholder: 'Mitac PN', required: true },
          { key: 'qty', label: 'QTY', placeholder: 'QTY（编码自动使用 Q 前缀）', required: true },
          { key: 'mpn', label: 'MPN (QVL)', placeholder: 'MPN (QVL)', required: true },
          { key: 'date', label: 'DATE', placeholder: 'DATE（固定 4 位数字）', required: true },
          { key: 'lot', label: 'Lot No.', placeholder: 'Lot No.', required: true, upperCase: true },
          { key: 'maker', label: 'Manufacturer', placeholder: 'Manufacturer', required: true },
          { key: 'coo', label: '4L', placeholder: '4L（输入主体，不含 4L 前缀）', required: true, upperCase: true },
          { key: 'ref', label: 'REF', placeholder: 'REF（输入主体，不含 R 前缀）', required: true, upperCase: true }
        ],
        compliance: 'rohs-only'
      }
    };

    const modeState = {
      [MODE_BOX]: { fields: [], compliance: { msd: '', rohs: '' } },
      [MODE_P2]: { fields: [], compliance: { rohs: '' } }
    };

    const importTemplateRows = {
      [MODE_BOX]: ['B359111432000001', '271061220106', '10000', 'RC0402FR-0722RL', 'YAGEO', 'TW', '厚膜电阻 0402'],
      [MODE_P2]: ['359111504001FA', '271061220106', '4000', 'RC0402FR-0722RL', '1504', '150411A', 'YAGEO', 'TW', 'R0000000']
    };

    initializeModeState();
    setupModeTabs();
    renderMode(MODE_BOX);

    // 初始化 VD 输入：读取本地存储并自动保存更新
    const savedVD = localStorage.getItem(VD_STORAGE_KEY);
    if (savedVD) {
      vdInput.value = savedVD;
    }
    vdInput.addEventListener('input', () => {
      localStorage.setItem(VD_STORAGE_KEY, vdInput.value.trim());
    });
    importDataBtn.addEventListener('click', handleImportClick);
    importTemplateLink.addEventListener('click', downloadImportTemplate);
    importFileInput.addEventListener('change', handleImportFileSelected);
    policyAgreeCheckbox?.addEventListener('change', () => {
      acceptPolicyBtn.disabled = !policyAgreeCheckbox.checked;
    });
    acceptPolicyBtn?.addEventListener('click', acceptPolicyAndContinue);
    rejectPolicyBtn?.addEventListener('click', () => {
      rejectPolicyAndExit('manual-reject');
    });

    startHeartbeat();
    startStartupPolicyGuard();
    window.addEventListener('pagehide', sendHeartbeat, { passive: true });

    shutdownAppBtn.addEventListener('click', async () => {
      const shouldShutdown = window.confirm('确认关闭本地服务并退出吗？');
      if (!shouldShutdown) return;

      shutdownAppBtn.disabled = true;
      const ok = await requestShutdown('manual');
      if (!ok) {
        shutdownAppBtn.disabled = false;
        return;
      }

      stopHeartbeat();
      shutdownAppBtn.innerHTML = '<span class="icon">✅</span>已关闭';
      closeWindowSoon(220);
    });

    exportZipBtn.addEventListener('click', async () => {
      if (!latestGeneratedLabels.length) {
        showError('请先生成标签，再导出 ZIP。');
        return;
      }

      const defaultExportLabel = '<span class="icon">🗜️</span>一键导出 ZIP';
      exportZipBtn.disabled = true;
      exportZipBtn.innerHTML = '<span class="icon">⏳</span>准备导出...';
      let sessionId = '';
      try {
        const startResponse = await fetch('/api/export-zip/session/start', {
          method: 'POST'
        });
        if (!startResponse.ok) {
          throw new Error('导出会话启动失败，请确认后端已升级。');
        }
        const startPayload = await startResponse.json();
        sessionId = String(startPayload.sessionId || '');
        if (!sessionId) {
          throw new Error('导出会话无效，请稍后重试。');
        }

        let uploaded = 0;
        while (uploaded < latestGeneratedLabels.length) {
          const chunk = latestGeneratedLabels.slice(uploaded, uploaded + EXPORT_CHUNK_SIZE);
          const chunkForm = new FormData();
          chunk.forEach(item => {
            chunkForm.append('files', item.blob, item.filename);
          });

          const appendResponse = await fetch(`/api/export-zip/session/${encodeURIComponent(sessionId)}/append`, {
            method: 'POST',
            body: chunkForm
          });
          if (!appendResponse.ok) {
            throw new Error('分片上传失败，请稍后重试。');
          }

          uploaded += chunk.length;
          exportZipBtn.innerHTML = `<span class="icon">⏳</span>导出中 ${uploaded}/${latestGeneratedLabels.length}`;
        }

        const finishResponse = await fetch(`/api/export-zip/session/${encodeURIComponent(sessionId)}/finish`, {
          method: 'POST'
        });

        if (!finishResponse.ok) {
          let errorText = '导出失败，请稍后重试。';
          try {
            const payload = await finishResponse.json();
            errorText = payload.error || errorText;
          } catch (_) {
            try {
              errorText = (await finishResponse.text()) || errorText;
            } catch (_) {}
          }
          throw new Error(errorText);
        }

        const zipBlob = await finishResponse.blob();
        const zipName = buildZipName();
        downloadBlob(zipBlob, zipName);
      } catch (err) {
        if (sessionId) {
          try {
            await fetch(`/api/export-zip/session/${encodeURIComponent(sessionId)}/abort`, {
              method: 'POST'
            });
          } catch (_) {}
        }
        console.error(err);
        showError(err.message || '导出 ZIP 失败，请稍后重试。');
      } finally {
        exportZipBtn.innerHTML = defaultExportLabel;
        exportZipBtn.disabled = latestGeneratedLabels.length === 0;
      }
    });

    form.addEventListener('submit', async event => {
      event.preventDefault();
      message.hidden = true;
      message.textContent = '';
      results.innerHTML = '';
      clearGeneratedLabels();
      updatePreviewSummary(0);
      exportZipBtn.disabled = true;

      saveActiveModeState();

      const modeDef = modeDefs[activeMode];
      const textareas = Array.from(inputsWrapper.querySelectorAll('.data-textarea'));
      textareas.forEach(area => {
        area.classList.remove('input-invalid');
        area.parentElement?.classList.remove('input-invalid');
      });

      const dataColumns = textareas.map(area =>
        area.value.split(/\r?\n/).map(line => line.trim()).filter(line => line.length)
      );

      const firstRequiredIndex = modeDef.fields.findIndex(field => field.required);
      const firstRequiredColumn = dataColumns[firstRequiredIndex] || [];
      const firstRequiredArea = textareas[firstRequiredIndex];
      if (firstRequiredColumn.length === 0) {
        showError(`请至少填写 ${modeDef.fields[firstRequiredIndex].label}。`);
        firstRequiredArea?.classList.add('input-invalid');
        firstRequiredArea?.parentElement?.classList.add('input-invalid');
        return;
      }

      const rowCount = firstRequiredColumn.length;
      updatePreviewSummary(rowCount);
      const requiredCols = [];
      const optionalCols = [];
      modeDef.fields.forEach((field, index) => {
        if (index === firstRequiredIndex) return;
        const item = {
          col: dataColumns[index] || [],
          name: field.label,
          area: textareas[index]
        };
        if (field.required) requiredCols.push(item);
        else optionalCols.push(item);
      });
      const invalidRequired = requiredCols.filter(item => item.col.length !== rowCount);
      const invalidOptional = optionalCols.filter(item => item.col.length !== 0 && item.col.length !== rowCount);

      if (invalidRequired.length || invalidOptional.length) {
        const msgs = [];
        if (invalidRequired.length) {
          msgs.push(`必填列行数需与 ${modeDef.fields[firstRequiredIndex].label} 一致：${invalidRequired.map(i => i.name).join('、')}`);
        }
        if (invalidOptional.length) {
          msgs.push(`可选列若填写需与 ${modeDef.fields[firstRequiredIndex].label} 行数一致：${invalidOptional.map(i => i.name).join('、')}`);
        }
        [...invalidRequired, ...invalidOptional].forEach(item => {
          item.area?.classList.add('input-invalid');
          item.area?.parentElement?.classList.add('input-invalid');
        });
        showError(msgs.join('；'));
        return;
      }

      if (activeMode === MODE_P2) {
        const dateIndex = modeDef.fields.findIndex(field => field.key === 'date');
        const dateColumn = dataColumns[dateIndex] || [];
        const invalidDate = dateColumn.some(value => !/^\d{4}$/.test(stripCodePrefix(value, '9D')));
        if (invalidDate) {
          const dateArea = textareas[dateIndex];
          dateArea?.classList.add('input-invalid');
          dateArea?.parentElement?.classList.add('input-invalid');
          showError('DATE 必须为固定 4 位数字（例如 1504）。');
          return;
        }
      }

      const compliance = getComplianceSelection(activeMode);
      modeState[activeMode].compliance = compliance;

      try {
        if (activeMode === MODE_P2) {
          await renderP2LabelImage(dataColumns, compliance);
        } else {
          await renderBoxLabelImage(dataColumns, compliance);
        }
        exportZipBtn.disabled = latestGeneratedLabels.length === 0;
      } catch (err) {
        console.error(err);
        showError(err.message || '生成标签失败，请稍后重试。');
        clearGeneratedLabels();
        exportZipBtn.disabled = true;
      }
    });

    function initializeModeState() {
      Object.entries(modeDefs).forEach(([mode, def]) => {
        modeState[mode].fields = def.fields.map(() => '');
      });
    }

    function setupModeTabs() {
      const tabs = Array.from(modeTabs.querySelectorAll('.mode-tab'));
      tabs.forEach(tab => {
        tab.addEventListener('click', () => {
          const mode = tab.dataset.mode;
          if (!mode || mode === activeMode || !modeDefs[mode]) return;
          renderMode(mode);
        });
      });
    }

    function renderMode(mode) {
      saveActiveModeState();
      activeMode = mode;

      const tabs = Array.from(modeTabs.querySelectorAll('.mode-tab'));
      tabs.forEach(tab => {
        tab.classList.toggle('active', tab.dataset.mode === mode);
      });

      const modeDef = modeDefs[mode];
      vdWrapper.classList.toggle('hidden', !modeDef.showVD);
      updateImportTemplateLabel(modeDef.name);

      inputsWrapper.innerHTML = '';
      modeDef.fields.forEach((field, index) => {
        const clone = inputTpl.content.cloneNode(true);
        const labelEl = clone.querySelector('strong');
        const textareaEl = clone.querySelector('textarea');
        const currentValue = modeState[mode].fields[index] || '';

        labelEl.dataset.baseLabel = field.label;
        labelEl.textContent = field.label;
        textareaEl.placeholder = field.placeholder || field.label;
        textareaEl.value = currentValue;

        textareaEl.addEventListener('input', () => {
          if (field.upperCase) {
            const { selectionStart, selectionEnd } = textareaEl;
            textareaEl.value = textareaEl.value.toUpperCase();
            textareaEl.setSelectionRange(selectionStart, selectionEnd);
          }

          const rawLines = textareaEl.value.split(/\r?\n/);
          const nonEmptyCount = rawLines.filter(line => line.trim().length).length;
          if (nonEmptyCount > 0) {
            labelEl.textContent = `${field.label}（${nonEmptyCount} 行）`;
          } else {
            labelEl.textContent = field.label;
          }

          modeState[mode].fields[index] = textareaEl.value;
          if (mode === activeMode) {
            updateEstimateText();
          }
        });

        textareaEl.classList.add('data-textarea');
        inputsWrapper.appendChild(clone);

        textareaEl.dispatchEvent(new Event('input'));
      });

      appendComplianceCard(mode, modeState[mode].compliance);
      message.hidden = true;
      message.textContent = '';
      results.innerHTML = '';
      clearGeneratedLabels();
      updatePreviewSummary(0);
      exportZipBtn.disabled = true;
      updateEstimateText();
    }

    function updateImportTemplateLabel(modeName) {
      if (!importTemplateLink) return;
      importTemplateLink.textContent = `下载 ${modeName} 示例模板（CSV）`;
    }

    function saveActiveModeState() {
      const textareas = Array.from(inputsWrapper.querySelectorAll('.data-textarea'));
      if (!modeDefs[activeMode]) return;
      modeState[activeMode].fields = modeDefs[activeMode].fields.map((_, index) => textareas[index]?.value || '');
      modeState[activeMode].compliance = getComplianceSelection(activeMode);
    }

    function startStartupPolicyGuard() {
      if (!policyModal) return;
      document.body.classList.add('policy-modal-open');
      policyModal.hidden = false;
      policySecondsRemaining = POLICY_TIMEOUT_SECONDS;
      policyGuardResolved = false;
      policyExitInProgress = false;

      if (policyAgreeCheckbox) {
        policyAgreeCheckbox.checked = false;
      }
      if (acceptPolicyBtn) {
        acceptPolicyBtn.disabled = true;
      }
      updatePolicyCountdownText();

      if (policyCountdownTimerId) {
        clearInterval(policyCountdownTimerId);
      }
      policyCountdownTimerId = setInterval(() => {
        policySecondsRemaining -= 1;
        if (policySecondsRemaining <= 0) {
          clearInterval(policyCountdownTimerId);
          policyCountdownTimerId = null;
          rejectPolicyAndExit('timeout');
          return;
        }
        updatePolicyCountdownText();
      }, 1000);
    }

    function updatePolicyCountdownText() {
      if (!policyCountdownText) return;
      policyCountdownText.textContent = `未操作将在 ${Math.max(0, policySecondsRemaining)} 秒后自动关闭`;
    }

    function acceptPolicyAndContinue() {
      if (!policyAgreeCheckbox?.checked || policyGuardResolved || policyExitInProgress) {
        return;
      }
      policyGuardResolved = true;
      if (policyCountdownTimerId) {
        clearInterval(policyCountdownTimerId);
        policyCountdownTimerId = null;
      }
      policyModal.hidden = true;
      document.body.classList.remove('policy-modal-open');
    }

    async function rejectPolicyAndExit(reason = 'timeout') {
      if (policyGuardResolved || policyExitInProgress) return;
      policyExitInProgress = true;
      if (policyCountdownTimerId) {
        clearInterval(policyCountdownTimerId);
        policyCountdownTimerId = null;
      }

      if (acceptPolicyBtn) acceptPolicyBtn.disabled = true;
      if (rejectPolicyBtn) rejectPolicyBtn.disabled = true;
      if (policyCountdownText) {
        policyCountdownText.textContent = '正在退出...';
      }

      await requestShutdown(`policy-${reason}`, false);
      closeWindowSoon(200);
    }

    function handleImportClick() {
      if (!importFileInput) return;
      importFileInput.value = '';
      importFileInput.click();
    }

    async function handleImportFileSelected(event) {
      const file = event.target?.files?.[0];
      if (!file) return;

      const defaultLabel = '<span class="icon">📥</span>导入 Excel/CSV';
      importDataBtn.disabled = true;
      importDataBtn.innerHTML = '<span class="icon">⏳</span>导入中...';

      try {
        const formData = new FormData();
        formData.append('mode', activeMode);
        formData.append('file', file);

        const response = await fetch('/api/import-table', {
          method: 'POST',
          body: formData
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) {
          throw new Error(payload.error || '导入失败，请确认文件格式和表头顺序。');
        }

        applyImportedColumns(payload.columns || []);
        updatePreviewSummary(payload.rowCount || 0);
        message.hidden = true;
        message.textContent = '';
      } catch (err) {
        console.error(err);
        showError(err.message || '导入失败，请稍后重试。');
      } finally {
        importDataBtn.innerHTML = defaultLabel;
        importDataBtn.disabled = false;
      }
    }

    function applyImportedColumns(columns) {
      const modeDef = modeDefs[activeMode];
      if (!modeDef) return;

      const textareas = Array.from(inputsWrapper.querySelectorAll('.data-textarea'));
      modeDef.fields.forEach((_, index) => {
        const textarea = textareas[index];
        if (!textarea) return;
        const values = Array.isArray(columns[index]) ? columns[index] : [];
        textarea.value = values.join('\n');
        textarea.dispatchEvent(new Event('input'));
      });

      saveActiveModeState();
      updateEstimateText();
      results.innerHTML = '';
      clearGeneratedLabels();
      exportZipBtn.disabled = true;
    }

    function downloadImportTemplate() {
      const modeDef = modeDefs[activeMode];
      if (!modeDef) return;

      const headers = modeDef.fields.map(field => field.label);
      const sampleRow = importTemplateRows[activeMode] || [];
      const csvText = [
        headers.map(csvEscape).join(','),
        sampleRow.map(csvEscape).join(',')
      ].join('\r\n') + '\r\n';

      const blob = new Blob([`\ufeff${csvText}`], { type: 'text/csv;charset=utf-8;' });
      const safeName = modeDef.name.replace(/\s+/g, '-').toLowerCase();
      downloadBlob(blob, `${safeName}-import-template.csv`);
    }

    function showError(text) {
      message.textContent = text;
      message.hidden = false;
    }

    function clearGeneratedLabels() {
      latestGeneratedLabels.forEach(item => {
        if (item && typeof item.previewUrl === 'string' && item.previewUrl.startsWith('blob:')) {
          URL.revokeObjectURL(item.previewUrl);
        }
      });
      latestGeneratedLabels = [];
    }

    function updatePreviewSummary(rowCount) {
      if (!previewSummary) return;
      const total = Math.max(0, Number(rowCount) || 0);
      const hiddenCount = Math.max(0, total - MAX_PREVIEW_CARDS);
      if (hiddenCount > 0) {
        previewSummary.hidden = false;
        previewSummary.textContent = `为保证浏览器流畅，默认仅显示前 ${MAX_PREVIEW_CARDS} 张标签预览；其余 ${hiddenCount} 张已在后台渲染，点击“一键导出 ZIP”将全部 ${total} 张压缩导出。`;
      } else {
        previewSummary.hidden = true;
        previewSummary.textContent = '';
      }
    }

    function getActiveModeRowCount() {
      const modeDef = modeDefs[activeMode];
      if (!modeDef) return 0;
      const firstRequiredIndex = modeDef.fields.findIndex(field => field.required);
      if (firstRequiredIndex < 0) return 0;
      const textarea = inputsWrapper.querySelectorAll('.data-textarea')[firstRequiredIndex];
      if (!textarea) return 0;
      return textarea.value
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean).length;
    }

    function formatEstimateDuration(seconds) {
      const safe = Math.max(0, Math.ceil(seconds || 0));
      if (safe <= 60) {
        return `${safe || 1} 秒`;
      }
      return `${Math.ceil(safe / 60)} 分钟`;
    }

    function updateEstimateText() {
      if (!estimateText) return;
      const rowCount = getActiveModeRowCount();
      if (rowCount <= 0) {
        estimateText.textContent = '预计生成时间：-';
        return;
      }
      const unit = ESTIMATE_SECONDS_PER_ROW[activeMode] || ESTIMATE_SECONDS_PER_ROW[MODE_BOX];
      const base = ESTIMATE_BASE_SECONDS[activeMode] || 0;
      const estimatedSeconds = Math.ceil(base + rowCount * unit);
      estimateText.textContent = `预计生成：${formatEstimateDuration(estimatedSeconds)}（${rowCount} 条）`;
    }

    async function renderBoxLabelImage(columns, compliance = { msd: '', rohs: '' }) {
      const [boxCol = [], pnCol = [], qtyCol = [], mpnCol = [], makerCol = [], fourLCol = [], descCol = []] = columns;
      const rowCount = boxCol.length;
      const msdValue = (compliance?.msd || '').trim();
      const rohsDisplay = mapRohsLabel(compliance?.rohs || '');

      results.innerHTML = '';
      clearGeneratedLabels();

      // 使用 SVG viewBox 坐标系对齐：原图 233.93 × 278.11，对应像素 1700 × 2368
      const VIEW_W = 233.93;
      const VIEW_H = 278.11;
      const W = 1700;
      const H = 2368;
      const MARGIN = 90; // 外围白边
      const INNER_W = W - MARGIN * 2;
      const INNER_H = H - MARGIN * 2;
      const SCALE_X = INNER_W / VIEW_W;
      const SCALE_Y = INNER_H / VIEW_H;
      const pxX = v => Math.round(v * SCALE_X);
      const pxY = v => Math.round(v * SCALE_Y);
      const pxW = w => Math.round(w * SCALE_X);
      const pxH = h => Math.round(h * SCALE_Y);

      const fontSizes = {
        normal: 12 * SCALE_Y,
        vd: 10.5 * SCALE_Y,
        small: 10.5 * SCALE_Y,
        desc: 6.8 * SCALE_Y,
        msd: 8.4 * SCALE_Y,
        rohs: 9.2 * SCALE_Y
      };

      const fonts = {
        normal: `${fontSizes.normal}px Arial, sans-serif`,
        vd: `${fontSizes.vd}px Arial, sans-serif`,
        small: `${fontSizes.small}px Arial, sans-serif`,
        desc: `700 ${fontSizes.desc}px "PingFang SC", "Microsoft YaHei", "Arial Unicode MS", Arial, sans-serif`,
        msd: `${fontSizes.msd}px Arial, sans-serif`,
        rohs: `700 ${fontSizes.rohs}px "Arial Black", Arial, sans-serif`
      };

      const rules = [
        { y: 46.12, h: 1.3 },
        { y: 105.65, h: 1.3 },
        { y: 165.18, h: 1.3 },
        { y: 224.71, h: 1.3 }
      ];

      const layout = {
        boxText: { x: 1.41, y: 38.9 },
        pnText: { x: 1.88, y: 94.2 },
        qtyText: { x: 1.9, y: 126.77 },
        msd: { rightX: 231.2, y: 126.3 },
        rohs: { rightX: 231.2, y: 145.8 },
        mpnText: { x: 1.9, y: 185.3 },
        desc: { x: 1.88, maxW: 160.0, gapAbove: 1.2, gapBelow: 0.9 },
        maker: { x: 2.29, y: 249.98 },
        coo: { x: 0.45, y: 271.34 },
        vd: { x: 166.71, y: 66.71 },
        barcodeTop: { x: 3.58, y: 0, w: 168 - 3.58, h: 22.68 },
        barcodeMid: { x: 3.58, y: 56.49, w: 144.31 - 3.58, h: 22.68 },
        barcodeLow: { x: 3.58, y: 137.48, w: 82.95 - 3.58, h: 22.68 },
        barcodeMpn: { x: 3.58, y: 197.01, w: 144.31 - 3.58, h: 22.68 },
        qr: { x: 168.12, y: 233.9, size: 43.2 }
      };

      for (let i = 0; i < rowCount; i += 1) {
        const boxRaw = (boxCol[i] || '').trim();
        const pnRaw = (pnCol[i] || '').trim();
        const qtyRaw = (qtyCol[i] || '').trim();
        const mpnRaw = (mpnCol[i] || '').trim();
        const makerRaw = (makerCol[i] || '').trim();
        const fourLRaw = (fourLCol[i] || '').trim();
        const descRaw = (descCol[i] || '').trim();
        const fourLValue = fourLRaw.toUpperCase();
        const fourLCode = fourLValue ? `4L${fourLValue}` : '';
        const vdFixed = vdInput.value.trim();

        if (!boxRaw || !pnRaw || !qtyRaw || !mpnRaw) {
          showError(`第 ${i + 1} 行缺少必填项（BOX ID / P/N / QTY / MPN）。`);
          return;
        }

        const boxCode = `BB${boxRaw}`;
        const pnCode = `P${pnRaw}`;
        const qtyCode = `Q${qtyRaw}`;
        const mpnCode = `1P${mpnRaw}`;
        const qrPayloadParts = [boxCode, pnCode, qtyCode, mpnCode];
        if (fourLCode) qrPayloadParts.push(fourLCode);
        const qrText = qrPayloadParts.join('||');

        const vdText = vdFixed || deriveVD(boxRaw);
        const makerName = makerRaw || 'MAKER';
        const cooText = fourLCode || 'N/A';

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        canvas.width = W;
        canvas.height = H;

        // 主画布：白底
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, W, H);

        // 内层画布（内容区）
        const inner = document.createElement('canvas');
        inner.width = INNER_W;
        inner.height = INNER_H;
        const ictx = inner.getContext('2d');

        // 内层背景
        ictx.fillStyle = '#fff';
        ictx.fillRect(0, 0, INNER_W, INNER_H);

        // 分隔线
        ictx.fillStyle = '#231815';
        rules.forEach(rule => {
          ictx.fillRect(pxX(0), pxY(rule.y), pxW(VIEW_W), pxH(rule.h));
        });

        // 字体与颜色
        ictx.fillStyle = '#231815';
        ictx.textBaseline = 'alphabetic';
        ictx.textAlign = 'left';

        // 区域 1：BOX 顶部条码 + 文本
        const boxBarcode = await makeBarcode(boxCode);
        ictx.drawImage(
          boxBarcode,
          pxX(layout.barcodeTop.x),
          pxY(layout.barcodeTop.y),
          pxW(layout.barcodeTop.w),
          pxH(layout.barcodeTop.h)
        );
        ictx.font = fonts.normal;
        ictx.fillText(`[B]BOX ID:${boxCode.replace('BB', 'B')}`, pxX(layout.boxText.x), pxY(layout.boxText.y));

        // 区域 2：P/N 条码 + 文本 + VD
        const pnBarcode = await makeBarcode(pnCode);
        ictx.drawImage(
          pnBarcode,
          pxX(layout.barcodeMid.x),
          pxY(layout.barcodeMid.y),
          pxW(layout.barcodeMid.w),
          pxH(layout.barcodeMid.h)
        );
        ictx.font = fonts.normal;
        const pnLine = `[P]P/N:${pnRaw}`;
        const pnBaselinePx = pxY(layout.pnText.y);
        const pnMetrics = getTextMetrics(ictx, pnLine, fontSizes.normal);
        ictx.fillText(pnLine, pxX(layout.pnText.x), pnBaselinePx);
        ictx.font = fonts.vd;
        ictx.fillText(`VD:${vdText}`, pxX(layout.vd.x), pxY(layout.vd.y));

        // 区域 3：QTY 条码 + 文本
        const qtyBarcode = await makeBarcode(qtyCode);
        ictx.drawImage(
          qtyBarcode,
          pxX(layout.barcodeLow.x),
          pxY(layout.barcodeLow.y),
          pxW(layout.barcodeLow.w),
          pxH(layout.barcodeLow.h)
        );
        ictx.font = fonts.normal;
        ictx.fillText(`[Q]QTY:${qtyRaw}`, pxX(layout.qtyText.x), pxY(layout.qtyText.y));

        if (msdValue) {
          ictx.font = fonts.msd;
          ictx.textAlign = 'right';
          ictx.textBaseline = 'alphabetic';
          ictx.fillText(`MSD: ${msdValue}`, pxX(layout.msd.rightX), pxY(layout.msd.y));
          ictx.textAlign = 'left';
        }

        if (rohsDisplay) {
          ictx.fillStyle = '#231815';
          ictx.font = fonts.rohs;
          ictx.textAlign = 'right';
          ictx.textBaseline = 'alphabetic';
          ictx.fillText(rohsDisplay, pxX(layout.rohs.rightX), pxY(layout.rohs.y));
          ictx.textAlign = 'left';
          ictx.textBaseline = 'alphabetic';
        }

        // 区域 4：MPN(QVL) 条码 + 文本
        const mpnBarcode = await makeBarcode(mpnCode);
        ictx.drawImage(
          mpnBarcode,
          pxX(layout.barcodeMpn.x),
          pxY(layout.barcodeMpn.y),
          pxW(layout.barcodeMpn.w),
          pxH(layout.barcodeMpn.h)
        );
        ictx.font = fonts.normal;
        ictx.fillText(`[1P]MPN(QVL):${mpnRaw}`, pxX(layout.mpnText.x), pxY(layout.mpnText.y));

        if (descRaw) {
          ictx.font = fonts.desc;
          const descLine = fitTextLine(ictx, descRaw, pxW(layout.desc.maxW));
          const descMetrics = getTextMetrics(ictx, descLine, fontSizes.desc);
          const pnBottomPx = pnBaselinePx + pnMetrics.descent;
          const minTopPx = pnBottomPx + pxH(layout.desc.gapAbove);
          const maxBottomPx = pxY(rules[1].y) - pxH(layout.desc.gapBelow);
          const wantedBaselinePx = minTopPx + descMetrics.ascent;
          const maxBaselinePx = maxBottomPx - descMetrics.descent;
          const descBaselinePx = Math.min(wantedBaselinePx, maxBaselinePx);
          if (descBaselinePx > minTopPx) {
            ictx.fillText(descLine, pxX(layout.desc.x), descBaselinePx);
          }
        }

        // 底部文本
        ictx.font = fonts.small;
        ictx.fillText('MAKER NAME: ' + makerName, pxX(layout.maker.x), pxY(layout.maker.y));
        ictx.fillText('(4L)CoO: ' + cooText, pxX(layout.coo.x), pxY(layout.coo.y));

        // 右下角二维码（按 SVG 放置，确保正方形）
        const qrSizePx = Math.round(Math.min(pxW(layout.qr.size), pxH(layout.qr.size))) + 60;
        const qrImg = await loadImage(`/api/qrcode?text=${encodeURIComponent(qrText)}&size=${qrSizePx}&border=0`);
        ictx.drawImage(
          qrImg,
          pxX(layout.qr.x),
          pxY(layout.qr.y),
          qrSizePx,
          qrSizePx
        );

        // 将内容贴到主画布，留出外侧 9px 白边
        ctx.drawImage(inner, MARGIN, MARGIN);

        // 输出到页面
        const pngBlob = await canvasToBlob(canvas);
        const previewUrl = URL.createObjectURL(pngBlob);
        const filename = `${pnRaw || `label-${i + 1}`}.png`;
        const pillText = [boxCode, pnCode, qtyCode, mpnCode, fourLCode || 'N/A', makerName].join('||');
        latestGeneratedLabels.push({
          filename,
          blob: pngBlob,
          pill: pillText,
          previewUrl
        });
        appendResultCard(i, previewUrl, pillText);
      }
    }

    async function renderP2LabelImage(columns, compliance = { rohs: '' }) {
      const [sCol = [], pCol = [], qtyCol = [], mpnCol = [], dateCol = [], lotCol = [], makerCol = [], cooCol = [], refCol = []] = columns;
      const rowCount = sCol.length;
      const rohsDisplay = mapRohsLabel(compliance?.rohs || '');

      results.innerHTML = '';
      clearGeneratedLabels();

      // P2 标签使用横向画布
      const VIEW_W = 278.11;
      const VIEW_H = 198.0;
      const W = 3200;
      const H = 2300;
      const MARGIN = 130;
      const INNER_W = W - MARGIN * 2;
      const INNER_H = H - MARGIN * 2;
      const SCALE_X = INNER_W / VIEW_W;
      const SCALE_Y = INNER_H / VIEW_H;
      const pxX = v => Math.round(v * SCALE_X);
      const pxY = v => Math.round(v * SCALE_Y);
      const pxW = w => Math.round(w * SCALE_X);
      const pxH = h => Math.round(h * SCALE_Y);

      const fontSizes = {
        normal: 8.5 * SCALE_Y,
        small: 7.8 * SCALE_Y,
        rohs: 12.8 * SCALE_Y
      };

      const fonts = {
        normal: `${fontSizes.normal}px Arial, sans-serif`,
        small: `${fontSizes.small}px Arial, sans-serif`,
        rohs: `700 ${fontSizes.rohs}px "Arial Black", Arial, sans-serif`
      };

      const rules = [
        { y: 41.5, h: 0.72, widthFactor: 0.5 },
        { y: 76.8, h: 0.72, widthFactor: 0.5 },
        { y: 112.1, h: 0.72 },
        { y: 147.4, h: 0.72 }
      ];

      const layout = {
        sText: { x: 3.8, y: 16.2 },
        pText: { x: 3.8, y: 51.5 },
        mpnText: { x: 3.8, y: 86.8 },
        dateText: { x: 3.8, y: 122.1 },
        lotText: { x: 106.4, y: 122.1 },
        qtyText: { x: 3.8, y: 157.4 },
        makerText: { x: 104.0, y: 157.4 },
        cooText: { x: 104.0, y: 170.9 },
        refText: { x: 104.0, y: 184.4 },
        barcodeS: { x: 4.2, y: 19.3, w: 152.0, h: 20.6 },
        barcodeP: { x: 4.2, y: 54.6, w: 152.0, h: 20.6 },
        barcodeMpn: { x: 4.2, y: 89.9, w: 152.0, h: 20.6 },
        barcodeDate: { x: 4.2, y: 125.2, w: 70.0, h: 20.6 },
        barcodeLot: { x: 106.4, y: 125.2, w: 92.0, h: 20.6 },
        barcodeQty: { x: 4.2, y: 160.5, w: 70.0, h: 20.6 },
        qr: { x: 201.5, y: 8.5, size: 72.5 },
        rohs: { rightX: 275.4, y: 167.2 }
      };

      for (let i = 0; i < rowCount; i += 1) {
        const sBase = stripCodePrefix((sCol[i] || '').trim().toUpperCase(), 'S');
        const pBase = stripCodePrefix((pCol[i] || '').trim(), 'P');
        const qtyBase = stripCodePrefix((qtyCol[i] || '').trim(), 'Q');
        const mpnBase = stripCodePrefix((mpnCol[i] || '').trim(), '1P');
        const dateBase = stripCodePrefix((dateCol[i] || '').trim(), '9D');
        const lotBase = stripCodePrefix((lotCol[i] || '').trim().toUpperCase(), '1T');
        const makerBase = (makerCol[i] || '').trim();
        const cooBase = stripCodePrefix((cooCol[i] || '').trim().toUpperCase(), '4L');
        const refBase = stripCodePrefix((refCol[i] || '').trim().toUpperCase(), 'R');

        if (!sBase || !pBase || !qtyBase || !mpnBase || !dateBase || !lotBase || !makerBase || !cooBase || !refBase) {
          showError(`第 ${i + 1} 行缺少必填项（P2 / Mitac PN / QTY / MPN / DATE / Lot / Manufacturer / 4L / REF）。`);
          return;
        }

        const sCode = `S${sBase}`;
        const pCode = `P${pBase}`;
        const mpnCode = `1P${mpnBase}`;
        const dateCode = `9D${dateBase}`;
        const lotCode = `1T${lotBase}`;
        const qtyCode = `Q${qtyBase}`;
        const cooCode = `4L${cooBase}`;
        const refCode = `R${refBase}`;
        const makerQrPayload = `M${makerBase.toUpperCase().replace(/\s+/g, '')}`;
        const qrPayloadParts = [sCode, pCode, mpnCode, dateCode, lotCode, qtyCode, makerQrPayload, cooCode, refCode];
        const qrText = qrPayloadParts.join('||');

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        canvas.width = W;
        canvas.height = H;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, W, H);

        const inner = document.createElement('canvas');
        inner.width = INNER_W;
        inner.height = INNER_H;
        const ictx = inner.getContext('2d');
        ictx.fillStyle = '#fff';
        ictx.fillRect(0, 0, INNER_W, INNER_H);

        ictx.fillStyle = '#6a6666';
        const qrCut = {
          x: layout.qr.x - 1.8,
          y: layout.qr.y - 1.8,
          w: layout.qr.size + 3.6,
          h: layout.qr.size + 3.6
        };
        rules.forEach(rule => {
          const lineY = pxY(rule.y);
          const lineH = Math.max(1, pxH(rule.h));
          const lineMid = rule.y + rule.h / 2;
          const cutsQr = lineMid >= qrCut.y && lineMid <= (qrCut.y + qrCut.h);
          if (cutsQr) {
            // Avoid visual artifacts near the QR area: only draw left segment.
            const leftWidth = rule.widthFactor ? qrCut.x * rule.widthFactor : qrCut.x;
            ictx.fillRect(pxX(0), lineY, Math.max(0, pxW(leftWidth)), lineH);
          } else {
            const fullWidth = rule.widthFactor ? VIEW_W * rule.widthFactor : VIEW_W;
            ictx.fillRect(pxX(0), lineY, pxW(fullWidth), lineH);
          }
        });

        ictx.fillStyle = '#231815';
        ictx.textBaseline = 'alphabetic';
        ictx.textAlign = 'left';
        ictx.font = fonts.normal;

        const barcodeS = await makeBarcode(sCode, { scale: 5, height: 26 });
        const barcodeP = await makeBarcode(pCode, { scale: 5, height: 26 });
        const barcodeMpn = await makeBarcode(mpnCode, { scale: 5, height: 26 });
        const barcodeDate = await makeBarcode(dateCode, { scale: 5, height: 26 });
        const barcodeLot = await makeBarcode(lotCode, { scale: 5, height: 26 });
        const barcodeQty = await makeBarcode(qtyCode, { scale: 5, height: 26 });

        drawBarcodeNoStretch(
          ictx,
          barcodeS,
          pxX(layout.barcodeS.x),
          pxY(layout.barcodeS.y),
          pxW(layout.barcodeS.w),
          pxH(layout.barcodeS.h)
        );
        drawBarcodeNoStretch(
          ictx,
          barcodeP,
          pxX(layout.barcodeP.x),
          pxY(layout.barcodeP.y),
          pxW(layout.barcodeP.w),
          pxH(layout.barcodeP.h)
        );
        drawBarcodeNoStretch(
          ictx,
          barcodeMpn,
          pxX(layout.barcodeMpn.x),
          pxY(layout.barcodeMpn.y),
          pxW(layout.barcodeMpn.w),
          pxH(layout.barcodeMpn.h)
        );
        drawBarcodeNoStretch(
          ictx,
          barcodeDate,
          pxX(layout.barcodeDate.x),
          pxY(layout.barcodeDate.y),
          pxW(layout.barcodeDate.w),
          pxH(layout.barcodeDate.h)
        );
        drawBarcodeNoStretch(
          ictx,
          barcodeLot,
          pxX(layout.barcodeLot.x),
          pxY(layout.barcodeLot.y),
          pxW(layout.barcodeLot.w),
          pxH(layout.barcodeLot.h)
        );
        drawBarcodeNoStretch(
          ictx,
          barcodeQty,
          pxX(layout.barcodeQty.x),
          pxY(layout.barcodeQty.y),
          pxW(layout.barcodeQty.w),
          pxH(layout.barcodeQty.h)
        );

        const sLine = fitTextLine(ictx, `(S)P2 : ${sBase}`, pxW(186.0));
        const pLine = fitTextLine(ictx, `(P)Mitac PN : ${pBase}`, pxW(186.0));
        const mpnLine = fitTextLine(ictx, `(1P)MPN(QVL) : ${mpnBase}`, pxW(186.0));
        const dateLine = fitTextLine(ictx, `(9D)DATE : ${dateBase}`, pxW(102.0));
        const lotLine = fitTextLine(ictx, `(1T)Lot No. : ${lotBase}`, pxW(112.0));
        const qtyLine = fitTextLine(ictx, `(Q)QTY : ${qtyBase}`, pxW(98.0));
        ictx.fillText(sLine, pxX(layout.sText.x), pxY(layout.sText.y));
        ictx.fillText(pLine, pxX(layout.pText.x), pxY(layout.pText.y));
        ictx.fillText(mpnLine, pxX(layout.mpnText.x), pxY(layout.mpnText.y));
        ictx.fillText(dateLine, pxX(layout.dateText.x), pxY(layout.dateText.y));
        ictx.fillText(lotLine, pxX(layout.lotText.x), pxY(layout.lotText.y));
        ictx.fillText(qtyLine, pxX(layout.qtyText.x), pxY(layout.qtyText.y));

        ictx.font = fonts.small;
        const makerLine = fitTextLine(ictx, `(M)Manufacturer : ${makerBase}`, pxW(132.0));
        const cooLine = fitTextLine(ictx, `(4L)CoO : ${cooBase}`, pxW(132.0));
        const refLine = fitTextLine(ictx, `(R)REF : ${refBase}`, pxW(160.0));
        ictx.fillText(makerLine, pxX(layout.makerText.x), pxY(layout.makerText.y));
        ictx.fillText(cooLine, pxX(layout.cooText.x), pxY(layout.cooText.y));
        ictx.fillText(refLine, pxX(layout.refText.x), pxY(layout.refText.y));

        if (rohsDisplay) {
          ictx.fillStyle = '#231815';
          ictx.font = fonts.rohs;
          ictx.textAlign = 'right';
          ictx.textBaseline = 'alphabetic';
          ictx.fillText(rohsDisplay, pxX(layout.rohs.rightX), pxY(layout.rohs.y));
          ictx.textAlign = 'left';
          ictx.textBaseline = 'alphabetic';
        }

        const qrSizePx = Math.round(Math.min(pxW(layout.qr.size), pxH(layout.qr.size)));
        const qrImg = await loadImage(`/api/qrcode?text=${encodeURIComponent(qrText)}&size=${qrSizePx}&border=0`);
        ictx.drawImage(qrImg, pxX(layout.qr.x), pxY(layout.qr.y), qrSizePx, qrSizePx);

        ctx.drawImage(inner, MARGIN, MARGIN);

        const pngBlob = await canvasToBlob(canvas);
        const previewUrl = URL.createObjectURL(pngBlob);
        const filename = `${sBase || `p2-${i + 1}`}.png`;
        const pillText = qrPayloadParts.join('||');
        latestGeneratedLabels.push({
          filename,
          blob: pngBlob,
          pill: pillText,
          previewUrl
        });
        appendResultCard(i, previewUrl, pillText, true);
      }
    }

    function appendResultCard(index, previewUrl, pillText, isLandscape = false) {
      if (index >= MAX_PREVIEW_CARDS) {
        return;
      }

      const imgEl = document.createElement('img');
      imgEl.src = previewUrl;
      imgEl.alt = `标签预览 ${index + 1}`;
      if (isLandscape) {
        imgEl.classList.add('landscape-label');
      }

      const card = document.createElement('div');
      card.className = 'card';

      const title = document.createElement('div');
      title.className = 'card-title';
      title.textContent = `第 ${index + 1} 条`;

      const pill = document.createElement('div');
      pill.className = 'card-pill';
      const shortText = shortenCodeDisplay(pillText);
      pill.textContent = shortText;
      pill.title = pillText;
      pill.dataset.fullCode = pillText;
      pill.dataset.hint = '点击复制组合编码';
      pill.addEventListener('click', () => {
        copyToClipboard(pill.dataset.fullCode || pillText)
          .then(() => {
            pill.classList.add('copy-success');
            pill.dataset.hint = '已复制';
            setTimeout(() => {
              pill.classList.remove('copy-success');
              pill.dataset.hint = '点击复制组合编码';
            }, 1400);
          })
          .catch(() => {
            pill.dataset.hint = '复制失败，请手动复制';
            setTimeout(() => {
              pill.dataset.hint = '点击复制组合编码';
            }, 1600);
          });
      });

      card.append(title, pill, imgEl);
      results.appendChild(card);
    }

    function shortenCodeDisplay(text, maxLength = 15) {
      if (!text) return '';
      if (text.length <= maxLength) return text;
      return `${text.slice(0, maxLength)}...`;
    }

    function deriveVD(boxRaw) {
      const digits = boxRaw.replace(/\D/g, '');
      return digits.slice(0, 6) || boxRaw.slice(0, 6) || '';
    }

    function createClientId() {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID();
      }
      return `client-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }

    function sendHeartbeat() {
      fetch('/api/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ clientId }),
        keepalive: true
      }).catch(() => {
        // ignore transient connection errors during shutdown
      });
    }

    function stopHeartbeat() {
      if (heartbeatTimerId) {
        clearInterval(heartbeatTimerId);
        heartbeatTimerId = null;
      }
    }

    function startHeartbeat() {
      sendHeartbeat();
      heartbeatTimerId = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);
    }

    async function requestShutdown(reason = 'manual', showErrorOnFailure = true) {
      try {
        const response = await fetch('/api/shutdown', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ clientId, reason })
        });
        if (!response.ok) {
          throw new Error('关闭服务失败，请稍后重试。');
        }
        return true;
      } catch (err) {
        console.error(err);
        if (showErrorOnFailure) {
          showError(err.message || '关闭服务失败，请稍后重试。');
        }
        return false;
      }
    }

    function closeWindowSoon(delayMs = 220) {
      stopHeartbeat();
      setTimeout(() => {
        window.close();
      }, Math.max(0, Number(delayMs) || 0));
    }

    function appendComplianceCard(mode, complianceState = {}) {
      const card = document.createElement('div');
      card.className = 'compliance-card';
      const defaultRohs = complianceState.rohs || '';
      if (mode === MODE_P2) {
        card.innerHTML = `
          <div class="compliance-title">RoHS 等级（批次统一）</div>
          <div class="compliance-row">
            <span class="compliance-caption">RoHS</span>
            <select id="rohsLevelSelectP2" class="compliance-select" name="rohsLevel" data-role="rohs">
              <option value="">不显示</option>
              <option value="rohs">RoHS</option>
              <option value="non-rohs">Non-RoHS</option>
              <option value="rohs-exempt">RoHS Exempt</option>
            </select>
          </div>
        `;
        inputsWrapper.appendChild(card);
        card.querySelector('[data-role="rohs"]').value = defaultRohs;
        return;
      }

      const defaultMsd = complianceState.msd || '';
      card.innerHTML = `
        <div class="compliance-title">MSD / RoHS 等级（批次统一）</div>
        <div class="compliance-row">
          <span class="compliance-caption">MSD</span>
          <select id="msdLevelSelectBox" class="compliance-select" name="msdLevel" data-role="msd">
            <option value="">不显示</option>
            <option value="0">MSD:0</option>
            <option value="2">MSD:2</option>
            <option value="3">MSD:3</option>
            <option value="5">MSD:5</option>
          </select>
        </div>
        <div class="compliance-row">
          <span class="compliance-caption">RoHS</span>
          <select id="rohsLevelSelectBox" class="compliance-select" name="rohsLevel" data-role="rohs">
            <option value="">不显示</option>
            <option value="rohs">RoHS</option>
            <option value="non-rohs">Non-RoHS</option>
            <option value="rohs-exempt">RoHS Exempt</option>
          </select>
        </div>
      `;
      inputsWrapper.appendChild(card);
      card.querySelector('[data-role="msd"]').value = defaultMsd;
      card.querySelector('[data-role="rohs"]').value = defaultRohs;
    }

    function getComplianceSelection(mode) {
      const rohs = form.querySelector('.compliance-card [data-role="rohs"]')?.value || '';
      if (mode === MODE_P2) {
        return { rohs };
      }
      return {
        msd: form.querySelector('.compliance-card [data-role="msd"]')?.value || '',
        rohs
      };
    }

    function mapRohsLabel(level) {
      if (level === 'rohs') return 'ROHS';
      if (level === 'non-rohs') return 'NON-ROHS';
      if (level === 'rohs-exempt') return 'EXEMPT';
      return '';
    }

    function stripCodePrefix(text, prefix) {
      const source = (text || '').trim();
      if (!source) return '';
      const normalizedPrefix = (prefix || '').toUpperCase();
      if (!normalizedPrefix) return source;
      const upperSource = source.toUpperCase();
      if (upperSource.startsWith(normalizedPrefix)) {
        return source.slice(normalizedPrefix.length).trim();
      }
      return source;
    }

    function makeBarcode(text, options = {}) {
      const scale = Number.isFinite(options.scale) ? options.scale : 8;
      const height = Number.isFinite(options.height) ? options.height : 28;
      const src = `/api/barcode?text=${encodeURIComponent(text)}&scale=${scale}&height=${height}`;
      return loadImage(src);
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

    function fitTextLine(ctx, text, maxWidth) {
      if (!text) return '';
      if (ctx.measureText(text).width <= maxWidth) return text;
      const ellipsis = '...';
      let output = text;
      while (output.length > 0 && ctx.measureText(output + ellipsis).width > maxWidth) {
        output = output.slice(0, -1);
      }
      return output ? output + ellipsis : ellipsis;
    }

    function getTextMetrics(ctx, text, fallbackFontPx) {
      const m = ctx.measureText(text);
      const ascent = m.actualBoundingBoxAscent || (fallbackFontPx * 0.78);
      const descent = m.actualBoundingBoxDescent || (fallbackFontPx * 0.22);
      return { ascent, descent };
    }

    function csvEscape(value) {
      const text = String(value ?? '');
      if (/[",\r\n]/.test(text)) {
        return `"${text.replace(/"/g, '""')}"`;
      }
      return text;
    }

    function buildZipName() {
      const now = new Date();
      const pad = value => String(value).padStart(2, '0');
      return `labels-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.zip`;
    }

    function downloadBlob(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function copyToClipboard(text) {
      if (!text) return Promise.reject(new Error('空文本无法复制'));

      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text);
      }

      return new Promise((resolve, reject) => {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.pointerEvents = 'none';
        document.body.appendChild(textarea);
        textarea.select();
        try {
          const ok = document.execCommand('copy');
          document.body.removeChild(textarea);
          ok ? resolve() : reject(new Error('复制失败'));
        } catch (err) {
          document.body.removeChild(textarea);
          reject(err);
        }
      });
    }

    function canvasToBlob(canvas) {
      return new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('无法生成 PNG 图片数据'));
          }
        }, 'image/png');
      });
    }

    function loadImage(src) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
      });
    }
