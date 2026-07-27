(async function() {
    'use strict';

    // ========== АДАПТЕР ДЛЯ БРАУЗЕРНОГО РАСШИРЕНИЯ (Замена GM.*) ==========
    const GM = {
        getValue: (key, defaultValue) => new Promise(resolve => {
            chrome.storage.local.get([key], res => resolve(res[key] !== undefined ? res[key] : defaultValue));
        }),
        setValue: (key, value) => new Promise(resolve => {
            chrome.storage.local.set({ [key]: value }, resolve);
        }),
        deleteValue: (key) => new Promise(resolve => {
            chrome.storage.local.remove([key], resolve);
        }),
        xmlHttpRequest: (options) => {
            const fetchOptions = {
                method: options.method || 'GET',
                headers: options.headers || {},
                credentials: 'include'
            };
            if (options.data) {
                fetchOptions.body = options.data;
            }

            fetch(options.url, fetchOptions)
                .then(async response => {
                    const text = await response.text();
                    const resObj = {
                        status: response.status,
                        statusText: response.statusText,
                        responseText: text
                    };
                    if (options.onload) options.onload(resObj);
                })
                .catch(err => {
                    if (options.onerror) options.onerror(err);
                });
        }
    };

    const delayMs = 3000;      
    const reloadDelayMs = 3000; 

    const delay = ms => new Promise(r => setTimeout(r, ms));
    const normalizeTag = tag => tag.trim().replace(/\s+/g, '').toLowerCase();

    // Определяем, на какой странице мы находимся
    const isSearchPage = window.location.href.includes('/rsearch/');
    const isEditPage = window.location.href.includes('/editjournal.bml');

    // ========== ОБЩИЕ ФУНКЦИИ ==========
    
    function getJournalFromURL() {
        const match = window.location.href.match(/journal=([^&]+)/);
        return match ? match[1] : '';
    }

    function getAllTagsFromURL() {
        const match = window.location.href.match(/tags=([^&]+)/);
        if (!match) return [];
        
        let tagsString = decodeURIComponent(match[1]);
        let tags = tagsString.split(/[\s,]+/).map(t => t.trim()).filter(Boolean);
        tags = tags.map(tag => {
            tag = tag.replace(/^#+/, '');
            return '#' + tag;
        });
        return tags;
    }

    function getCurrentTag() {
        const tags = getAllTagsFromURL();
        return tags.length > 0 ? tags[tags.length - 1] : '';
    }

    function getURLWithoutLastTag() {
        const tags = getAllTagsFromURL();
        if (tags.length <= 1) return null;
        const remainingTags = tags.slice(0, -1);
        const tagsForURL = remainingTags.map(t => t.replace(/^#/, '')).join(' ');
        const currentURL = window.location.href;
        const newURL = currentURL.replace(/tags=[^&]+/, `tags=${encodeURIComponent(tagsForURL)}`);
        return newURL;
    }

    function getPagesCount() {
        const pagerPages = document.querySelectorAll('.b-pager-page');
        return pagerPages.length;
    }

    // ========== UI С ВКЛАДКАМИ ==========
    
    function createUI() {
        const c = document.createElement('div');
        c.style = `
            position:fixed; top:210px; right:10px; background:#fff; border:1px solid #ccc;
            padding:0; z-index:10000; box-shadow:0 0 10px rgba(0,0,0,0.5); width:320px;
            font-family:sans-serif; font-size:13px;
        `;
        c.innerHTML = `
            <div style="background:#f5f5f5; border-bottom:1px solid #ccc; display:flex;">
                <button id="tabExtract" class="tab-button" style="flex:1; padding:10px; border:none; background:transparent; cursor:pointer; font-weight:bold;">
                    📥 Извлечь
                </button>
                <button id="tabOrganizer" class="tab-button" style="flex:1; padding:10px; border:none; background:transparent; cursor:pointer;">
                    📋 Загрузка
                </button>
                <button id="tabEditor" class="tab-button" style="flex:1; padding:10px; border:none; background:transparent; cursor:pointer;">
                    ✏️ Редактор
                </button>
            </div>
            
            <!-- Вкладка: Извлечение тегов -->
            <div id="extractPanel" style="padding:10px; display:none;">
                <h3 style="margin-top:0;">Сбор хэштегов LJ</h3>
                
                <div style="background:#fff3cd; padding:8px; margin-bottom:10px; border-radius:3px; font-size:11px;">
                    <strong>💡 Условия остановки:</strong> Сбор остановится при достижении любого из условий
                </div>
                
                <label style="display:block; margin-bottom:8px;">
                    <input type="checkbox" id="stopByYear" checked> Остановить по году:
                    <input type="number" id="stopYear" placeholder="2020" min="2017" max="2026" value="2020" style="width:80px; margin-left:5px;">
                </label>
                
                <label style="display:block; margin-bottom:8px;">
                    <input type="checkbox" id="stopByPages" checked> Максимум страниц:
                    <input type="number" id="maxPages" placeholder="50" min="1" max="500" value="50" style="width:80px; margin-left:5px;">
                </label>
                
                <label style="display:block; margin-bottom:15px;">
                    <input type="checkbox" id="stopByTags"> Достаточно тегов:
                    <input type="number" id="maxTags" placeholder="500" min="10" max="5000" value="500" style="width:80px; margin-left:5px;">
                </label>
                
                <button id="startExtract">Начать сбор</button>
                <button id="stopExtract" style="margin-left:5px; background:#dc3545; color:white; display:none;">Стоп</button><br><br>
                
                <div id="extractProgress" style="display:none; padding:8px; background:#f5f5f5; border-radius:3px; font-size:11px; margin-bottom:10px;">
                    <strong>Прогресс:</strong><br>
                    <div id="progressDetails"></div>
                </div>
                
                <p id="extractStatus">Ожидание...</p>
                <div id="downloadLink"></div>
            </div>
            
                      <!-- Вкладка: Загрузка размеченного файла -->
<div id="organizerPanel" style="padding:10px; display:none;">
    <h3 style="margin-top:0;">📋 Загрузка разметки</h3>
    
    <div style="background:#e3f2fd; padding:10px; margin-bottom:10px; border-radius:5px; font-size:11px; line-height:1.4;">
        <strong>ℹ️ Как размечать файл <code>hashtags.txt</code>:</strong>
        <ul style="margin:5px 0 0 15px; padding:0;">
            <li><code>#тег (-)</code> — удаление тега из записей</li>
            <li><code>#тег (#новый)</code> — замена тега на новый</li>
            <li><code>#тег (+категория)</code> — добавление категории</li>
            <li><code>#тег ()</code> — оставить без изменений</li>
        </ul>
    </div>
                
                <label>Загрузить hashtags_processed.txt:<br>
                <input type="file" id="uploadFile" accept=".txt" style="width:100%; margin-top:5px;">
                </label><br><br>
                
                <div id="filePreview" style="display:none; background:#f5f5f5; padding:8px; border-radius:3px; margin-bottom:10px;">
                    <strong>✓ Файл загружен</strong><br>
                    <div id="fileStats" style="margin-top:5px; font-size:11px;"></div>
                </div>
                
                <button id="sendToEditor" style="background:#2196F3; color:white; display:none;">📤 Отправить в редактор</button>
                
                <p id="organizerStatus" style="margin-top:10px; font-size:11px; color:#666;"></p>
            </div>
            
            <!-- Вкладка: Редактор тегов -->
            <div id="editorPanel" style="padding:10px; display:none;">
                <h3 style="margin-top:0;">Редактор хэштегов</h3>
                
                <div id="batchModeInfo" style="display:none; background:#e8f5e9; padding:8px; margin-bottom:10px; border-radius:3px; font-size:11px;">
                    <strong>📦 Пакетный режим активен!</strong><br>
                    <div id="batchStats"></div>
                </div>
                
                <p style="margin:5px 0; padding:5px; background:#e3f2fd; border-radius:3px; font-size:12px;">
                    Текущий тег: <strong id="currentTag"></strong>
                </p>
                <p id="batchInfo" style="margin:5px 0; padding:5px; background:#fff3cd; border-radius:3px; font-size:11px; display:none;">
                    📦 Пакетный режим: осталось <strong id="remainingCount"></strong> тегов
                </p>
                <label>Новый тег(и) (можно через запятую):<br>
                <input type="text" id="newTag" placeholder="Оставьте пустым для удаления" style="width:100%"></label><br>
                <small style="color:#666;">Пусто = удалится текущий тег</small><br><br>
                <label>Режим:<br>
                  <select id="mode" style="width:100%">
                    <option value="replace">Заменить текущий тег</option>
                    <option value="add">Добавить к существующим</option>
                    <option value="remove">Удалить указанный тег</option>
                  </select>
                </label><br><br>
                <label><input type="checkbox" id="autoContinue"> Автоматически продолжать</label><br><br>
                
                <div id="emptyReplaceBlock" style="display:none; background:#fff3cd; padding:8px; margin-bottom:10px; border:1px solid #ffc107; border-radius:3px;">
                    <strong>⚠️ Внимание!</strong><br>
                    Вы не указали тег для замены. Текущий тег "<strong id="emptyReplaceTag"></strong>" будет удалён из всех записей. Продолжить?<br>
                    <button id="emptyReplaceYes" style="margin-top:5px; background:#dc3545; color:white; border:none; padding:5px 10px; cursor:pointer;">Да, удалить тег</button>
                    <button id="emptyReplaceNo" style="margin-left:5px; padding:5px 10px; cursor:pointer;">Отмена</button>
                </div>
                <div id="confirmBlock" style="display:none; background:#fff3cd; padding:8px; margin-bottom:10px; border:1px solid #ffc107; border-radius:3px;">
                    <strong>⚠️ Внимание!</strong><br>
                    <span id="confirmText"></span><br>
                    <button id="confirmYes" style="margin-top:5px; background:#dc3545; color:white; border:none; padding:5px 10px; cursor:pointer;">Да, продолжить</button>
                    <button id="confirmNo" style="margin-left:5px; padding:5px 10px; cursor:pointer;">Отмена</button>
                </div>
                <button id="startButton">Начать</button>
                <button id="pauseButton" style="display:none; background:#ffc107;">Пауза</button>
                <button id="stopButton" style="display:none; margin-left:5px; background:#dc3545; color:white;">Стоп</button>
                <button id="clearButton" style="margin-left:5px;">Очистить</button><br><br>
                <div style="width:100%;height:20px;border:1px solid #000;">
                    <div id="progress" style="width:0%;height:100%;background:#4caf50;"></div>
                </div>
                <p id="status">Ожидание...</p>
                <p id="paginationStatus"></p>
                <details style="margin-top:10px;">
                    <summary style="cursor:pointer; color:#666;">Лог отладки</summary>
                    <div id="debugLog" style="max-height:150px; overflow-y:auto; font-size:11px; background:#f5f5f5; padding:5px; margin-top:5px;"></div>
                </details>
            </div>
        `;
        document.body.appendChild(c);
        
        // Переключение вкладок
        const tabExtract = c.querySelector('#tabExtract');
        const tabOrganizer = c.querySelector('#tabOrganizer');
        const tabEditor = c.querySelector('#tabEditor');
        const extractPanel = c.querySelector('#extractPanel');
        const organizerPanel = c.querySelector('#organizerPanel');
        const editorPanel = c.querySelector('#editorPanel');
        
        function switchTab(tab) {
            document.querySelectorAll('.tab-button').forEach(b => {
                b.style.background = 'transparent';
                b.style.fontWeight = 'normal';
            });
            
            extractPanel.style.display = 'none';
            organizerPanel.style.display = 'none';
            editorPanel.style.display = 'none';
            
            if (tab === 'extract') {
                tabExtract.style.background = '#fff';
                tabExtract.style.fontWeight = 'bold';
                extractPanel.style.display = 'block';
            } else if (tab === 'organizer') {
                tabOrganizer.style.background = '#fff';
                tabOrganizer.style.fontWeight = 'bold';
                organizerPanel.style.display = 'block';
            } else {
                tabEditor.style.background = '#fff';
                tabEditor.style.fontWeight = 'bold';
                editorPanel.style.display = 'block';
            }
        }
        
        tabExtract.onclick = () => switchTab('extract');
        tabOrganizer.onclick = () => switchTab('organizer');
        tabEditor.onclick = () => switchTab('editor');
        
        if (isEditPage) {
            switchTab('extract');
        } else if (isSearchPage) {
            switchTab('editor');
        }
        
        return {
            switchTab,
            extractStatus: c.querySelector('#extractStatus'),
            startExtract: c.querySelector('#startExtract'),
            stopExtract: c.querySelector('#stopExtract'),
            stopByYear: c.querySelector('#stopByYear'),
            stopYear: c.querySelector('#stopYear'),
            stopByPages: c.querySelector('#stopByPages'),
            maxPages: c.querySelector('#maxPages'),
            stopByTags: c.querySelector('#stopByTags'),
            maxTags: c.querySelector('#maxTags'),
            extractProgress: c.querySelector('#extractProgress'),
            progressDetails: c.querySelector('#progressDetails'),
            downloadDiv: c.querySelector('#downloadLink'),
            uploadFile: c.querySelector('#uploadFile'),
            filePreview: c.querySelector('#filePreview'),
            fileStats: c.querySelector('#fileStats'),
            sendToEditor: c.querySelector('#sendToEditor'),
            organizerStatus: c.querySelector('#organizerStatus'),
            currentTagDisplay: c.querySelector('#currentTag'),
            batchInfo: c.querySelector('#batchInfo'),
            remainingCount: c.querySelector('#remainingCount'),
            batchModeInfo: c.querySelector('#batchModeInfo'),
            batchStats: c.querySelector('#batchStats'),
            newTagInput: c.querySelector('#newTag'),
            modeSelect: c.querySelector('#mode'),
            autoContinueCheck: c.querySelector('#autoContinue'),
            startButton: c.querySelector('#startButton'),
            pauseButton: c.querySelector('#pauseButton'),
            stopButton: c.querySelector('#stopButton'),
            clearButton: c.querySelector('#clearButton'),
            progress: c.querySelector('#progress'),
            status: c.querySelector('#status'),
            paginationStatus: c.querySelector('#paginationStatus'),
            confirmBlock: c.querySelector('#confirmBlock'),
            confirmText: c.querySelector('#confirmText'),
            confirmYes: c.querySelector('#confirmYes'),
            confirmNo: c.querySelector('#confirmNo'),
            emptyReplaceBlock: c.querySelector('#emptyReplaceBlock'),
            emptyReplaceTag: c.querySelector('#emptyReplaceTag'),
            emptyReplaceYes: c.querySelector('#emptyReplaceYes'),
            emptyReplaceNo: c.querySelector('#emptyReplaceNo'),
            debugLog: c.querySelector('#debugLog')
        };
    }

    function addDebugLog(message) {
        const log = document.getElementById('debugLog');
        if (log) {
            const time = new Date().toLocaleTimeString();
            log.innerHTML += `<div>[${time}] ${message}</div>`;
            log.scrollTop = log.scrollHeight;
        }
        console.log(message);
    }

    // ========== ИЗВЛЕЧЕНИЕ ТЕГОВ ==========
    
    function setupExtractPanel(ui) {
        let stopRequested = false;
        
        ui.stopExtract.onclick = () => {
            stopRequested = true;
            ui.extractStatus.textContent = "Остановка по запросу...";
        };
        
        ui.startExtract.onclick = async () => {
            ui.startExtract.disabled = true;
            ui.stopExtract.style.display = 'inline-block';
            stopRequested = false;
            ui.extractStatus.textContent = "Сбор тегов...";
            ui.extractProgress.style.display = 'block';

            const BASE_URL = "https://www.livejournal.com/editjournal.bml?skip=";
            const STEP = 20;
            const DELAY = 2000;
            const hashtags = new Set();

            const stopByYear = ui.stopByYear.checked;
            const stopYear = parseInt(ui.stopYear.value, 10) || 2017;
            const stopByPages = ui.stopByPages.checked;
            const maxPages = parseInt(ui.maxPages.value, 10) || 200;
            const stopByTags = ui.stopByTags.checked;
            const maxTagsCount = parseInt(ui.maxTags.value, 10) || 500;

            const sleep = ms => new Promise(r => setTimeout(r, ms));

            const collectTags = html => {
                const matches = [...html.matchAll(/<p>\s*<b>Tags:<\/b>\s*([^<]+)<\/p>/gi)];
                matches.forEach(m => {
                    const raw = m[1].replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
                    const tags = raw.match(/#[\p{L}\p{N}_-]+/gu);
                    if (tags) tags.forEach(t => hashtags.add(t));
                });
            };
            
            const updateProgress = (page, year) => {
                ui.progressDetails.innerHTML = `
                    • Страниц: ${page}${stopByPages ? `/${maxPages}` : ''}<br>
                    • Тегов: ${hashtags.size}${stopByTags ? `/${maxTagsCount}` : ''}<br>
                    • Текущий год: ${year || '—'}
                `;
                ui.extractStatus.textContent = `Найдено уникальных тегов: ${hashtags.size}`;
            };

            for (let i = 0; i < maxPages; i++) {
                if (stopRequested) {
                    ui.extractStatus.textContent = `Остановлено пользователем. Найдено: ${hashtags.size} тегов`;
                    break;
                }
                
                if (stopByTags && hashtags.size >= maxTagsCount) {
                    ui.extractStatus.textContent = `Собрано достаточно тегов (${hashtags.size}/${maxTagsCount})`;
                    break;
                }
                
                const skip = i * STEP;
                const url = `${BASE_URL}${skip}`;

                const html = await fetch(url, { credentials: "include" })
                    .then(r => r.text())
                    .catch(err => {
                        ui.extractStatus.textContent = `Ошибка загрузки: ${err}`;
                        return null;
                    });

                if (!html) break;

                const dates = [...html.matchAll(/<p class="date">\s*([\s\S]*?)\s*<\/p>/gi)]
                    .map(m => {
                        try {
                            return new Date(m[1].replace(/,/g, ''));
                        } catch {
                            return null;
                        }
                    })
                    .filter(d => d !== null);
                
                const currentYear = dates.length > 0 ? dates[0].getFullYear() : null;
                updateProgress(i + 1, currentYear);
                
                if (stopByYear && currentYear && currentYear <= stopYear) {
                    collectTags(html);
                    ui.extractStatus.textContent = `Достигнут год ${stopYear}. Найдено: ${hashtags.size} тегов`;
                    break;
                }

                collectTags(html);

                if (!html.includes('<li id="entry_')) {
                    ui.extractStatus.textContent = `Все посты обработаны. Найдено: ${hashtags.size} тегов`;
                    break;
                }

                await sleep(DELAY);
            }

            if (!stopRequested && hashtags.size === 0) {
                ui.extractStatus.textContent = 'Теги не найдены. Проверьте, авторизованы ли вы в ЖЖ.';
            } else if (!stopRequested) {
                ui.extractStatus.textContent = `Сбор завершён. Всего уникальных хэштегов: ${hashtags.size}`;
            }

            const blob = new Blob([Array.from(hashtags).join("\n")], { type: "text/plain" });
            const downloadUrl = URL.createObjectURL(blob);
            ui.downloadDiv.innerHTML = `<a href="${downloadUrl}" download="hashtags.txt">💾 Скачать hashtags.txt</a>`;
            ui.startExtract.disabled = false;
            ui.stopExtract.style.display = 'none';
            stopRequested = false;
        };
    }

    // ========== ЗАГРУЗКА РАЗМЕЧЕННОГО ФАЙЛА ==========
    
    function setupOrganizerPanel(ui) {
        function parseLine(line) {
            const trimmed = line.trim();
            if (!trimmed) return null;

            const reFull = /^(#[\w\p{L}\p{N}_-]+)\s*\(([^)]*)\)\s*$/u;
            const mFull = trimmed.match(reFull);
            if (mFull) return { tag: mFull[1], content: mFull[2].trim() };

            const reBare = /^(#[\w\p{L}\p{N}_-]+)\s*$/u;
            const mBare = trimmed.match(reBare);
            if (mBare) return { tag: mBare[1], content: '' };

            return { error: `Неверный формат: ${line}` };
        }

        ui.uploadFile.onchange = async (e) => {
            const file = e.target.files[0];
            if (!file) return;

            const text = await file.text();
            const lines = text.split(/\r?\n/);
            
            const operations = {
                toDelete: [],
                toReplace: {},
                toAddCategories: {},
                errors: []
            };

            lines.forEach((ln, idx) => {
                if (!ln.trim()) return;
                const p = parseLine(ln);
                if (!p || p.error) {
                    operations.errors.push(`Строка ${idx + 1}: неверный формат`);
                    return;
                }
                if (p.content === '-') {
                    operations.toDelete.push(p.tag);
                } else if (p.content.startsWith('#')) {
                    operations.toReplace[p.tag] = p.content;
                } else if (p.content.startsWith('+')) {
                    operations.toAddCategories[p.tag] = p.content;
                }
            });

            await GM.setValue('batchOperations', operations);
            
            ui.filePreview.style.display = 'block';
            ui.fileStats.innerHTML = `
                • На удаление: ${operations.toDelete.length}<br>
                • На замену: ${Object.keys(operations.toReplace).length}<br>
                • С категориями: ${Object.keys(operations.toAddCategories).length}<br>
                ${operations.errors.length > 0 ? `<br><span style="color:#d32f2f;">⚠️ Ошибок: ${operations.errors.length}</span>` : ''}
            `;
            
            ui.sendToEditor.style.display = 'inline-block';
            ui.organizerStatus.textContent = '';
        };

        ui.sendToEditor.onclick = async () => {
            const operations = await GM.getValue('batchOperations', null);
            if (!operations) {
                alert('Данные не загружены!');
                return;
            }

            const allTags = [
                ...operations.toDelete,
                ...Object.keys(operations.toReplace),
                ...Object.keys(operations.toAddCategories)
            ];

            if (allTags.length === 0) {
                alert('Нет размеченных тегов для обработки!');
                return;
            }

            const journal = getJournalFromURL() || prompt('Введите логин журнала:');
            if (!journal) return;

            const tagsString = allTags.map(t => t.replace(/^#/, '')).join(' ');
            const baseURL = `https://www.livejournal.com/rsearch/?journal=${journal}&tags=${encodeURIComponent(tagsString)}`;

            await GM.setValue('batchMode', true);
            await GM.setValue('autoContinue', true);
            
            ui.organizerStatus.textContent = 'Переход к редактору...';
            setTimeout(() => {
                window.location.href = baseURL;
            }, 1000);
        };
    }

    // ========== РЕДАКТОР ТЕГОВ ==========
    
    function updateProgress(current, total, stage) {
        const percent = total ? (current / total) * 100 : 0;
        document.getElementById('progress').style.width = percent + '%';
        document.getElementById('status').textContent = `${stage}: ${current}/${total}`;
    }

    function getPostLinks(doc = document) {
        const links = [];
        doc.querySelectorAll('a[href*=".livejournal.com/"]').forEach(a => {
            const m = a.href.match(/\/(\d+)\.html$/);
            if (m) links.push(m[1]);
        });
        const unique = [...new Set(links)];
        addDebugLog(`Нашлось записей: ${unique.length}`);
        return unique;
    }

    async function editPostTags(itemid, journal, currentTag, newTags, mode, deleteConfirmed) {
        const url = `https://www.livejournal.com/edittags.bml?journal=${journal}&itemid=${itemid}`;
        return new Promise((resolve, reject) => {
            GM.xmlHttpRequest({
                method: 'GET',
                url,
                onload: async function(res) {
                    try {
                        const doc = new DOMParser().parseFromString(res.responseText, 'text/html');
                        const tagField = doc.querySelector('#tagfield');
                        const token = doc.querySelector('input[name="lj_form_auth"]');
                        if (!tagField || !token) {
                            addDebugLog(`itemid ${itemid}: форма не найдена`);
                            return resolve('пропуск');
                        }

                        let tags = tagField.value.split(',').map(t => t.trim()).filter(Boolean);
                        addDebugLog(`itemid ${itemid}: теги до: [${tags.join(', ')}]`);

                        if (mode === 'replace') {
                            if (!newTags || newTags.length === 0) {
                                const normalizedCurrent = normalizeTag(currentTag);
                                tags = tags.filter(t => normalizeTag(t) !== normalizedCurrent);
                                addDebugLog(`itemid ${itemid}: удаляем "${currentTag}"`);
                            } else {
                                const normalizedCurrent = normalizeTag(currentTag);
                                const index = tags.findIndex(t => normalizeTag(t) === normalizedCurrent);
                                
                                if (index !== -1) {
                                    const originalTag = tags[index];
                                    tags.splice(index, 1, ...newTags);
                                    addDebugLog(`itemid ${itemid}: заменяем "${originalTag}" на [${newTags.join(', ')}]`);
                                } else {
                                    addDebugLog(`itemid ${itemid}: тег "${currentTag}" не найден`);
                                    return resolve('пропуск (тег не найден)');
                                }
                            }
                        } else if (mode === 'add') {
                            if (!newTags || newTags.length === 0) {
                                addDebugLog(`itemid ${itemid}: нечего добавлять`);
                                return resolve('пропуск');
                            }
                            addDebugLog(`itemid ${itemid}: добавляем [${newTags.join(', ')}]`);
                            tags.push(...newTags);
                        } else if (mode === 'remove') {
                            if (!deleteConfirmed) return resolve('удаление отменено');
                            
                            const tagsToRemove = (newTags && newTags.length > 0) ? newTags : [currentTag];
                            const beforeCount = tags.length;
                            const normalizedToRemove = tagsToRemove.map(t => normalizeTag(t));
                            tags = tags.filter(t => !normalizedToRemove.includes(normalizeTag(t)));
                            addDebugLog(`itemid ${itemid}: удалено ${beforeCount - tags.length} тегов [${tagsToRemove.join(', ')}]`);
                        }

                        const seen = new Set();
                        tags = tags.filter(t => {
                            const normalized = normalizeTag(t);
                            if (seen.has(normalized)) return false;
                            seen.add(normalized);
                            return true;
                        });

                        addDebugLog(`itemid ${itemid}: теги после: [${tags.join(', ')}]`);

                        const data = new URLSearchParams({
                            edittags: tags.join(', '),
                            lj_form_auth: token.value,
                            save: 'Сохранить изменения',
                            journal,
                            itemid
                        }).toString();

                        GM.xmlHttpRequest({
                            method: 'POST',
                            url: 'https://www.livejournal.com/edittags.bml',
                            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                            data,
                            onload: async r => {
                                if (r.status >= 200 && r.status < 300) {
                                    addDebugLog(`itemid ${itemid}: ✓ сохранено`);
                                    resolve('ok');
                                } else {
                                    addDebugLog(`itemid ${itemid}: ✗ ошибка ${r.status}`);
                                    reject(`Ошибка POST ${r.status}`);
                                }
                            },
                            onerror: e => reject('Ошибка сети: ' + e)
                        });

                    } catch (e) {
                        addDebugLog(`itemid ${itemid}: исключение ${e.message}`);
                        reject(e);
                    }
                },
                onerror: err => reject('Ошибка загрузки: ' + err)
            });
        });
    }

    async function startProcessing(ui, journal, currentTag, newTags, mode, autoContinue) {
        let isRunning = true;
        let isPaused = false;
        
        ui.startButton.disabled = true;
        ui.pauseButton.style.display = 'inline';
        ui.stopButton.style.display = 'inline';
        ui.pauseButton.textContent = 'Пауза';
        ui.pauseButton.style.background = '#ffc107';

        ui.status.textContent = 'Сбор ссылок...';
        const ids = getPostLinks();
        if (!ids.length) {
            ui.status.textContent = 'Нет записей для обработки.';
            ui.pauseButton.style.display = 'none';
            ui.stopButton.style.display = 'none';
            ui.startButton.disabled = false;
            await GM.setValue('wasRunning', false);
            addDebugLog('Записи не найдены');
            return;
        }

        const pagesCount = getPagesCount();
        addDebugLog(`Страниц в пагинации: ${pagesCount}`);
        ui.paginationStatus.textContent = `Найдено ${ids.length} записей, страниц: ${pagesCount}`;
        updateProgress(0, ids.length, 'Редактирование');

        const deleteConfirmed = await GM.getValue('deleteConfirmed', false);

        for (let i = 0; i < ids.length && isRunning; i++) {
            while (isPaused && isRunning) {
                await delay(500);
            }
            
            if (!isRunning) break;

            try {
                await editPostTags(ids[i], journal, currentTag, newTags, mode, deleteConfirmed);
                updateProgress(i + 1, ids.length, 'Редактирование');
                await delay(delayMs);
            } catch (e) {
                console.error(e);
                ui.status.textContent = e.message || e;
                addDebugLog(`Ошибка: ${e.message || e}`);
                break;
            }
        }

        if (isRunning) {
            let needsReload = false;
            let needsPagination = false;
            
            if (mode === 'replace') {
                needsReload = pagesCount > 1;
            } else if (mode === 'remove') {
                const tagsToRemove = newTags.length > 0 ? newTags : [currentTag];
                const removingCurrentTag = tagsToRemove.some(t => normalizeTag(t) === normalizeTag(currentTag));
                
                addDebugLog(`Удаление: текущий="${currentTag}", удаляем=[${tagsToRemove.join(', ')}], совпадение=${removingCurrentTag}`);
                
                if (removingCurrentTag) {
                    needsReload = pagesCount > 1;
                    addDebugLog('Режим: перезагрузка (удаляем текущий тег)');
                } else {
                    needsPagination = pagesCount > 1;
                    addDebugLog('Режим: пагинация (удаляем другой тег)');
                }
            } else if (mode === 'add') {
                needsPagination = pagesCount > 1;
            }
            
            if (!needsReload && !needsPagination && autoContinue) {
                const nextURL = getURLWithoutLastTag();
                if (nextURL) {
                    ui.status.textContent = 'Переход к следующему тегу...';
                    await GM.setValue('wasRunning', true);
                    addDebugLog(`📦 Переход к следующему тегу в стеке`);
                    await delay(reloadDelayMs);
                    window.location.href = nextURL;
                    return;
                }
            }
            
            if (needsReload && autoContinue) {
                ui.status.textContent = 'Перезагрузка...';
                await GM.setValue('wasRunning', true);
                addDebugLog('Перезагрузка');
                await delay(reloadDelayMs);
                window.location.reload();
            } else if (needsPagination && autoContinue) {
                const currentURL = window.location.href;
                const pageMatch = currentURL.match(/page=(\d+)/);
                const currentPage = pageMatch ? parseInt(pageMatch[1]) : 1;
                const nextPage = currentPage + 1;
                
                if (currentPage < pagesCount) {
                    const nextURL = pageMatch 
                        ? currentURL.replace(/page=\d+/, `page=${nextPage}`)
                        : currentURL + (currentURL.includes('?') ? '&' : '?') + `page=${nextPage}`;
                    
                    ui.status.textContent = `Переход на страницу ${nextPage}...`;
                    await GM.setValue('wasRunning', true);
                    addDebugLog(`Пагинация: ${currentPage} → ${nextPage}`);
                    await delay(reloadDelayMs);
                    window.location.href = nextURL;
                } else {
                    const nextURL = getURLWithoutLastTag();
                    if (nextURL && autoContinue) {
                        ui.status.textContent = 'Переход к следующему тегу...';
                        await GM.setValue('wasRunning', true);
                        addDebugLog(`📦 Переход к следующему тегу в стеке`);
                        await delay(reloadDelayMs);
                        window.location.href = nextURL;
                    } else {
                        ui.status.textContent = 'Готово! Все теги обработаны.';
                        ui.pauseButton.style.display = 'none';
                        ui.stopButton.style.display = 'none';
                        ui.startButton.disabled = false;
                        await GM.setValue('wasRunning', false);
                        await GM.setValue('deleteConfirmed', false);
                        addDebugLog('✅ Полностью завершено (все теги)');
                    }
                }
            } else if ((needsReload || needsPagination) && !autoContinue) {
                ui.status.textContent = 'Готово! Обновите страницу вручную для продолжения.';
                ui.pauseButton.style.display = 'none';
                ui.stopButton.style.display = 'none';
                ui.startButton.disabled = false;
                await GM.setValue('wasRunning', false);
                addDebugLog('Ожидание ручного продолжения');
            } else {
                ui.status.textContent = 'Готово! Все записи обработаны.';
                ui.pauseButton.style.display = 'none';
                ui.stopButton.style.display = 'none';
                ui.startButton.disabled = false;
                await GM.setValue('wasRunning', false);
                await GM.setValue('deleteConfirmed', false);
                addDebugLog('Полностью завершено');
            }
        } else {
            ui.pauseButton.style.display = 'none';
            ui.stopButton.style.display = 'none';
            ui.startButton.disabled = false;
            await GM.setValue('wasRunning', false);
            await GM.setValue('deleteConfirmed', false);
        }
    }

    function setupEditorPanel(ui) {
        const journal = getJournalFromURL();
        const allTags = getAllTagsFromURL();
        const currentTag = getCurrentTag();
        
        ui.currentTagDisplay.textContent = currentTag || 'не найден';
        
        if (allTags.length > 1) {
            ui.batchInfo.style.display = 'block';
            ui.remainingCount.textContent = allTags.length;
            addDebugLog(`📦 Пакетный режим: всего ${allTags.length} тегов`);
            addDebugLog(`Список тегов: ${allTags.join(', ')}`);
        }
        
        let isRunning = false;
        let isPaused = false;
        let deleteConfirmed = false;

        (async () => {
            const wasRunning = await GM.getValue('wasRunning', false);
            const savedNewTag = await GM.getValue('savedNewTag', '');
            const savedMode = await GM.getValue('savedMode', 'replace');
            const autoContinue = await GM.getValue('autoContinue', false);
            const deleteWasConfirmed = await GM.getValue('deleteConfirmed', false);
            
            if (wasRunning) {
                ui.newTagInput.value = savedNewTag;
                ui.modeSelect.value = savedMode;
                ui.autoContinueCheck.checked = autoContinue;
                deleteConfirmed = deleteWasConfirmed;
                addDebugLog('Восстановлены сохранённые настройки');
            } else {
                ui.newTagInput.value = '';
                ui.modeSelect.value = 'replace';
                ui.autoContinueCheck.checked = false;
                deleteConfirmed = false;
                addDebugLog('Новая сессия');
            }

            addDebugLog(`Журнал: ${journal}`);
            addDebugLog(`Текущий тег: ${currentTag}`);

            if (wasRunning && autoContinue) {
                addDebugLog('Автопродолжение после перезагрузки...');
                ui.status.textContent = 'Автопродолжение через 2 сек...';
                await delay(2000);
                ui.startButton.click();
            } else {
                await GM.setValue('wasRunning', false);
            }
        })();

        ui.clearButton.onclick = async function() {
            await GM.deleteValue('savedNewTag');
            await GM.deleteValue('savedMode');
            await GM.deleteValue('autoContinue');
            await GM.deleteValue('wasRunning');
            await GM.deleteValue('deleteConfirmed');
            
            deleteConfirmed = false;
            ui.newTagInput.value = '';
            ui.modeSelect.value = 'replace';
            ui.autoContinueCheck.checked = false;
            ui.status.textContent = 'Форма очищена';
            
            ui.debugLog.innerHTML = '';
            addDebugLog('Форма очищена');
            addDebugLog(`Журнал: ${journal}`);
            addDebugLog(`Текущий тег: ${currentTag}`);
        };

        ui.stopButton.onclick = async function() {
            isRunning = false;
            isPaused = false;
            ui.autoContinueCheck.checked = false;
            await GM.setValue('wasRunning', false);
            await GM.setValue('autoContinue', false);
            
            ui.startButton.disabled = false;
            ui.pauseButton.style.display = 'none';
            ui.stopButton.style.display = 'none';
            ui.status.textContent = 'Остановлено пользователем';
            ui.progress.style.width = '0%';
            
            addDebugLog('⛔ СТОП - задача отменена');
        };

        ui.startButton.onclick = async function() {
            if (!journal) {
                ui.status.textContent = 'Логин журнала не найден в URL!';
                return;
            }

            if (!currentTag) {
                ui.status.textContent = 'Тег не найден в URL!';
                return;
            }

            const newTagInput = ui.newTagInput.value.trim();
            const mode = ui.modeSelect.value;
            const autoContinue = ui.autoContinueCheck.checked;

            const newTags = newTagInput ? newTagInput.split(',').map(t => t.trim()).filter(Boolean) : [];

            if (mode === 'add' && newTags.length === 0) {
                ui.status.textContent = 'Введите тег для добавления!';
                return;
            }

            if (mode === 'replace' && newTags.length === 0) {
                ui.emptyReplaceTag.textContent = currentTag;
                ui.emptyReplaceBlock.style.display = 'block';
                
                ui.emptyReplaceYes.onclick = async () => {
                    ui.emptyReplaceBlock.style.display = 'none';
                    await GM.setValue('savedNewTag', newTagInput);
                    await GM.setValue('savedMode', mode);
                    await GM.setValue('autoContinue', autoContinue);
                    addDebugLog(`Режим: ${mode}, Текущий: "${currentTag}", Новые: [пусто - будет удалён]`);
                    await startProcessing(ui, journal, currentTag, newTags, mode, autoContinue);
                };
                
                ui.emptyReplaceNo.onclick = () => {
                    ui.emptyReplaceBlock.style.display = 'none';
                    ui.status.textContent = 'Операция отменена.';
                };
                return;
            }

            await GM.setValue('savedNewTag', newTagInput);
            await GM.setValue('savedMode', mode);
            await GM.setValue('autoContinue', autoContinue);

            addDebugLog(`Режим: ${mode}, Текущий: "${currentTag}", Новые: [${newTags.join(', ') || 'пусто'}]`);

            if (mode === 'remove' && !deleteConfirmed) {
                const tagsToDelete = newTags.length > 0 ? newTags : [currentTag];
                ui.confirmText.textContent = `Хештег(и) "${tagsToDelete.join(', ')}" будут удалены во всех записях на всех страницах. Продолжить?`;
                ui.confirmBlock.style.display = 'block';
                
                ui.confirmYes.onclick = async () => {
                    deleteConfirmed = true;
                    await GM.setValue('deleteConfirmed', true);
                    ui.confirmBlock.style.display = 'none';
                    await startProcessing(ui, journal, currentTag, newTags, mode, autoContinue);
                };
                
                ui.confirmNo.onclick = () => {
                    ui.confirmBlock.style.display = 'none';
                    ui.status.textContent = 'Операция отменена.';
                };
            } else {
                if (mode !== 'remove') {
                    deleteConfirmed = false;
                    await GM.setValue('deleteConfirmed', false);
                }
                await startProcessing(ui, journal, currentTag, newTags, mode, autoContinue);
            }
        };

        ui.pauseButton.onclick = async function() {
            if (isPaused) {
                isPaused = false;
                ui.pauseButton.textContent = 'Пауза';
                ui.pauseButton.style.background = '#ffc107';
                ui.status.textContent = 'Продолжаем...';
                addDebugLog('Продолжение работы');
            } else {
                isPaused = true;
                ui.pauseButton.textContent = 'Продолжить';
                ui.pauseButton.style.background = '#28a745';
                ui.status.textContent = 'На паузе';
                addDebugLog('Пауза');
            }
        };
    }

    // ========== ИНИЦИАЛИЗАЦИЯ ==========
    
    const ui = createUI();
    
    if (isEditPage) {
        setupExtractPanel(ui);
        setupOrganizerPanel(ui);
    } else if (isSearchPage) {
        setupEditorPanel(ui);
        setupOrganizerPanel(ui);
    }

})();
