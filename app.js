(() => {
  'use strict';

  const DIAGRAMS = window.DIAGRAMS || {};
  const META = window.STATIONS_META || { sections: [], subsections: [], examTickets: { rrs: [], ss: [] } };
  const QUESTIONS = window.QUESTIONS || [];
  const STUDY = window.STUDY_DATA || {};

  const LETTERS = ['А', 'Б', 'В', 'Г', 'Д', 'Е', 'Ж', 'З'];
  const CAT_INFO = {
    scheme: { label: 'Схема без названия', short: 'Угадай схему', ico: '🖼', cls: 'cat-scheme', ttCls: 'tt-scheme', desc: '46 схем из «экз гот» без названий · 6 вариантов' },
    tract:  { label: 'Тракт сигнала',      short: 'Угадай тракт', ico: '➡️', cls: 'cat-tract',  ttCls: 'tt-tract',  desc: 'Полные тракты ПРД/ПРМ, режимы и шлейфы' },
    block:  { label: 'Элемент схемы',      short: 'Угадай блоки', ico: '🧩', cls: 'cat-block',  ttCls: 'tt-block',  desc: 'За что отвечает каждый блок на схеме' },
    tth:    { label: 'ТТХ и состав',       short: 'Угадай ТТХ',   ico: '📊', cls: 'cat-tth',    ttCls: 'tt-tth',    desc: 'Частоты, мощности, скорости, состав, антенны' }
  };

  const PATH_BADGE = {
    tx:   { label: 'ПРД', cls: 'pp-tx' },
    rx:   { label: 'ПРМ', cls: 'pp-rx' },
    both: { label: 'Общий', cls: 'pp-both' },
    ctrl: { label: 'Упр./контр.', cls: 'pp-ctrl' },
    pwr:  { label: 'Питание', cls: 'pp-pwr' }
  };

  // ==================== TELEGRAM WEBAPP INTEGRATION ====================
  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  const canUseCloudStorage = !!(
    tg &&
    tg.CloudStorage &&
    typeof tg.CloudStorage.getItem === 'function' &&
    typeof tg.isVersionAtLeast === 'function' &&
    tg.isVersionAtLeast('6.9')
  );

  if (tg) {
    try {
      tg.ready();
      tg.expand();
      if (typeof tg.disableVerticalSwipes === 'function') {
        tg.disableVerticalSwipes();
      }
      if (tg.colorScheme === 'light') document.body.classList.add('tg-light');
      tg.onEvent('themeChanged', () => {
        document.body.classList.toggle('tg-light', tg.colorScheme === 'light');
      });
      tg.onEvent('viewportChanged', () => {
        if (tg.viewportStableHeight) {
          document.documentElement.style.setProperty('--tg-viewport-stable-height', tg.viewportStableHeight + 'px');
        }
      });
      if (tg.viewportStableHeight) {
        document.documentElement.style.setProperty('--tg-viewport-stable-height', tg.viewportStableHeight + 'px');
      }
    } catch (_) {}
  }

  function haptic(type) {
    if (!tg || !tg.HapticFeedback) return;
    try {
      if (type === 'success' || type === 'error' || type === 'warning') {
        tg.HapticFeedback.notificationOccurred(type);
      } else {
        tg.HapticFeedback.impactOccurred('light');
      }
    } catch (_) {}
  }

  // ==================== TRUE RANDOM FISHER-YATES SHUFFLE ====================
  function randomUint32() {
    if (window.crypto && window.crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      window.crypto.getRandomValues(buf);
      return buf[0];
    }
    return Math.floor(Math.random() * 0xffffffff);
  }

  function shuffleArray(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = randomUint32() % (i + 1);
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  // ==================== STORAGE (localStorage + Telegram CloudStorage per-user bitset sync) ====================
  const STORAGE_KEY = 'skrrss_exam_progress_v2';
  const CLOUD_KEY = 'skrrss_cloud_v3';

  function emptyProgress() {
    return {
      solved: {},
      mistakes: {},
      stats: { totalAnswered: 0, totalCorrect: 0, streak: 0, bestStreak: 0, ticketsDone: 0 },
      bwScheme: false
    };
  }
  let progress = emptyProgress();

  // Pack boolean map { q_1: true, ... } into compact base64 bitset (~175 bytes for all 1032+ questions!)
  function packIdMap(mapObj) {
    const maxN = QUESTIONS.length + 16;
    const bytes = new Uint8Array(Math.ceil(maxN / 8));
    for (const k of Object.keys(mapObj || {})) {
      if (!mapObj[k]) continue;
      const n = parseInt(k.replace('q_', ''), 10);
      if (n > 0 && n < maxN) bytes[n >> 3] |= (1 << (n & 7));
    }
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function unpackIdMap(b64) {
    const out = {};
    if (!b64 || typeof b64 !== 'string') return out;
    try {
      const bin = atob(b64);
      for (let i = 0; i < bin.length; i++) {
        const b = bin.charCodeAt(i);
        if (!b) continue;
        for (let bit = 0; bit < 8; bit++) {
          if (b & (1 << bit)) out[`q_${(i << 3) + bit}`] = true;
        }
      }
    } catch (_) {}
    return out;
  }

  function getUserStorageKey() {
    const uid = tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.id;
    return uid ? `${STORAGE_KEY}_u${uid}` : STORAGE_KEY;
  }

  function loadProgress() {
    const lsKey = getUserStorageKey();
    try {
      const raw = localStorage.getItem(lsKey) || localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          progress = {
            solved: parsed.solved || {},
            mistakes: parsed.mistakes || {},
            stats: Object.assign(emptyProgress().stats, parsed.stats || {}),
            bwScheme: !!parsed.bwScheme
          };
        }
      }
    } catch (_) {}
    if (canUseCloudStorage) {
      try {
        tg.CloudStorage.getItem(CLOUD_KEY, (err, val) => {
          if (!err && val) {
            try {
              const c = JSON.parse(val);
              if (c && typeof c === 'object') {
                const cSolved = unpackIdMap(c.s);
                const cMistakes = unpackIdMap(c.m);
                Object.assign(progress.solved, cSolved);
                Object.assign(progress.mistakes, cMistakes);
                for (const k of Object.keys(progress.solved)) delete progress.mistakes[k];
                if (c.st && (c.st.totalAnswered || 0) > (progress.stats.totalAnswered || 0)) {
                  progress.stats = Object.assign(emptyProgress().stats, c.st);
                }
                if (typeof c.bw === 'boolean') progress.bwScheme = c.bw;
                saveProgress(false);
                updateTopMistakesBadge();
                if (navStack.length && ROOT_TABS.has(navStack[navStack.length - 1].type)) {
                  renderCurrentView();
                }
              }
            } catch (_) {}
          }
        });
      } catch (_) {}
    }
  }

  function saveProgress(syncCloud = true) {
    const lsKey = getUserStorageKey();
    try {
      localStorage.setItem(lsKey, JSON.stringify(progress));
      if (syncCloud && canUseCloudStorage) {
        const compact = JSON.stringify({
          s: packIdMap(progress.solved),
          m: packIdMap(progress.mistakes),
          st: progress.stats,
          bw: progress.bwScheme
        });
        if (compact.length < 4000) {
          tg.CloudStorage.setItem(CLOUD_KEY, compact);
        }
      }
    } catch (_) {}
  }

  function recordAnswer(qId, isCorrect) {
    progress.stats.totalAnswered = (progress.stats.totalAnswered || 0) + 1;
    if (isCorrect) {
      progress.stats.totalCorrect = (progress.stats.totalCorrect || 0) + 1;
      progress.stats.streak = (progress.stats.streak || 0) + 1;
      if (progress.stats.streak > (progress.stats.bestStreak || 0)) {
        progress.stats.bestStreak = progress.stats.streak;
      }
      if (qId) {
        progress.solved[qId] = true;
        delete progress.mistakes[qId];
      }
    } else {
      progress.stats.streak = 0;
      if (qId) progress.mistakes[qId] = true;
    }
    saveProgress();
    updateTopMistakesBadge();
  }

  // ==================== DOM & NAVIGATION ====================
  const appEl = document.getElementById('app');
  const screenEl = document.getElementById('screen');
  const bottomNav = document.getElementById('bottomNav');
  const btnBack = document.getElementById('btnBack');
  const topbarTitle = document.getElementById('topbarTitle');
  const topbarSub = document.getElementById('topbarSub');
  const btnMistakesTop = document.getElementById('btnMistakesTop');
  const mistakesTopCount = document.getElementById('mistakesTopCount');

  const ROOT_TABS = new Set(['home', 'study', 'examMenu', 'stats']);
  const navStack = [];

  function syncBottomNav(viewType) {
    const hideNav = viewType === 'quiz';
    bottomNav.classList.toggle('hidden', hideNav);
    appEl.classList.toggle('no-bnav', hideNav);
    let activeTab = 'home';
    if (viewType === 'study' || viewType === 'studyDetail') activeTab = 'study';
    else if (viewType === 'examMenu') activeTab = 'examMenu';
    else if (viewType === 'stats') activeTab = 'stats';
    bottomNav.querySelectorAll('.bnav-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === activeTab);
    });
  }

  function setHeader(title, sub, showBack) {
    topbarTitle.textContent = title;
    topbarSub.textContent = sub || '';
    btnBack.classList.toggle('hidden', !showBack);
    if (tg && tg.BackButton && typeof tg.isVersionAtLeast === 'function' && tg.isVersionAtLeast('6.1')) {
      try {
        if (showBack) tg.BackButton.show();
        else tg.BackButton.hide();
      } catch (_) {}
    }
  }

  function updateTopMistakesBadge() {
    const cnt = Object.keys(progress.mistakes).length;
    mistakesTopCount.textContent = String(cnt);
    btnMistakesTop.classList.toggle('hidden', cnt === 0);
  }

  function scrollTop(smooth = false) {
    try {
      appEl.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'instant' });
    } catch (_) {
      appEl.scrollTop = 0;
    }
    window.scrollTo(0, 0);
  }

  function switchRootTab(tab) {
    navStack.length = 0;
    if (tab === 'home') navStack.push({ type: 'home' });
    else if (tab === 'study') navStack.push({ type: 'study', sec: 'rrs', query: '' });
    else if (tab === 'examMenu') navStack.push({ type: 'examMenu', tab: 'rrs' });
    else if (tab === 'stats') navStack.push({ type: 'stats', confirmReset: false });
    renderCurrentView();
    scrollTop(false);
  }

  function pushView(viewObj) {
    navStack.push(viewObj);
    renderCurrentView();
    scrollTop(false);
  }

  function popView() {
    if (navStack.length > 1) {
      navStack.pop();
      renderCurrentView();
      scrollTop(false);
    } else {
      switchRootTab('home');
    }
  }

  bottomNav.querySelectorAll('.bnav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      haptic('tap');
      switchRootTab(btn.dataset.tab);
    });
  });

  btnBack.addEventListener('click', () => { haptic('tap'); popView(); });
  if (tg && tg.BackButton && typeof tg.isVersionAtLeast === 'function' && tg.isVersionAtLeast('6.1')) {
    try { tg.BackButton.onClick(() => { haptic('tap'); popView(); }); } catch (_) {}
  }
  btnMistakesTop.addEventListener('click', () => {
    haptic('tap');
    startMistakesQuiz();
  });

  // ==================== DIAGRAM IMAGE & ZOOM MODAL ====================
  function createDiagramImg(diagKey, examBw = false) {
    const entry = DIAGRAMS[diagKey];
    if (!entry) return null;
    const img = document.createElement('img');
    img.src = entry.src;
    img.alt = 'Структурная схема';
    img.className = 'diagram-img' + (examBw ? ' exam-bw' : '');
    img.draggable = false;
    return img;
  }

  const zoomModal = document.getElementById('zoomModal');
  const zoomTitle = document.getElementById('zoomTitle');
  const zoomStage = document.getElementById('zoomStage');
  const zoomInner = document.getElementById('zoomInner');
  const zoomPct = document.getElementById('zoomPct');
  let zState = { scale: 1, x: 0, y: 0, dragging: false, sx: 0, sy: 0, ox: 0, oy: 0, pinchDist: 0, pinchScale: 1 };

  function applyZoomTransform() {
    zoomInner.style.transform = `translate(${zState.x}px, ${zState.y}px) scale(${zState.scale})`;
    zoomPct.textContent = `${Math.round(zState.scale * 100)}%`;
  }

  function openZoomModal(diagKey, title, examBw = false) {
    const img = createDiagramImg(diagKey, examBw);
    if (!img) return;
    zoomTitle.textContent = title || 'Структурная схема';
    zoomInner.innerHTML = '';
    zoomInner.appendChild(img);
    zState = { scale: 1, x: 0, y: 0, dragging: false, sx: 0, sy: 0, ox: 0, oy: 0, pinchDist: 0, pinchScale: 1 };
    applyZoomTransform();
    zoomModal.classList.remove('hidden');
  }

  function closeZoomModal() {
    zoomModal.classList.add('hidden');
    zoomInner.innerHTML = '';
  }

  document.getElementById('zoomClose').addEventListener('click', closeZoomModal);
  document.getElementById('zoomIn').addEventListener('click', () => {
    zState.scale = Math.min(5, +(zState.scale + 0.45).toFixed(2));
    applyZoomTransform();
  });
  document.getElementById('zoomOut').addEventListener('click', () => {
    zState.scale = Math.max(0.6, +(zState.scale - 0.35).toFixed(2));
    applyZoomTransform();
  });
  document.getElementById('zoomReset').addEventListener('click', () => {
    zState.scale = 1; zState.x = 0; zState.y = 0;
    applyZoomTransform();
  });

  zoomStage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    zState.scale = Math.max(0.6, Math.min(5, +(zState.scale + delta).toFixed(2)));
    applyZoomTransform();
  }, { passive: false });

  zoomStage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return;
    zState.dragging = true;
    zState.sx = e.clientX; zState.sy = e.clientY;
    zState.ox = zState.x; zState.oy = zState.y;
    zoomStage.setPointerCapture(e.pointerId);
  });
  zoomStage.addEventListener('pointermove', (e) => {
    if (!zState.dragging || e.pointerType === 'touch') return;
    zState.x = zState.ox + (e.clientX - zState.sx);
    zState.y = zState.oy + (e.clientY - zState.sy);
    applyZoomTransform();
  });
  zoomStage.addEventListener('pointerup', () => { zState.dragging = false; });

  zoomStage.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      zState.dragging = true;
      zState.sx = e.touches[0].clientX; zState.sy = e.touches[0].clientY;
      zState.ox = zState.x; zState.oy = zState.y;
    } else if (e.touches.length === 2) {
      zState.dragging = false;
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      zState.pinchDist = Math.hypot(dx, dy);
      zState.pinchScale = zState.scale;
    }
  }, { passive: false });
  zoomStage.addEventListener('touchmove', (e) => {
    e.preventDefault();
    if (e.touches.length === 1 && zState.dragging) {
      zState.x = zState.ox + (e.touches[0].clientX - zState.sx);
      zState.y = zState.oy + (e.touches[0].clientY - zState.sy);
      applyZoomTransform();
    } else if (e.touches.length === 2 && zState.pinchDist > 0) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      zState.scale = Math.max(0.6, Math.min(5, zState.pinchScale * (dist / zState.pinchDist)));
      applyZoomTransform();
    }
  }, { passive: false });
  zoomStage.addEventListener('touchend', () => { zState.dragging = false; zState.pinchDist = 0; });

  // ==================== HELPERS ====================
  function getMastery(filterFn) {
    const list = QUESTIONS.filter(filterFn);
    const total = list.length;
    const solved = list.filter(q => progress.solved[q.id]).length;
    const pct = total ? Math.round((solved / total) * 100) : 0;
    return { total, solved, pct };
  }

  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ==================== VIEW 1: HOME ====================
  function renderHome() {
    setHeader('СКРРСС 2026', 'Тренажёр к экзамену · Блоки 1 и 2', false);
    const overall = getMastery(() => true);
    const mCount = Object.keys(progress.mistakes).length;
    const totalTickets = (META.examTickets.rrs || []).length + (META.examTickets.ss || []).length;
    const acc = progress.stats.totalAnswered
      ? Math.round((progress.stats.totalCorrect / progress.stats.totalAnswered) * 100)
      : 0;

    let html = `
      <div class="card card-press stats-card" id="cardGoStats">
        <div class="stats-top">
          <div>
            <div class="stats-label">Готовность к экзамену · Статистика ›</div>
            <div class="stats-big">${overall.pct}%</div>
          </div>
          <div class="stats-meta">
            Выучено: <b>${overall.solved} / ${overall.total}</b><br/>
            Точность: <b>${acc}%</b> · Серия: <b>${progress.stats.streak || 0}</b>
          </div>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${overall.pct}%"></div>
        </div>
      </div>

      <div class="hero-grid">
        <div class="hero-card hero-exam" id="btnExamMenu">
          <div class="hero-icon">🎯</div>
          <div class="hero-body">
            <div class="hero-title">Симулятор билета экзамена</div>
            <div class="hero-desc">1. Найди схему без названия → 2. Тракт → 3. Блоки → 4. ТТХ (${totalTickets} билетов)</div>
          </div>
          <div class="hero-arrow">›</div>
        </div>

        ${mCount > 0 ? `
        <div class="hero-card hero-mistakes" id="btnMistakesHome">
          <div class="hero-icon">🔥</div>
          <div class="hero-body">
            <div class="hero-title">Работа над ошибками (${mCount})</div>
            <div class="hero-desc">Добей слабые вопросы — после верного ответа они исчезнут</div>
          </div>
          <div class="hero-arrow">›</div>
        </div>` : ''}
      </div>

      <div class="sec-heading">Отдельные тренажёры по навыкам</div>
      <div class="trainer-grid">
        ${['scheme', 'tract', 'block', 'tth'].map(catKey => {
          const info = CAT_INFO[catKey];
          const m = getMastery(q => q.cat === catKey);
          return `
            <button type="button" class="trainer-tile" data-open-cat="${catKey}">
              <div class="trainer-tile-top">
                <div class="trainer-tile-ico ${info.ttCls}">${info.ico}</div>
                <div class="trainer-tile-pct">${m.pct}%</div>
              </div>
              <div class="trainer-tile-title">${info.short}</div>
              <div class="trainer-tile-sub">${m.solved} / ${m.total} вопр.</div>
              <div class="progress-track" style="height:5px">
                <div class="progress-fill" style="width:${m.pct}%"></div>
              </div>
            </button>
          `;
        }).join('')}
      </div>

      <div class="sec-heading">Разделы экзамена по станциям</div>
    `;

    for (const sec of META.sections) {
      const st = getMastery(q => q.section === sec.id);
      const subs = META.subsections.filter(s => s.section === sec.id);
      const ico = sec.id === 'rrs' ? '📡' : '🛰';
      const icoCls = sec.id === 'rrs' ? 'ico-rrs' : 'ico-ss';
      html += `
        <div class="card card-press section-card" data-open-sec="${sec.id}">
          <div class="section-head">
            <div class="section-badge-ico ${icoCls}">${ico}</div>
            <div style="flex:1;min-width:0">
              <div class="section-title">${escHtml(sec.title)}</div>
              <div class="section-sub">${escHtml(sec.badge)} · ${subs.length} подразделов · ${st.total} вопросов</div>
            </div>
            <span class="sub-pct ${st.pct >= 80 ? 'done' : ''}">${st.pct}%</span>
          </div>
          <div style="font-size:12.5px;color:var(--hint);line-height:1.35">${escHtml(sec.desc)}</div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${st.pct}%"></div>
          </div>
        </div>
      `;
    }

    html += `
      <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px">
        <div>
          <div style="font-size:13.5px;font-weight:700">Ч/Б фильтр для схем</div>
          <div style="font-size:12px;color:var(--hint)">Показывает схемы при опознании в чёрно-белом виде</div>
        </div>
        <button type="button" id="btnToggleBw" class="chip-btn ${progress.bwScheme ? 'active' : ''}">${progress.bwScheme ? 'ВКЛ' : 'ВЫКЛ'}</button>
      </div>
    `;

    screenEl.innerHTML = html;

    document.getElementById('cardGoStats').addEventListener('click', () => {
      haptic('tap');
      switchRootTab('stats');
    });
    document.getElementById('btnExamMenu').addEventListener('click', () => {
      haptic('tap');
      switchRootTab('examMenu');
    });
    const bm = document.getElementById('btnMistakesHome');
    if (bm) bm.addEventListener('click', () => { haptic('tap'); startMistakesQuiz(); });

    screenEl.querySelectorAll('[data-open-cat]').forEach(btn => {
      btn.addEventListener('click', () => {
        haptic('tap');
        pushView({ type: 'catTrainer', cat: btn.dataset.openCat, limit: btn.dataset.openCat === 'scheme' ? 0 : 20, onlyUnlearned: false });
      });
    });

    screenEl.querySelectorAll('[data-open-sec]').forEach(el => {
      el.addEventListener('click', () => {
        haptic('tap');
        pushView({ type: 'section', sectionId: el.dataset.openSec });
      });
    });

    document.getElementById('btnToggleBw').addEventListener('click', () => {
      haptic('tap');
      progress.bwScheme = !progress.bwScheme;
      saveProgress();
      renderHome();
    });
  }

  // ==================== VIEW 2: DEDICATED CATEGORY TRAINER (Схема / Тракт / Блоки / ТТХ) ====================
  function renderCatTrainer(view) {
    const info = CAT_INFO[view.cat];
    const allM = getMastery(q => q.cat === view.cat);
    const rrsM = getMastery(q => q.cat === view.cat && q.section === 'rrs');
    const ssM  = getMastery(q => q.cat === view.cat && q.section === 'ss');

    setHeader(`${info.ico} ${info.short}`, `${info.label} · Выучено ${allM.pct}%`, true);

    screenEl.innerHTML = `
      <div class="card">
        <div class="stats-top" style="margin-bottom:8px">
          <div>
            <div style="font-size:12px;color:var(--hint);font-weight:700">ПРОГРЕСС КАТЕГОРИИ</div>
            <div style="font-size:22px;font-weight:800">${allM.pct}% <span style="font-size:13px;font-weight:500;color:var(--hint)">(${allM.solved} / ${allM.total})</span></div>
          </div>
          <span class="cat-tag ${info.cls}">${info.ico} ${info.short}</span>
        </div>
        <div class="progress-track" style="margin-bottom:8px">
          <div class="progress-fill" style="width:${allM.pct}%"></div>
        </div>
        <div style="font-size:12.5px;color:var(--hint)">${info.desc}. Все варианты ответов (5–6 шт.) всегда перемешиваются случайно.</div>
      </div>

      <div class="card" style="padding:12px 14px">
        <div style="font-size:12px;color:var(--hint);font-weight:700;margin-bottom:8px">КОЛИЧЕСТВО ВОПРОСОВ И ФИЛЬТР</div>
        <div class="chip-row" style="margin-bottom:8px">
          ${[10, 20, 30, 0].map(lim => `
            <button type="button" class="chip-btn ${view.limit === lim ? 'active' : ''}" data-cat-lim="${lim}">${lim === 0 ? 'Все вопросы' : lim + ' вопр.'}</button>
          `).join('')}
        </div>
        <div class="chip-row">
          <button type="button" class="chip-btn ${view.onlyUnlearned ? 'active' : ''}" id="btnCatUnlearned">
            ${view.onlyUnlearned ? '✓ Только невыученные' : '○ Только невыученные'}
          </button>
        </div>
      </div>

      <div class="sec-heading">Выберите блок для тренировки</div>
      <div class="mode-list">
        <button type="button" class="mode-btn" data-cat-sec="all">
          <div class="mode-ico">🌐</div>
          <div class="mode-info">
            <div class="mode-name">Все станции (Блок 1 + Блок 2)</div>
            <div class="mode-sub">Выучено ${allM.solved} из ${allM.total} (${allM.pct}%)</div>
          </div>
          <div class="mode-cnt">${allM.total}</div>
        </button>

        <button type="button" class="mode-btn" data-cat-sec="rrs">
          <div class="mode-ico">📡</div>
          <div class="mode-info">
            <div class="mode-name">Только Радиорелейная связь (Блок 1)</div>
            <div class="mode-sub">Выучено ${rrsM.solved} из ${rrsM.total} (${rrsM.pct}%)</div>
          </div>
          <div class="mode-cnt">${rrsM.total}</div>
        </button>

        <button type="button" class="mode-btn" data-cat-sec="ss">
          <div class="mode-ico">🛰</div>
          <div class="mode-info">
            <div class="mode-name">Только Спутниковая связь (Блок 2)</div>
            <div class="mode-sub">Выучено ${ssM.solved} из ${ssM.total} (${ssM.pct}%)</div>
          </div>
          <div class="mode-cnt">${ssM.total}</div>
        </button>
      </div>
    `;

    screenEl.querySelectorAll('[data-cat-lim]').forEach(btn => {
      btn.addEventListener('click', () => {
        haptic('tap');
        view.limit = Number(btn.dataset.catLim);
        renderCatTrainer(view);
      });
    });

    document.getElementById('btnCatUnlearned').addEventListener('click', () => {
      haptic('tap');
      view.onlyUnlearned = !view.onlyUnlearned;
      renderCatTrainer(view);
    });

    screenEl.querySelectorAll('[data-cat-sec]').forEach(btn => {
      btn.addEventListener('click', () => {
        haptic('tap');
        const sec = btn.dataset.catSec;
        let pool = QUESTIONS.filter(q => q.cat === view.cat && (sec === 'all' || q.section === sec));
        if (view.onlyUnlearned) {
          const un = pool.filter(q => !progress.solved[q.id]);
          if (un.length > 0) pool = un;
        }
        const secLabel = sec === 'all' ? 'Все' : (sec === 'rrs' ? 'РРС' : 'Спутник');
        startQuiz({ title: `${info.short} · ${secLabel}`, pool, limit: view.limit || 0 });
      });
    });
  }

  // ==================== VIEW 3: STUDY HUB (ОБУЧЕНИЕ) ====================
  function renderStudyHub(view) {
    const sec = view.sec || 'rrs';
    const query = (view.query || '').trim().toLowerCase();
    setHeader('Обучение и конспекты', 'Схемы, тракты, блоки и ТТХ по станциям', false);

    let subs = META.subsections.filter(s => query ? true : s.section === sec);
    if (query) {
      subs = subs.filter(s => {
        const st = STUDY[s.id];
        if (s.title.toLowerCase().includes(query) || s.subtitle.toLowerCase().includes(query)) return true;
        if (st && st.blockGroups.some(g => g.elements.some(e => e.title.toLowerCase().includes(query)))) return true;
        return false;
      });
    }

    let html = `
      <input type="search" id="studySearch" class="search-input" placeholder="🔍 Поиск станции или блока (например: МД-310Е, УАП, К211)..." value="${escHtml(view.query || '')}" />

      ${!query ? `
      <div class="chip-row">
        <button type="button" class="chip-btn ${sec === 'rrs' ? 'active' : ''}" id="stTabRrs" style="flex:1;justify-content:center">📡 Блок 1: РРС (10)</button>
        <button type="button" class="chip-btn ${sec === 'ss' ? 'active' : ''}"  id="stTabSs"  style="flex:1;justify-content:center">🛰 Блок 2: Спутник (13)</button>
      </div>` : `<div class="sec-heading">Результаты поиска (${subs.length})</div>`}
    `;

    if (subs.length === 0) {
      html += `<div class="card" style="text-align:center;color:var(--hint)">Ничего не найдено по запросу «${escHtml(view.query)}»</div>`;
    } else {
      for (const sub of subs) {
        const st = STUDY[sub.id] || { diagKeys: [], tracts: [], tthGroups: [], blockGroups: [] };
        const blockCount = st.blockGroups.reduce((a, g) => a + g.elements.length, 0);
        html += `
          <div class="card card-press sub-card" data-study-sub="${sub.id}">
            <div class="sub-top">
              <div style="flex:1;min-width:0">
                <div class="sub-name">${escHtml(sub.title)}</div>
                <div class="sub-desc">${escHtml(sub.subtitle)}</div>
              </div>
              <span class="sub-pct">Учить ›</span>
            </div>
            <div class="section-foot">
              <span>🖼 ${st.diagKeys.length} сх. · ➡️ ${st.tracts.length} тр. · 🧩 ${blockCount} бл.</span>
              <span>📊 ТТХ</span>
            </div>
          </div>
        `;
      }
    }

    screenEl.innerHTML = html;

    const searchInput = document.getElementById('studySearch');
    searchInput.addEventListener('input', (e) => {
      view.query = e.target.value;
      renderStudyHub(view);
      const inp = document.getElementById('studySearch');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });

    const tRrs = document.getElementById('stTabRrs');
    const tSs = document.getElementById('stTabSs');
    if (tRrs) tRrs.addEventListener('click', () => { haptic('tap'); view.sec = 'rrs'; renderStudyHub(view); });
    if (tSs)  tSs.addEventListener('click',  () => { haptic('tap'); view.sec = 'ss';  renderStudyHub(view); });

    screenEl.querySelectorAll('[data-study-sub]').forEach(el => {
      el.addEventListener('click', () => {
        haptic('tap');
        pushView({ type: 'studyDetail', subId: el.dataset.studySub, tab: 'schemes', blockFilter: '' });
      });
    });
  }

  // ==================== VIEW 4: STATION STUDY DETAIL ====================
  function renderStudyDetail(view) {
    const sub = META.subsections.find(s => s.id === view.subId);
    const st = STUDY[view.subId];
    const tab = view.tab || 'schemes';

    setHeader(sub.title, 'Режим обучения · Конспект', true);

    let html = `
      <div class="study-tabs">
        <button type="button" class="study-tab ${tab === 'schemes' ? 'active' : ''}" data-st-tab="schemes">🖼 Схемы</button>
        <button type="button" class="study-tab ${tab === 'tracts'  ? 'active' : ''}" data-st-tab="tracts">➡️ Тракты</button>
        <button type="button" class="study-tab ${tab === 'blocks'  ? 'active' : ''}" data-st-tab="blocks">🧩 Блоки</button>
        <button type="button" class="study-tab ${tab === 'tth'     ? 'active' : ''}" data-st-tab="tth">📊 ТТХ</button>
      </div>
    `;

    if (tab === 'schemes') {
      if (!st.diagKeys.length) {
        html += `<div class="card" style="color:var(--hint)">Для этого раздела схемы не предусмотрены.</div>`;
      } else {
        for (const dk of st.diagKeys) {
          const d = DIAGRAMS[dk];
          if (!d) continue;
          html += `
            <div class="diagram-card">
              <div class="diagram-toolbar">
                <span>${escHtml(d.name)}</span>
                <button type="button" class="diagram-zoom-btn" data-st-zoom="${dk}">🔍 Зум</button>
              </div>
              <div class="diagram-viewport" data-st-zoom="${dk}">
                <img class="diagram-img" src="${d.src}" alt="${escHtml(d.name)}" />
              </div>
            </div>
          `;
        }
      }
    } else if (tab === 'tracts') {
      if (!st.tracts.length) {
        html += `<div class="card" style="color:var(--hint)">В этом разделе нет вопросов по трактам (см. вкладку ТТХ и схемы).</div>`;
      } else {
        for (const tr of st.tracts) {
          html += `
            <div class="card" style="padding:12px 13px;display:flex;flex-direction:column;gap:8px">
              <div class="tract-card">
                <div class="tract-card-title">${escHtml(tr.title)}</div>
                <div class="tract-card-text">${escHtml(tr.text)}</div>
              </div>
              ${tr.diagKey && DIAGRAMS[tr.diagKey] ? `
                <button type="button" class="chip-btn" data-st-zoom="${tr.diagKey}" style="align-self:flex-start">🔍 Открыть схему тракта</button>
              ` : ''}
            </div>
          `;
        }
      }
    } else if (tab === 'blocks') {
      const bf = (view.blockFilter || '').trim().toLowerCase();
      html += `<input type="search" id="blockSearch" class="search-input" placeholder="🔍 Найти блок (например: ФЧР, МШУ, УМ, модем)..." value="${escHtml(view.blockFilter || '')}" />`;
      if (!st.blockGroups.length) {
        html += `<div class="card" style="color:var(--hint)">Для этой темы список структурных блоков отсутствует — изучите вкладку «ТТХ».</div>`;
      } else {
        for (const grp of st.blockGroups) {
          const els = grp.elements.filter(e => !bf || e.title.toLowerCase().includes(bf) || e.desc.toLowerCase().includes(bf));
          if (!els.length) continue;
          html += `<div class="sec-heading">${escHtml(grp.label)} (${els.length})</div>`;
          html += `<div class="card" style="display:flex;flex-direction:column;gap:8px">`;
          for (const el of els) {
            const pb = PATH_BADGE[el.path] || PATH_BADGE.both;
            html += `
              <div class="block-item">
                <div class="block-item-head">
                  <div class="block-item-title">${escHtml(el.title)}</div>
                  <span class="path-pill ${pb.cls}">${pb.label}</span>
                </div>
                <div style="font-size:12.5px;color:var(--hint);line-height:1.4">${escHtml(el.desc)}</div>
              </div>
            `;
          }
          html += `</div>`;
        }
      }
    } else if (tab === 'tth') {
      if (st.purposes && st.purposes.length) {
        for (const pg of st.purposes) {
          html += `
            <div class="card">
              <div style="font-size:13.5px;font-weight:800;margin-bottom:6px">Назначение — ${escHtml(pg.label)}</div>
              <ul style="margin:0;padding-left:18px;font-size:13px;color:var(--text);display:flex;flex-direction:column;gap:5px">
                ${pg.items.map(it => `<li>${escHtml(it)}</li>`).join('')}
              </ul>
            </div>
          `;
        }
      }
      for (const tgGroup of st.tthGroups) {
        html += `
          <div class="card">
            <div style="font-size:13.5px;font-weight:800;margin-bottom:6px">Основные ТТХ — ${escHtml(tgGroup.label)}</div>
            <table class="tth-table">
              <tbody>
                ${tgGroup.rows.map(([k, v]) => `<tr><td>${escHtml(k)}</td><td>${escHtml(v)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }

    html += `
      <button type="button" class="btn-primary" id="btnStudyToTest">⚡ Проверить себя тестом по этой станции →</button>
    `;

    screenEl.innerHTML = html;

    screenEl.querySelectorAll('[data-st-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        haptic('tap');
        view.tab = btn.dataset.stTab;
        renderStudyDetail(view);
      });
    });

    screenEl.querySelectorAll('[data-st-zoom]').forEach(el => {
      el.addEventListener('click', () => {
        haptic('tap');
        const dk = el.dataset.stZoom;
        openZoomModal(dk, DIAGRAMS[dk] ? DIAGRAMS[dk].name : 'Схема', false);
      });
    });

    const bs = document.getElementById('blockSearch');
    if (bs) {
      bs.addEventListener('input', (e) => {
        view.blockFilter = e.target.value;
        renderStudyDetail(view);
        const inp = document.getElementById('blockSearch');
        if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
      });
    }

    document.getElementById('btnStudyToTest').addEventListener('click', () => {
      haptic('tap');
      pushView({ type: 'subsection', subId: sub.id, limit: 15, onlyUnlearned: false });
    });
  }

  // ==================== VIEW 5: STATISTICS SCREEN (СТАТИСТИКА) ====================
  function renderStats(view) {
    setHeader('Статистика подготовки', 'Готовность к экзамену СКРРСС 2026', false);

    const overall = getMastery(() => true);
    const rrsM = getMastery(q => q.section === 'rrs');
    const ssM  = getMastery(q => q.section === 'ss');
    const mCount = Object.keys(progress.mistakes).length;
    const acc = progress.stats.totalAnswered
      ? Math.round((progress.stats.totalCorrect / progress.stats.totalAnswered) * 100)
      : 0;

    let forecast = '2';
    let forecastText = 'Нужно начать тренировку';
    let fCls = 'grade-2';
    if (overall.pct >= 80 && acc >= 85) { forecast = '5'; forecastText = 'Отличная готовность!'; fCls = 'grade-5'; }
    else if (overall.pct >= 50 && acc >= 70) { forecast = '4'; forecastText = 'Хороший уровень, добей слабые темы'; fCls = 'grade-4'; }
    else if (overall.pct >= 20 || progress.stats.totalAnswered >= 20) { forecast = '3'; forecastText = 'База есть, тренируй тракты и схемы'; fCls = 'grade-3'; }

    const subStats = META.subsections.map(sub => {
      const m = getMastery(q => q.subId === sub.id);
      const miss = QUESTIONS.filter(q => q.subId === sub.id && progress.mistakes[q.id]).length;
      return { sub, m, miss };
    }).sort((a, b) => a.m.pct - b.m.pct || b.miss - a.miss);

    let html = `
      <div class="card stats-card">
        <div class="stats-top">
          <div>
            <div class="stats-label">Общий прогресс</div>
            <div class="stats-big">${overall.pct}%</div>
            <div style="font-size:12px;color:#cbd5e1;margin-top:3px">Прогноз оценки: <b class="${fCls}" style="font-size:15px">${forecast}</b> · ${forecastText}</div>
          </div>
          <div class="stats-meta">
            Выучено<br/><b>${overall.solved} / ${overall.total}</b>
          </div>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${overall.pct}%"></div>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-lbl">Отвечено всего</div>
          <div class="kpi-val">${progress.stats.totalAnswered || 0}</div>
          <div class="kpi-sub">Верно: ${progress.stats.totalCorrect || 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-lbl">Точность ответов</div>
          <div class="kpi-val" style="color:${acc >= 75 ? 'var(--green)' : 'var(--amber)'}">${acc}%</div>
          <div class="kpi-sub">Ошибок в банке: ${mCount}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-lbl">Текущая / лучшая серия</div>
          <div class="kpi-val">🔥 ${progress.stats.streak || 0} <span style="font-size:14px;color:var(--hint)">/ ${progress.stats.bestStreak || 0}</span></div>
          <div class="kpi-sub">подряд без ошибок</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-lbl">Сдано билетов</div>
          <div class="kpi-val">🎯 ${progress.stats.ticketsDone || 0}</div>
          <div class="kpi-sub">из 55 билетов экзамена</div>
        </div>
      </div>

      ${mCount > 0 ? `
        <button type="button" class="btn-primary" id="btnStatsMistakes" style="background:#dc2626">🔥 Разобрать все ошибки (${mCount})</button>
      ` : ''}

      <div class="sec-heading">Прогресс по 4 навыкам (нажмите для тренировки)</div>
      <div class="card" style="display:flex;flex-direction:column;gap:12px">
        ${['scheme', 'tract', 'block', 'tth'].map(catKey => {
          const info = CAT_INFO[catKey];
          const m = getMastery(q => q.cat === catKey);
          return `
            <div style="cursor:pointer" data-stat-cat="${catKey}">
              <div style="display:flex;justify-content:space-between;font-size:13.5px;font-weight:700;margin-bottom:5px">
                <span>${info.ico} ${info.short}</span>
                <span>${m.solved} / ${m.total} (${m.pct}%) ›</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width:${m.pct}%"></div>
              </div>
            </div>
          `;
        }).join('')}
      </div>

      <div class="sec-heading">Прогресс по двум блокам</div>
      <div class="card" style="display:flex;flex-direction:column;gap:12px">
        <div>
          <div style="display:flex;justify-content:space-between;font-size:13.5px;font-weight:700;margin-bottom:5px">
            <span>📡 Блок 1: Радиорелейная связь</span>
            <span>${rrsM.solved} / ${rrsM.total} (${rrsM.pct}%)</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${rrsM.pct}%"></div></div>
        </div>
        <div>
          <div style="display:flex;justify-content:space-between;font-size:13.5px;font-weight:700;margin-bottom:5px">
            <span>🛰 Блок 2: Спутниковая связь</span>
            <span>${ssM.solved} / ${ssM.total} (${ssM.pct}%)</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${ssM.pct}%"></div></div>
        </div>
      </div>

      <div class="sec-heading">Станции (от слабых к изученным)</div>
      <div class="card">
        ${subStats.map(({ sub, m, miss }) => `
          <div class="weak-row" data-stat-sub="${sub.id}">
            <div style="flex:1;min-width:0">
              <div style="font-size:13.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escHtml(sub.title)}</div>
              <div class="progress-track" style="height:5px;margin-top:5px">
                <div class="progress-fill" style="width:${m.pct}%"></div>
              </div>
            </div>
            <div style="text-align:right;flex-shrink:0">
              <div style="font-size:13px;font-weight:800">${m.pct}%</div>
              <div style="font-size:11px;color:${miss > 0 ? '#f87171' : 'var(--hint)'}">${miss > 0 ? 'ошибок: ' + miss : m.solved + '/' + m.total}</div>
            </div>
          </div>
        `).join('')}
      </div>

      ${!view.confirmReset ? `
        <button type="button" class="btn-secondary" id="btnAskReset" style="color:#f87171;border-color:rgba(239,68,68,0.35)">🗑 Сбросить всю статистику</button>
      ` : `
        <div class="card" style="border-color:rgba(239,68,68,0.5);background:var(--red-bg)">
          <div style="font-size:13.5px;font-weight:700;margin-bottom:8px">Точно сбросить весь прогресс и статистику?</div>
          <div class="chip-row">
            <button type="button" class="btn-primary" id="btnDoReset" style="flex:1;background:#dc2626">Да, сбросить</button>
            <button type="button" class="btn-secondary" id="btnCancelReset" style="flex:1">Отмена</button>
          </div>
        </div>
      `}
    `;

    screenEl.innerHTML = html;

    const bErr = document.getElementById('btnStatsMistakes');
    if (bErr) bErr.addEventListener('click', () => { haptic('tap'); startMistakesQuiz(); });

    screenEl.querySelectorAll('[data-stat-cat]').forEach(el => {
      el.addEventListener('click', () => {
        haptic('tap');
        const c = el.dataset.statCat;
        pushView({ type: 'catTrainer', cat: c, limit: c === 'scheme' ? 0 : 20, onlyUnlearned: false });
      });
    });

    screenEl.querySelectorAll('[data-stat-sub]').forEach(el => {
      el.addEventListener('click', () => {
        haptic('tap');
        pushView({ type: 'subsection', subId: el.dataset.statSub, limit: 15, onlyUnlearned: false });
      });
    });

    const bAsk = document.getElementById('btnAskReset');
    if (bAsk) bAsk.addEventListener('click', () => { haptic('warning'); view.confirmReset = true; renderStats(view); });
    const bCancel = document.getElementById('btnCancelReset');
    if (bCancel) bCancel.addEventListener('click', () => { haptic('tap'); view.confirmReset = false; renderStats(view); });
    const bDo = document.getElementById('btnDoReset');
    if (bDo) bDo.addEventListener('click', () => {
      haptic('warning');
      progress = emptyProgress();
      saveProgress();
      updateTopMistakesBadge();
      view.confirmReset = false;
      renderStats(view);
    });
  }

  // ==================== VIEW 6: SECTION (RRS or SS) ====================
  function renderSection(sectionId) {
    const sec = META.sections.find(s => s.id === sectionId);
    const subs = META.subsections.filter(s => s.section === sectionId);
    const st = getMastery(q => q.section === sectionId);
    setHeader(sec.title, `${sec.badge} · Выучено ${st.pct}%`, true);

    let html = `
      <div class="card">
        <div style="font-size:13px;font-weight:700;margin-bottom:9px">Быстрый тест по всему разделу</div>
        <div class="chip-row">
          <button type="button" class="chip-btn active" id="secMix20">🎲 Микс (20 вопр.)</button>
          <button type="button" class="chip-btn" id="secSchemes">🖼 Все схемы</button>
          <button type="button" class="chip-btn" id="secTracts">➡️ Все тракты</button>
          <button type="button" class="chip-btn" id="secTth">📊 ТТХ (20 вопр.)</button>
          <button type="button" class="chip-btn" id="secBlocks">🧩 Блоки (20 вопр.)</button>
        </div>
      </div>

      <div class="sec-heading">Подразделы по станциям (${subs.length})</div>
    `;

    for (const sub of subs) {
      const m = getMastery(q => q.subId === sub.id);
      const miss = QUESTIONS.filter(q => q.subId === sub.id && progress.mistakes[q.id]).length;
      html += `
        <div class="card card-press sub-card" data-open-sub="${sub.id}">
          <div class="sub-top">
            <div style="flex:1;min-width:0">
              <div class="sub-name">${escHtml(sub.title)}</div>
              <div class="sub-desc">${escHtml(sub.subtitle)}</div>
            </div>
            <span class="sub-pct ${m.pct >= 80 ? 'done' : ''}">${m.pct}%</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${m.pct}%"></div>
          </div>
          <div class="section-foot">
            <span>Вопросов: ${m.total} (выучено ${m.solved})</span>
            ${miss > 0 ? `<span style="color:#f87171;font-weight:700">Ошибок: ${miss}</span>` : `<span>Открыть ›</span>`}
          </div>
        </div>
      `;
    }

    screenEl.innerHTML = html;

    const secPool = QUESTIONS.filter(q => q.section === sectionId);
    document.getElementById('secMix20').addEventListener('click', () => { haptic('tap'); startQuiz({ title: `${sec.shortTitle}: Микс`, pool: secPool, limit: 20 }); });
    document.getElementById('secSchemes').addEventListener('click', () => { haptic('tap'); startQuiz({ title: `${sec.shortTitle}: Схемы`, pool: secPool.filter(q => q.cat === 'scheme') }); });
    document.getElementById('secTracts').addEventListener('click', () => { haptic('tap'); startQuiz({ title: `${sec.shortTitle}: Тракты`, pool: secPool.filter(q => q.cat === 'tract'), limit: 25 }); });
    document.getElementById('secTth').addEventListener('click', () => { haptic('tap'); startQuiz({ title: `${sec.shortTitle}: ТТХ`, pool: secPool.filter(q => q.cat === 'tth'), limit: 20 }); });
    document.getElementById('secBlocks').addEventListener('click', () => { haptic('tap'); startQuiz({ title: `${sec.shortTitle}: Блоки схем`, pool: secPool.filter(q => q.cat === 'block'), limit: 20 }); });

    screenEl.querySelectorAll('[data-open-sub]').forEach(el => {
      el.addEventListener('click', () => {
        haptic('tap');
        pushView({ type: 'subsection', subId: el.dataset.openSub, limit: 15, onlyUnlearned: false });
      });
    });
  }

  // ==================== VIEW 7: STATION SUBSECTION ====================
  function renderSubsection(view) {
    const sub = META.subsections.find(s => s.id === view.subId);
    const pool = QUESTIONS.filter(q => q.subId === sub.id);
    const m = getMastery(q => q.subId === sub.id);
    const tickets = (META.examTickets[sub.section] || []).filter(t => t.subId === sub.id);
    const diagKeys = sub.diagKeys || [];

    setHeader(sub.title, `${sub.subtitle}`, true);

    const cntAll    = pool.length;
    const cntTract  = pool.filter(q => q.cat === 'tract').length;
    const cntBlock  = pool.filter(q => q.cat === 'block').length;
    const cntTth    = pool.filter(q => q.cat === 'tth').length;
    const cntScheme = pool.filter(q => q.cat === 'scheme').length;

    let html = `
      <div class="card">
        <div class="stats-top" style="margin-bottom:8px">
          <div>
            <div style="font-size:12px;color:var(--hint);font-weight:700">ПРОГРЕСС ПО СТАНЦИИ</div>
            <div style="font-size:22px;font-weight:800">${m.pct}% <span style="font-size:13px;font-weight:500;color:var(--hint)">(${m.solved} / ${m.total})</span></div>
          </div>
          <div style="display:flex;gap:6px">
            <button type="button" class="chip-btn" id="btnOpenStudySub">📖 Учить</button>
            ${diagKeys.length ? `<button type="button" class="chip-btn" id="btnPreviewScheme">🔍</button>` : ''}
          </div>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${m.pct}%"></div>
        </div>
      </div>

      <div class="card" style="padding:12px 14px">
        <div style="font-size:12px;color:var(--hint);font-weight:700;margin-bottom:8px">НАСТРОЙКИ ТЕСТА (ВАРИАНТЫ ВСЕГДА ПЕРЕМЕШИВАЮТСЯ)</div>
        <div class="chip-row" style="margin-bottom:8px">
          ${[10, 15, 25, 0].map(lim => `
            <button type="button" class="chip-btn ${view.limit === lim ? 'active' : ''}" data-set-lim="${lim}">${lim === 0 ? 'Все вопросы' : lim + ' вопр.'}</button>
          `).join('')}
        </div>
        <div class="chip-row">
          <button type="button" class="chip-btn ${view.onlyUnlearned ? 'active' : ''}" id="btnOnlyUnlearned">
            ${view.onlyUnlearned ? '✓ Только невыученные' : '○ Только невыученные'}
          </button>
        </div>
      </div>

      <div class="sec-heading">Выберите категорию теста</div>
      <div class="mode-list">
        <button type="button" class="mode-btn" data-run-cat="all">
          <div class="mode-ico">🎲</div>
          <div class="mode-info">
            <div class="mode-name">Все вопросы станции (микс)</div>
            <div class="mode-sub">Схема + тракт + блоки + ТТХ в случайном порядке</div>
          </div>
          <div class="mode-cnt">${cntAll}</div>
        </button>

        ${cntTract ? `
        <button type="button" class="mode-btn" data-run-cat="tract">
          <div class="mode-ico">➡️</div>
          <div class="mode-info">
            <div class="mode-name">Тракт передачи и приёма</div>
            <div class="mode-sub">Полный путь сигнала, переходы, режимы и шлейфы</div>
          </div>
          <div class="mode-cnt">${cntTract}</div>
        </button>` : ''}

        ${cntBlock ? `
        <button type="button" class="mode-btn" data-run-cat="block">
          <div class="mode-ico">🧩</div>
          <div class="mode-info">
            <div class="mode-name">Структурные элементы схемы</div>
            <div class="mode-sub">За что отвечает каждый блок и составляющая на схеме</div>
          </div>
          <div class="mode-cnt">${cntBlock}</div>
        </button>` : ''}

        ${cntTth ? `
        <button type="button" class="mode-btn" data-run-cat="tth">
          <div class="mode-ico">📊</div>
          <div class="mode-info">
            <div class="mode-name">Характеристики (ТТХ), состав и назначение</div>
            <div class="mode-sub">Частоты, мощности, скорости, антенны, модуляции</div>
          </div>
          <div class="mode-cnt">${cntTth}</div>
        </button>` : ''}

        ${cntScheme ? `
        <button type="button" class="mode-btn" data-run-cat="scheme">
          <div class="mode-ico">🖼</div>
          <div class="mode-info">
            <div class="mode-name">Узнай схему без названия</div>
            <div class="mode-sub">Экзаменационная схема из презентации «экз гот»</div>
          </div>
          <div class="mode-cnt">${cntScheme}</div>
        </button>` : ''}
      </div>
    `;

    if (tickets.length) {
      html += `<div class="sec-heading">Экзаменационные билеты по этой станции</div>`;
      for (const t of tickets) {
        html += `
          <div class="card card-press ticket-item" data-run-ticket="${sub.section}:${t.num}">
            <div class="ticket-num">№${t.num}</div>
            <div class="ticket-title">${escHtml(t.title.replace(/^\d+(–\d+)?(\s*\([^)]+\))?\.\s*/, ''))}</div>
          </div>
        `;
      }
    }

    screenEl.innerHTML = html;

    document.getElementById('btnOpenStudySub').addEventListener('click', () => {
      haptic('tap');
      pushView({ type: 'studyDetail', subId: sub.id, tab: 'schemes', blockFilter: '' });
    });

    const btnPrev = document.getElementById('btnPreviewScheme');
    if (btnPrev) {
      btnPrev.addEventListener('click', () => {
        haptic('tap');
        openZoomModal(diagKeys[0], `${sub.title} (схема из «экз гот»)`, false);
      });
    }

    screenEl.querySelectorAll('[data-set-lim]').forEach(btn => {
      btn.addEventListener('click', () => {
        haptic('tap');
        view.limit = Number(btn.dataset.setLim);
        renderSubsection(view);
      });
    });

    document.getElementById('btnOnlyUnlearned').addEventListener('click', () => {
      haptic('tap');
      view.onlyUnlearned = !view.onlyUnlearned;
      renderSubsection(view);
    });

    screenEl.querySelectorAll('[data-run-cat]').forEach(btn => {
      btn.addEventListener('click', () => {
        haptic('tap');
        const cat = btn.dataset.runCat;
        let filtered = cat === 'all' ? pool : pool.filter(q => q.cat === cat);
        if (view.onlyUnlearned) {
          const un = filtered.filter(q => !progress.solved[q.id]);
          if (un.length > 0) filtered = un;
        }
        const label = cat === 'all' ? 'Микс' : CAT_INFO[cat].label;
        startQuiz({ title: `${sub.title} · ${label}`, pool: filtered, limit: view.limit || 0 });
      });
    });

    screenEl.querySelectorAll('[data-run-ticket]').forEach(el => {
      el.addEventListener('click', () => {
        haptic('tap');
        const [secId, numStr] = el.dataset.runTicket.split(':');
        const tk = (META.examTickets[secId] || []).find(x => x.num === Number(numStr));
        if (tk) startExamTicket(secId, tk);
      });
    });
  }

  // ==================== VIEW 8: EXAM TICKET MENU ====================
  function renderExamMenu(view) {
    const tab = view.tab || 'rrs';
    const isRoot = navStack.length <= 1;
    setHeader('Симулятор билета экзамена', 'Как на экзамене · схемы из «экз гот»', !isRoot);

    const tickets = META.examTickets[tab] || [];

    let html = `
      <div class="card" style="background:linear-gradient(135deg,#1e3a8a,#312e81);color:#fff;border-color:rgba(129,140,248,.4)">
        <div style="font-size:15px;font-weight:800;margin-bottom:6px">🎲 Тянуть случайный билет</div>
        <div style="font-size:12.5px;opacity:.9;margin-bottom:12px">
          1. Найди нужную схему без названия среди 4 реальных схем из «экз гот» → 2. Расскажи тракт → 3. Назначение блоков → 4. ТТХ!
        </div>
        <div class="chip-row">
          <button type="button" class="btn-primary" id="btnRandRrs" style="flex:1;min-width:130px;background:#3b82f6">📡 Случайный РРС</button>
          <button type="button" class="btn-primary" id="btnRandSs"  style="flex:1;min-width:130px;background:#9333ea">🛰 Случайный СС</button>
        </div>
      </div>

      <div class="chip-row">
        <button type="button" class="chip-btn ${tab === 'rrs' ? 'active' : ''}" id="tabRrs" style="flex:1;justify-content:center">📡 Блок 1: РРС (${META.examTickets.rrs.length})</button>
        <button type="button" class="chip-btn ${tab === 'ss' ? 'active' : ''}"  id="tabSs"  style="flex:1;justify-content:center">🛰 Блок 2: Спутник (${META.examTickets.ss.length})</button>
      </div>
    `;

    for (const t of tickets) {
      html += `
        <div class="card card-press ticket-item" data-tk-num="${t.num}">
          <div class="ticket-num">№${t.num}</div>
          <div style="flex:1;min-width:0">
            <div class="ticket-title">${escHtml(t.title)}</div>
            <div style="font-size:11.5px;color:var(--hint);margin-top:3px">
              🖼 Поиск схемы · ➡️ Тракт · 🧩 Блоки · 📊 ТТХ
            </div>
          </div>
        </div>
      `;
    }

    screenEl.innerHTML = html;

    document.getElementById('tabRrs').addEventListener('click', () => { haptic('tap'); view.tab = 'rrs'; renderExamMenu(view); });
    document.getElementById('tabSs').addEventListener('click', () => { haptic('tap'); view.tab = 'ss'; renderExamMenu(view); });
    document.getElementById('btnRandRrs').addEventListener('click', () => {
      haptic('tap');
      const list = META.examTickets.rrs;
      startExamTicket('rrs', list[randomUint32() % list.length]);
    });
    document.getElementById('btnRandSs').addEventListener('click', () => {
      haptic('tap');
      const list = META.examTickets.ss;
      startExamTicket('ss', list[randomUint32() % list.length]);
    });
    screenEl.querySelectorAll('[data-tk-num]').forEach(el => {
      el.addEventListener('click', () => {
        haptic('tap');
        const tk = tickets.find(x => x.num === Number(el.dataset.tkNum));
        if (tk) startExamTicket(tab, tk);
      });
    });
  }

  // ==================== EXAM TICKET SIMULATOR ENGINE ====================
  function startExamTicket(secId, ticket) {
    const subPool = QUESTIONS.filter(q => q.subId === ticket.subId);

    const tractExact = subPool.filter(q => q.cat === 'tract' && q.examQ && q.examQ.includes(ticket.num));
    const tractFallback = subPool.filter(q => q.cat === 'tract' && !tractExact.includes(q));
    const tractQs = [...shuffleArray(tractExact), ...shuffleArray(tractFallback)].slice(0, 3);

    const blockExact = subPool.filter(q => q.cat === 'block' && q.diagKey === ticket.diagKey);
    const blockFallback = subPool.filter(q => q.cat === 'block' && !blockExact.includes(q));
    const blockQs = [...shuffleArray(blockExact), ...shuffleArray(blockFallback)].slice(0, 4);

    const tthExact = subPool.filter(q => q.cat === 'tth' && q.examQ && q.examQ.includes(ticket.num));
    const tthOther = subPool.filter(q => q.cat === 'tth' && !tthExact.includes(q));
    const tthQs = [...shuffleArray(tthExact), ...shuffleArray(tthOther)].slice(0, 4);

    const items = [];
    if (ticket.diagKey && DIAGRAMS[ticket.diagKey]) {
      const sameSecKeys = Object.values(DIAGRAMS)
        .filter(d => d.section === secId && d.key !== ticket.diagKey)
        .map(d => d.key);
      const distractors = shuffleArray(sameSecKeys).slice(0, 3);
      items.push({
        isSchemePick: true,
        stage: 1,
        ticket,
        correctDiagKey: ticket.diagKey,
        candidateKeys: shuffleArray([ticket.diagKey, ...distractors])
      });
    }
    tractQs.forEach(q => items.push({ ...q, stage: 2 }));
    blockQs.forEach(q => items.push({ ...q, stage: 3 }));
    tthQs.forEach(q => items.push({ ...q, stage: 4 }));

    pushView({
      type: 'quiz',
      isTicket: true,
      ticket,
      secId,
      title: `Билет №${ticket.num} (${secId === 'rrs' ? 'РРС' : 'Спутник'})`,
      items,
      index: 0,
      correctCount: 0,
      missed: [],
      answered: false,
      ticketCounted: false,
      currentShuffledOpts: null,
      currentShuffledOptsFor: -1
    });
  }

  // ==================== STANDARD QUIZ LAUNCHER ====================
  function startQuiz({ title, pool, limit = 0 }) {
    if (!pool || pool.length === 0) return;
    let items = shuffleArray(pool);
    if (limit > 0 && items.length > limit) items = items.slice(0, limit);
    pushView({
      type: 'quiz',
      isTicket: false,
      title,
      items,
      index: 0,
      correctCount: 0,
      missed: [],
      answered: false,
      currentShuffledOpts: null,
      currentShuffledOptsFor: -1
    });
  }

  function startMistakesQuiz() {
    const ids = Object.keys(progress.mistakes);
    const pool = QUESTIONS.filter(q => ids.includes(q.id));
    if (!pool.length) return;
    startQuiz({ title: 'Работа над ошибками', pool });
  }

  // ==================== VIEW 9: QUIZ & EXAM TICKET SCREEN ====================
  function renderQuiz(state) {
    if (state.index >= state.items.length) {
      if (state.isTicket && !state.ticketCounted) {
        state.ticketCounted = true;
        progress.stats.ticketsDone = (progress.stats.ticketsDone || 0) + 1;
        saveProgress();
      }
      renderResults(state);
      return;
    }

    const item = state.items[state.index];
    const total = state.items.length;
    setHeader(state.title, `Вопрос ${state.index + 1} из ${total}`, true);

    if (item.isSchemePick) {
      renderSchemePickStep(state, item);
      return;
    }

    if (!state.currentShuffledOpts || state.currentShuffledOptsFor !== state.index) {
      state.currentShuffledOpts = shuffleArray(item.options);
      state.currentShuffledOptsFor = state.index;
    }

    const cat = CAT_INFO[item.cat] || { label: 'Тест', ico: '❓', cls: 'cat-tth' };
    const pct = Math.round((state.index / total) * 100);

    let html = `
      <div class="progress-track">
        <div class="progress-fill" style="width:${pct}%"></div>
      </div>
    `;

    if (state.isTicket) {
      html += renderTicketStepper(item.stage, state.ticket);
    }

    html += `
      <div class="quiz-meta">
        <span class="cat-tag ${cat.cls}">${cat.ico} ${cat.label}</span>
        <span>Верно: <b>${state.correctCount}</b> / ${state.index}</span>
      </div>

      <div class="card">
        <p class="q-text">${escHtml(item.q)}</p>
      </div>
    `;

    if (item.diagKey && DIAGRAMS[item.diagKey]) {
      const toolbarLabel = item.cat === 'scheme'
        ? 'Схема из «экз гот» без названия (нажмите для зума)'
        : 'Экзаменационная схема (нажмите для зума)';
      html += `
        <div class="diagram-card">
          <div class="diagram-toolbar">
            <span>${toolbarLabel}</span>
            <button type="button" class="diagram-zoom-btn" id="btnOpenZoom">🔍 Зум</button>
          </div>
          <div class="diagram-viewport" id="diagramViewport"></div>
        </div>
      `;
    }

    html += `<div class="options-list" id="optionsList">`;
    state.currentShuffledOpts.forEach((opt, idx) => {
      html += `
        <button type="button" class="opt-btn" data-opt-idx="${idx}">
          <span class="opt-letter">${LETTERS[idx] || (idx + 1)}</span>
          <span class="opt-text">${escHtml(opt)}</span>
        </button>
      `;
    });
    html += `</div>`;
    html += `<div id="expSlot"></div>`;
    html += `<div id="nextSlot"></div>`;

    screenEl.innerHTML = html;

    const vp = document.getElementById('diagramViewport');
    if (vp && item.diagKey) {
      const useBw = item.cat === 'scheme' && progress.bwScheme;
      const imgEl = createDiagramImg(item.diagKey, useBw);
      if (imgEl) vp.appendChild(imgEl);

      const openZoom = () => {
        haptic('tap');
        const zTitle = item.cat === 'scheme' ? 'Схема без названия' : (DIAGRAMS[item.diagKey].name || 'Схема');
        openZoomModal(item.diagKey, zTitle, useBw);
      };
      vp.addEventListener('click', openZoom);
      document.getElementById('btnOpenZoom').addEventListener('click', openZoom);
    }

    const optBtns = screenEl.querySelectorAll('.opt-btn');
    optBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        if (state.answered) return;
        state.answered = true;
        const chosenIdx = Number(btn.dataset.optIdx);
        const chosenText = state.currentShuffledOpts[chosenIdx];
        const isCorrect = chosenText === item.answer;

        if (isCorrect) {
          state.correctCount++;
          haptic('success');
        } else {
          state.missed.push({ q: item.q, answer: item.answer, exp: item.exp, orig: item });
          haptic('error');
        }
        recordAnswer(item.id, isCorrect);

        optBtns.forEach(b => {
          b.disabled = true;
          const t = state.currentShuffledOpts[Number(b.dataset.optIdx)];
          if (t === item.answer) b.classList.add('correct');
          else if (b === btn && !isCorrect) b.classList.add('wrong');
          else b.classList.add('dim');
        });

        const expSlot = document.getElementById('expSlot');
        expSlot.innerHTML = `
          <div class="exp-box ${isCorrect ? 'is-ok' : 'is-bad'}">
            <div class="exp-title">${isCorrect ? '✅ Верно!' : '❌ Неверно'}</div>
            <div>${escHtml(item.exp || ('Правильный ответ: ' + item.answer))}</div>
          </div>
        `;

        const nextSlot = document.getElementById('nextSlot');
        const isLast = state.index + 1 >= total;
        nextSlot.innerHTML = `<button type="button" class="btn-primary" id="btnNextQ">${isLast ? 'Показать результат →' : 'Следующий вопрос →'}</button>`;
        document.getElementById('btnNextQ').addEventListener('click', () => {
          haptic('tap');
          state.index++;
          state.answered = false;
          state.currentShuffledOpts = null;
          state.currentShuffledOptsFor = -1;
          renderQuiz(state);
          scrollTop(true);
        });

        nextSlot.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
  }

  function renderTicketStepper(activeStage, ticket) {
    const stages = [
      { id: 1, lbl: '1. Схема' },
      { id: 2, lbl: '2. Тракт' },
      { id: 3, lbl: '3. Блоки' },
      { id: 4, lbl: '4. ТТХ' }
    ];
    return `
      <div class="card" style="padding:11px 13px">
        <div style="font-size:12.5px;font-weight:700;margin-bottom:8px;line-height:1.35">${escHtml(ticket.title)}</div>
        <div class="stepper">
          ${stages.map(s => `
            <div class="step-pill ${s.id === activeStage ? 'active' : (s.id < activeStage ? 'done' : '')}">${s.lbl}</div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderSchemePickStep(state, item) {
    const total = state.items.length;
    let html = `
      <div class="progress-track">
        <div class="progress-fill" style="width:${Math.round((state.index / total) * 100)}%"></div>
      </div>
      ${renderTicketStepper(1, item.ticket)}
      <div class="card">
        <p class="q-text">Этап 1 (как на экзамене): найдите среди 4 схем без названия ту, которая относится к вашему билету!</p>
        <div style="font-size:12.5px;color:var(--hint);margin-top:4px">Нажмите 🔍 или на картинку любой схемы, чтобы увеличить и рассмотреть блоки.</div>
      </div>
      <div class="scheme-pick-grid" id="pickGrid">
        ${item.candidateKeys.map((k, idx) => `
          <div class="scheme-pick-card" data-card-key="${k}">
            <div class="scheme-pick-preview" data-zoom-key="${k}"></div>
            <div class="scheme-pick-foot">
              <button type="button" class="scheme-pick-zoom" data-zoom-key="${k}" title="Увеличить">🔍</button>
              <button type="button" class="scheme-pick-choose" data-choose-key="${k}">Выбрать схему ${LETTERS[idx]}</button>
            </div>
          </div>
        `).join('')}
      </div>
      <div id="expSlot"></div>
      <div id="nextSlot"></div>
    `;

    screenEl.innerHTML = html;

    item.candidateKeys.forEach(k => {
      const box = screenEl.querySelector(`.scheme-pick-preview[data-zoom-key="${k}"]`);
      const img = createDiagramImg(k, progress.bwScheme);
      if (box && img) box.appendChild(img);
    });

    screenEl.querySelectorAll('[data-zoom-key]').forEach(el => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        haptic('tap');
        const k = el.dataset.zoomKey;
        const idx = item.candidateKeys.indexOf(k);
        openZoomModal(k, `Схема ${LETTERS[idx]} (без названия)`, progress.bwScheme);
      });
    });

    const chooseBtns = screenEl.querySelectorAll('[data-choose-key]');
    chooseBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.answered) return;
        state.answered = true;
        const picked = btn.dataset.chooseKey;
        const isCorrect = picked === item.correctDiagKey;
        if (isCorrect) {
          state.correctCount++;
          haptic('success');
        } else {
          state.missed.push({
            q: `Поиск схемы к билету: ${item.ticket.title}`,
            answer: `Верная схема: ${DIAGRAMS[item.correctDiagKey].name}`,
            exp: `Вы выбрали схему «${DIAGRAMS[picked].name}», а нужна схема «${DIAGRAMS[item.correctDiagKey].name}».`
          });
          haptic('error');
        }
        recordAnswer(null, isCorrect);

        chooseBtns.forEach(b => { b.disabled = true; });
        item.candidateKeys.forEach(k => {
          const card = screenEl.querySelector(`.scheme-pick-card[data-card-key="${k}"]`);
          const cBtn = card.querySelector('.scheme-pick-choose');
          cBtn.textContent = DIAGRAMS[k].name;
          if (k === item.correctDiagKey) card.classList.add('correct');
          else if (k === picked && !isCorrect) card.classList.add('wrong');
        });

        document.getElementById('expSlot').innerHTML = `
          <div class="exp-box ${isCorrect ? 'is-ok' : 'is-bad'}">
            <div class="exp-title">${isCorrect ? '✅ Схема найдена верно!' : '❌ Это другая станция'}</div>
            <div>Для данного билета нужна схема <b>${escHtml(DIAGRAMS[item.correctDiagKey].name)}</b>. Переходим к тракту, блокам и ТТХ!</div>
          </div>
        `;
        const nextSlot = document.getElementById('nextSlot');
        nextSlot.innerHTML = `<button type="button" class="btn-primary" id="btnNextQ">Перейти к тракту →</button>`;
        document.getElementById('btnNextQ').addEventListener('click', () => {
          haptic('tap');
          state.index++;
          state.answered = false;
          state.currentShuffledOpts = null;
          state.currentShuffledOptsFor = -1;
          renderQuiz(state);
          scrollTop(true);
        });
        nextSlot.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
  }

  // ==================== VIEW 10: RESULTS ====================
  function renderResults(state) {
    const total = state.items.length;
    const correct = state.correctCount;
    const pct = total ? Math.round((correct / total) * 100) : 0;
    let grade = 2, gradeText = 'Нужно подтянуть', gradeCls = 'grade-2';
    if (pct >= 90) { grade = 5; gradeText = 'Отлично! К экзамену готов!'; gradeCls = 'grade-5'; }
    else if (pct >= 75) { grade = 4; gradeText = 'Хорошо! Почти идеально'; gradeCls = 'grade-4'; }
    else if (pct >= 55) { grade = 3; gradeText = 'Удовлетворительно — повтори ошибки'; gradeCls = 'grade-3'; }

    setHeader('Результат теста', state.title, true);

    let html = `
      <div class="card result-hero">
        <div class="result-grade ${gradeCls}">${grade}</div>
        <div class="result-sub">${gradeText}</div>
        <div class="result-stats">
          <div class="r-stat">
            <div class="r-val" style="color:var(--green)">${correct}</div>
            <div class="r-lbl">Верно</div>
          </div>
          <div class="r-stat">
            <div class="r-val" style="color:var(--red)">${total - correct}</div>
            <div class="r-lbl">Ошибок</div>
          </div>
          <div class="r-stat">
            <div class="r-val">${pct}%</div>
            <div class="r-lbl">Точность</div>
          </div>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:9px">
        ${state.missed.filter(m => m.orig).length > 0 ? `
          <button type="button" class="btn-primary" id="btnRetryMissed" style="background:#dc2626">🔥 Разобрать ошибки (${state.missed.filter(m => m.orig).length})</button>
        ` : ''}
        ${state.isTicket ? `
          <button type="button" class="btn-primary" id="btnNextRandTicket">🎲 Тянуть следующий случайный билет</button>
        ` : `
          <button type="button" class="btn-primary" id="btnRestartQuiz">🔄 Пройти ещё раз (новый порядок)</button>
        `}
        <button type="button" class="btn-secondary" id="btnBackAfterRes">← Вернуться назад</button>
      </div>
    `;

    if (state.missed.length > 0) {
      html += `<div class="sec-heading">Разбор ошибок (${state.missed.length})</div>`;
      html += `<div class="card" style="display:flex;flex-direction:column;gap:10px">`;
      for (const m of state.missed) {
        html += `
          <div class="miss-item">
            <div class="miss-q">${escHtml(m.q)}</div>
            <div class="miss-a">✓ ${escHtml(m.answer)}</div>
          </div>
        `;
      }
      html += `</div>`;
    }

    screenEl.innerHTML = html;

    const btnMiss = document.getElementById('btnRetryMissed');
    if (btnMiss) {
      btnMiss.addEventListener('click', () => {
        haptic('tap');
        const missPool = state.missed.filter(m => m.orig).map(m => m.orig);
        navStack.pop();
        startQuiz({ title: 'Разбор ошибок', pool: missPool });
      });
    }
    const btnRestart = document.getElementById('btnRestartQuiz');
    if (btnRestart) {
      btnRestart.addEventListener('click', () => {
        haptic('tap');
        const pool = state.items.slice();
        navStack.pop();
        startQuiz({ title: state.title, pool });
      });
    }
    const btnNextTk = document.getElementById('btnNextRandTicket');
    if (btnNextTk) {
      btnNextTk.addEventListener('click', () => {
        haptic('tap');
        const list = META.examTickets[state.secId] || [];
        const nextTk = list[randomUint32() % list.length];
        navStack.pop();
        startExamTicket(state.secId, nextTk);
      });
    }
    document.getElementById('btnBackAfterRes').addEventListener('click', () => {
      haptic('tap');
      popView();
    });
  }

  // ==================== ROUTER ====================
  function renderCurrentView() {
    const top = navStack[navStack.length - 1] || { type: 'home' };
    syncBottomNav(top.type);
    if (top.type === 'home') return renderHome();
    if (top.type === 'catTrainer') return renderCatTrainer(top);
    if (top.type === 'study') return renderStudyHub(top);
    if (top.type === 'studyDetail') return renderStudyDetail(top);
    if (top.type === 'stats') return renderStats(top);
    if (top.type === 'section') return renderSection(top.sectionId);
    if (top.type === 'subsection') return renderSubsection(top);
    if (top.type === 'examMenu') return renderExamMenu(top);
    if (top.type === 'quiz') return renderQuiz(top);
  }

  loadProgress();
  updateTopMistakesBadge();
  navStack.push({ type: 'home' });
  renderCurrentView();
})();
