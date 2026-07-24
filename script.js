document.addEventListener('DOMContentLoaded', () => {
    const form = document.forms['sub-to-sheet'] || document.getElementById('entry-form');
    const input = document.getElementById('data-input');
    const submitBtn = document.getElementById('submit-btn');
    const btnText = document.getElementById('btn-text');
    const btnIcon = document.getElementById('btn-icon');
    const feedback = document.getElementById('form-feedback');
    
    const refreshBtn = document.getElementById('refresh-btn');
    const retryBtn = document.getElementById('retry-btn');
    const sheetStatus = document.getElementById('sheet-status');
    const emptyState = document.getElementById('empty-state');
    const errorState = document.getElementById('error-state');
    const skeletonLoader = document.getElementById('skeleton-loader');
    const dataStream = document.getElementById('data-stream');

    const localSubmittedRows = [];

    const defaultIconSvg = `
        <line x1="5" y1="12" x2="19" y2="12"></line>
        <polyline points="12 5 19 12 12 19"></polyline>
    `;

    const spinnerSvg = `
        <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" fill="none" stroke-dasharray="31.4" stroke-dashoffset="10"></circle>
    `;

    input.addEventListener('input', () => {
        if (input.classList.contains('invalid')) {
            input.classList.remove('invalid');
            clearFeedback();
        }
    });

    function validateInput(value) {
        const trimmed = value.trim();
        if (!trimmed) {
            return { valid: false, error: 'Please enter a value before submitting.' };
        }
        if (trimmed.length < 2) {
            return { valid: false, error: 'Input must be at least 2 characters long.' };
        }
        if (trimmed.length > 500) {
            return { valid: false, error: 'Input cannot exceed 500 characters.' };
        }
        return { valid: true, value: trimmed };
    }

    function validateScriptUrl(url) {
        if (!url) return { valid: false, message: 'Google Apps Script URL is missing.' };
        
        if (url.includes('/library/d/') || url.includes('/edit')) {
            return {
                valid: false,
                isLibraryUrl: true,
                message: 'Your current URL is a Library/Editor link. Web App URLs must end in "/exec".'
            };
        }
        return { valid: true };
    }

    // ----------------------------------------------------
    // FORM SUBMISSION (POST TO GOOGLE APPS SCRIPT)
    // ----------------------------------------------------
    form.addEventListener('submit', async (e) => {
        e.preventDefault();

        const validation = validateInput(input.value);
        if (!validation.valid) {
            input.classList.add('invalid');
            showFeedback(validation.error, 'error');
            return;
        }

        const scriptUrl = getScriptUrl();
        const urlCheck = validateScriptUrl(scriptUrl);

        if (!urlCheck.valid) {
            showFeedback(`⚠️ ${urlCheck.message}`, 'error');
            if (urlCheck.isLibraryUrl) {
                showErrorState(
                    'Invalid Web App URL Format',
                    'You are using a Google Apps Script Library link instead of a Web App Deployment URL. In Apps Script, click "Deploy" > "New deployment" > Select "Web app" and copy the URL ending in /exec.'
                );
            }
            return;
        }

        setSubmittingState(true);
        clearFeedback();

        const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

        try {
            const payload = new URLSearchParams();
            payload.append('dataInput', validation.value);
            payload.append('timestamp', new Date().toISOString());

            localSubmittedRows.unshift({
                dataInput: validation.value,
                timestamp: timeStr
            });

            await fetch(scriptUrl, {
                method: 'POST',
                mode: 'no-cors',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: payload
            });

            showFeedback('Submitted to Google Sheet successfully!', 'success');
            input.value = '';
            
            setTimeout(() => {
                fetchSheetData();
            }, 800);

        } catch (error) {
            console.error('Submission Error:', error);
            showFeedback('Failed to submit entry. Please verify Web App deployment URL.', 'error');
        } finally {
            setSubmittingState(false);
        }
    });

    function setSubmittingState(isSubmitting) {
        if (isSubmitting) {
            submitBtn.disabled = true;
            btnText.textContent = 'Submitting...';
            btnIcon.innerHTML = spinnerSvg;
            btnIcon.classList.add('spinner');
        } else {
            submitBtn.disabled = false;
            btnText.textContent = 'Submit';
            btnIcon.innerHTML = defaultIconSvg;
            btnIcon.classList.remove('spinner');
        }
    }

    function showFeedback(message, type) {
        feedback.innerHTML = `
            <svg style="width: 14px; height: 14px; flex-shrink: 0;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                ${type === 'success' ? '<polyline points="20 6 9 17 4 12"></polyline>' : '<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line>'}
            </svg>
            <span>${escapeHtml(message)}</span>
        `;
        feedback.className = `form-feedback ${type}`;
    }

    function clearFeedback() {
        feedback.innerHTML = '';
        feedback.className = 'form-feedback';
    }

    // ----------------------------------------------------
    // FETCH SHEET DATA WITH DIAGNOSTICS & JSONP FALLBACK
    // ----------------------------------------------------
    async function fetchSheetData() {
        const scriptUrl = getScriptUrl();
        const urlCheck = validateScriptUrl(scriptUrl);

        if (!urlCheck.valid) {
            updateStatus('Invalid Web App URL', 'error');
            showErrorState(
                'Invalid Google Apps Script URL',
                urlCheck.message || 'Please replace the library URL with your Web App Deployment URL ending in /exec.'
            );
            return;
        }

        updateStatus('Syncing Sheet...', 'syncing');
        showLoadingState();

        // 1. Try standard fetch
        try {
            const separator = scriptUrl.includes('?') ? '&' : '?';
            const fetchUrl = `${scriptUrl}${separator}action=getData&t=${Date.now()}`;
            
            const response = await fetch(fetchUrl);
            const text = await response.text();

            if (text.startsWith('<!DOCTYPE') || text.startsWith('<html')) {
                console.warn('Google Apps Script returned HTML page instead of JSON output:', text);
                throw new Error('Google Apps Script returned an HTML page instead of JSON data.');
            }

            let parsedData = null;
            try {
                parsedData = JSON.parse(text);
            } catch (e) {
                console.warn('Response text is not valid JSON:', text);
            }

            if (parsedData !== null) {
                renderSheetData(parsedData);
                updateStatus('Connected & Live', 'connected');
                return;
            }
        } catch (fetchErr) {
            console.log('Standard fetch did not return JSON:', fetchErr.message);
        }

        // 2. Fallback: Attempt JSONP
        try {
            const jsonpData = await fetchWithJsonp(scriptUrl);
            renderSheetData(jsonpData);
            updateStatus('Connected & Live', 'connected');
        } catch (jsonpErr) {
            console.warn('JSONP fetch also failed:', jsonpErr);
            
            if (localSubmittedRows.length > 0) {
                renderSheetData(localSubmittedRows);
                updateStatus('Live (Local Session)', 'syncing');
            } else {
                updateStatus('Sync Notice', 'error');
                showErrorState(
                    'Apps Script Access / Version Update Required',
                    'Your Web App URL returned a Google HTML page instead of JSON data. In Apps Script: 1) Click "Deploy" > "Manage deployments" > Edit (Pencil). 2) Set "Who has access" to "Anyone". 3) Change Version to "New version" and click "Deploy".'
                );
            }
        }
    }

    function fetchWithJsonp(scriptUrl) {
        return new Promise((resolve, reject) => {
            const callbackName = '__gas_cb_' + Math.round(100000 * Math.random());
            const timeoutId = setTimeout(() => {
                cleanup();
                reject(new Error('JSONP Request Timeout'));
            }, 5000);

            function cleanup() {
                delete window[callbackName];
                const tag = document.getElementById(callbackName);
                if (tag) tag.remove();
                clearTimeout(timeoutId);
            }

            window[callbackName] = function(data) {
                cleanup();
                resolve(data);
            };

            const script = document.createElement('script');
            script.id = callbackName;
            const separator = scriptUrl.includes('?') ? '&' : '?';
            script.src = `${scriptUrl}${separator}callback=${callbackName}&t=${Date.now()}`;
            script.onerror = () => {
                cleanup();
                reject(new Error('JSONP Script Load Error'));
            };

            document.head.appendChild(script);
        });
    }

    function renderSheetData(data) {
        hideAllDisplayStates();

        let rows = [];

        if (Array.isArray(data)) {
            rows = data;
        } else if (data && typeof data === 'object') {
            if (Array.isArray(data.data)) rows = data.data;
            else if (Array.isArray(data.rows)) rows = data.rows;
            else if (Array.isArray(data.result)) rows = data.result;
            else if (Array.isArray(data.values)) rows = data.values;
            else if (Object.keys(data).length > 0) rows = [data];
        }

        if (localSubmittedRows.length > 0 && rows.length === 0) {
            rows = localSubmittedRows;
        }

        if (rows.length === 0) {
            emptyState.classList.remove('hidden');
            return;
        }

        dataStream.innerHTML = '';
        dataStream.classList.remove('hidden');

        rows.forEach((row, index) => {
            const card = document.createElement('div');
            card.className = 'stream-card';

            let contentText = '';
            let timeText = '';

            if (typeof row === 'string' || typeof row === 'number') {
                contentText = String(row);
            } else if (Array.isArray(row)) {
                contentText = row.join(' | ');
            } else if (typeof row === 'object' && row !== null) {
                contentText = row.dataInput || row.value || row.data || row.text || JSON.stringify(row);
                timeText = row.timestamp || row.time || row.date || '';
            }

            if (!timeText) {
                const now = new Date();
                timeText = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            }

            card.innerHTML = `
                <div class="stream-meta">
                    <span class="stream-badge">#${index + 1}</span>
                    <span class="stream-content">${escapeHtml(contentText)}</span>
                </div>
                <span class="stream-timestamp">${escapeHtml(timeText)}</span>
            `;

            dataStream.appendChild(card);
        });
    }

    function showLoadingState() {
        hideAllDisplayStates();
        skeletonLoader.classList.remove('hidden');
    }

    function showErrorState(title, message) {
        hideAllDisplayStates();
        document.getElementById('error-title').textContent = title;
        document.getElementById('error-desc').textContent = message;
        errorState.classList.remove('hidden');
    }

    function hideAllDisplayStates() {
        skeletonLoader.classList.add('hidden');
        emptyState.classList.add('hidden');
        errorState.classList.add('hidden');
        dataStream.classList.add('hidden');
    }

    function updateStatus(text, stateClass) {
        sheetStatus.textContent = text;
        sheetStatus.className = `status-badge ${stateClass}`;
    }

    function getScriptUrl() {
        return form.getAttribute('data-script-url') || '';
    }

    function escapeHtml(str) {
        return String(str).replace(/[&<>"']/g, function(m) {
            return {
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#039;'
            }[m];
        });
    }

    if (refreshBtn) refreshBtn.addEventListener('click', fetchSheetData);
    if (retryBtn) retryBtn.addEventListener('click', fetchSheetData);

    fetchSheetData();
});
