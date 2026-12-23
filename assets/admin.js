(() => {
  'use strict';

  const OWNER = 'gupingqing';
  const REPO = 'vipmaxai';
  const BRANCH = 'main';
  const API_ROOT = `https://api.github.com/repos/${OWNER}/${REPO}`;
  const CONTENT_PATH = 'content.json';
  const TOKEN_KEY = 'max-ai-studio-token';
  const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
  const MAX_GITHUB_FILE_BYTES = 900 * 1024;
  const VIEW_NAMES = new Set(['home', 'channels', 'social', 'about']);

  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

  const elements = {
    loginView: document.querySelector('#login-view'),
    loginForm: document.querySelector('#login-form'),
    loginError: document.querySelector('#login-error'),
    loginButton: document.querySelector('#login-button'),
    tokenInput: document.querySelector('#token-input'),
    toggleToken: document.querySelector('#toggle-token'),
    studio: document.querySelector('#studio'),
    saveButton: document.querySelector('#save-button'),
    refreshButton: document.querySelector('#refresh-button'),
    logoutButton: document.querySelector('#logout-button'),
    publishMessage: document.querySelector('#publish-message'),
    publishNote: document.querySelector('#publish-note'),
    syncState: document.querySelector('#sync-state'),
    channelEditors: document.querySelector('#channel-editors'),
    socialEditors: document.querySelector('#social-editors'),
    toast: document.querySelector('#toast'),
    busy: document.querySelector('#busy'),
    busyTitle: document.querySelector('#busy-title'),
    busyDetail: document.querySelector('#busy-detail')
  };

  const state = {
    token: '',
    content: null,
    sha: '',
    baseSnapshot: '',
    pendingImages: new Map(),
    toastTimer: 0
  };

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[character]));
  }

  function clone(value) {
    if (typeof structuredClone === 'function') return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  function getByPath(object, path) {
    return path.split('.').reduce((value, key) => value == null ? undefined : value[key], object);
  }

  function setByPath(object, path, value) {
    const keys = path.split('.');
    const last = keys.pop();
    let cursor = object;
    for (const key of keys) {
      if (cursor == null || typeof cursor !== 'object') return false;
      cursor = cursor[key];
    }
    if (cursor == null || typeof cursor !== 'object') return false;
    cursor[last] = value;
    return true;
  }

  function utf8ToBase64(value) {
    const bytes = new TextEncoder().encode(value);
    return bytesToBase64(bytes);
  }

  function base64ToUtf8(value) {
    const bytes = base64ToBytes(value);
    return new TextDecoder().decode(bytes);
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let index = 0; index < bytes.length; index += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
    }
    return btoa(binary);
  }

  function base64ToBytes(value) {
    const binary = atob(String(value).replace(/\s/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  function setLoginError(message = '') {
    elements.loginError.textContent = message;
  }

  function setLoginBusy(isBusy) {
    elements.loginButton.disabled = isBusy;
    elements.tokenInput.disabled = isBusy;
    elements.loginButton.querySelector('span').textContent = isBusy ? '正在验证…' : '安全连接';
  }

  function showBusy(title, detail = '请稍候') {
    elements.busyTitle.textContent = title;
    elements.busyDetail.textContent = detail;
    elements.busy.hidden = false;
  }

  function updateBusy(detail) {
    elements.busyDetail.textContent = detail;
  }

  function hideBusy() {
    elements.busy.hidden = true;
  }

  function showToast(message, type = 'success', linkHref = '') {
    window.clearTimeout(state.toastTimer);
    elements.toast.className = `toast ${type === 'error' ? 'error' : ''}`;
    elements.toast.textContent = message;
    if (linkHref) {
      const link = document.createElement('a');
      link.href = linkHref;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = '查看提交';
      elements.toast.append(' ', link);
    }
    requestAnimationFrame(() => elements.toast.classList.add('show'));
    state.toastTimer = window.setTimeout(() => {
      elements.toast.classList.remove('show');
    }, 5200);
  }

  function setSyncState(mode, text) {
    elements.syncState.classList.toggle('dirty', mode === 'dirty');
    elements.syncState.classList.toggle('error', mode === 'error');
    elements.syncState.querySelector('span').textContent = text;
  }

  function isDirty() {
    if (!state.content) return false;
    return state.pendingImages.size > 0 || JSON.stringify(state.content) !== state.baseSnapshot;
  }

  function updateDirtyState() {
    if (state.pendingImages.size > 0) {
      setSyncState('dirty', `${state.pendingImages.size} 张图片待上传`);
      return;
    }
    setSyncState(isDirty() ? 'dirty' : 'synced', isDirty() ? '有未保存修改' : '已同步');
  }

  async function apiRequest(path, options = {}) {
    const headers = new Headers(options.headers || {});
    headers.set('Accept', 'application/vnd.github+json');
    headers.set('Authorization', `Bearer ${state.token}`);
    headers.set('X-GitHub-Api-Version', '2022-11-28');

    const response = await fetch(`${API_ROOT}${path}`, {
      ...options,
      headers,
      cache: 'no-store'
    });

    if (!response.ok) {
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        // GitHub occasionally returns an HTML edge error.
      }
      const error = new Error(payload?.message || `GitHub 请求失败（HTTP ${response.status}）`);
      error.status = response.status;
      error.apiMessage = payload?.message || '';
      throw error;
    }

    if (response.status === 204) return null;
    return response.json();
  }

  function explainApiError(error) {
    if (!error) return '发生未知错误，请稍后重试。';
    if (error.status === 401) return '认证已失效，请退出后重新连接 GitHub。';
    if (error.status === 403) {
      return 'Token 没有写入权限，或 GitHub 暂时限制了请求。请确认 Contents 权限为 Read and write。';
    }
    if (error.status === 404) return '找不到仓库或内容文件。请确认 Token 已授权 gupingqing/vipmaxai。';
    if (error.status === 409) return '线上内容刚刚有更新。请先刷新，再重新保存。';
    if (error.status === 422) return error.apiMessage || 'GitHub 无法处理这次提交，请检查内容或图片大小。';
    return error.apiMessage || error.message || '请求失败，请检查网络后重试。';
  }

  async function verifyRepository() {
    return apiRequest('');
  }

  async function readRemoteContent() {
    const file = await apiRequest(`/contents/${CONTENT_PATH}?ref=${encodeURIComponent(BRANCH)}`);
    if (file.type !== 'file' || !file.content || !file.sha) {
      throw new Error('content.json 不是可编辑的文本文件。');
    }
    let parsed;
    try {
      parsed = JSON.parse(base64ToUtf8(file.content));
    } catch {
      throw new Error('content.json 格式有误，暂时无法载入后台。');
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('content.json 内容格式有误。');
    }
    return { content: parsed, sha: file.sha };
  }

  function validateContent() {
    const content = state.content;
    if (!content?.site || !content?.hero || !Array.isArray(content.channels) || !Array.isArray(content.social)) {
      throw new Error('内容结构不完整，请刷新后重试。');
    }
    if (!String(content.site.title || '').trim()) throw new Error('浏览器标题不能为空。');
    if (!String(content.site.email || '').trim() || !elementsValueIsEmail(content.site.email)) {
      throw new Error('联系邮箱格式不正确。');
    }
    if (content.channels.length !== 5) throw new Error('五个栏目必须全部保留。');
    if (content.social.length !== 2) throw new Error('抖音和小红书两个入口必须全部保留。');

    for (const channel of content.channels) {
      if (!String(channel.name || '').trim()) throw new Error('栏目名称不能为空。');
      if (!String(channel.title || '').trim()) throw new Error(`${channel.name || '栏目'}的文章标题不能为空。`);
      if (!String(channel.body || '').trim()) throw new Error(`${channel.name || '栏目'}的文章正文不能为空。`);
    }
    for (const social of content.social) {
      if (!String(social.label || '').trim()) throw new Error('社交平台名称不能为空。');
      if (String(social.url || '').trim()) {
        let valid = false;
        try {
          valid = ['http:', 'https:'].includes(new URL(social.url).protocol);
        } catch {
          valid = false;
        }
        if (!valid) throw new Error(`${social.label || '社交平台'}的主页地址需要以 http:// 或 https:// 开头。`);
      }
    }
  }

  function elementsValueIsEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim());
  }

  function populateStaticFields() {
    document.querySelectorAll('[data-path]').forEach(field => {
      const value = getByPath(state.content, field.dataset.path);
      field.value = value == null ? '' : String(value);
    });
  }

  function imageControlMarkup({ scope, key, path, title, description, shape = 'wide' }) {
    return `
      <div class="image-control" data-image-scope="${escapeHtml(scope)}" data-image-key="${escapeHtml(key)}">
        <div class="image-preview ${shape === 'square' ? 'square' : 'wide'}">
          <img src="${escapeHtml(path || 'assets/favicon.svg')}" alt="${escapeHtml(title)}预览">
        </div>
        <div class="image-copy">
          <strong>${escapeHtml(title)}</strong>
          <p>${escapeHtml(description)}</p>
          <div class="image-actions">
            <button class="button quiet" type="button" data-image-pick>
              <svg><use href="#icon-upload"></use></svg><span>更换图片</span>
            </button>
            <input class="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" data-image-input>
          </div>
          <p class="image-path" data-image-path>${escapeHtml(path || '尚未设置图片')}</p>
        </div>
      </div>`;
  }

  function renderChannelEditors() {
    elements.channelEditors.innerHTML = state.content.channels.map((channel, index) => {
      const number = String(index + 1).padStart(2, '0');
      return `
        <article class="editor-card">
          <header class="editor-card-head">
            <div class="editor-card-title">
              <span class="editor-number">${number}</span>
              <strong>${escapeHtml(channel.name || '未命名栏目')}</strong>
            </div>
            <span class="editor-id">${escapeHtml(channel.id || '')}</span>
          </header>
          <div class="editor-card-body">
            <div class="form-grid">
              <label class="field span-2"><span>栏目名称</span><input type="text" data-path="channels.${index}.name" maxlength="30"></label>
              <label class="field span-2"><span>卡片说明</span><input type="text" data-path="channels.${index}.desc" maxlength="60"></label>
              <label class="field span-1"><span>文章类型</span><input type="text" data-path="channels.${index}.type" maxlength="30"></label>
              <label class="field span-3"><span>文章标题</span><input type="text" data-path="channels.${index}.title" maxlength="100"></label>
              <label class="field span-4"><span>文章正文</span><textarea data-path="channels.${index}.body" rows="10"></textarea><small>空行分段；以 <code>### </code> 开头会生成小标题。</small></label>
            </div>
            ${imageControlMarkup({
              scope: 'channel',
              key: channel.id,
              path: channel.image,
              title: `${channel.name || '栏目'}卡片图片`,
              description: '上传后自动裁切为 1:1。建议主体清楚，在卡片小尺寸下也能辨认。',
              shape: 'square'
            })}
            <details class="advanced">
              <summary>图片焦点与旧版拼图位置</summary>
              <label class="field"><span>CSS object-position</span><input type="text" data-path="channels.${index}.position" maxlength="30" placeholder="50% 50%"><small>仅在继续使用原来的五格拼图时调整；上传新图后会自动恢复居中。</small></label>
            </details>
          </div>
        </article>`;
    }).join('');
    populateStaticFields();
  }

  function renderSocialEditors() {
    elements.socialEditors.innerHTML = state.content.social.map((social, index) => {
      const number = String(index + 1).padStart(2, '0');
      return `
        <article class="editor-card social-editor-card">
          <header class="editor-card-head">
            <div class="editor-card-title">
              <span class="editor-number">${number}</span>
              <strong>${escapeHtml(social.label || '未命名平台')}</strong>
            </div>
            <span class="editor-id">${escapeHtml(social.id || '')}</span>
          </header>
          <div class="editor-card-body">
            <div class="form-grid">
              <label class="field span-1"><span>平台名称</span><input type="text" data-path="social.${index}.label" maxlength="20"></label>
              <label class="field span-1"><span>简短说明</span><input type="text" data-path="social.${index}.description" maxlength="50"></label>
              <label class="field span-2"><span>主页地址</span><input type="url" data-path="social.${index}.url" maxlength="300" placeholder="https://"><small>留空时仍显示入口，并提示通过邮件联系。</small></label>
            </div>
            ${imageControlMarkup({
              scope: 'social',
              key: social.id,
              path: social.image,
              title: `${social.label || '平台'}配图`,
              description: '上传后自动裁切为 16:9。建议保留人物或主体周围的空间。'
            })}
          </div>
        </article>`;
    }).join('');
    populateStaticFields();
  }

  function renderContent() {
    populateStaticFields();
    renderChannelEditors();
    renderSocialEditors();
    document.querySelectorAll('.image-control').forEach(control => {
      const target = getImageTarget(control.dataset.imageScope, control.dataset.imageKey);
      if (target) setImageControlPreview(control, target.image);
    });
    updateDirtyState();
  }

  function getImageTarget(scope, key) {
    if (scope === 'hero') {
      return { path: 'hero.image', image: getByPath(state.content, 'hero.image'), title: '首屏主视觉' };
    }
    if (scope === 'site') {
      return { path: 'site.shareImage', image: getByPath(state.content, 'site.shareImage'), title: '分享缩略图' };
    }
    if (scope === 'channel') {
      const index = state.content.channels.findIndex(channel => channel.id === key);
      if (index < 0) return null;
      return {
        path: `channels.${index}.image`,
        positionPath: `channels.${index}.position`,
        image: state.content.channels[index].image,
        title: state.content.channels[index].name
      };
    }
    if (scope === 'social') {
      const index = state.content.social.findIndex(social => social.id === key);
      if (index < 0) return null;
      return {
        path: `social.${index}.image`,
        image: state.content.social[index].image,
        title: state.content.social[index].label
      };
    }
    return null;
  }

  function imageControlById(scope, key) {
    return Array.from(document.querySelectorAll('.image-control')).find(control =>
      control.dataset.imageScope === scope && control.dataset.imageKey === key
    ) || null;
  }

  function setImageControlPreview(control, path) {
    if (!control) return;
    const image = control.querySelector('img');
    const pathLabel = control.querySelector('[data-image-path]');
    if (image && path) image.src = path;
    if (pathLabel) pathLabel.textContent = path || '尚未设置图片';
  }

  function pendingKey(scope, key) {
    return `${scope}:${key}`;
  }

  function clearPendingImages() {
    for (const pending of state.pendingImages.values()) {
      if (pending.previewUrl) URL.revokeObjectURL(pending.previewUrl);
    }
    state.pendingImages.clear();
  }

  function handleImageSelection(scope, key, file) {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      showToast('请选择 JPG、PNG 或 WebP 图片。', 'error');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      showToast(`图片不能超过 20 MB，当前为 ${formatBytes(file.size)}。`, 'error');
      return;
    }
    const target = getImageTarget(scope, key);
    if (!target) return;

    const mapKey = pendingKey(scope, key);
    const previous = state.pendingImages.get(mapKey);
    if (previous?.previewUrl) URL.revokeObjectURL(previous.previewUrl);

    const previewUrl = URL.createObjectURL(file);
    state.pendingImages.set(mapKey, { scope, key, file, previewUrl, uploadedPath: '' });
    const control = imageControlById(scope, key);
    if (control) {
      control.querySelector('img').src = previewUrl;
      control.querySelector('[data-image-path]').textContent = `待上传 · ${file.name} · ${formatBytes(file.size)}`;
      control.querySelector('[data-image-pick] span').textContent = '重新选择';
    }
    updateDirtyState();
  }

  async function loadImage(file) {
    if ('createImageBitmap' in window) {
      try {
        return await createImageBitmap(file);
      } catch {
        // Fall through to the image element for browsers with partial codec support.
      }
    }
    return new Promise((resolve, reject) => {
      const image = new Image();
      const url = URL.createObjectURL(file);
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('图片无法读取，请换一张图片。'));
      };
      image.src = url;
    });
  }

  function imageDimensions(scope) {
    if (scope === 'hero') return [1600, 1600];
    if (scope === 'site') return [1200, 675];
    if (scope === 'channel') return [1000, 1000];
    return [1600, 900];
  }

  function drawCover(source, width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const context = canvas.getContext('2d', { alpha: false });
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);

    const sourceWidth = source.width || source.naturalWidth;
    const sourceHeight = source.height || source.naturalHeight;
    const sourceRatio = sourceWidth / sourceHeight;
    const targetRatio = canvas.width / canvas.height;
    let sx = 0;
    let sy = 0;
    let sw = sourceWidth;
    let sh = sourceHeight;
    if (sourceRatio > targetRatio) {
      sw = sourceHeight * targetRatio;
      sx = (sourceWidth - sw) / 2;
    } else {
      sh = sourceWidth / targetRatio;
      sy = (sourceHeight - sh) / 2;
    }
    context.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise(resolve => canvas.toBlob(resolve, type, quality));
  }

  async function compressImage(file, scope) {
    const source = await loadImage(file);
    const [width, height] = imageDimensions(scope);
    let targetWidth = width;
    let targetHeight = height;
    let smallestBlob = null;

    for (let resize = 0; resize < 3; resize += 1) {
      const canvas = drawCover(source, targetWidth, targetHeight);
      for (const quality of [0.88, 0.79, 0.7, 0.61]) {
        let blob = await canvasToBlob(canvas, 'image/webp', quality);
        if (!blob) blob = await canvasToBlob(canvas, 'image/jpeg', quality);
        if (!blob) throw new Error('浏览器无法压缩这张图片，请尝试 JPG 或 PNG。');
        if (!smallestBlob || blob.size < smallestBlob.size) smallestBlob = blob;
        if (blob.size <= MAX_GITHUB_FILE_BYTES) {
          if (source.close) source.close();
          return blob;
        }
      }
      targetWidth = Math.round(targetWidth * 0.82);
      targetHeight = Math.round(targetHeight * 0.82);
    }
    if (source.close) source.close();
    if (smallestBlob && smallestBlob.size <= MAX_GITHUB_FILE_BYTES * 1.12) return smallestBlob;
    throw new Error('图片压缩后仍然太大，请换一张细节更少的图片。');
  }

  function extensionForBlob(blob) {
    return blob.type === 'image/webp' ? 'webp' : 'jpg';
  }

  function safeFileKey(value) {
    return String(value).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'image';
  }

  function randomToken() {
    if (window.crypto?.getRandomValues) {
      const values = new Uint8Array(3);
      window.crypto.getRandomValues(values);
      return Array.from(values, value => value.toString(16).padStart(2, '0')).join('');
    }
    return Math.random().toString(16).slice(2, 8);
  }

  async function uploadPendingImage(pending) {
    if (pending.uploadedPath) return pending.uploadedPath;
    const blob = await compressImage(pending.file, pending.scope);
    const extension = extensionForBlob(blob);
    const filename = `${Date.now()}-${safeFileKey(pending.key)}-${randomToken()}.${extension}`;
    const relativePath = `assets/uploads/${filename}`;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    await apiRequest(`/contents/${relativePath}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: `上传网站图片：${pending.key}`,
        content: bytesToBase64(bytes),
        branch: BRANCH
      })
    });
    pending.uploadedPath = relativePath;
    return relativePath;
  }

  async function publishContent() {
    if (!state.content || !state.sha) return;
    validateContent();

    showBusy('正在发布内容', '正在检查待上传图片…');
    let commitUrl = '';
    try {
      let imageIndex = 0;
      const imageTotal = state.pendingImages.size;
      for (const pending of state.pendingImages.values()) {
        imageIndex += 1;
        updateBusy(imageTotal ? `正在处理图片 ${imageIndex}/${imageTotal}…` : '正在准备图片…');
        const relativePath = await uploadPendingImage(pending);
        const target = getImageTarget(pending.scope, pending.key);
        if (!target) continue;
        setByPath(state.content, target.path, relativePath);
        if (target.positionPath) setByPath(state.content, target.positionPath, '50% 50%');
        setImageControlPreview(imageControlById(pending.scope, pending.key), relativePath);
      }

      updateBusy('正在保存 content.json…');
      const message = elements.publishMessage.value.trim() || '更新网站内容';
      const result = await apiRequest(`/contents/${CONTENT_PATH}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          content: utf8ToBase64(`${JSON.stringify(state.content, null, 2)}\n`),
          branch: BRANCH,
          sha: state.sha
        })
      });

      state.sha = result.content.sha;
      state.baseSnapshot = JSON.stringify(state.content);
      commitUrl = result.commit?.html_url || '';
      clearPendingImages();
      document.querySelectorAll('[data-image-pick] span').forEach(label => {
        label.textContent = '更换图片';
      });
      updateDirtyState();
      if (commitUrl) {
        elements.publishNote.innerHTML = '';
        const link = document.createElement('a');
        link.href = commitUrl;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = `已发布 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
        elements.publishNote.append(link, ' · Pages 通常 1 分钟内更新');
      }
      showToast('内容已提交，GitHub Pages 通常会在 1 分钟内更新。', 'success', commitUrl);
    } finally {
      hideBusy();
    }
  }

  function renderAll() {
    renderContent();
  }

  async function loadSessionContent({ useBusy = true } = {}) {
    if (useBusy) showBusy('正在载入内容', '从 GitHub 读取 content.json…');
    try {
      const remote = await readRemoteContent();
      state.content = remote.content;
      state.sha = remote.sha;
      state.baseSnapshot = JSON.stringify(remote.content);
      clearPendingImages();
      renderAll();
      setSyncState('synced', '已同步');
    } finally {
      if (useBusy) hideBusy();
    }
  }

  async function connect(token) {
    state.token = token;
    await verifyRepository();
  }

  function showStudio() {
    elements.loginView.hidden = true;
    elements.studio.hidden = false;
    switchView(VIEW_NAMES.has(location.hash.slice(1)) ? location.hash.slice(1) : 'home');
    window.scrollTo(0, 0);
  }

  function showLogin() {
    elements.studio.hidden = true;
    elements.loginView.hidden = false;
    elements.tokenInput.value = '';
    elements.tokenInput.focus();
  }

  function switchView(name, { scroll = false } = {}) {
    if (!VIEW_NAMES.has(name)) name = 'home';
    document.querySelectorAll('[data-view-target]').forEach(button => {
      const active = button.dataset.viewTarget === name;
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    document.querySelectorAll('[data-view]').forEach(view => {
      view.classList.toggle('active', view.dataset.view === name);
    });
    if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
    if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function confirmDiscardChanges() {
    return !isDirty() || window.confirm('当前有尚未保存的修改。确定要放弃这些修改吗？');
  }

  async function refreshContent() {
    if (!confirmDiscardChanges()) return;
    try {
      await loadSessionContent();
      showToast('已读取 GitHub 上的最新内容。');
    } catch (error) {
      showToast(explainApiError(error), 'error');
    }
  }

  function logout() {
    if (!confirmDiscardChanges()) return;
    sessionStorage.removeItem(TOKEN_KEY);
    state.token = '';
    state.content = null;
    state.sha = '';
    state.baseSnapshot = '';
    clearPendingImages();
    setLoginError('');
    showLogin();
  }

  async function restoreStoredSession() {
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (!token) {
      showLogin();
      return;
    }
    state.token = token;
    showBusy('正在恢复会话', '验证 GitHub 权限…');
    try {
      await verifyRepository();
      updateBusy('正在读取网站内容…');
      await loadSessionContent({ useBusy: false });
      showStudio();
    } catch (error) {
      sessionStorage.removeItem(TOKEN_KEY);
      state.token = '';
      showLogin();
      setLoginError(`上一会话未能恢复：${explainApiError(error)}`);
    } finally {
      hideBusy();
    }
  }

  function bindEvents() {
    elements.loginForm.addEventListener('submit', async event => {
      event.preventDefault();
      const token = elements.tokenInput.value.trim();
      if (!token) {
        setLoginError('请输入 GitHub Token。');
        return;
      }
      setLoginError('');
      setLoginBusy(true);
      state.token = token;
      try {
        await verifyRepository();
        await loadSessionContent();
        sessionStorage.setItem(TOKEN_KEY, token);
        elements.tokenInput.value = '';
        showStudio();
      } catch (error) {
        state.token = '';
        setLoginError(explainApiError(error));
      } finally {
        setLoginBusy(false);
      }
    });

    elements.toggleToken.addEventListener('click', () => {
      const show = elements.tokenInput.type === 'password';
      elements.tokenInput.type = show ? 'text' : 'password';
      elements.toggleToken.setAttribute('aria-label', show ? '隐藏 Token' : '显示 Token');
      elements.toggleToken.title = show ? '隐藏 Token' : '显示 Token';
    });

    document.addEventListener('input', event => {
      const field = event.target.closest('[data-path]');
      if (!field || !state.content) return;
      setByPath(state.content, field.dataset.path, field.value);
      const card = field.closest('.editor-card');
      if (card && field.dataset.path.endsWith('.name')) {
        card.querySelector('.editor-card-title strong').textContent = field.value || '未命名栏目';
      }
      if (card && field.dataset.path.endsWith('.label')) {
        card.querySelector('.editor-card-title strong').textContent = field.value || '未命名平台';
      }
      updateDirtyState();
    });

    document.querySelectorAll('[data-view-target]').forEach(button => {
      button.addEventListener('click', () => switchView(button.dataset.viewTarget, { scroll: true }));
    });
    window.addEventListener('hashchange', () => {
      if (!elements.studio.hidden) switchView(location.hash.slice(1));
    });

    document.addEventListener('click', event => {
      const picker = event.target.closest('[data-image-pick]');
      if (!picker) return;
      picker.closest('.image-control').querySelector('[data-image-input]').click();
    });

    document.addEventListener('change', event => {
      const input = event.target.closest('[data-image-input]');
      if (!input) return;
      const control = input.closest('.image-control');
      handleImageSelection(control.dataset.imageScope, control.dataset.imageKey, input.files?.[0]);
      input.value = '';
    });

    document.addEventListener('dragover', event => {
      const control = event.target.closest('.image-control');
      if (!control) return;
      event.preventDefault();
      control.style.outline = '2px solid rgba(0, 102, 204, 0.35)';
    });
    document.addEventListener('dragleave', event => {
      const control = event.target.closest('.image-control');
      if (control && !control.contains(event.relatedTarget)) control.style.outline = '';
    });
    document.addEventListener('drop', event => {
      const control = event.target.closest('.image-control');
      if (!control) return;
      event.preventDefault();
      control.style.outline = '';
      handleImageSelection(control.dataset.imageScope, control.dataset.imageKey, event.dataTransfer?.files?.[0]);
    });

    elements.saveButton.addEventListener('click', async () => {
      elements.saveButton.disabled = true;
      try {
        await publishContent();
      } catch (error) {
        setSyncState('error', '发布失败');
        showToast(explainApiError(error), 'error');
      } finally {
        elements.saveButton.disabled = false;
      }
    });

    elements.refreshButton.addEventListener('click', refreshContent);
    elements.logoutButton.addEventListener('click', logout);

    document.addEventListener('keydown', event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && !elements.studio.hidden) {
        event.preventDefault();
        if (!elements.saveButton.disabled) elements.saveButton.click();
      }
    });

    window.addEventListener('beforeunload', event => {
      if (!isDirty()) return;
      event.preventDefault();
      event.returnValue = '';
    });
  }

  bindEvents();
  restoreStoredSession();
})();
