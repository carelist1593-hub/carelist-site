/* 케어리스트 홈페이지 — 관리자 인라인 직접 편집 모드 (index.html?edit=1 일 때만 동적 로드)
   - 오직 carelist1593@gmail.com Supabase 로그인 세션(세션 토큰을 서버 /auth/v1/user 로 검증)일 때만 활성화
   - 글자: [data-edit-key] 요소 클릭 → 그 자리에서 contenteditable 편집
   - 사진: [data-edit-img] 요소에 마우스 올리면 '사진 교체' / '숨기기·복구' 버튼
   - 저장: Supabase site_settings(id='main').data.inlineOverrides 로 merge (RLS public.is_admin() 보호)
   - 사진 업로드: Supabase Storage post-images/site-assets/... (관리자만 업로드 RLS)
*/
(function () {
  'use strict';

  var ADMIN_EMAIL = 'carelist1593@gmail.com';
  var SESSION_KEY = 'carelist_admin_session_v1';
  var STYLE_ID = 'cel-inline-editor-style';
  var TOOLBAR_ID = 'cel-toolbar';
  var IMG_BAR_ID = 'cel-img-bar';
  var TOAST_ID = 'cel-toast';
  var BLOCKED_ID = 'cel-blocked';

  var cfg = window.CARELIST_BOARD_CONFIG || {};
  var SB_URL = String(cfg.supabaseUrl || '').replace(/\/+$/, '');
  var SB_KEY = cfg.supabaseAnonKey || '';
  var BUCKET = cfg.storageBucket || 'post-images';
  var USE_SUPABASE = cfg.mode === 'supabase' && !!SB_URL && !!SB_KEY;

  var ctx = {
    config: null,
    base: { text: {}, images: {} },
    session: null,
    email: '',
    active: false,
    editingEl: null,
    hoverImg: null,
    barHideTimer: 0,
    saving: false,
    uploading: false
  };

  var saved = { textOverrides: {}, imageOverrides: {}, hiddenImages: {} };
  var state = { textOverrides: {}, imageOverrides: {}, hiddenImages: {} };

  function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function clone(o) { return JSON.parse(JSON.stringify(o || {})); }
  function $(id) { return document.getElementById(id); }

  // ---------- Supabase 세션 ----------
  function readSession() {
    var raw = null;
    try { raw = sessionStorage.getItem(SESSION_KEY); } catch (_) {}
    if (!raw) { try { raw = localStorage.getItem(SESSION_KEY); } catch (_) {} }
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (_) { return null; }
  }

  function writeSession(sess) {
    var s = JSON.stringify(sess);
    try {
      if (sessionStorage.getItem(SESSION_KEY)) sessionStorage.setItem(SESSION_KEY, s);
      if (localStorage.getItem(SESSION_KEY)) localStorage.setItem(SESSION_KEY, s);
      if (!sessionStorage.getItem(SESSION_KEY) && !localStorage.getItem(SESSION_KEY)) sessionStorage.setItem(SESSION_KEY, s);
    } catch (_) {}
  }

  function clearInvalidSession() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (_) {}
    try { localStorage.removeItem(SESSION_KEY); } catch (_) {}
  }

  async function fetchUser(accessToken) {
    return fetch(SB_URL + '/auth/v1/user', {
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + accessToken }
    });
  }

  async function verifySession() {
    if (!USE_SUPABASE) return { ok: false, reason: 'no_supabase' };
    var sess = readSession();
    if (!sess || !sess.access_token) return { ok: false, reason: 'no_session' };
    var res = null;
    try { res = await fetchUser(sess.access_token); } catch (_) { return { ok: false, reason: 'network' }; }
    if (res.status === 401 && sess.refresh_token) {
      try {
        var rr = await fetch(SB_URL + '/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: sess.refresh_token })
        });
        if (rr.ok) {
          var d = await rr.json();
          if (d && d.access_token) {
            sess = {
              access_token: d.access_token,
              refresh_token: d.refresh_token || sess.refresh_token,
              expires_at: Date.now() + ((d.expires_in || 3600) * 1000)
            };
            writeSession(sess);
            res = await fetchUser(sess.access_token);
          }
        }
      } catch (_) {}
    }
    if (!res || !res.ok) return { ok: false, reason: 'invalid_session' };
    var user = null;
    try { user = await res.json(); } catch (_) {}
    var email = user && user.email ? String(user.email).toLowerCase() : '';
    if (email !== ADMIN_EMAIL) return { ok: false, reason: 'not_admin', email: email };
    return { ok: true, session: sess, email: email };
  }

  async function authedFetch(path, options) {
    options = options || {};
    var headers = Object.assign({
      apikey: SB_KEY,
      Authorization: 'Bearer ' + (ctx.session ? ctx.session.access_token : '')
    }, options.headers || {});
    var res = await fetch(SB_URL + path, Object.assign({}, options, { headers: headers }));
    if (res.status === 401 && ctx.session && ctx.session.refresh_token) {
      try {
        var rr = await fetch(SB_URL + '/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: ctx.session.refresh_token })
        });
        if (rr.ok) {
          var d = await rr.json();
          if (d && d.access_token) {
            ctx.session = {
              access_token: d.access_token,
              refresh_token: d.refresh_token || ctx.session.refresh_token,
              expires_at: Date.now() + ((d.expires_in || 3600) * 1000)
            };
            writeSession(ctx.session);
            headers.Authorization = 'Bearer ' + ctx.session.access_token;
            res = await fetch(SB_URL + path, Object.assign({}, options, { headers: headers }));
          }
        }
      } catch (_) {}
    }
    return res;
  }

  // ---------- 문자/토스트 도우미 ----------
  function toast(msg, ms) {
    var el = $(TOAST_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = TOAST_ID;
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('is-show');
    window.clearTimeout(toast._t);
    toast._t = window.setTimeout(function () { el.classList.remove('is-show'); }, ms || 3200);
  }

  function sanitizeHtml(html) {
    if (typeof window.sanitizeInlineHtml === 'function') return window.sanitizeInlineHtml(html);
    return String(html == null ? '' : html)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function syncGlobals() {
    window.CARELIST_INLINE_OVERRIDES = {
      textOverrides: clone(state.textOverrides),
      imageOverrides: clone(state.imageOverrides),
      hiddenImages: clone(state.hiddenImages)
    };
  }

  function countChanges() {
    var n = 0;
    var keys = {};
    Object.keys(state.textOverrides).forEach(function (k) { keys[k] = 1; });
    Object.keys(saved.textOverrides).forEach(function (k) { keys[k] = 1; });
    Object.keys(keys).forEach(function (k) {
      var a = hasOwn(state.textOverrides, k) ? state.textOverrides[k] : null;
      var b = hasOwn(saved.textOverrides, k) ? saved.textOverrides[k] : null;
      if (a !== b) n++;
    });
    var ikeys = {};
    Object.keys(state.imageOverrides).forEach(function (k) { ikeys[k] = 1; });
    Object.keys(saved.imageOverrides).forEach(function (k) { ikeys[k] = 1; });
    Object.keys(ikeys).forEach(function (k) {
      var a = hasOwn(state.imageOverrides, k) ? state.imageOverrides[k] : '';
      var b = hasOwn(saved.imageOverrides, k) ? saved.imageOverrides[k] : '';
      if (a !== b) n++;
    });
    var hkeys = {};
    Object.keys(state.hiddenImages).forEach(function (k) { hkeys[k] = 1; });
    Object.keys(saved.hiddenImages).forEach(function (k) { hkeys[k] = 1; });
    Object.keys(hkeys).forEach(function (k) {
      if (!!state.hiddenImages[k] !== !!saved.hiddenImages[k]) n++;
    });
    return n;
  }

  function updateBadge() {
    var n = countChanges();
    var el = $('cel-change-count');
    if (el) el.textContent = '변경 ' + n + '개';
    var btn = $('cel-save-btn');
    if (btn && !ctx.saving) {
      btn.textContent = n > 0 ? ('저장하기 (' + n + '개 · 실사이트 반영)') : '저장하기 (실사이트 반영)';
      btn.classList.toggle('is-dirty', n > 0);
    }
  }

  // ---------- 화면에 작업 상태 반영 ----------
  function renderAllFromState() {
    syncGlobals();
    if (typeof window.applyInlineOverridesTo === 'function') window.applyInlineOverridesTo(document);
    var base = ctx.base || { text: {}, images: {} };
    // 오버라이드가 제거된 글자는 기본값으로 되돌림
    document.querySelectorAll('[data-edit-key]').forEach(function (el) {
      var k = el.getAttribute('data-edit-key');
      if (!hasOwn(state.textOverrides, k)) {
        if (base.text && hasOwn(base.text, k) && el.innerHTML !== base.text[k]) el.innerHTML = base.text[k];
      }
    });
    document.querySelectorAll('[data-edit-img]').forEach(function (el) {
      var k = el.getAttribute('data-edit-img');
      if (!hasOwn(state.imageOverrides, k) && base.images && base.images[k] && el.getAttribute('src') !== base.images[k]) {
        el.setAttribute('src', base.images[k]);
      }
      el.classList.toggle('cel-hidden', !!state.hiddenImages[k]);
      if (ctx.hoverImg === el) updateImgBar();
    });
    updateBadge();
  }

  // ---------- 글자 인라인 편집 ----------
  function placeCaretAtEnd(el) {
    try {
      var range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (_) {}
  }

  function insertBr() {
    try {
      if (document.queryCommandSupported && document.queryCommandSupported('insertHTML')) {
        document.execCommand('insertHTML', false, '<br>');
        return;
      }
    } catch (_) {}
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    var range = sel.getRangeAt(0);
    range.deleteContents();
    var br = document.createElement('br');
    range.insertNode(br);
    range.setStartAfter(br);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function commitText(el) {
    if (!el) return;
    var key = el.getAttribute('data-edit-key');
    if (!key) return;
    var cleaned = sanitizeHtml(el.innerHTML);
    var baseHtml = ctx.base && ctx.base.text ? ctx.base.text[key] : null;
    if (baseHtml != null && cleaned === baseHtml) delete state.textOverrides[key];
    else state.textOverrides[key] = cleaned;
    if (el.innerHTML !== cleaned) el.innerHTML = cleaned;
    syncGlobals();
    updateBadge();
  }

  function startEdit(el) {
    if (!ctx.active || !el || ctx.editingEl === el) return;
    if (ctx.editingEl) finishEdit(ctx.editingEl);
    ctx.editingEl = el;
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('spellcheck', 'false');
    el.classList.add('cel-editing-now');
    try { el.focus({ preventScroll: true }); } catch (_) { el.focus(); }
    placeCaretAtEnd(el);
  }

  function finishEdit(el) {
    if (!el) return;
    if (ctx.editingEl === el) ctx.editingEl = null;
    el.removeAttribute('contenteditable');
    el.removeAttribute('spellcheck');
    el.classList.remove('cel-editing-now');
    commitText(el);
  }

  function cancelEdit(el, originalHtml) {
    if (!el) return;
    el.innerHTML = originalHtml;
    if (ctx.editingEl === el) ctx.editingEl = null;
    el.removeAttribute('contenteditable');
    el.removeAttribute('spellcheck');
    el.classList.remove('cel-editing-now');
  }

  function onDocClickCapture(e) {
    if (!ctx.active) return;
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('#' + TOOLBAR_ID) || t.closest('#' + IMG_BAR_ID) || t.closest('#' + TOAST_ID) || t.closest('#' + BLOCKED_ID)) return;
    var editEl = t.closest('[data-edit-key]');
    if (!editEl) {
      // 터치 기기에서도 사진을 탭하면 교체/숨기기 버튼이 뜨도록
      var imgEl = t.closest('[data-edit-img]');
      if (imgEl) { showImgBar(imgEl); return; }
      if (ctx.hoverImg) {
        ctx.hoverImg = null;
        var bar = $(IMG_BAR_ID);
        if (bar) bar.classList.remove('is-show');
      }
      return;
    }
    // 이미 편집 중인 요소 내부 클릭은 기본 동작(캐럿 이동) 허용
    if (ctx.editingEl && (ctx.editingEl === editEl || ctx.editingEl.contains(t))) return;
    e.preventDefault();
    e.stopPropagation();
    startEdit(editEl);
  }

  function onDocInput(e) {
    if (!ctx.active || !ctx.editingEl) return;
    if (e.target !== ctx.editingEl) return;
    commitText(ctx.editingEl);
  }

  function onDocFocusOut(e) {
    if (!ctx.active || !ctx.editingEl) return;
    if (e.target !== ctx.editingEl) return;
    finishEdit(ctx.editingEl);
  }

  function onDocKeyDown(e) {
    if (!ctx.active || !ctx.editingEl) return;
    var el = ctx.editingEl;
    if (e.target !== el) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      var key = el.getAttribute('data-edit-key');
      var prev = hasOwn(saved.textOverrides, key) ? saved.textOverrides[key] : (ctx.base.text && ctx.base.text[key] != null ? ctx.base.text[key] : '');
      el.innerHTML = sanitizeHtml(prev);
      if (hasOwn(saved.textOverrides, key)) state.textOverrides[key] = saved.textOverrides[key];
      else delete state.textOverrides[key];
      el.blur();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) insertBr();
      else el.blur();
    }
  }

  function onDocPaste(e) {
    if (!ctx.active || !ctx.editingEl) return;
    if (e.target !== ctx.editingEl) return;
    e.preventDefault();
    var text = (e.clipboardData && e.clipboardData.getData('text/plain')) || '';
    text = text.replace(/\r\n/g, '\n').replace(/\n/g, ' ');
    try { document.execCommand('insertText', false, text); } catch (_) {}
  }

  // ---------- 사진 교체 / 숨김 ----------
  function updateImgBar() {
    var bar = $(IMG_BAR_ID);
    var img = ctx.hoverImg;
    if (!bar || !img) return;
    var key = img.getAttribute('data-edit-img');
    var isHidden = !!state.hiddenImages[key];
    var hideBtn = bar.querySelector('[data-cel-act="hide"]');
    if (hideBtn) hideBtn.textContent = isHidden ? '복구' : '숨기기';
    var repBtn = bar.querySelector('[data-cel-act="replace"]');
    if (repBtn) {
      repBtn.disabled = ctx.uploading;
      repBtn.textContent = ctx.uploading ? '업로드 중…' : '사진 교체';
    }
    var r = img.getBoundingClientRect();
    var bw = bar.offsetWidth || 190;
    var left = Math.min(Math.max(8, r.right - bw - 8), window.innerWidth - bw - 8);
    var top = Math.max(8, r.top + 8);
    if (r.bottom < 8) top = 8;
    bar.style.left = left + 'px';
    bar.style.top = top + 'px';
  }

  function showImgBar(img) {
    var bar = $(IMG_BAR_ID);
    if (!bar) return;
    window.clearTimeout(ctx.barHideTimer);
    ctx.hoverImg = img;
    updateImgBar();
    bar.classList.add('is-show');
  }

  function scheduleHideImgBar() {
    window.clearTimeout(ctx.barHideTimer);
    ctx.barHideTimer = window.setTimeout(function () {
      ctx.hoverImg = null;
      var bar = $(IMG_BAR_ID);
      if (bar) bar.classList.remove('is-show');
    }, 220);
  }

  function onDocMouseOver(e) {
    if (!ctx.active) return;
    var t = e.target;
    if (!t || !t.closest) return;
    var bar = $(IMG_BAR_ID);
    if (bar && bar.contains(t)) { window.clearTimeout(ctx.barHideTimer); return; }
    var img = t.closest('[data-edit-img]');
    if (img && !img.closest('#' + TOOLBAR_ID)) {
      if (ctx.hoverImg !== img) showImgBar(img);
      else window.clearTimeout(ctx.barHideTimer);
    } else if (ctx.hoverImg) {
      scheduleHideImgBar();
    }
  }

  function resizeImageToBlob(file, maxSide, quality) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          var scale = Math.min(1, maxSide / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * scale));
          var ch = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          var g = canvas.getContext('2d');
          g.fillStyle = '#FFFFFF';
          g.fillRect(0, 0, cw, ch);
          g.drawImage(img, 0, 0, cw, ch);
          URL.revokeObjectURL(url);
          canvas.toBlob(function (blob) {
            if (blob) resolve(blob);
            else reject(new Error('이미지를 변환하지 못했어요.'));
          }, 'image/jpeg', quality);
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('이미지 파일을 읽지 못했어요.'));
      };
      img.src = url;
    });
  }

  async function uploadImage(blob, origName) {
    var safe = String(origName || 'site-image.jpg').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40) || 'site-image';
    var path = 'site-assets/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '-' + safe + '.jpg';
    var res = await authedFetch('/storage/v1/object/' + encodeURIComponent(BUCKET) + '/' + encodeURI(path), {
      method: 'POST',
      headers: {
        'Content-Type': blob.type || 'image/jpeg',
        'x-upsert': 'true',
        'cache-control': '3600'
      },
      body: blob
    });
    if (!res.ok) {
      var t = '';
      try { t = await res.text(); } catch (_) {}
      if (res.status === 401 || res.status === 403) throw new Error('관리자 로그인 세션이 만료됐거나 권한이 없어요. admin.html에서 다시 로그인해 주세요.');
      throw new Error('사진 업로드에 실패했어요. (' + res.status + ') ' + t.slice(0, 100));
    }
    return SB_URL + '/storage/v1/object/public/' + encodeURIComponent(BUCKET) + '/' + encodeURI(path);
  }

  function ensureFileInput() {
    var inp = $('cel-file-input');
    if (!inp) {
      inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'image/*';
      inp.id = 'cel-file-input';
      inp.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
      document.body.appendChild(inp);
    }
    return inp;
  }

  function pickReplacementImage(img) {
    if (ctx.uploading) return;
    var inp = ensureFileInput();
    inp.value = '';
    inp.onchange = async function () {
      var file = inp.files && inp.files[0];
      if (!file) return;
      var key = img.getAttribute('data-edit-img');
      ctx.uploading = true;
      updateImgBar();
      try {
        var blob = await resizeImageToBlob(file, 1600, 0.85);
        var url = await uploadImage(blob, file.name);
        state.imageOverrides[key] = url;
        delete state.hiddenImages[key];
        img.setAttribute('src', url);
        img.classList.remove('cel-hidden');
        ctx.uploading = false;
        syncGlobals();
        updateBadge();
        updateImgBar();
        toast('사진을 바꿨어요. 아래 “저장하기”를 누르면 실사이트에 반영됩니다.');
      } catch (err) {
        ctx.uploading = false;
        updateImgBar();
        toast(err && err.message ? err.message : '사진을 바꾸지 못했어요.', 4200);
      }
    };
    inp.click();
  }

  function toggleHidden(img) {
    var key = img.getAttribute('data-edit-img');
    if (state.hiddenImages[key]) delete state.hiddenImages[key];
    else state.hiddenImages[key] = true;
    img.classList.toggle('cel-hidden', !!state.hiddenImages[key]);
    syncGlobals();
    updateBadge();
    updateImgBar();
    toast(state.hiddenImages[key] ? '사진을 숨겼어요. “저장하기”를 누르면 실사이트에서 빠집니다.' : '사진을 다시 보이게 했어요.');
  }

  // ---------- 저장 / 되돌리기 / 나가기 ----------
  async function saveAll() {
    if (ctx.saving) return;
    if (ctx.editingEl) finishEdit(ctx.editingEl);
    var n = countChanges();
    if (n === 0) { toast('저장할 변경이 없어요.'); return; }
    if (!USE_SUPABASE) { toast('Supabase 연결 설정이 없어 저장할 수 없어요.', 4000); return; }
    ctx.saving = true;
    var btn = $('cel-save-btn');
    if (btn) { btn.disabled = true; btn.textContent = '저장 중…'; }
    try {
      // 최신 site_settings 를 다시 읽어 기존 설정(가격표·히어로 문구 등)을 보존한 채 inlineOverrides 만 merge
      var getRes = await authedFetch('/rest/v1/site_settings?id=eq.main&select=data');
      if (!getRes.ok) throw new Error('설정을 불러오지 못했어요. (' + getRes.status + ')');
      var rows = await getRes.json();
      var data = (rows && rows[0] && rows[0].data && typeof rows[0].data === 'object') ? clone(rows[0].data) : {};
      data.id = 'main';
      data.inlineOverrides = {
        textOverrides: clone(state.textOverrides),
        imageOverrides: clone(state.imageOverrides),
        hiddenImages: clone(state.hiddenImages),
        updatedAt: new Date().toISOString()
      };
      var res = await authedFetch('/rest/v1/site_settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({ id: 'main', data: data, updated_at: new Date().toISOString() })
      });
      if (!res.ok) {
        var t = '';
        try { t = await res.text(); } catch (_) {}
        if (res.status === 401 || res.status === 403) throw new Error('관리자 로그인 세션이 만료됐거나 권한이 없어요. admin.html에서 다시 로그인해 주세요.');
        throw new Error('저장하지 못했어요. (' + res.status + ') ' + t.slice(0, 140));
      }
      saved = {
        textOverrides: clone(state.textOverrides),
        imageOverrides: clone(state.imageOverrides),
        hiddenImages: clone(state.hiddenImages)
      };
      toast('저장했어요! 실사이트(care-list.com)에 바로 반영됩니다.', 3600);
      renderAllFromState();
    } catch (err) {
      toast(err && err.message ? err.message : '저장하지 못했어요.', 4600);
    } finally {
      ctx.saving = false;
      if (btn) btn.disabled = false;
      updateBadge();
    }
  }

  function revertAll() {
    if (ctx.saving) return;
    if (ctx.editingEl) finishEdit(ctx.editingEl);
    var n = countChanges();
    if (n === 0) { toast('되돌릴 변경이 없어요.'); return; }
    if (!window.confirm('저장하지 않은 변경 ' + n + '개를 모두 되돌릴까요?')) return;
    state = {
      textOverrides: clone(saved.textOverrides),
      imageOverrides: clone(saved.imageOverrides),
      hiddenImages: clone(saved.hiddenImages)
    };
    renderAllFromState();
    toast('저장된 상태로 되돌렸어요.');
  }

  function exitEditor() {
    if (ctx.saving) return;
    if (ctx.editingEl) finishEdit(ctx.editingEl);
    var n = countChanges();
    if (n > 0 && !window.confirm('저장하지 않은 변경 ' + n + '개가 사라져요. 편집을 나갈까요?')) return;
    ctx.active = false;
    try {
      var u = new URL(location.href);
      u.searchParams.delete('edit');
      location.href = u.pathname + (u.search ? u.search : '');
    } catch (_) {
      location.href = location.pathname;
    }
  }

  // ---------- 스타일 / UI ----------
  function injectStyle() {
    if ($(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      'body.cel-editing { padding-top: 56px !important; }',
      'body.cel-editing [data-edit-key] { cursor: text; }',
      'body.cel-editing [data-edit-key]:hover { outline: 2px dashed rgba(11,127,110,0.85); outline-offset: 3px; }',
      'body.cel-editing [data-edit-key].cel-editing-now { outline: 2px solid #0B7F6E !important; background: rgba(11,127,110,0.06); box-shadow: 0 0 0 4px rgba(11,127,110,0.14); }',
      'body.cel-editing [data-edit-img] { cursor: pointer; }',
      'body.cel-editing [data-edit-img]:hover { outline: 3px dashed rgba(11,127,110,0.85); outline-offset: -3px; }',
      'body.cel-editing .topbar { top: 56px !important; }',
      '#' + TOOLBAR_ID + ' { position: fixed; top: 0; left: 0; right: 0; z-index: 100090; min-height: 56px; display: flex; align-items: center; gap: 10px; padding: 8px 12px; background: #073B33; color: #FFFFFF; font-family: Pretendard, "Pretendard Variable", system-ui, -apple-system, "Segoe UI", sans-serif; box-shadow: 0 10px 26px -14px rgba(0,0,0,0.55); box-sizing: border-box; flex-wrap: wrap; }',
      '#' + TOOLBAR_ID + ' .cel-title { display: inline-flex; align-items: center; gap: 7px; font-size: 0.92rem; font-weight: 800; letter-spacing: -0.01em; white-space: nowrap; }',
      '#' + TOOLBAR_ID + ' .cel-dot { width: 9px; height: 9px; border-radius: 50%; background: #4FE0C4; box-shadow: 0 0 0 3px rgba(79,224,196,0.22); }',
      '#' + TOOLBAR_ID + ' .cel-count { font-size: 0.8rem; font-weight: 700; padding: 4px 9px; border-radius: 999px; background: rgba(255,255,255,0.12); white-space: nowrap; }',
      '#' + TOOLBAR_ID + ' .cel-spacer { flex: 1 1 auto; }',
      '#' + TOOLBAR_ID + ' button, #' + TOOLBAR_ID + ' a.cel-link { font: inherit; font-size: 0.82rem; font-weight: 700; border-radius: 10px; padding: 9px 12px; border: 1px solid rgba(255,255,255,0.22); background: rgba(255,255,255,0.08); color: #FFFFFF; cursor: pointer; text-decoration: none; white-space: nowrap; }',
      '#' + TOOLBAR_ID + ' button:hover, #' + TOOLBAR_ID + ' a.cel-link:hover { background: rgba(255,255,255,0.16); }',
      '#' + TOOLBAR_ID + ' #cel-save-btn { background: #34C7AB; border-color: #34C7AB; color: #04352D; font-weight: 800; }',
      '#' + TOOLBAR_ID + ' #cel-save-btn.is-dirty { background: #7BF0D8; border-color: #7BF0D8; }',
      '#' + TOOLBAR_ID + ' button:disabled { opacity: 0.6; cursor: default; }',
      '#' + IMG_BAR_ID + ' { position: fixed; z-index: 100080; display: none; gap: 6px; padding: 5px; border-radius: 12px; background: rgba(7,59,51,0.96); box-shadow: 0 12px 26px -12px rgba(0,0,0,0.6); font-family: Pretendard, "Pretendard Variable", system-ui, sans-serif; }',
      '#' + IMG_BAR_ID + '.is-show { display: flex; }',
      '#' + IMG_BAR_ID + ' button { font: inherit; font-size: 0.78rem; font-weight: 700; border: 1px solid rgba(255,255,255,0.24); background: rgba(255,255,255,0.1); color: #FFFFFF; border-radius: 8px; padding: 7px 10px; cursor: pointer; white-space: nowrap; }',
      '#' + IMG_BAR_ID + ' button:hover { background: rgba(255,255,255,0.2); }',
      '#' + IMG_BAR_ID + ' button[data-cel-act="replace"] { background: #34C7AB; border-color: #34C7AB; color: #04352D; }',
      '#' + IMG_BAR_ID + ' button:disabled { opacity: 0.6; cursor: default; }',
      '#' + TOAST_ID + ' { position: fixed; left: 50%; bottom: 24px; transform: translate(-50%, 14px); z-index: 100100; max-width: min(92vw, 460px); padding: 12px 16px; border-radius: 14px; background: rgba(17,28,26,0.95); color: #FFFFFF; font-family: Pretendard, system-ui, sans-serif; font-size: 0.86rem; font-weight: 600; line-height: 1.55; text-align: center; box-shadow: 0 18px 40px -16px rgba(6,36,30,0.6); opacity: 0; pointer-events: none; transition: opacity 0.18s ease, transform 0.18s ease; word-break: keep-all; }',
      '#' + TOAST_ID + '.is-show { opacity: 1; transform: translate(-50%, 0); }',
      '#' + BLOCKED_ID + ' { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 100100; display: flex; align-items: center; gap: 10px; max-width: min(94vw, 520px); padding: 13px 15px; border-radius: 14px; background: rgba(17,28,26,0.96); color: #FFFFFF; font-family: Pretendard, system-ui, sans-serif; font-size: 0.86rem; font-weight: 600; line-height: 1.5; box-shadow: 0 18px 40px -16px rgba(6,36,30,0.6); word-break: keep-all; }',
      '#' + BLOCKED_ID + ' a { flex-shrink: 0; padding: 8px 11px; border-radius: 9px; background: #34C7AB; color: #04352D; font-weight: 800; text-decoration: none; }',
      '#' + BLOCKED_ID + ' button { flex-shrink: 0; background: transparent; border: 1px solid rgba(255,255,255,0.3); color: #FFFFFF; border-radius: 9px; padding: 8px 10px; font: inherit; cursor: pointer; }'
    ].join('\n');
    document.head.appendChild(st);
  }

  function buildToolbar() {
    var bar = document.createElement('div');
    bar.id = TOOLBAR_ID;
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', '홈페이지 직접 편집 도구');
    bar.innerHTML = ''
      + '<span class="cel-title"><span class="cel-dot" aria-hidden="true"></span>직접 편집 모드</span>'
      + '<span class="cel-count" id="cel-change-count">변경 0개</span>'
      + '<span class="cel-spacer"></span>'
      + '<a class="cel-link" href="admin.html">관리자 페이지</a>'
      + '<button type="button" id="cel-revert-btn">되돌리기</button>'
      + '<button type="button" id="cel-exit-btn">나가기</button>'
      + '<button type="button" id="cel-save-btn">저장하기 (실사이트 반영)</button>';
    document.body.appendChild(bar);

    var imgBar = document.createElement('div');
    imgBar.id = IMG_BAR_ID;
    imgBar.innerHTML = ''
      + '<button type="button" data-cel-act="replace">사진 교체</button>'
      + '<button type="button" data-cel-act="hide">숨기기</button>';
    document.body.appendChild(imgBar);

    $('cel-save-btn').addEventListener('click', saveAll);
    $('cel-revert-btn').addEventListener('click', revertAll);
    $('cel-exit-btn').addEventListener('click', exitEditor);
    imgBar.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('button[data-cel-act]') : null;
      if (!btn || !ctx.hoverImg) return;
      e.preventDefault();
      e.stopPropagation();
      var act = btn.getAttribute('data-cel-act');
      if (act === 'replace') pickReplacementImage(ctx.hoverImg);
      else if (act === 'hide') toggleHidden(ctx.hoverImg);
    });
    imgBar.addEventListener('mouseenter', function () { window.clearTimeout(ctx.barHideTimer); });
    imgBar.addEventListener('mouseleave', function () { scheduleHideImgBar(); });
  }

  function showBlocked(reason) {
    // 비로그인 차단 안내 배너(#cel-blocked)도 스타일이 적용되도록 먼저 주입
    injectStyle();
    // 실패 시 ?edit=1 을 주소에서 지워 일반 보기로 전환 (편집 UI는 절대 만들지 않음)
    try {
      var u = new URL(location.href);
      u.searchParams.delete('edit');
      history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
    } catch (_) {}
    if ($(BLOCKED_ID)) return;
    var box = document.createElement('div');
    box.id = BLOCKED_ID;
    box.setAttribute('role', 'alert');
    box.innerHTML = '<span>홈페이지 직접 편집은 관리자(케어리스트) 로그인 후에만 사용할 수 있어요.</span>'
      + '<a href="admin.html">관리자 로그인</a>'
      + '<button type="button" aria-label="안내 닫기">닫기</button>';
    document.body.appendChild(box);
    box.querySelector('button').addEventListener('click', function () { box.remove(); });
    window.setTimeout(function () { if (box.parentNode) box.remove(); }, 10000);
  }

  async function activate(result) {
    ctx.session = result.session;
    ctx.email = result.email;
    ctx.active = true;
    saved = {
      textOverrides: clone(state.textOverrides),
      imageOverrides: clone(state.imageOverrides),
      hiddenImages: clone(state.hiddenImages)
    };
    injectStyle();
    document.body.classList.add('cel-editing');
    buildToolbar();

    document.addEventListener('click', onDocClickCapture, true);
    document.addEventListener('input', onDocInput, true);
    document.addEventListener('focusout', onDocFocusOut, true);
    document.addEventListener('keydown', onDocKeyDown, true);
    document.addEventListener('paste', onDocPaste, true);
    document.addEventListener('mouseover', onDocMouseOver, true);
    window.addEventListener('scroll', function () {
      if (ctx.hoverImg) updateImgBar();
    }, true);
    window.addEventListener('resize', function () {
      if (ctx.hoverImg) updateImgBar();
    });
    window.addEventListener('beforeunload', function (e) {
      if (ctx.active && countChanges() > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    updateBadge();
    toast('직접 편집 모드가 켜졌어요. 글자를 클릭해 고치고, 사진에 마우스를 올려 바꿔보세요.', 4200);
  }

  // ---------- 진입점 ----------
  async function init(options) {
    options = options || {};
    ctx.config = options.config || null;
    ctx.base = options.base || window.CARELIST_INLINE_BASE || { text: {}, images: {} };
    var ov = (options.config && options.config.inlineOverrides) || window.CARELIST_INLINE_OVERRIDES || {};
    var norm = typeof window.normalizeInlineOverrides === 'function'
      ? window.normalizeInlineOverrides(ov)
      : { textOverrides: ov.textOverrides || {}, imageOverrides: ov.imageOverrides || {}, hiddenImages: ov.hiddenImages || {} };
    state = {
      textOverrides: clone(norm.textOverrides),
      imageOverrides: clone(norm.imageOverrides),
      hiddenImages: clone(norm.hiddenImages)
    };

    var result;
    try { result = await verifySession(); } catch (_) { result = { ok: false, reason: 'network' }; }
    if (!result.ok) {
      showBlocked(result.reason);
      return;
    }
    await activate(result);
  }

  window.CarelistInlineEditor = { init: init };
})();
