    const MODE_BOX = 'box';
    const MODE_P2 = 'p2';
    const SEQUENCE_MODE_MANUAL = 'manual';
    const SEQUENCE_MODE_RULE = 'rule';
    const inputsWrapper = document.getElementById('inputs');
    const inputTpl = document.getElementById('inputTemplate');
    const modeTabs = document.getElementById('modeTabs');
    const sharedSequencePanel = document.getElementById('sharedSequencePanel');
    const vendorCodeInput = document.getElementById('vendorCodeInput');
    const dateCodeInput = document.getElementById('dateCodeInput');
    const sequenceModeSelect = document.getElementById('sequenceModeSelect');
    const seedSerialWrapper = document.getElementById('seedSerialWrapper');
    const seedSerialInput = document.getElementById('seedSerialInput');
    const resetSequenceBtn = document.getElementById('resetSequenceBtn');
    const viewHistoryBtn = document.getElementById('viewHistoryBtn');
    const clearChainBtn = document.getElementById('clearChainBtn');
    const dupCheckToggle = document.getElementById('dupCheckToggle');
    const sequenceConflictPanel = document.getElementById('sequenceConflictPanel');
    const sequenceHistoryPanel = document.getElementById('sequenceHistoryPanel');
    const form = document.getElementById('codeForm');
    const message = document.getElementById('message');
    const results = document.getElementById('results');
    const exportZipBtn = document.getElementById('exportZipBtn');
    const exportPdfBtn = document.getElementById('exportPdfBtn');
    const shutdownAppBtn = document.getElementById('shutdownAppBtn');
    const estimateText = document.getElementById('estimateText');
    const previewSummary = document.getElementById('previewSummary');
    const exportProgress = document.getElementById('exportProgress');
    const exportProgressStage = document.getElementById('exportProgressStage');
    const exportProgressDetail = document.getElementById('exportProgressDetail');
    const exportProgressPercent = document.getElementById('exportProgressPercent');
    const exportProgressTrack = document.getElementById('exportProgressTrack');
    const exportProgressBar = document.getElementById('exportProgressBar');
    const importDataBtn = document.getElementById('importDataBtn');
    const importTemplateLink = document.getElementById('importTemplateLink');
    const importFileInput = document.getElementById('importFileInput');
    const policyModal = document.getElementById('policyModal');
    const policyAgreeCheckbox = document.getElementById('policyAgreeCheckbox');
    const acceptPolicyBtn = document.getElementById('acceptPolicyBtn');
    const rejectPolicyBtn = document.getElementById('rejectPolicyBtn');
    const policyCountdownText = document.getElementById('policyCountdownText');
    const SEQUENCE_MODE_STORAGE_KEY = 'shared-sequence-mode';
    const SEQUENCE_VENDOR_STORAGE_KEY = 'shared-sequence-vendor-code';
    const SEQUENCE_DATE_STORAGE_KEY = 'shared-sequence-date-code';
    const SEQUENCE_SEED_STORAGE_KEY = 'shared-sequence-seed-serial';
    const VENDOR_CODE_MAX_LENGTH = 6;
    const SEQUENCE_HISTORY_PAGE_SIZE = 10;
    const HEARTBEAT_INTERVAL_MS = 15000;
    const POLICY_TIMEOUT_SECONDS = 30;
    const MAX_PREVIEW_CARDS = 40;
    const EXPORT_CHUNK_SIZE = 30;
    const PDF_ASYNC_THRESHOLD = 160;
    const PDF_EXPORT_CHUNK_SIZE = 30;
    const PDF_EXPORT_POLL_INTERVAL_MS = 1200;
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
    let sequencePreviewRequestId = 0;
    let sequencePreviewSyncLocked = false;
    let activePdfExportJob = null;
    let exportButtonsForcedBusy = false;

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
          { key: 'p', label: 'PN', placeholder: 'PN', required: true },
          { key: 'qty', label: 'QTY', placeholder: 'QTY（编码自动使用 Q 前缀）', required: true },
          { key: 'mpn', label: 'MPN (QVL)', placeholder: 'MPN (QVL)', required: true },
          { key: 'date', label: 'DATE', placeholder: 'DATE（固定 4 位数字）', required: true },
          { key: 'lot', label: 'Lot No.', placeholder: 'Lot No.', required: true, upperCase: true },
          { key: 'maker', label: 'Manufacturer', placeholder: 'Manufacturer', required: true },
          { key: 'coo', label: '4L', placeholder: '4L（输入主体，不含 4L 前缀）', required: true, upperCase: true },
          { key: 'ref', label: 'REF', placeholder: 'REF（输入主体，不含 R 前缀）', required: true, upperCase: true }
        ],
        compliance: 'msd-rohs'
      }
    };

    const modeState = {
      [MODE_BOX]: { fields: [], compliance: { msd: '', rohs: '' } },
      [MODE_P2]: { fields: [], compliance: { msd: '', rohs: '' } }
    };

    const sequenceState = {
      mode: SEQUENCE_MODE_MANUAL,
      vendorCode: '',
      dateCode: '',
      seedSerial: '',
      forceNewChain: {
        [MODE_BOX]: true,
        [MODE_P2]: true
      },
      activeChainKey: {
        [MODE_BOX]: '',
        [MODE_P2]: ''
      },
      preview: {
        [MODE_BOX]: new Map(),
        [MODE_P2]: new Map()
      },
      history: {
        [MODE_BOX]: new Map(),
        [MODE_P2]: new Map()
      },
      historyPage: {
        [MODE_BOX]: 1,
        [MODE_P2]: 1
      }
    };

    const importTemplateRows = {
      [MODE_BOX]: ['B359111432000001', '271061220106', '10000', 'RC0402FR-0722RL', 'YAGEO', 'TW', '厚膜电阻 0402'],
      [MODE_P2]: ['359111504001FA', '271061220106', '4000', 'RC0402FR-0722RL', '1504', '150411A', 'YAGEO', 'TW', 'R0000000']
    };

    initializeModeState();
    setupModeTabs();
    renderMode(MODE_BOX);
    initializeSequenceState();
    setupSequenceControls();
    syncSequenceModeUi();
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
    window.addEventListener('pagehide', () => {
      abortActivePdfExport();
    }, { passive: true });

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
      setExportButtonsBusy(true);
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
        setExportButtonsBusy(false);
      }
    });

    exportPdfBtn.addEventListener('click', async () => {
      if (!latestGeneratedLabels.length) {
        showError('请先生成标签，再导出 A4 PDF。');
        return;
      }

      const defaultLabel = '<span class="icon">📑</span>A4 PDF 导出';
      setExportButtonsBusy(true);
      exportPdfBtn.innerHTML = '<span class="icon">⏳</span>生成中...';

      try {
        const { blob, filename } = await exportPdfA4();
        downloadBlob(blob, filename || buildPdfName(blob?.type));
      } catch (err) {
        console.error(err);
        showError(err.message || 'A4 PDF 导出失败，请稍后重试。');
      } finally {
        exportPdfBtn.innerHTML = defaultLabel;
        setExportButtonsBusy(false);
        resetPdfExportProgress();
      }
    });

    form.addEventListener('submit', async event => {
      event.preventDefault();
      message.hidden = true;
      message.textContent = '';
      clearSequenceConflictPanel();
      hideSequenceHistoryPanel();
      results.innerHTML = '';
      clearGeneratedLabels();
      updatePreviewSummary(0);
      updateExportButtonsState();
      resetPdfExportProgress();

      saveActiveModeState();

      const modeDef = modeDefs[activeMode];
      let textareas = Array.from(inputsWrapper.querySelectorAll('.data-textarea'));
      textareas.forEach(area => {
        area.classList.remove('input-invalid');
        area.parentElement?.classList.remove('input-invalid');
      });

      if (getSequenceMode() === SEQUENCE_MODE_RULE) {
        const rowCountSourceIndex = getRulePreviewSourceIndex(modeDef);
        const rowCountSourceTextarea = rowCountSourceIndex >= 0 ? textareas[rowCountSourceIndex] : null;
        const sourceCount = rowCountSourceTextarea
          ? rowCountSourceTextarea.value
              .split(/\r?\n/)
              .map(line => line.trim())
              .filter(Boolean).length
          : 0;
        if (sourceCount === 0) {
          if (rowCountSourceTextarea) {
            rowCountSourceTextarea.classList.add('input-invalid');
            rowCountSourceTextarea.parentElement?.classList.add('input-invalid');
          }
          showError(`规则模式下请至少填写 ${modeDef.fields[rowCountSourceIndex]?.label || '业务列'}。`);
          return;
        }
        const previewOk = await applyRuleSequencePreview(modeDef, textareas);
        if (!previewOk) {
          return;
        }
        textareas = Array.from(inputsWrapper.querySelectorAll('.data-textarea'));
        if (!applyRuleModeDerivedColumns(modeDef, textareas)) {
          return;
        }
        textareas = Array.from(inputsWrapper.querySelectorAll('.data-textarea'));
      }

      const rawColumns = textareas.map(area =>
        area.value.split(/\r?\n/).map(line => line.trim()).filter(line => line.length)
      );
      const dataColumns = normalizeColumnsForBarcode(modeDef, rawColumns);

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

      if (!validateMpnEncoding(modeDef, dataColumns, textareas)) {
        return;
      }

      const compliance = getComplianceSelection(activeMode);
      modeState[activeMode].compliance = compliance;

      try {
        const skipDupCheck = dupCheckToggle ? !dupCheckToggle.checked : false;

        if (!skipDupCheck) {
          const conflictResult = await checkSequenceConflicts({
            mode: activeMode,
            columns: dataColumns,
            rowCount,
            modeDef
          });
          if (!conflictResult.ok) {
            showError('检测到重复编码，请根据下方冲突明细修改后再生成。');
            renderSequenceConflicts(conflictResult.conflicts || []);
            return;
          }
        }

        if (getSequenceMode() === SEQUENCE_MODE_RULE) {
          const commitResult = await commitSequenceBatch({
            mode: activeMode,
            columns: dataColumns,
            rowCount,
            modeDef,
            skipConflicts: skipDupCheck
          });
          if (!commitResult.ok) {
            if (Array.isArray(commitResult.conflicts) && commitResult.conflicts.length) {
              showError('检测到重复编码，请根据下方冲突明细修改后再生成。');
              renderSequenceConflicts(commitResult.conflicts);
              return;
            }
            throw new Error(commitResult.error || '规则流水提交失败，请稍后重试。');
          }
        } else {
          const manualCommitResult = await commitManualBatch({
            mode: activeMode,
            columns: dataColumns,
            rowCount,
            skipConflicts: skipDupCheck
          });
          if (!manualCommitResult.ok) {
            if (Array.isArray(manualCommitResult.conflicts) && manualCommitResult.conflicts.length) {
              showError('检测到重复编码，请根据下方冲突明细修改后再生成。');
              renderSequenceConflicts(manualCommitResult.conflicts);
              return;
            }
            throw new Error(manualCommitResult.error || '手动模式编码提交失败，请稍后重试。');
          }
        }

        if (activeMode === MODE_P2) {
          await renderP2LabelImage(dataColumns, compliance);
        } else {
          await renderBoxLabelImage(dataColumns, compliance);
        }
        updateExportButtonsState();
      } catch (err) {
        console.error(err);
        showError(err.message || '生成标签失败，请稍后重试。');
        clearGeneratedLabels();
        updateExportButtonsState();
        resetPdfExportProgress();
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

    function initializeSequenceState() {
      sequenceState.mode = localStorage.getItem(SEQUENCE_MODE_STORAGE_KEY) || SEQUENCE_MODE_MANUAL;
      sequenceState.vendorCode = localStorage.getItem(SEQUENCE_VENDOR_STORAGE_KEY) || '';
      sequenceState.dateCode = localStorage.getItem(SEQUENCE_DATE_STORAGE_KEY) || '';
      sequenceState.seedSerial = localStorage.getItem(SEQUENCE_SEED_STORAGE_KEY) || '';
      sequenceState.forceNewChain[MODE_BOX] = true;
      sequenceState.forceNewChain[MODE_P2] = true;
      sequenceState.activeChainKey[MODE_BOX] = '';
      sequenceState.activeChainKey[MODE_P2] = '';
    }

    function setupSequenceControls() {
      if (vendorCodeInput) {
        vendorCodeInput.value = sequenceState.vendorCode;
        vendorCodeInput.addEventListener('input', () => {
          const nextValue = sanitizeDigits(vendorCodeInput.value, VENDOR_CODE_MAX_LENGTH);
          if (vendorCodeInput.value !== nextValue) {
            vendorCodeInput.value = nextValue;
          }
          sequenceState.vendorCode = nextValue;
          localStorage.setItem(SEQUENCE_VENDOR_STORAGE_KEY, nextValue);
          scheduleRuleSequencePreview();
        });
      }

      if (dateCodeInput) {
        dateCodeInput.value = sequenceState.dateCode;
        dateCodeInput.addEventListener('input', () => {
          const nextValue = sanitizeDigits(dateCodeInput.value, 4);
          if (dateCodeInput.value !== nextValue) {
            dateCodeInput.value = nextValue;
          }
          sequenceState.dateCode = nextValue;
          localStorage.setItem(SEQUENCE_DATE_STORAGE_KEY, nextValue);
          scheduleRuleSequencePreview();
        });
      }

      if (sequenceModeSelect) {
        sequenceModeSelect.value = sequenceState.mode;
        sequenceModeSelect.addEventListener('change', () => {
          sequenceState.mode = getSequenceMode();
          localStorage.setItem(SEQUENCE_MODE_STORAGE_KEY, sequenceState.mode);
          syncSequenceModeUi();
          scheduleRuleSequencePreview();
        });
      }

      if (seedSerialInput) {
        seedSerialInput.value = sequenceState.seedSerial;
        seedSerialInput.addEventListener('input', () => {
          const nextValue = sanitizeSeedSerial(seedSerialInput.value);
          if (seedSerialInput.value !== nextValue) {
            seedSerialInput.value = nextValue;
          }
          sequenceState.seedSerial = nextValue;
          localStorage.setItem(SEQUENCE_SEED_STORAGE_KEY, nextValue);
        });
      }

      if (resetSequenceBtn) {
        resetSequenceBtn.addEventListener('click', () => {
          sequenceState.forceNewChain[activeMode] = true;
          sequenceState.activeChainKey[activeMode] = '';
          sequenceState.preview[activeMode].clear();
          syncSequenceModeUi();
          sequenceState.seedSerial = sanitizeSeedSerial(seedSerialInput?.value || '');
          localStorage.setItem(SEQUENCE_SEED_STORAGE_KEY, sequenceState.seedSerial);
          hideSequenceHistoryPanel();
          seedSerialInput?.focus();
        });
      }

      if (viewHistoryBtn) {
        viewHistoryBtn.addEventListener('click', async () => {
          await toggleSequenceHistoryPanel();
        });
      }

      if (clearChainBtn) {
        clearChainBtn.addEventListener('click', async () => {
          await clearCurrentSequenceChain();
        });
      }

      if (sequenceHistoryPanel) {
        sequenceHistoryPanel.addEventListener('click', async event => {
          const target = event.target instanceof HTMLElement ? event.target : null;
          const prevBtn = target?.closest('[data-action="history-prev"]');
          if (prevBtn) {
            const current = Number(sequenceState.historyPage[activeMode] || 1);
            await refreshSequenceHistoryPanel({ page: Math.max(1, current - 1) });
            return;
          }
          const nextBtn = target?.closest('[data-action="history-next"]');
          if (nextBtn) {
            const current = Number(sequenceState.historyPage[activeMode] || 1);
            await refreshSequenceHistoryPanel({ page: Math.max(1, current + 1) });
            return;
          }
          const deleteBtn = target?.closest('[data-action="delete-batch"]');
          if (!deleteBtn) return;
          const batchId = String(deleteBtn.getAttribute('data-batch-id') || '').trim();
          if (!batchId) return;
          await deleteHistoryBatch(batchId);
        });
      }
    }

    function getSequenceMode() {
      return (sequenceModeSelect?.value || sequenceState.mode || SEQUENCE_MODE_MANUAL).toLowerCase();
    }

    function syncSequenceModeUi() {
      const sequenceMode = getSequenceMode();
      sequenceState.mode = sequenceMode;
      if (sequenceModeSelect && sequenceModeSelect.value !== sequenceMode) {
        sequenceModeSelect.value = sequenceMode;
      }
      localStorage.setItem(SEQUENCE_MODE_STORAGE_KEY, sequenceMode);

      const isRuleMode = sequenceMode === SEQUENCE_MODE_RULE;
      const activeEntry = getActiveRuleChainEntry(activeMode);
      const seedLocked = isRuleMode && Boolean(activeEntry) && !sequenceState.forceNewChain[activeMode];

      if (sharedSequencePanel) {
        sharedSequencePanel.classList.toggle('is-rule-mode', isRuleMode);
      }

      if (seedSerialWrapper) {
        seedSerialWrapper.classList.toggle('is-hidden', !isRuleMode || seedLocked);
        seedSerialWrapper.classList.toggle('is-muted', seedLocked);
      }
      if (seedSerialInput) {
        seedSerialInput.disabled = !isRuleMode || seedLocked;
        seedSerialInput.readOnly = seedLocked;
        seedSerialInput.placeholder = seedLocked ? '当前流水自动续号' : '首个流水号';
      }
      if (resetSequenceBtn) {
        resetSequenceBtn.disabled = !isRuleMode;
      }

      updateActiveModeTextareaReadonly();
    }

    function updateActiveModeTextareaReadonly() {
      syncDerivedFieldVisibility();
      const textareas = Array.from(inputsWrapper.querySelectorAll('.data-textarea'));
      textareas.forEach((textarea, index) => {
        const shouldReadOnly = getSequenceMode() === SEQUENCE_MODE_RULE && index === 0;
        textarea.readOnly = shouldReadOnly;
        textarea.classList.toggle('sequence-readonly', shouldReadOnly);
      });
    }

    function getActiveRuleChainEntry(mode) {
      const chainKey = sequenceState.activeChainKey[mode];
      if (!chainKey) return null;
      const entry = sequenceState.preview[mode].get(chainKey) || sequenceState.history[mode].get(chainKey);
      if (!entry) return null;

      const vendorCode = sanitizeDigits(vendorCodeInput?.value || sequenceState.vendorCode, VENDOR_CODE_MAX_LENGTH);
      const dateCode = sanitizeDigits(dateCodeInput?.value || sequenceState.dateCode, 4);
      if (entry.vendorCode && vendorCode && entry.vendorCode !== vendorCode) return null;
      if (entry.dateCode && dateCode && entry.dateCode !== dateCode) return null;
      return entry;
    }

    function scheduleRuleSequencePreview() {
      if (getSequenceMode() !== SEQUENCE_MODE_RULE) {
        return;
      }
      window.clearTimeout(sequenceState.previewTimerId);
      sequenceState.previewTimerId = window.setTimeout(() => {
        const modeDef = modeDefs[activeMode];
        const textareas = Array.from(inputsWrapper.querySelectorAll('.data-textarea'));
        applyRuleSequencePreview(modeDef, textareas, { silent: true }).catch(err => {
          console.error(err);
        });
      }, 80);
    }

    function getRulePreviewSourceIndex(modeDef) {
      if (!modeDef?.fields?.length) return -1;
      const rowCountSourceIndex = modeDef.fields.findIndex((field, index) => index > 0 && field.required);
      if (rowCountSourceIndex >= 0) return rowCountSourceIndex;
      return modeDef.fields.findIndex(field => field.required);
    }

    function getRulePreviewRowCount(modeDef, textareas) {
      const effectiveIndex = getRulePreviewSourceIndex(modeDef);
      if (effectiveIndex < 0) return 0;
      const sourceTextarea = textareas[effectiveIndex];
      if (!sourceTextarea) return 0;
      return sourceTextarea.value
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean).length;
    }

    function syncDerivedFieldVisibility() {
      const modeDef = modeDefs[activeMode];
      if (!modeDef) return;
      const isRuleMode = getSequenceMode() === SEQUENCE_MODE_RULE;
      const textareas = Array.from(inputsWrapper.querySelectorAll('.data-textarea'));
      modeDef.fields.forEach((field, index) => {
        const textarea = textareas[index];
        const card = textarea?.parentElement;
        if (!textarea || !card) return;
        const shouldHide = activeMode === MODE_P2 && isRuleMode && field.key === 'date';
        card.classList.toggle('field-hidden-by-rule', shouldHide);
      });
    }

    function applyRuleModeDerivedColumns(modeDef, textareas) {
      if (getSequenceMode() !== SEQUENCE_MODE_RULE || activeMode !== MODE_P2) {
        return true;
      }
      const dateIndex = modeDef.fields.findIndex(field => field.key === 'date');
      if (dateIndex < 0) return true;
      const dateTextarea = textareas[dateIndex];
      if (!dateTextarea) return true;

      const sharedDateCode = sanitizeDigits(dateCodeInput?.value || sequenceState.dateCode, 4);
      if (sharedDateCode.length !== 4) {
        showError('规则模式下，P2 的 Date Code 必须为 4 位数字。');
        dateCodeInput?.focus();
        return false;
      }

      const rowCount = getRulePreviewRowCount(modeDef, textareas);
      const derivedLines = rowCount > 0 ? Array.from({ length: rowCount }, () => sharedDateCode).join('\n') : '';
      if (dateTextarea.value !== derivedLines) {
        sequencePreviewSyncLocked = true;
        try {
          dateTextarea.value = derivedLines;
          dateTextarea.dispatchEvent(new Event('input'));
        } finally {
          sequencePreviewSyncLocked = false;
        }
      }
      return true;
    }

    async function applyRuleSequencePreview(modeDef, textareas, { silent = false } = {}) {
      if (!modeDef || getSequenceMode() !== SEQUENCE_MODE_RULE) {
        return true;
      }

      const rowCount = getRulePreviewRowCount(modeDef, textareas);
      if (rowCount <= 0) {
        return true;
      }

      const sharedConfig = getSharedSequenceConfig();
      const previewResult = await previewSequenceAllocation({
        mode: activeMode,
        rowCount,
        sharedConfig,
        modeDef,
        silent
      });

      if (!previewResult.ok) {
        if (!silent && previewResult.error) {
          showError(previewResult.error);
        }
        return false;
      }

      const firstTextarea = textareas[0];
      if (firstTextarea && Array.isArray(previewResult.codes)) {
        sequencePreviewSyncLocked = true;
        try {
          firstTextarea.value = previewResult.codes.join('\n');
          firstTextarea.dispatchEvent(new Event('input'));
        } finally {
          sequencePreviewSyncLocked = false;
        }
      }

      if (previewResult.chainKey) {
        sequenceState.activeChainKey[activeMode] = previewResult.chainKey;
      }
      if (typeof previewResult.forceNewChain === 'boolean') {
        sequenceState.forceNewChain[activeMode] = previewResult.forceNewChain;
      } else if (previewResult.ok) {
        sequenceState.forceNewChain[activeMode] = false;
      }
      if (previewResult.chainEntry) {
        sequenceState.preview[activeMode].set(previewResult.chainKey, previewResult.chainEntry);
      }

      syncSequenceModeUi();
      return true;
    }

    function getSharedSequenceConfig() {
      return {
        mode: getSequenceMode(),
        vendorCode: sanitizeDigits(vendorCodeInput?.value || sequenceState.vendorCode, VENDOR_CODE_MAX_LENGTH),
        dateCode: sanitizeDigits(dateCodeInput?.value || sequenceState.dateCode, 4),
        seedSerial: sanitizeSeedSerial(seedSerialInput?.value || sequenceState.seedSerial)
      };
    }

    async function previewSequenceAllocation({ mode, rowCount, sharedConfig, modeDef, silent = false }) {
      const requestId = ++sequencePreviewRequestId;
      const payload = {
        labelType: mode,
        mode: sharedConfig.mode,
        vendorCode: sharedConfig.vendorCode,
        dateCode: sharedConfig.dateCode,
        seedSerial: sharedConfig.seedSerial,
        count: rowCount,
        rowCount,
        resetToNewChain: sequenceState.forceNewChain[mode],
        firstColumn: modeDef?.fields?.[0]?.label || '',
        sourceMode: mode
      };

      try {
        const { response, payload: serverPayload } = await postJson('/api/code/preview-sequence', payload);
        if (requestId !== sequencePreviewRequestId) {
          return { ok: false, error: '规则流水预览已过期，请重试。' };
        }
        if (response.ok && serverPayload) {
          const normalized = normalizePreviewResult(serverPayload, payload);
          if (normalized.ok) {
            return normalized;
          }
          if (!silent && normalized.error) {
            return normalized;
          }
        }
        if (!response.ok && !isCompatibilityStatus(response.status)) {
          return { ok: false, error: serverPayload?.error || '规则流水预览失败，请稍后重试。' };
        }
      } catch (err) {
        if (!isBackendCompatibilityError(err)) {
          if (!silent) {
            return { ok: false, error: err.message || '规则流水预览失败，请稍后重试。' };
          }
        }
      }

      const fallback = buildLocalSequencePreview(mode, rowCount, sharedConfig, silent);
      return fallback;
    }

    async function checkSequenceConflicts({ mode, columns, rowCount, modeDef }) {
      const codes = Array.isArray(columns?.[0]) ? columns[0] : [];
      const payload = {
        labelType: mode,
        mode: getSequenceMode(),
        vendorCode: sanitizeDigits(vendorCodeInput?.value || sequenceState.vendorCode, VENDOR_CODE_MAX_LENGTH),
        dateCode: sanitizeDigits(dateCodeInput?.value || sequenceState.dateCode, 4),
        seedSerial: sanitizeSeedSerial(seedSerialInput?.value || sequenceState.seedSerial),
        rowCount,
        codes,
        rows: columns,
        sourceMode: mode
      };

      try {
        const { response, payload: serverPayload } = await postJson('/api/code/check-conflicts', payload);
        if (response.ok && serverPayload) {
          const conflicts = normalizeConflictPayload(serverPayload);
          if (conflicts.length) {
            return { ok: false, conflicts };
          }
          return { ok: true, conflicts: [] };
        }
        if (!response.ok && !isCompatibilityStatus(response.status)) {
          return { ok: false, error: serverPayload?.error || '规则冲突检查失败，请稍后重试。', conflicts: [] };
        }
      } catch (err) {
        if (!isBackendCompatibilityError(err)) {
          return { ok: false, error: err.message || '规则冲突检查失败，请稍后重试。', conflicts: [] };
        }
      }

      return checkSequenceConflictsLocally(mode, columns, rowCount, modeDef);
    }

    async function commitSequenceBatch({ mode, columns, rowCount, modeDef, skipConflicts = false }) {
      const codes = Array.isArray(columns?.[0]) ? columns[0] : [];
      const payload = {
        labelType: mode,
        sourceMode: getSequenceMode(),
        vendorCode: sanitizeDigits(vendorCodeInput?.value || sequenceState.vendorCode, VENDOR_CODE_MAX_LENGTH),
        dateCode: sanitizeDigits(dateCodeInput?.value || sequenceState.dateCode, 4),
        seedSerial: sanitizeSeedSerial(seedSerialInput?.value || sequenceState.seedSerial),
        rowCount,
        codes,
        rows: columns,
        serialMeta: buildSerialMeta(rowsToSerialParts(columns[0] || [])),
        modeDef: modeDef?.name || '',
        resetToNewChain: sequenceState.forceNewChain[mode],
        skipConflicts
      };

      try {
        const { response, payload: serverPayload } = await postJson('/api/code/commit-batch', payload);
        if (response.ok && serverPayload) {
          const normalized = normalizeCommitResult(serverPayload, payload);
          if (normalized.ok) {
            return normalized;
          }
          return normalized;
        }
        if (!response.ok && !isCompatibilityStatus(response.status)) {
          return { ok: false, error: serverPayload?.error || '规则流水提交失败，请稍后重试。' };
        }
      } catch (err) {
        if (!isBackendCompatibilityError(err)) {
          return { ok: false, error: err.message || '规则流水提交失败，请稍后重试。' };
        }
      }

      return commitSequenceBatchLocally(mode, columns, rowCount);
    }

    async function commitManualBatch({ mode, columns, rowCount, skipConflicts = false }) {
      const codes = Array.isArray(columns?.[0]) ? columns[0] : [];
      const payload = {
        labelType: mode,
        sourceMode: SEQUENCE_MODE_MANUAL,
        vendorCode: sanitizeDigits(vendorCodeInput?.value || sequenceState.vendorCode, VENDOR_CODE_MAX_LENGTH),
        dateCode: sanitizeDigits(dateCodeInput?.value || sequenceState.dateCode, 4),
        seedSerial: sanitizeSeedSerial(seedSerialInput?.value || sequenceState.seedSerial),
        rowCount,
        codes,
        rows: columns,
        serialMeta: buildSerialMeta(rowsToSerialParts(codes)),
        skipConflicts
      };

      try {
        const { response, payload: serverPayload } = await postJson('/api/code/commit-batch', payload);
        if (response.ok && serverPayload?.ok !== false) {
          return { ok: true };
        }
        const normalizedConflicts = normalizeConflictPayload(serverPayload || {});
        if (normalizedConflicts.length) {
          return { ok: false, conflicts: normalizedConflicts };
        }
        if (!response.ok && !isCompatibilityStatus(response.status)) {
          return { ok: false, error: serverPayload?.error || '手动模式编码提交失败，请稍后重试。' };
        }
      } catch (err) {
        if (!isBackendCompatibilityError(err)) {
          return { ok: false, error: err.message || '手动模式编码提交失败，请稍后重试。' };
        }
      }
      return { ok: true };
    }

    function renderSequenceConflicts(conflicts) {
      if (!sequenceConflictPanel) return;
      const items = Array.isArray(conflicts) ? conflicts : [];
      if (!items.length) {
        clearSequenceConflictPanel();
        return;
      }

      const lines = items.map(item => {
        const rowText = Number.isFinite(Number(item.row)) ? `第 ${Number(item.row)} 行` : '第 ? 行';
        const codeText = item.code ? `<span class="sequence-conflict-row-code">${escapeHtml(item.code)}</span>` : '';
        const reasonText = escapeHtml(humanizeConflictReason(item.reason || item.message || '发生冲突'));
        return `<li>${rowText}${codeText ? `：${codeText}` : ''}，${reasonText}</li>`;
      });

      sequenceConflictPanel.innerHTML = `
        <div class="sequence-conflict-title">冲突明细（请修改后重试）</div>
        <ul>${lines.join('')}</ul>
      `;
      sequenceConflictPanel.hidden = false;
    }

    function clearSequenceConflictPanel() {
      if (!sequenceConflictPanel) return;
      sequenceConflictPanel.hidden = true;
      sequenceConflictPanel.innerHTML = '';
    }

    function hideSequenceHistoryPanel() {
      if (!sequenceHistoryPanel) return;
      sequenceHistoryPanel.hidden = true;
      sequenceHistoryPanel.innerHTML = '';
    }

    async function toggleSequenceHistoryPanel() {
      if (!sequenceHistoryPanel) return;
      if (!sequenceHistoryPanel.hidden) {
        hideSequenceHistoryPanel();
        return;
      }
      await refreshSequenceHistoryPanel();
    }

    async function refreshSequenceHistoryPanel({ page } = {}) {
      if (!sequenceHistoryPanel) return;
      try {
        let currentPage = Number(page || sequenceState.historyPage[activeMode] || 1);
        currentPage = Number.isFinite(currentPage) && currentPage > 0 ? Math.floor(currentPage) : 1;
        let payload = await fetchSequenceHistory(activeMode, currentPage, SEQUENCE_HISTORY_PAGE_SIZE);
        if (payload.totalPages > 0 && currentPage > payload.totalPages) {
          payload = await fetchSequenceHistory(activeMode, payload.totalPages, SEQUENCE_HISTORY_PAGE_SIZE);
        }
        sequenceState.historyPage[activeMode] = Number(payload.page || 1);
        renderSequenceHistoryItems(payload.items || [], payload);
      } catch (err) {
        console.error(err);
        showError(err.message || '历史记录加载失败，请稍后重试。');
      }
    }

    async function fetchSequenceHistory(mode, page = 1, pageSize = SEQUENCE_HISTORY_PAGE_SIZE) {
      const response = await fetch(
        `/api/code/history?labelType=${encodeURIComponent(mode)}&page=${encodeURIComponent(String(page))}&pageSize=${encodeURIComponent(String(pageSize))}`,
        { method: 'GET' }
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.ok === false) {
        throw new Error(payload?.error || '历史记录加载失败，请稍后重试。');
      }
      return payload;
    }

    function renderSequenceHistoryItems(items, pagination = {}) {
      if (!sequenceHistoryPanel) return;
      const list = Array.isArray(items) ? items : [];
      if (!list.length) {
        sequenceHistoryPanel.innerHTML = `
          <div class="history-title">历史记录</div>
          <div class="history-empty">当前标签类型暂无历史批次。</div>
          ${renderHistoryPagination({
            page: Number(pagination.page || sequenceState.historyPage[activeMode] || 1),
            pageSize: Number(pagination.pageSize || SEQUENCE_HISTORY_PAGE_SIZE),
            total: Number(pagination.total || 0),
            totalPages: Number(pagination.totalPages || 0),
            hasPrev: false,
            hasNext: false
          })}
        `;
        sequenceHistoryPanel.hidden = false;
        return;
      }

      const rows = list.map(item => {
        const batchId = escapeHtml(item.batchId || '');
        const createdAt = escapeHtml(item.createdAt || '-');
        const rowCount = Number(item.rowCount || 0);
        const vendor = escapeHtml(item.vendorCode || '-');
        const date = escapeHtml(item.dateCode || '-');
        const prefix = escapeHtml(item.serialPrefix || '');
        const width = Number(item.serialWidth || 0);
        const firstCode = escapeHtml(item.firstCode || '');
        const chainTag = `${vendor}/${date}${prefix ? `/${prefix}` : ''}${width ? `(${width})` : ''}`;
        return `
          <article class="history-item">
            <div class="history-item-main">
              <div class="history-item-row">
                <strong>${createdAt}</strong>
                <span>共 ${rowCount} 条</span>
                <span class="history-pill">${escapeHtml(chainTag)}</span>
              </div>
              <div class="history-item-row">
                <span>Batch: <code>${batchId}</code></span>
                ${firstCode ? `<span>首条: <span class="history-pill">${firstCode}</span></span>` : ''}
              </div>
            </div>
            <button type="button" data-action="delete-batch" data-batch-id="${batchId}">删除</button>
          </article>
        `;
      }).join('');

      sequenceHistoryPanel.innerHTML = `
        <div class="history-title">历史记录（本页 ${list.length} 批）</div>
        <div class="history-list">${rows}</div>
        ${renderHistoryPagination(pagination)}
      `;
      sequenceHistoryPanel.hidden = false;
    }

    function renderHistoryPagination(pagination = {}) {
      const page = Number(pagination.page || 1);
      const totalPages = Number(pagination.totalPages || 0);
      const total = Number(pagination.total || 0);
      const hasPrev = Boolean(pagination.hasPrev);
      const hasNext = Boolean(pagination.hasNext);
      const pageText = totalPages > 0 ? `${page}/${totalPages}` : `${page}/1`;
      return `
        <div class="history-pagination">
          <div class="history-pagination-meta">共 ${total} 批 · 第 ${pageText} 页</div>
          <div class="history-pagination-actions">
            <button type="button" class="history-page-btn" data-action="history-prev" ${hasPrev ? '' : 'disabled'}>上一页</button>
            <button type="button" class="history-page-btn" data-action="history-next" ${hasNext ? '' : 'disabled'}>下一页</button>
          </div>
        </div>
      `;
    }

    async function deleteHistoryBatch(batchId) {
      const yes = window.confirm(`确认删除该批次历史记录？\n${batchId}`);
      if (!yes) return;
      try {
        const { response, payload } = await postJson('/api/code/history/delete-batch', {
          labelType: activeMode,
          batchId
        });
        if (!response.ok || payload?.ok === false) {
          throw new Error(payload?.error || '删除历史记录失败，请稍后重试。');
        }
        sequenceState.preview[activeMode].clear();
        sequenceState.history[activeMode].clear();
        sequenceState.activeChainKey[activeMode] = '';
        sequenceState.forceNewChain[activeMode] = true;
        syncSequenceModeUi();
        await refreshSequenceHistoryPanel();
      } catch (err) {
        console.error(err);
        showError(err.message || '删除历史记录失败，请稍后重试。');
      }
    }

    async function clearCurrentSequenceChain() {
      const sharedConfig = getSharedSequenceConfig();
      if (!sharedConfig.seedSerial) {
        showError('请先填写 Seed Serial，再清除当前链。');
        seedSerialInput?.focus();
        return;
      }
      if (!sharedConfig.vendorCode || sharedConfig.vendorCode.length > VENDOR_CODE_MAX_LENGTH) {
        showError(`Vendor Code 必须是 1-${VENDOR_CODE_MAX_LENGTH} 位数字。`);
        vendorCodeInput?.focus();
        return;
      }
      if (!sharedConfig.dateCode || sharedConfig.dateCode.length !== 4) {
        showError('Date Code 必须是 4 位数字。');
        dateCodeInput?.focus();
        return;
      }

      const yes = window.confirm('确认清除当前 Vendor + Date + Seed 对应的历史流水记录？');
      if (!yes) return;
      try {
        const { response, payload } = await postJson('/api/code/history/clear-chain', {
          labelType: activeMode,
          vendorCode: sharedConfig.vendorCode,
          dateCode: sharedConfig.dateCode,
          seedSerial: sharedConfig.seedSerial
        });
        if (!response.ok || payload?.ok === false) {
          throw new Error(payload?.error || '清除当前链失败，请稍后重试。');
        }
        sequenceState.preview[activeMode].clear();
        sequenceState.history[activeMode].clear();
        sequenceState.activeChainKey[activeMode] = '';
        sequenceState.forceNewChain[activeMode] = true;
        syncSequenceModeUi();
        hideSequenceHistoryPanel();
      } catch (err) {
        console.error(err);
        showError(err.message || '清除当前链失败，请稍后重试。');
      }
    }

    function getSequenceConflictReasons(mode, columns, rowCount, modeDef) {
      const conflicts = [];
      const codes = Array.isArray(columns?.[0]) ? columns[0] : [];
      const seenInBatch = new Map();
      const history = sequenceState.history[mode];
      codes.forEach((code, index) => {
        const row = index + 1;
        const normalized = (code || '').trim();
        if (!normalized) {
          conflicts.push({ row, code: normalized, reason: '编码为空' });
          return;
        }
        if (seenInBatch.has(normalized)) {
          conflicts.push({ row, code: normalized, reason: `与第 ${seenInBatch.get(normalized)} 行重复` });
          return;
        }
        seenInBatch.set(normalized, row);
        history.forEach((entry, key) => {
          if (entry.codes?.includes(normalized)) {
            conflicts.push({ row, code: normalized, reason: `与历史流水 ${escapeChainKeyForDisplay(key)} 重复` });
          }
        });
      });
      if (!conflicts.length && rowCount && modeDef?.fields?.length) {
        return conflicts;
      }
      return conflicts;
    }

    function checkSequenceConflictsLocally(mode, columns, rowCount, modeDef) {
      const conflicts = getSequenceConflictReasons(mode, columns, rowCount, modeDef);
      if (conflicts.length) {
        return { ok: false, conflicts };
      }
      return { ok: true, conflicts: [] };
    }

    function commitSequenceBatchLocally(mode, columns, rowCount) {
      const codes = Array.isArray(columns?.[0]) ? columns[0].map(code => (code || '').trim()).filter(Boolean) : [];
      const sharedConfig = getSharedSequenceConfig();
      const chainKey = sequenceState.activeChainKey[mode] || buildSequenceChainKey(mode, sharedConfig, sequenceState.forceNewChain[mode]);
      const previewEntry = sequenceState.preview[mode].get(chainKey) || null;
      const historyEntry = sequenceState.history[mode].get(chainKey) || null;
      const entry = {
        chainKey,
        vendorCode: sharedConfig.vendorCode,
        dateCode: sharedConfig.dateCode,
        seedSerial: sharedConfig.seedSerial,
        codes,
        nextSerial: previewEntry?.nextSerial || historyEntry?.nextSerial || rowCount + 1,
        rowCount,
        createdAt: new Date().toISOString()
      };
      sequenceState.preview[mode].delete(chainKey);
      sequenceState.history[mode].set(chainKey, entry);
      sequenceState.activeChainKey[mode] = chainKey;
      sequenceState.forceNewChain[mode] = false;
      syncSequenceModeUi();
      return {
        ok: true,
        batchId: chainKey,
        inserted: codes.length,
        chainKey
      };
    }

    function normalizePreviewResult(serverPayload, fallbackPayload) {
      const codes = coerceCodesArray(serverPayload.codes || serverPayload.serials || serverPayload.rows || serverPayload.values);
      const chainKey = String(serverPayload.chainKey || serverPayload.batchId || fallbackPayload.chainKey || buildSequenceChainKey(fallbackPayload.labelType, fallbackPayload, fallbackPayload.resetToNewChain));
      const firstCodeMeta = parseSeedSerial(codes[0] || fallbackPayload.seedSerial || '');
      const nextSerial = firstCodeMeta ? firstCodeMeta.number + codes.length : codes.length + 1;
      const chainEntry = serverPayload.chainEntry || serverPayload.entry || {
        chainKey,
        vendorCode: fallbackPayload.vendorCode || '',
        dateCode: fallbackPayload.dateCode || '',
        seedSerial: fallbackPayload.seedSerial || '',
        codes,
        nextSerial,
        rowCount: codes.length,
        createdAt: new Date().toISOString()
      };
      if (!codes.length) {
        return { ok: false, error: serverPayload.error || '规则流水预览结果为空，请稍后重试。' };
      }
      return {
        ok: true,
        codes,
        chainKey,
        chainEntry,
        forceNewChain: Boolean(serverPayload.forceNewChain)
      };
    }

    function normalizeConflictPayload(serverPayload) {
      const batches = []
        .concat(Array.isArray(serverPayload.conflicts) ? serverPayload.conflicts : [])
        .concat(Array.isArray(serverPayload.batchConflicts) ? serverPayload.batchConflicts : [])
        .concat(Array.isArray(serverPayload.historyConflicts) ? serverPayload.historyConflicts : []);
      return batches.map(normalizeConflictItem).filter(Boolean);
    }

    function normalizeCommitResult(serverPayload, fallbackPayload) {
      if (serverPayload.ok === false) {
        return {
          ok: false,
          error: serverPayload.error || '规则流水提交失败，请稍后重试。'
        };
      }

      const batchId = serverPayload.batchId || serverPayload.commitId || sequenceState.activeChainKey[fallbackPayload.labelType] || fallbackPayload.batchId || buildSequenceChainKey(fallbackPayload.labelType, fallbackPayload, fallbackPayload.resetToNewChain);
      const previewEntry = sequenceState.preview[fallbackPayload.labelType].get(batchId) || null;
      sequenceState.preview[fallbackPayload.labelType].delete(batchId);
      sequenceState.history[fallbackPayload.labelType].set(batchId, previewEntry || {
        chainKey: batchId,
        codes: coerceCodesArray(fallbackPayload.codes),
        nextSerial: Number(serverPayload.inserted || serverPayload.count || fallbackPayload.rowCount || 0) + 1,
        rowCount: Number(serverPayload.inserted || serverPayload.count || fallbackPayload.rowCount || 0) || fallbackPayload.rowCount || 0,
        createdAt: new Date().toISOString()
      });
      sequenceState.activeChainKey[fallbackPayload.labelType] = batchId;
      sequenceState.forceNewChain[fallbackPayload.labelType] = false;
      syncSequenceModeUi();
      return {
        ok: true,
        batchId,
        inserted: Number(serverPayload.inserted || serverPayload.count || fallbackPayload.rowCount || 0) || fallbackPayload.rowCount || 0
      };
    }

    function buildSequenceChainKey(mode, sharedConfig, forceNewChain = false) {
      const seed = sanitizeSeedSerial(sharedConfig?.seedSerial || '');
      const seedMeta = parseSeedSerial(seed);
      const suffix = forceNewChain ? `#${Date.now().toString(36)}` : '';
      return [
        mode,
        sanitizeDigits(sharedConfig?.vendorCode || '', VENDOR_CODE_MAX_LENGTH),
        sanitizeDigits(sharedConfig?.dateCode || '', 4),
        seedMeta?.prefix || '',
        seedMeta?.width || 0,
        seedMeta?.number || 0,
        suffix
      ].join('|');
    }

    function buildLocalSequencePreview(mode, rowCount, sharedConfig, silent = false) {
      const vendorCode = sanitizeDigits(sharedConfig.vendorCode || '', VENDOR_CODE_MAX_LENGTH);
      const dateCode = sanitizeDigits(sharedConfig.dateCode || '', 4);
      if (!vendorCode || vendorCode.length > VENDOR_CODE_MAX_LENGTH) {
        return { ok: false, error: silent ? '' : `Vendor Code 必须是 1-${VENDOR_CODE_MAX_LENGTH} 位数字。` };
      }
      if (!dateCode || dateCode.length !== 4) {
        return { ok: false, error: silent ? '' : 'Date Code 必须是 4 位数字。' };
      }

      const seedSerial = sanitizeSeedSerial(sharedConfig.seedSerial || '');
      const activeEntry = getActiveRuleChainEntry(mode);
      const chainEntry = activeEntry || null;
      let startSerial = null;
      let chainKey = '';
      if (chainEntry && !sequenceState.forceNewChain[mode]) {
        const parsed = parseSeedSerial(chainEntry.seedSerial || seedSerial);
        if (parsed) {
          const chainedNext = Number(chainEntry.nextSerial || parsed.number + Number(chainEntry.rowCount || 0));
          startSerial = Number.isFinite(chainedNext) && chainedNext > 0 ? chainedNext : parsed.number;
          chainKey = chainEntry.chainKey;
        }
      }

      if (startSerial === null) {
        const parsed = parseSeedSerial(seedSerial);
        if (!parsed) {
          return { ok: false, error: silent ? '' : '规则模式首次生成需要 Seed Serial。' };
        }
        startSerial = parsed.number;
        chainKey = buildSequenceChainKey(mode, { vendorCode, dateCode, seedSerial }, sequenceState.forceNewChain[mode]);
      }

      const serialParts = parseSeedSerial(seedSerial) || parseSeedSerial(chainEntry?.seedSerial || '');
      if (!serialParts) {
        return { ok: false, error: silent ? '' : 'Seed Serial 需要以数字结尾，例如 00001 或 CPU0001。' };
      }

      const codes = Array.from({ length: rowCount }, (_, index) => {
        const serialValue = formatSerialValue(serialParts.prefix, startSerial + index, serialParts.width);
        return `${vendorCode}${dateCode}${serialValue}`;
      });

      const nextSerial = startSerial + rowCount;
      const entry = {
        chainKey,
        vendorCode,
        dateCode,
        seedSerial: serialParts.raw,
        serialPrefix: serialParts.prefix,
        serialWidth: serialParts.width,
        startSerial,
        nextSerial,
        codes,
        rowCount,
        createdAt: new Date().toISOString()
      };

      sequenceState.preview[mode].set(chainKey, entry);
      sequenceState.activeChainKey[mode] = chainKey;
      sequenceState.forceNewChain[mode] = false;

      return {
        ok: true,
        codes,
        chainKey,
        chainEntry: entry
      };
    }

    async function exportPdfA4() {
      const payload = buildPdfExportPayload();
      if (!payload.files.length) {
        throw new Error('请先生成标签，再导出 A4 PDF。');
      }

      if (payload.files.length <= PDF_ASYNC_THRESHOLD) {
        return exportPdfA4Sync(payload);
      }

      return startBackgroundPdfExport(payload);
    }

    async function exportPdfA4Sync(payload) {
      const response = await fetch('/api/export-pdf-a4', {
        method: 'POST',
        body: buildPdfExportFormData(payload)
      });

      if (!response.ok) {
        if ([404, 405, 410, 501, 503].includes(response.status)) {
          throw new Error('A4 PDF 导出暂未就绪，请先升级后端。');
        }
        const fallbackText = await readResponseError(response, 'A4 PDF 导出暂未就绪，请先升级后端。');
        throw new Error(fallbackText);
      }

      const blob = await response.blob();
      return {
        blob,
        filename: resolvePdfDownloadFilename(response, blob)
      };
    }

    async function startBackgroundPdfExport(payload) {
      const session = {
        controller: new AbortController(),
        jobId: '',
        total: payload.files.length,
        chunkSize: PDF_EXPORT_CHUNK_SIZE
      };
      activePdfExportJob = session;

      try {
        showPdfExportProgress(true);
        updatePdfExportProgress('创建后台任务', `正在创建会话，共 ${session.total} 张`, 0);

        const startPayload = await startPdfExportJob(payload.mode, session.total, session.controller.signal);
        session.jobId = String(startPayload.jobId || startPayload.sessionId || '').trim();
        session.chunkSize = coercePositiveInt(startPayload.chunkSize, PDF_EXPORT_CHUNK_SIZE);
        if (!session.chunkSize) {
          session.chunkSize = PDF_EXPORT_CHUNK_SIZE;
        }
        if (!session.jobId) {
          throw new Error('后台导出会话无效，请稍后重试。');
        }

        updatePdfExportProgress(
          '上传中',
          `正在分片上传，共 ${session.total} 张，每片 ${session.chunkSize} 张`,
          0
        );
        await appendPdfExportChunks(session, payload.files);

        updatePdfExportProgress('处理中', '已完成上传，等待后端生成文件', 100);
        await sealPdfExportJob(session.jobId, session.controller.signal);
        const readyPayload = await pollPdfJobStatus(session, session.controller.signal);

        updatePdfExportProgress(
          formatPdfJobStage(readyPayload.status),
          readyPayload.message || buildPdfJobDetail(readyPayload),
          readyPayload.progress
        );

        updatePdfExportProgress('下载中', '正在获取导出文件', 100);
        const downloadResponse = await fetchPdfExportDownload(session.jobId, session.controller.signal);
        const blob = await downloadResponse.blob();
        return {
          blob,
          filename: resolvePdfDownloadFilename(downloadResponse, blob)
        };
      } catch (err) {
        if (!isAbortError(err)) {
          console.error(err);
        }
        await abortRemotePdfExport(session.jobId);
        throw err;
      } finally {
        if (activePdfExportJob === session) {
          activePdfExportJob = null;
        }
      }
    }

    async function startPdfExportJob(mode, total, signal) {
      const response = await fetch('/api/export-pdf-a4/jobs/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ mode, total }),
        signal
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok || payload?.ok === false) {
        if ([404, 405, 410, 501, 503].includes(response.status)) {
          throw new Error('A4 PDF 后台导出暂未就绪，请先升级后端。');
        }
        throw new Error(payload?.error || payload?.message || await readResponseError(response, '后台导出启动失败，请稍后重试。'));
      }

      return payload;
    }

    async function appendPdfExportChunks(session, files) {
      const total = Math.max(0, Number(session.total) || files.length);
      const chunkSize = Math.max(1, Number(session.chunkSize) || PDF_EXPORT_CHUNK_SIZE);
      let uploaded = 0;

      while (uploaded < total) {
        if (session.controller.signal.aborted) {
          throw createAbortError();
        }

        const chunk = files.slice(uploaded, uploaded + chunkSize);
        const responsePayload = await appendPdfExportChunk(session.jobId, chunk, session.controller.signal);
        uploaded += chunk.length;

        const normalized = normalizePdfJobPayload(responsePayload, {
          total,
          uploaded,
          processed: 0,
          progress: total > 0 ? Math.round((uploaded / total) * 100) : 0,
          status: 'uploading'
        });
        updatePdfExportProgress(
          '上传中',
          buildPdfJobDetail(normalized, total),
          normalized.progress
        );
      }
    }

    async function appendPdfExportChunk(jobId, chunk, signal) {
      const endpoint = `/api/export-pdf-a4/jobs/${encodeURIComponent(jobId)}/append`;
      const uploadWithField = async fieldName => {
        const formData = new FormData();
        chunk.forEach(item => {
          formData.append(fieldName, item.blob, item.filename);
        });

        const response = await fetch(endpoint, {
          method: 'POST',
          body: formData,
          signal
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload?.ok === false) {
          throw new Error(payload?.error || payload?.message || await readResponseError(response, '分片上传失败，请稍后重试。'));
        }
        return payload;
      };

      try {
        return await uploadWithField('images');
      } catch (err) {
        if (!shouldRetryPdfUploadWithFiles(err)) {
          throw err;
        }
        return uploadWithField('files');
      }
    }

    async function sealPdfExportJob(jobId, signal) {
      const response = await fetch(`/api/export-pdf-a4/jobs/${encodeURIComponent(jobId)}/seal`, {
        method: 'POST',
        signal
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.ok === false) {
        if ([404, 405, 410, 501, 503].includes(response.status)) {
          throw new Error('A4 PDF 后台导出暂未就绪，请先升级后端。');
        }
        throw new Error(payload?.error || payload?.message || await readResponseError(response, '提交后台处理失败，请稍后重试。'));
      }
      return payload;
    }

    async function pollPdfJobStatus(session, signal) {
      const jobId = session.jobId;
      const total = Math.max(0, Number(session.total) || 0);
      while (true) {
        if (signal?.aborted) {
          throw createAbortError();
        }

        const response = await fetch(`/api/export-pdf-a4/jobs/${encodeURIComponent(jobId)}/status`, {
          method: 'GET',
          signal
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload?.ok === false) {
          if ([404, 405, 410, 501, 503].includes(response.status)) {
            throw new Error('A4 PDF 后台导出暂未就绪，请先升级后端。');
          }
          throw new Error(payload?.error || payload?.message || await readResponseError(response, '后台导出状态查询失败，请稍后重试。'));
        }

        const normalized = normalizePdfJobPayload(payload, {
          total,
          uploaded: 0,
          processed: 0,
          progress: 0,
          status: 'processing'
        });
        updatePdfExportProgress(
          formatPdfJobStage(normalized.status),
          buildPdfJobDetail(normalized, total),
          normalized.progress
        );

        if (normalized.status === 'ready') {
          return normalized;
        }

        if (normalized.status === 'error') {
          throw new Error(normalized.message || '后台导出失败，请稍后重试。');
        }

        if (normalized.status === 'aborted') {
          throw new Error(normalized.message || '后台导出已取消。');
        }

        await sleep(PDF_EXPORT_POLL_INTERVAL_MS, signal);
      }
    }

    async function fetchPdfExportDownload(jobId, signal) {
      const response = await fetch(`/api/export-pdf-a4/jobs/${encodeURIComponent(jobId)}/download`, {
        method: 'GET',
        signal
      });
      if (!response.ok) {
        if ([404, 405, 410, 501, 503].includes(response.status)) {
          throw new Error('A4 PDF 后台导出暂未就绪，请先升级后端。');
        }
        throw new Error(await readResponseError(response, 'A4 PDF 下载失败，请稍后重试。'));
      }
      return response;
    }

    async function abortRemotePdfExport(jobId) {
      if (!jobId) return;
      try {
        await fetch(`/api/export-pdf-a4/jobs/${encodeURIComponent(jobId)}/abort`, {
          method: 'POST',
          keepalive: true
        });
      } catch (_) {}
    }

    function abortActivePdfExport() {
      const session = activePdfExportJob;
      if (!session) return;
      if (session.controller && !session.controller.signal.aborted) {
        session.controller.abort();
      }
      if (session.jobId) {
        void abortRemotePdfExport(session.jobId);
      }
    }

    function buildPdfExportPayload() {
      return {
        mode: activeMode,
        files: latestGeneratedLabels.slice()
      };
    }

    function buildPdfExportFormData(payload) {
      const formData = new FormData();
      formData.append('mode', payload.mode);
      formData.append('exportFormat', 'a4');
      formData.append('labelCount', String(payload.files.length));
      formData.append('pageSize', 'A4');
      payload.files.forEach(item => {
        formData.append('images', item.blob, item.filename);
      });
      return formData;
    }

    function normalizePdfJobPayload(payload, fallback = {}) {
      const rawStatus = String(payload?.status || fallback.status || '').trim().toLowerCase();
      const total = coercePositiveInt(payload?.total, fallback.total);
      const uploaded = coercePositiveInt(payload?.uploaded, fallback.uploaded);
      const processed = coercePositiveInt(payload?.processed, fallback.processed);
      const percentFromPayload = Number(payload?.progress);
      const progress = Number.isFinite(percentFromPayload)
        ? clampPercent(percentFromPayload)
        : clampPercent(
          total > 0
            ? ((processed > 0 ? processed : uploaded) / total) * 100
            : fallback.progress
        );

      return {
        ok: payload?.ok !== false,
        status: rawStatus || 'processing',
        total,
        uploaded,
        processed,
        progress,
        message: String(payload?.message || payload?.error || fallback.message || '').trim()
      };
    }

    function buildPdfJobDetail(jobState, totalHint = 0) {
      const total = coercePositiveInt(jobState?.total, totalHint);
      const uploaded = coercePositiveInt(jobState?.uploaded, 0);
      const processed = coercePositiveInt(jobState?.processed, 0);
      const status = String(jobState?.status || '').trim().toLowerCase();

      if (status === 'uploading') {
        return total > 0 ? `已上传 ${uploaded}/${total} 张` : `已上传 ${uploaded} 张`;
      }
      if (status === 'processing') {
        return total > 0 ? `后端处理中 ${processed || uploaded}/${total} 张` : '后端处理中';
      }
      if (status === 'ready') {
        return '文件已生成，正在准备下载';
      }
      if (status === 'aborted') {
        return '导出已取消';
      }
      if (status === 'error') {
        return jobState?.message || '后台导出失败';
      }
      return jobState?.message || '正在处理导出任务';
    }

    function formatPdfJobStage(status) {
      switch (String(status || '').trim().toLowerCase()) {
        case 'uploading':
          return '上传中';
        case 'processing':
          return '处理中';
        case 'ready':
          return '准备下载';
        case 'error':
          return '导出失败';
        case 'aborted':
          return '已取消';
        default:
          return '导出中';
      }
    }

    function resolvePdfDownloadFilename(response, blob) {
      const contentDisposition = response?.headers?.get('content-disposition') || '';
      const contentType = response?.headers?.get('content-type') || blob?.type || '';
      return extractDownloadFilename(contentDisposition) || buildPdfName(contentType);
    }

    function setExportButtonsBusy(isBusy) {
      exportButtonsForcedBusy = Boolean(isBusy);
      updateExportButtonsState();
    }

    function updateExportButtonsState() {
      const hasLabels = latestGeneratedLabels.length > 0;
      const disabled = exportButtonsForcedBusy || Boolean(activePdfExportJob) || !hasLabels;
      exportZipBtn.disabled = disabled;
      exportPdfBtn.disabled = disabled;
    }

    function showPdfExportProgress(visible) {
      if (!exportProgress) return;
      exportProgress.hidden = !visible;
      exportProgress.setAttribute('aria-busy', visible ? 'true' : 'false');
    }

    function resetPdfExportProgress() {
      if (!exportProgress) return;
      showPdfExportProgress(false);
      updatePdfExportProgress('准备导出', '等待开始', 0);
    }

    function updatePdfExportProgress(stage, detail, percent) {
      if (!exportProgress) return;
      const safePercent = clampPercent(percent);
      if (exportProgressStage) {
        exportProgressStage.textContent = stage || '导出中';
      }
      if (exportProgressDetail) {
        exportProgressDetail.textContent = detail || '';
      }
      if (exportProgressPercent) {
        exportProgressPercent.textContent = `${safePercent}%`;
      }
      if (exportProgressTrack) {
        exportProgressTrack.setAttribute('aria-valuenow', String(safePercent));
      }
      if (exportProgressBar) {
        exportProgressBar.style.width = `${safePercent}%`;
      }
      if (safePercent >= 100 && detail === undefined) {
        showPdfExportProgress(true);
      }
    }

    function shouldRetryPdfUploadWithFiles(err) {
      const message = String(err?.message || '');
      return /images|files|multipart|form data|form-data|字段|参数|missing|invalid/i.test(message);
    }

    function coercePositiveInt(value, fallback = 0) {
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return Math.max(0, Number(fallback) || 0);
      }
      return Math.floor(parsed);
    }

    function clampPercent(value) {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) return 0;
      return Math.max(0, Math.min(100, Math.round(parsed)));
    }

    function createAbortError() {
      const err = new Error('导出已取消。');
      err.name = 'AbortError';
      return err;
    }

    function isAbortError(err) {
      return err?.name === 'AbortError' || /aborted|cancelled|canceled|取消/i.test(String(err?.message || ''));
    }

    function sleep(ms, signal) {
      return new Promise((resolve, reject) => {
        const delay = Math.max(0, Number(ms) || 0);
        let timerId = null;
        const onAbort = () => {
          if (timerId !== null) {
            clearTimeout(timerId);
          }
          reject(createAbortError());
        };
        timerId = setTimeout(() => {
          if (signal) {
            signal.removeEventListener('abort', onAbort);
          }
          resolve();
        }, delay);

        if (!signal) {
          return;
        }
        if (signal.aborted) {
          clearTimeout(timerId);
          reject(createAbortError());
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      });
    }

    function buildPdfName(mimeType = 'application/pdf') {
      const now = new Date();
      const pad = value => String(value).padStart(2, '0');
      const suffix = String(mimeType || '').includes('zip') ? 'zip' : 'pdf';
      return `labels-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.${suffix}`;
    }

    function rowsToSerialParts(codes) {
      return Array.isArray(codes) ? codes.map(code => parseSeedSerial(code)).filter(Boolean) : [];
    }

    function buildSerialMeta(serialParts) {
      return serialParts.map(part => ({
        prefix: part.prefix,
        number: part.number,
        width: part.width,
        raw: part.raw
      }));
    }

    function coerceCodesArray(value) {
      if (!Array.isArray(value)) return [];
      return value.map(item => {
        if (item == null) return '';
        if (typeof item === 'string') return item.trim();
        if (typeof item === 'object') {
          return String(item.code || item.value || item.serial || item.text || '').trim();
        }
        return String(item).trim();
      }).filter(Boolean);
    }

    function normalizeConflictItem(item) {
      if (!item) return null;
      const row = Number(item.row || item.index || item.line || 0);
      const code = String(item.code || item.value || item.serial || '').trim();
      const reason = humanizeConflictReason(String(item.reason || item.message || item.detail || '发生冲突').trim());
      return {
        row: Number.isFinite(row) && row > 0 ? row : undefined,
        code,
        reason
      };
    }

    function humanizeConflictReason(reason) {
      const key = String(reason || '').trim();
      if (!key) return '发生冲突';
      if (key === 'duplicate-in-history') return '该编码已在历史记录中存在（与已生成标签重复）';
      if (key === 'duplicate-in-batch') return '该编码在本次输入中重复';
      return key;
    }

    function sanitizeDigits(value, maxLength) {
      return String(value || '')
        .replace(/\D+/g, '')
        .slice(0, maxLength);
    }

    function sanitizeSeedSerial(value) {
      return String(value || '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, '');
    }

    function parseSeedSerial(value) {
      const text = sanitizeSeedSerial(value);
      const match = text.match(/^(.*?)(\d+)$/);
      if (!match) return null;
      return {
        raw: text,
        prefix: match[1] || '',
        number: Number(match[2]),
        width: match[2].length
      };
    }

    function formatSerialValue(prefix, number, width) {
      return `${prefix || ''}${String(Math.max(0, Number(number) || 0)).padStart(Math.max(1, Number(width) || 1), '0')}`;
    }

    function escapeChainKeyForDisplay(chainKey) {
      return String(chainKey || '')
        .split('|')
        .slice(1, 4)
        .filter(Boolean)
        .join('/');
    }

    function isBackendCompatibilityError(err) {
      const message = String(err?.message || '');
      return /404|405|501|503|not found|temporarily unavailable|failed to fetch/i.test(message);
    }

    function isCompatibilityStatus(status) {
      return [404, 405, 410, 501, 503].includes(Number(status));
    }

    async function postJson(url, body) {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(body)
        });
        const payload = await response.json().catch(() => ({}));
        return { response, payload };
      } catch (err) {
        throw err;
      }
    }

    async function readResponseError(response, fallbackText) {
      try {
        const payload = await response.json();
        if (payload && typeof payload === 'object' && payload.error) {
          return payload.error;
        }
      } catch (_) {}

      try {
        const text = await response.text();
        if (text) return text;
      } catch (_) {}

      return fallbackText;
    }

    function renderMode(mode) {
      saveActiveModeState();
      activeMode = mode;

      const tabs = Array.from(modeTabs.querySelectorAll('.mode-tab'));
      tabs.forEach(tab => {
        tab.classList.toggle('active', tab.dataset.mode === mode);
      });

      const modeDef = modeDefs[mode];
      updateImportTemplateLabel(modeDef.name);

      inputsWrapper.innerHTML = '';
      const isRuleMode = getSequenceMode() === SEQUENCE_MODE_RULE;
      modeDef.fields.forEach((field, index) => {
        const clone = inputTpl.content.cloneNode(true);
        const labelEl = clone.querySelector('strong');
        const textareaEl = clone.querySelector('textarea');
        const currentValue = modeState[mode].fields[index] || '';

        labelEl.dataset.baseLabel = field.label;
        labelEl.textContent = field.label;
        textareaEl.placeholder = field.placeholder || field.label;
        textareaEl.value = currentValue;
        textareaEl.readOnly = isRuleMode && index === 0;
        textareaEl.classList.toggle('sequence-readonly', isRuleMode && index === 0);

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
            if (!sequencePreviewSyncLocked && getSequenceMode() === SEQUENCE_MODE_RULE && index > 0) {
              scheduleRuleSequencePreview();
            }
          }
        });

        textareaEl.classList.add('data-textarea');
        inputsWrapper.appendChild(clone);

        textareaEl.dispatchEvent(new Event('input'));
      });

      appendComplianceCard(mode, modeState[mode].compliance);
      message.hidden = true;
      message.textContent = '';
      clearSequenceConflictPanel();
      hideSequenceHistoryPanel();
      results.innerHTML = '';
      clearGeneratedLabels();
      updatePreviewSummary(0);
      updateExportButtonsState();
      resetPdfExportProgress();
      syncSequenceModeUi();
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
      hideSequenceHistoryPanel();
      clearGeneratedLabels();
      updateExportButtonsState();
      resetPdfExportProgress();
      if (getSequenceMode() === SEQUENCE_MODE_RULE) {
        scheduleRuleSequencePreview();
      }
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
        const vdFixed = sanitizeDigits(vendorCodeInput?.value || sequenceState.vendorCode, VENDOR_CODE_MAX_LENGTH);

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
        const cooText = fourLValue || 'N/A';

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

    async function renderP2LabelImage(columns, compliance = { msd: '', rohs: '' }) {
      const [sCol = [], pCol = [], qtyCol = [], mpnCol = [], dateCol = [], lotCol = [], makerCol = [], cooCol = [], refCol = []] = columns;
      const rowCount = sCol.length;
      const msdValue = (compliance?.msd || '').trim();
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
        msd: 9.0 * SCALE_Y,
        rohs: 12.8 * SCALE_Y
      };

      const fonts = {
        normal: `${fontSizes.normal}px Arial, sans-serif`,
        small: `${fontSizes.small}px Arial, sans-serif`,
        msd: `700 ${fontSizes.msd}px "Arial Black", Arial, sans-serif`,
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
        rohs: { rightX: 275.4, y: 167.2 },
        msd: { rightX: 275.4, y: 182.0 }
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
          showError(`第 ${i + 1} 行缺少必填项（P2 / PN / QTY / MPN / DATE / Lot / Manufacturer / 4L / REF）。`);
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
        const pLine = fitTextLine(ictx, `(P)PN : ${pBase}`, pxW(186.0));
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

        if (msdValue) {
          ictx.font = fonts.msd;
          ictx.textAlign = 'right';
          ictx.textBaseline = 'alphabetic';
          ictx.fillText(`MSD: ${msdValue}`, pxX(layout.msd.rightX), pxY(layout.msd.y));
          ictx.textAlign = 'left';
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
      const defaultMsd = complianceState.msd || '';
      card.innerHTML = `
        <div class="compliance-title">MSD / RoHS 等级（批次统一）</div>
        <div class="compliance-row">
          <span class="compliance-caption">MSD</span>
          <select class="compliance-select" name="msdLevel" data-role="msd">
            <option value="">不显示</option>
            <option value="0">MSD:0</option>
            <option value="2">MSD:2</option>
            <option value="3">MSD:3</option>
            <option value="5">MSD:5</option>
          </select>
        </div>
        <div class="compliance-row">
          <span class="compliance-caption">RoHS</span>
          <select class="compliance-select" name="rohsLevel" data-role="rohs">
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
      const msd = form.querySelector('.compliance-card [data-role="msd"]')?.value || '';
      const rohs = form.querySelector('.compliance-card [data-role="rohs"]')?.value || '';
      return { msd, rohs };
    }

    function mapRohsLabel(level) {
      if (level === 'rohs') return 'ROHS';
      if (level === 'non-rohs') return 'NON-ROHS';
      if (level === 'rohs-exempt') return 'EXEMPT';
      return '';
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

    function isCode128AsciiText(text) {
      return /^[\x20-\x7E]+$/.test(String(text || ''));
    }

    function validateMpnEncoding(modeDef, columns, textareas) {
      const mpnIndex = modeDef?.fields?.findIndex(field => field.key === 'mpn') ?? -1;
      if (mpnIndex < 0) return true;

      const mpnValues = Array.isArray(columns?.[mpnIndex]) ? columns[mpnIndex] : [];
      const invalidRows = [];
      mpnValues.forEach((value, idx) => {
        const normalized = normalizeBarcodeText(value);
        if (!normalized) return;
        if (!isCode128AsciiText(normalized)) {
          invalidRows.push({ row: idx + 1, value: String(value ?? '') });
        }
      });

      if (!invalidRows.length) {
        return true;
      }

      const mpnArea = textareas?.[mpnIndex];
      mpnArea?.classList.add('input-invalid');
      mpnArea?.parentElement?.classList.add('input-invalid');

      const previewRows = invalidRows
        .slice(0, 3)
        .map(item => `第 ${item.row} 行（${item.value}）`)
        .join('、');
      const suffix = invalidRows.length > 3 ? ` 等 ${invalidRows.length} 行` : '';
      showError(`MPN (QVL) 是编码字段，不支持中文。请仅使用英文、数字和常见符号（-_.\\/）。错误位置：${previewRows}${suffix}。`);
      return false;
    }

    function shouldNormalizeBarcodeField(fieldKey) {
      return ['box', 'pn', 'qty', 'mpn', 's', 'p', 'date', 'lot'].includes(String(fieldKey || '').toLowerCase());
    }

    function normalizeColumnsForBarcode(modeDef, columns) {
      const fields = Array.isArray(modeDef?.fields) ? modeDef.fields : [];
      return fields.map((field, index) => {
        const values = Array.isArray(columns?.[index]) ? columns[index] : [];
        if (!shouldNormalizeBarcodeField(field?.key)) {
          return values.map(value => String(value ?? '').trim());
        }
        return values.map(value => normalizeBarcodeText(value));
      });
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

    async function makeBarcode(text, options = {}) {
      const scale = Number.isFinite(options.scale) ? options.scale : 8;
      const height = Number.isFinite(options.height) ? options.height : 28;
      const source = normalizeBarcodeText(text);
      if (!source) {
        throw new Error('条码内容为空，无法生成。');
      }
      const src = `/api/barcode?text=${encodeURIComponent(source)}&scale=${scale}&height=${height}`;
      const response = await fetch(src);
      if (!response.ok) {
        let detail = '';
        try {
          const payload = await response.json();
          detail = String(payload?.error || '').trim();
        } catch (_) {
          // fallback to generic message
        }
        throw new Error(detail || '条码生成失败，请检查输入内容。');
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

    function escapeHtml(value) {
      return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function buildZipName() {
      const now = new Date();
      const pad = value => String(value).padStart(2, '0');
      return `labels-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.zip`;
    }

    function extractDownloadFilename(contentDisposition) {
      const header = String(contentDisposition || '');
      if (!header) return '';

      const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i);
      if (utf8Match?.[1]) {
        try {
          return decodeURIComponent(utf8Match[1].trim());
        } catch (_) {
          return utf8Match[1].trim();
        }
      }

      const plainMatch = header.match(/filename=\"?([^\";]+)\"?/i);
      return plainMatch?.[1] ? plainMatch[1].trim() : '';
    }

    function downloadBlob(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || buildPdfName(blob?.type || '');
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
