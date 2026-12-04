/* ==========================================================================
   타자 위젯 — app.js
   세 가지 모드 · 한글 IME 조합 처리 · 실시간 타수/정확도 · 기록 저장
   ========================================================================== */
(function () {
  'use strict';

  const D = window.TW_DATA;
  const Sfx = window.TW_SFX;
  const DESKTOP = window.typingWidget || null;
  const APP_VERSION = '1.0.5';

  const $ = function (id) { return document.getElementById(id); };
  const CH = function (t) { return Array.from(String(t)); };
  const clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  const now = function () { return Date.now(); };

  /* ── 저장 ────────────────────────────────────────── */
  const KEY = 'typingWidget.v1';
  const DEFAULTS = {
    v: 1,
    settings: { theme: 'cream', sound: true, opacity: 100, font: 'm' },
    stats: {
      seconds: 0, chars: 0, judged: 0, correct: 0, sentences: 0,
      days: {}, bestCpm: 0, bestAcc: 0, modeBest: {},
      rain: { slow: 0, normal: 0, fast: 0 }
    },
    mine: { quote: [], major: [] }
  };

  function loadState() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { raw = null; }
    if (!raw || typeof raw !== 'object') return JSON.parse(JSON.stringify(DEFAULTS));
    const s = JSON.parse(JSON.stringify(DEFAULTS));
    if (raw.settings) Object.assign(s.settings, raw.settings);
    if (raw.stats) {
      Object.assign(s.stats, raw.stats);
      s.stats.rain = Object.assign({ slow: 0, normal: 0, fast: 0 }, raw.stats.rain || {});
      s.stats.days = raw.stats.days || {};
      s.stats.modeBest = raw.stats.modeBest || {};
    }
    if (raw.mine) {
      s.mine.quote = Array.isArray(raw.mine.quote) ? raw.mine.quote : [];
      s.mine.major = Array.isArray(raw.mine.major) ? raw.mine.major : [];
    }
    return s;
  }

  const state = loadState();
  let saveTimer = 0;
  function save(immediate) {
    if (immediate) {
      clearTimeout(saveTimer); saveTimer = 0;
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
      return;
    }
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = 0;
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
    }, 400);
  }

  function dayKey(d) {
    const t = d || new Date();
    const y = t.getFullYear();
    const m = String(t.getMonth() + 1).padStart(2, '0');
    const dd = String(t.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + dd;
  }
  function todayStat() {
    const k = dayKey();
    if (!state.stats.days[k]) state.stats.days[k] = { seconds: 0, chars: 0 };
    return state.stats.days[k];
  }

  /* 글자 수는 누적과 오늘 기록에 함께 쌓아요 */
  function bumpChars(n) {
    state.stats.chars += n;
    todayStat().chars += n;
    save();
  }

  /* ── 테마 · 설정 ─────────────────────────────────── */
  const THEMES = ['cream', 'midnight', 'sage'];
  const THEME_NAME = { cream: '포근 크림', midnight: '미드나잇 다크', sage: '세이지 그린' };

  function applyTheme(t) {
    if (THEMES.indexOf(t) < 0) t = 'cream';
    document.body.dataset.theme = t;
    state.settings.theme = t;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'midnight' ? '#1a181d' : (t === 'sage' ? '#eef1e8' : '#f8f1e7'));
    if (DESKTOP && DESKTOP.setBackground) {
      DESKTOP.setBackground(t === 'midnight' ? '#1a181d' : (t === 'sage' ? '#eef1e8' : '#f8f1e7'));
    }
    document.querySelectorAll('[data-theme-pick]').forEach(function (b) {
      b.classList.toggle('on', b.dataset.themePick === t);
    });
    save();
  }

  function applyFont(f) {
    state.settings.font = f;
    $('app').dataset.font = f;
    document.querySelectorAll('#fontSeg button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.font === f);
    });
    save();
  }

  function applySound(on) {
    state.settings.sound = !!on;
    Sfx.setEnabled(!!on);
    $('btnSound').classList.toggle('off', !on);
    $('soundToggle').checked = !!on;
    save();
  }

  function applyOpacity(v) {
    v = clamp(Number(v) || 100, 45, 100);
    state.settings.opacity = v;
    $('opVal').textContent = v + '%';
    $('opacity').value = String(v);
    if (DESKTOP && DESKTOP.setOpacity) {
      DESKTOP.setOpacity(v / 100);
    } else {
      $('app').style.opacity = String(v / 100);
    }
    save();
  }

  /* ── 포커스 ──────────────────────────────────────── */
  let imeFocused = false;
  let composing = false;
  let composingText = '';

  function currentInput() {
    const v = currentView();
    if (v === 'rain') return $('rainInput');
    if (v === 'quote') return $('qInput');
    if (v === 'major') return $('mInput');
    return null;
  }

  function focusTyping() {
    if (modal.open || !$('sheet').hidden) return;
    const inp = currentInput();
    if (!inp || document.activeElement === inp) return;
    try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); }
  }

  /* 버튼·탭·셀렉트를 누르면 브라우저가 그 요소에 포커스를 준다. 같은 클릭 처리 안에서 입력칸으로
     옮겨도 클릭이 끝나면서 버튼으로 되돌아가고, 모드 화면은 0.18초 동안 visibility가 hidden이라
     그 사이에는 focus()가 조용히 무시된다. 그래서 화면이 나타날 때까지 잠깐씩 다시 집어 준다. (v1.0.5) */
  function focusTypingSoon() {
    if (modal.open || !$('sheet').hidden) return;
    let tries = 0;
    const tick = function () {
      if (modal.open || !$('sheet').hidden) return;
      const inp = currentInput();
      if (inp && document.activeElement === inp) return;
      if (inp) {
        const vis = getComputedStyle(inp).visibility;
        if (vis !== 'hidden') {
          try { inp.focus({ preventScroll: true }); } catch (e) { try { inp.focus(); } catch (e2) {} }
        }
      }
      if (document.activeElement === inp) return;
      if (++tries > 14) return;
      setTimeout(tick, 34);
    };
    tick();
  }

  function updateHint() {
    const view = currentView();
    const hint = $('sbHint');
    if (view === 'rain') {
      hint.textContent = imeFocused ? 'Enter 또는 Space로 제거' : '입력칸을 클릭해 바로 쳐 보세요';
    } else if (view === 'quote' || view === 'major') {
      hint.textContent = imeFocused ? '틀린 글자는 빨갛게 표시돼요 (백스페이스 수정 가능)' : '입력칸을 클릭해 바로 쳐 보세요';
    } else {
      hint.textContent = '기록은 이 PC에만 저장돼요';
    }
  }

  /* ── 문장 타자 엔진 ──────────────────────────────── */
  function makeSession(kind) {
    return {
      kind: kind,
      items: [],
      index: 0,
      target: '',
      spans: [],
      pos: 0,
      judged: 0,
      correct: 0,
      errors: 0,
      startAt: 0,
      elapsed: 0,
      done: false,
      nextTimer: 0,
      ghost: null
    };
  }

  const sess = { quote: makeSession('quote'), major: makeSession('major') };

  const VIEW_CFG = {
    quote: {
      sentence: 'qSentence', cpm: 'qCpm', acc: 'qAcc', time: 'qTime',
      progress: 'qProgress', done: 'qDone', doneText: 'qDoneText',
      meta: 'qMeta', tag: null, count: 'qCount', typed: 'qTyped', next: 'qNext',
      container: 'qPad'
    },
    major: {
      sentence: 'mSentence', cpm: 'mCpm', acc: 'mAcc', time: 'mTime',
      progress: 'mProgress', done: 'mDone', doneText: 'mDoneText',
      meta: 'mMeta', tag: 'mTag', count: 'mCount', typed: 'mTyped', next: 'mNext',
      container: 'mPad'
    }
  };

  function quotePool(filter) {
    const all = D.QUOTES.map(function (q, i) {
      return { text: q.text, source: q.source, mine: false, id: 'bq' + i };
    });
    const mine = (state.mine.quote || []).map(function (q) {
      return { text: q.text, source: q.source || '내 문장', mine: true, id: q.id };
    });
    if (filter === 'mine') return mine;
    if (filter === 'warm') return all.filter(function (q) { return q.source === '포근 문장'; });
    if (filter === 'quote') return all.filter(function (q) { return q.source !== '포근 문장'; });
    return all.concat(mine);
  }

  function majorPool(subject, chapter) {
    const all = D.MAJOR.map(function (m, i) {
      return { text: m.text, subject: m.subject, chapter: m.chapter, tag: m.tag, mine: false, id: 'bm' + i };
    });
    const mine = (state.mine.major || []).map(function (m) {
      return { text: m.text, subject: m.subject || '내 문장', chapter: m.chapter || '', tag: m.tag || '내 문장', mine: true, id: m.id };
    });
    let list = all.concat(mine);
    if (subject === 'mine') list = mine;
    else if (subject && subject !== 'all') list = list.filter(function (m) { return m.subject === subject; });
    if (chapter && chapter !== 'all') list = list.filter(function (m) { return m.chapter === chapter; });
    return list;
  }

  function buildQueue(kind, reset) {
    const s = sess[kind];
    s.items = kind === 'quote'
      ? quotePool(ui.quoteFilter)
      : majorPool($('mSubject').value, $('mChapter').value);
    if (!s.items.length) {
      s.items = [{ text: kind === 'quote' ? '아직 담은 문장이 없어요. 오른쪽 위의 내 문장 버튼으로 하나 추가해 볼까요?' : '아직 담은 문장이 없어요. 내 문장 버튼으로 암기할 정의를 추가해 보세요.', source: '타자 위젯', subject: '내 문장', chapter: '', tag: '안내', mine: false, empty: true }];
    }
    if (reset) s.index = 0;
    if (s.index >= s.items.length) s.index = 0;
    loadSentence(kind);
  }

  function renderSentence(container, text) {
    container.innerHTML = '';
    const spans = [];
    let group = null;
    CH(text).forEach(function (ch) {
      const sp = document.createElement('span');
      sp.className = 'char';
      sp.textContent = ch;
      if (ch === ' ') {
        sp.classList.add('space');
        container.appendChild(sp);
        group = null;
      } else {
        if (!group) {
          group = document.createElement('span');
          group.className = 'wordgrp';
          container.appendChild(group);
        }
        group.appendChild(sp);
      }
      spans.push(sp);
    });
    return spans;
  }

  function loadSentence(kind) {
    const s = sess[kind];
    const c = VIEW_CFG[kind];
    const item = s.items[s.index];
    if (!item) return;

    clearTimeout(s.nextTimer);
    s.nextTimer = 0;
    s.target = item.text;
    s.pos = 0; s.judged = 0; s.correct = 0; s.errors = 0;
    s.wrongEver = {};   /* 한 번이라도 틀린 칸 — 지우고 고쳐도 정확도에 남긴다 */
    s.maxLen = 0;
    s.startAt = 0; s.elapsed = 0; s.done = false; s.ghost = null;

    s.spans = renderSentence($(c.sentence), s.target);
    s.spans.forEach(function (sp, i) {
      if (i === 0) sp.classList.add('cur');
    });

    $(c.done).hidden = true;
    $(c.progress).style.width = '0%';
    setMetric(c.cpm, 0);
    setMetric(c.acc, 100);
    $(c.time).textContent = '0.0';

    const inp = kind === 'quote' ? $('qInput') : $('mInput');
    if (inp) inp.value = '';
    const box = $(c.typed);
    if (box) box.textContent = '';

    if (kind === 'quote') {
      $(c.meta).textContent = item.source || '포근 문장';
      $(c.count).textContent = (s.index + 1) + ' / ' + s.items.length;
    } else {
      $(c.meta).textContent = item.subject === '실천론' ? '사회복지실천론' : (item.subject === '청문론' ? '청소년문화론' : (item.subject || '내 문장'));
      $(c.tag).textContent = (item.chapter ? item.chapter + ' · ' : '') + (item.tag || '개념');
      $(c.count).textContent = (s.index + 1) + ' / ' + s.items.length;
    }
    renderOwnEditBtn(kind, item);
    renderTyped(kind);
    updateHint();
  }

  function renderOwnEditBtn(kind, item) {
    const anchor = kind === 'quote' ? $('qMeta').parentElement : $('mMeta').parentElement;
    let btn = anchor.querySelector('.chip-edit');
    if (!btn) {
      btn = document.createElement('button');
      btn.className = 'chip chip-edit';
      btn.style.cursor = 'pointer';
      btn.style.border = '1px solid var(--line)';
      btn.style.background = 'transparent';
      btn.style.color = 'var(--ink-3)';
      anchor.appendChild(btn);
    }
    if (item && item.mine) {
      btn.hidden = false;
      btn.textContent = '편집';
      btn.onclick = function (e) { e.stopPropagation(); openModal(kind, item); };
    } else {
      btn.hidden = true;
    }
  }

  function setMetric(id, v) {
    const el = $(id);
    if (!el) return;
    el.textContent = String(v);
    const item = el.parentElement;
    if (item) {
      item.classList.remove('flash');
      void item.offsetWidth;
      item.classList.add('flash');
    }
  }

  function renderTyped(kind) {
    const c = VIEW_CFG[kind];
    const s = sess[kind];
    const box = $(c.typed);
    box.innerHTML = '';
    const okText = s.target ? CH(s.target).slice(0, s.pos).join('') : '';
    if (!okText && !composingText) {
      const ph = document.createElement('span');
      ph.className = 'ph';
      ph.textContent = '클릭하고 문장을 따라 쳐 보세요';
      box.appendChild(ph);
      return;
    }
    if (okText) {
      const ok = document.createElement('span');
      ok.className = 'ok';
      ok.textContent = okText;
      box.appendChild(ok);
    }
    if (composingText) {
      const g = document.createElement('span');
      g.className = 'ghost';
      g.textContent = composingText;
      box.appendChild(g);
    }
  }

  function updateCursor(prev, next) {
    if (prev && prev.classList) prev.classList.remove('cur');
    if (next && next.classList) next.classList.add('cur');
  }

  /* showGhost 는 지웠다 (v1.0.3) — 조합 중 글자를 본문 문장(#qSentence·#mSentence) 안에 끼워 넣어
     '우리는' 이 '우리는는' 처럼 두 번 보이고 뒤 문장이 밀렸다. 조합 중 글자는 아래 입력창에만 보인다. */
  function removeGhost(kind) {
    const s = sess[kind];
    if (s.ghost) {
      if (s.ghost.parentNode) s.ghost.parentNode.removeChild(s.ghost);
      s.ghost = null;
    }
  }

  function markWrong(kind, ch) {
    const s = sess[kind];
    const sp = s.spans[s.pos];
    if (!sp) return;
    sp.classList.remove('wrong');
    void sp.offsetWidth;
    sp.classList.add('wrong');
    setTimeout(function () { sp.classList.remove('wrong'); }, 320);
    const mark = document.createElement('span');
    mark.className = 'miss-mark';
    mark.textContent = ch;
    sp.appendChild(mark);
    setTimeout(function () { if (mark.parentNode) mark.parentNode.removeChild(mark); }, 520);
  }

  function sessionMetrics(kind) {
    const s = sess[kind];
    const el = s.elapsed || (s.startAt ? (now() - s.startAt) / 1000 : 0);
    /* 사람이 칠 수 있는 최소 시간(0.4초)을 바닥으로 두어, 순간적으로 입력된 경우에도
       터무니없는 타수가 찍히지 않게 한다 */
    const min = Math.max(el, 0.4) / 60;
    const cpm = s.startAt ? Math.round(s.correct / min) : 0;
    const acc = s.judged ? Math.round((s.correct / s.judged) * 100) : 100;
    return { elapsed: el, cpm: cpm, acc: acc };
  }

  function refreshLive(kind) {
    const c = VIEW_CFG[kind];
    const s = sess[kind];
    const m = sessionMetrics(kind);
    if (s.done) return;
    $(c.cpm).textContent = String(m.cpm);
    $(c.acc).textContent = String(m.acc);
    $(c.time).textContent = m.elapsed.toFixed(1);
    $(c.progress).style.width = (s.target ? Math.min(100, (s.pos / CH(s.target).length) * 100) : 0) + '%';
  }

  function judgeOne(kind, ch) {
    const s = sess[kind];
    const chars = CH(s.target);
    if (s.done || s.pos >= chars.length) return;

    if (!s.startAt) s.startAt = now();
    s.judged++;

    if (ch === chars[s.pos]) {
      const prev = s.spans[s.pos];
      prev.classList.remove('cur');
      prev.classList.add('ok');
      s.pos++;
      s.correct++;
      Sfx.key();
      const next = s.spans[s.pos];
      if (next) next.classList.add('cur');
      removeGhost(kind);
      if (s.pos >= chars.length) {
        finishSentence(kind);
      }
    } else {
      s.errors++;
      Sfx.bad();
      markWrong(kind, ch);
    }
    bumpChars(1);
    refreshLive(kind);
    renderTyped(kind);
  }

  function finishSentence(kind) {
    const s = sess[kind];
    const c = VIEW_CFG[kind];
    if (s.done) return;
    s.done = true;
    s.elapsed = s.startAt ? (now() - s.startAt) / 1000 : 0;
    removeGhost(kind);
    const m = sessionMetrics(kind);
    $(c.cpm).textContent = String(m.cpm);
    $(c.acc).textContent = String(m.acc);
    $(c.time).textContent = m.elapsed.toFixed(1);
    $(c.progress).style.width = '100%';
    Sfx.finish();

    /* 기록 */
    const st = state.stats;
    st.sentences++;
    st.correct += s.correct;
    st.judged += s.judged;
    if (m.cpm > st.bestCpm) st.bestCpm = m.cpm;
    if (s.judged >= 10 && m.acc > st.bestAcc) st.bestAcc = m.acc;
    const mb = st.modeBest[kind] || { cpm: 0, acc: 0 };
    if (m.cpm > mb.cpm) mb.cpm = m.cpm;
    if (m.acc > mb.acc && s.judged >= 10) mb.acc = m.acc;
    st.modeBest[kind] = mb;
    save();

    const emoji = m.acc >= 97 ? '🌷' : (m.acc >= 90 ? '🍀' : '🌱');
    $(c.done).hidden = false;
    $(c.done).querySelector('.done-emoji').textContent = emoji;
    $(c.doneText).innerHTML = '문장 완성! <span>· ' + m.elapsed.toFixed(1) + '초 · ' + m.cpm + '타/분 · 정확도 ' + m.acc + '%</span>';
    updateChrome();

    s.nextTimer = setTimeout(function () { nextSentence(kind); }, 2600);
  }

  function nextSentence(kind) {
    const s = sess[kind];
    clearTimeout(s.nextTimer);
    s.nextTimer = 0;
    if (!s.items.length) return;
    s.index = (s.index + 1) % s.items.length;
    loadSentence(kind);
    focusTyping();
  }

    /* 문장 입력창 */
    function handleSentenceInput(kind, inp, e, composingNow) {
      const s = sess[kind];
      if (!s || s.done) return;
      const typedVal = inp.value || '';
      const target = s.target || '';
      const targetChars = CH(target);
      const typedChars = CH(typedVal);

      if (!s.startAt && typedVal.length > 0) s.startAt = now();

      let errorCount = 0;
      /* 조합 중인 마지막 글자가 아직 목표와 다르면 그 칸만 '치는 중' (커서가 두 칸에 생기지 않게) */
      const lastI = typedChars.length - 1;
      const composingMiss = !!composingNow && lastI >= 0 && typedChars[lastI] !== targetChars[lastI];

      for (let i = 0; i < targetChars.length; i++) {
        const sp = s.spans[i];
        if (!sp) continue;
        sp.classList.remove('ok', 'wrong', 'cur');
        if (composingNow && i === typedChars.length - 1 && typedChars[i] !== targetChars[i]) {
          sp.classList.add('cur');                 // 아직 조합 중 — 완성되면 판정
        } else if (i < typedChars.length) {
          if (typedChars[i] === targetChars[i]) {
            sp.classList.add('ok');
          } else {
            sp.classList.add('wrong');
            errorCount++;
          }
        } else if (i === typedChars.length && !composingMiss) {
          sp.classList.add('cur');
        }
      }

      s.pos = Math.min(typedChars.length, targetChars.length);
      s.errors = errorCount;

      /* 정확도는 '지금 남아 있는 글자'가 아니라 '한 번이라도 틀린 칸'으로 센다.
         틀렸다가 지우고 고쳐도 정확도에 흔적이 남아야 연습이 된다. (v1.0.5) */
      if (!s.wrongEver) s.wrongEver = {};
      if (!composingNow) {
        const cmpLen = Math.min(typedChars.length, targetChars.length);
        for (let i = 0; i < cmpLen; i++) {
          if (typedChars[i] !== targetChars[i]) s.wrongEver[i] = 1;
        }
      }
      if (typedChars.length > (s.maxLen || 0)) s.maxLen = typedChars.length;
      const judgedLen = Math.min(targetChars.length, Math.max(s.maxLen || 0, typedChars.length));
      let wrongEver = 0;
      for (const k in s.wrongEver) { if (Number(k) < judgedLen) wrongEver++; }
      s.judged = judgedLen;
      s.correct = Math.max(0, judgedLen - wrongEver);

      if (composingNow) {
        /* 조합 중에는 소리·오타 판정을 미룬다 */
      } else if (e && e.inputType && e.inputType.indexOf('delete') === 0) {
        Sfx.key();
      } else if (typedChars.length > 0) {
        const lastIdx = typedChars.length - 1;
        if (lastIdx < targetChars.length && typedChars[lastIdx] === targetChars[lastIdx]) {
          Sfx.key();
        } else {
          Sfx.bad();
        }
      }
      if (!composingNow) bumpChars(1);       // 조합 중 자모마다 세지 않는다
      refreshLive(kind);
      if (typedVal === target && !s.done) {
        finishSentence(kind);
      }
    }

    /* 한글 조합 중 누른 엔터/스페이스 (v1.0.4) — 입력기가 '글자 완성'에 먼저 써서 예전엔 그냥 버렸다.
       기억해 두었다가 조합이 끝나는(compositionend) 순간 처리한다. 그래서 엔터를 두 번 누를 필요가 없다. */
    const isEnterKey = function (e) { return e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter'; };
    const isSpaceKey = function (e) { return e.key === ' ' || e.code === 'Space'; };
    const imeBusy = function (e) { return e.isComposing || e.keyCode === 229 || composing; };

    function bindSentenceInput(kind, id) {
      const inp = $(id);
      if (!inp) return;
      inp.addEventListener('focus', function () { imeFocused = true; updateHint(); });
      inp.addEventListener('blur', function () { imeFocused = false; updateHint(); });
      /* 한글 조합 중에도 치는 순간마다 바로 판정한다 (v1.0.2)
         — 예전엔 조합 중인 글자를 문장 줄 안에 끼워 넣어(ghost) 뒤 문장이 옆으로 밀렸고,
           조합이 끝나야(다음 글자를 시작해야) 판정해 표시가 한 박자씩 늦게 따라왔다 */
      inp.addEventListener('compositionstart', function () {
        composing = true;
        composingText = '';
      });
      inp.addEventListener('compositionupdate', function (e) {
        composingText = e.data || '';
      });
      let pendingEnter = false;
      const doEnter = function () {
        if (sess[kind].done || inp.value === sess[kind].target) nextSentence(kind);
      };
      inp.addEventListener('compositionend', function (e) {
        composing = false;
        composingText = '';
        handleSentenceInput(kind, inp, e, false);
        if (pendingEnter) { pendingEnter = false; doEnter(); }
      });
      inp.addEventListener('input', function (e) {
        handleSentenceInput(kind, inp, e, composing || !!e.isComposing);
      });
      inp.addEventListener('keydown', function (e) {
        if (!isEnterKey(e)) return;
        if (imeBusy(e)) { pendingEnter = true; return; }   // 조합이 끝나면 처리
        e.preventDefault();
        pendingEnter = false;
        doEnter();
      });
    }

    bindSentenceInput('quote', 'qInput');
    bindSentenceInput('major', 'mInput');

    const rainInp = $('rainInput');
    if (rainInp) {
      rainInp.addEventListener('focus', function () { imeFocused = true; updateHint(); });
      rainInp.addEventListener('blur', function () { imeFocused = false; updateHint(); });
      rainInp.addEventListener('input', function () {
        /* 조합 중 스페이스로 단어를 낸 뒤 들어온 빈칸은 지운다 */
        if (/^\s/.test(rainInp.value || '')) rainInp.value = (rainInp.value || '').replace(/^\s+/, '');
        const v = rainInp.value || '';
        rain.buffer = v.trim();
        const rt = $('rainTyped');
        if (rt) rt.textContent = v;
        updateWordHighlights();
        bumpChars(1);
      });
      rainInp.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          if (rain.running && !rain.over) { pauseRain(true); e.preventDefault(); }
          return;
        }
        if (isEnterKey(e) || isSpaceKey(e)) {
          if (imeBusy(e)) { rainPending = true; return; }   // 조합이 끝나면 처리
          e.preventDefault();
          rainPending = false;
          rainEnter();
        }
      });
      let rainPending = false;
      const rainEnter = function () {
        if (!rain.running || rain.over) { startRain(); return; }
        if (rain.paused) { resumeRain(); return; }
        rain.buffer = (rainInp.value || '').trim();
        submitRain();
        rainInp.value = '';
        const rt = $('rainTyped');
        if (rt) rt.textContent = '';
      };
      rainInp.addEventListener('compositionstart', function () { composing = true; });
      rainInp.addEventListener('compositionend', function () {
        composing = false;
        if (rainPending) { rainPending = false; rainEnter(); }
      });
    }

  /* ── 산성비 ──────────────────────────────────────── */
  const DIFF = {
    slow: { interval: 1250, speed: 30, max: 8, name: '느림' },
    normal: { interval: 900, speed: 44, max: 11, name: '보통' },
    fast: { interval: 620, speed: 60, max: 14, name: '빠름' }
  };

  const rain = {
    running: false, paused: false, over: false,
    words: [], score: 0, combo: 0, maxCombo: 0, lives: 5,
    buffer: '', spawnAt: 0, last: 0, raf: 0, autoPaused: false
  };

  function rainCfg() {
    return DIFF[$('rainDiff').querySelector('.on').dataset.diff] || DIFF.normal;
  }

  function rainPool() {
    const set = $('rainSet').querySelector('.on').dataset.set;
    return set === 'major' ? D.MAJOR_WORDS : D.DAILY_WORDS;
  }

  function drawLives() {
    const box = $('lives');
    box.innerHTML = '';
    for (let i = 0; i < 5; i++) {
      const s = document.createElement('span');
      s.textContent = '♥';
      if (i >= rain.lives) s.classList.add('lost');
      box.appendChild(s);
    }
  }

  function fieldSize() {
    const f = $('field');
    return { w: f.clientWidth, h: f.clientHeight };
  }

  function startRain() {
    clearTimeout(rain.overTimer);
    $('rainLayer').innerHTML = '';
    rain.words = [];
    rain.score = 0; rain.combo = 0; rain.maxCombo = 0; rain.lives = 5;
    rain.buffer = ''; rain.running = true; rain.paused = false; rain.over = false;
    rain.last = performance.now();
    rain.spawnAt = rain.last + 260;
    $('score').textContent = '0';
    $('combo').hidden = true;
    drawLives();
    showOverlay(false);
    $('rainPause').disabled = false;
    $('rainPause').textContent = '일시정지';
    renderRainTyped();
    Sfx.start();
    focusTyping();
    cancelAnimationFrame(rain.raf);
    rain.raf = requestAnimationFrame(rainLoop);
  }

  function rainLoop(t) {
    if (!rain.running) return;
    const dt = Math.min(60, t - rain.last);
    rain.last = t;

    if (!rain.paused) {
      const cfg = rainCfg();
      const size = fieldSize();

      /* 떨어뜨리기 */
      for (let i = rain.words.length - 1; i >= 0; i--) {
        const w = rain.words[i];
        w.y += (w.speed * dt) / 1000;
        if (w.el) w.el.style.transform = 'translate3d(-50%, ' + w.y.toFixed(1) + 'px, 0)';
        if (w.y > size.h - 26) {
          missWord(i, true);
        }
      }

      /* 새 단어 */
      if (t >= rain.spawnAt) {
        if (rain.words.length < cfg.max) spawnWord();
        const ramp = Math.max(0.62, 1 - rain.score / 900);
        rain.spawnAt = t + cfg.interval * ramp * (0.78 + Math.random() * 0.5);
      }
    }
    rain.raf = requestAnimationFrame(rainLoop);
  }

  function spawnWord() {
    const pool = rainPool();
    const used = {};
    rain.words.forEach(function (w) { if (w.y < 70) used[w.text] = 1; });
    let text = '';
    for (let i = 0; i < 20; i++) {
      const cand = pool[Math.floor(Math.random() * pool.length)];
      if (!used[cand]) { text = cand; break; }
    }
    if (!text) return;

    const size = fieldSize();
    const lanes = 6;
    const lane = Math.floor(Math.random() * lanes);
    const x = 13 + lane * (74 / (lanes - 1)) + (Math.random() * 5 - 2.5);
    const base = rainCfg().speed + Math.min(26, rain.score / 90);
    const lenFactor = 1 - Math.min(0.34, Math.max(0, text.length - 2) * 0.045);
    const el = document.createElement('div');
    el.className = 'word';
    el.style.left = clamp(x, 8, 92) + '%';
    el.style.opacity = '0';
    el.textContent = text;
    $('rainLayer').appendChild(el);

    const w = {
      text: text,
      x: clamp(x, 8, 92),
      y: -58 - Math.random() * 14,
      speed: base * lenFactor,
      el: el
    };
    rain.words.push(w);
    el.style.transform = 'translate3d(-50%, ' + w.y.toFixed(1) + 'px, 0)';
    setTimeout(function () { el.style.opacity = '1'; }, 60);
    updateWordHighlights();
  }

  function updateWordHighlights() {
    const b = rain.buffer;
    rain.words.forEach(function (w) {
      const el = w.el;
      if (!el) return;
      if (!b) {
        el.innerHTML = w.text;
        el.classList.remove('focus', 'ready');
        return;
      }
      if (w.text.indexOf(b) === 0) {
        el.innerHTML = '<span class="hit">' + escapeHtml(w.text.slice(0, b.length)) + '</span>' + escapeHtml(w.text.slice(b.length));
        el.classList.add('focus');
        el.classList.toggle('ready', w.text === b);
      } else {
        el.innerHTML = escapeHtml(w.text);
        el.classList.remove('focus', 'ready');
      }
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function commitRainChar(ch) {
    if (!rain.running || rain.paused || rain.over) return;
    if (rain.buffer.length >= 12) return;
    const next = rain.buffer + ch;
    const hit = rain.words.some(function (w) { return w.text.indexOf(next) === 0; });
    if (hit) {
      rain.buffer = next;
      Sfx.key();
      updateWordHighlights();
    } else {
      Sfx.bad();
      const el = rain.words.length ? rain.words[rain.words.length - 1].el : null;
      if (el) {
        el.classList.remove('wrong');
        void el.offsetWidth;
        el.classList.add('wrong');
      }
    }
    bumpChars(1);
  }

  function submitRain() {
    if (!rain.running || rain.paused || rain.over) return;
    const b = rain.buffer;
    if (!b) return;
    const idx = rain.words.findIndex(function (w) { return w.text === b; });
    if (idx >= 0) {
      clearWord(idx, false);
    } else {
      rain.combo = 0;
      updateCombo();
      Sfx.bad();
      rain.buffer = '';
      updateWordHighlights();
      renderRainTyped();
    }
  }

  function clearWord(idx, missed) {
    const w = rain.words[idx];
    if (!w) return;
    const el = w.el;
    if (!missed) {
      rain.combo++;
      if (rain.combo > rain.maxCombo) rain.maxCombo = rain.combo;
      const gain = 10 + w.text.length * 5 + Math.min(60, rain.combo * 2);
      rain.score += gain;
      $('score').textContent = String(rain.score);
      updateCombo();
      Sfx.clear(rain.combo);
      if (el) {
        el.style.setProperty('--y', w.y.toFixed(1) + 'px');
        el.classList.add('pop');
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 330);
        floatScore(w.x, w.y, '+' + gain);
      }
      rain.words.splice(idx, 1);
    } else {
      rain.words.splice(idx, 1);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }
    if (!missed) {
      rain.buffer = '';
      updateWordHighlights();
    }
    renderRainTyped();
  }

  function missWord(idx, bottom) {
    const w = rain.words[idx];
    if (!w) return;
    if (w.el && w.el.parentNode) w.el.parentNode.removeChild(w.el);
    rain.words.splice(idx, 1);
    rain.combo = 0;
    updateCombo();
    if (bottom) {
      rain.lives--;
      drawLives();
      Sfx.hurt();
      const f = $('field');
      f.classList.remove('shake');
      void f.offsetWidth;
      f.classList.add('shake');
      if (rain.lives <= 0) gameOver();
    }
  }

  function floatScore(x, y, text) {
    const f = $('field');
    const d = document.createElement('div');
    d.className = 'float';
    d.textContent = text;
    d.style.left = x + '%';
    d.style.top = Math.max(16, y) + 'px';
    f.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 780);
  }

  function updateCombo() {
    const c = $('combo');
    if (rain.combo >= 2) {
      c.hidden = false;
      c.textContent = rain.combo + ' COMBO';
      c.classList.toggle('big', rain.combo >= 10);
    } else {
      c.hidden = true;
    }
  }

  function renderRainTyped() {
    const box = $('rainTyped');
    box.innerHTML = '';
    if (!rain.buffer && !composingText) {
      const ph = document.createElement('span');
      ph.className = 'ph';
      ph.textContent = rain.running ? '단어를 입력해 보세요' : '시작하기를 눌러 주세요';
      box.appendChild(ph);
      return;
    }
    const ok = document.createElement('span');
    ok.className = 'ok';
    ok.textContent = rain.buffer;
    box.appendChild(ok);
    if (composingText) {
      const g = document.createElement('span');
      g.className = 'ghost';
      g.textContent = composingText;
      box.appendChild(g);
    }
  }

  function showOverlay(on) {
    $('rainOverlay').classList.toggle('on', !!on);
  }

  function pauseRain(auto) {
    if (!rain.running || rain.over) return;
    rain.paused = true;
    rain.autoPaused = !!auto;
    $('rainPause').textContent = '계속하기';
    const why = auto === 'tab'
      ? '다른 모드로 넘어가면서 멈췄어요.<br>돌아오면 이어서 할 수 있어요.'
      : (auto ? '창이 다른 곳을 보고 있어서 멈췄어요.<br>돌아오면 이어서 할 수 있어요.' : '숨 한 번 고르고 이어서 해요.');
    const card = $('rainOverlay').querySelector('.ov-card');
    card.innerHTML =
      '<div class="ov-emoji">⏸️</div>' +
      '<h2 class="ov-title">잠깐 쉬는 중</h2>' +
      '<p class="ov-desc">' + why + '</p>' +
      '<button class="btn primary big" id="rainResume">계속하기</button>' +
      '<div class="ov-best">지금 점수 <b>' + rain.score + '</b></div>';
    showOverlay(true);
    updateHint();
  }

  function resumeRain() {
    if (!rain.running) return;
    rain.paused = false;
    rain.last = performance.now();
    showOverlay(false);
    $('rainPause').textContent = '일시정지';
    focusTyping();
    updateHint();
  }

  function gameOver() {
    rain.running = false;
    rain.over = true;
    cancelAnimationFrame(rain.raf);
    Sfx.over();
    const diff = $('rainDiff').querySelector('.on').dataset.diff;
    const prevBest = state.stats.rain[diff] || 0;
    const isBest = rain.score > prevBest;
    if (isBest) state.stats.rain[diff] = rain.score;
    save();
    $('rainBest').textContent = String(state.stats.rain[diff] || 0);
    $('rainPause').disabled = true;
    const card = $('rainOverlay').querySelector('.ov-card');
    card.innerHTML =
      '<div class="ov-emoji">' + (isBest ? '🏆' : '🌧️') + '</div>' +
      '<h2 class="ov-title">' + (isBest ? '최고 점수 갱신!' : '오늘은 여기까지') + '</h2>' +
      '<p class="ov-desc">점수 <b>' + rain.score + '</b> · 최대 콤보 <b>' + rain.maxCombo + '</b><br>' +
      (isBest ? '이전 최고 ' + prevBest + '점을 넘었어요.' : '최고 점수는 ' + (state.stats.rain[diff] || 0) + '점이에요.') + '</p>' +
      '<button class="btn primary big" id="rainAgain">다시 하기</button>' +
      '<div class="ov-best">난이도 ' + DIFF[diff].name + ' · 단어 세트 ' + ($('rainSet').querySelector('.on').dataset.set === 'major' ? '전공 용어' : '일상 단어') + '</div>';
    showOverlay(true);
    updateChrome();
  }

  function stopRainToMenu() {
    rain.running = false;
    rain.paused = false;
    rain.over = false;
    cancelAnimationFrame(rain.raf);
    $('rainLayer').innerHTML = '';
    rain.words = [];
    rain.buffer = '';
    $('rainPause').disabled = true;
    $('rainPause').textContent = '일시정지';
    const card = $('rainOverlay').querySelector('.ov-card');
    card.innerHTML =
      '<div class="ov-emoji">🌧️</div>' +
      '<h2 class="ov-title">산성비 타자</h2>' +
      '<p class="ov-desc">위에서 내려오는 단어를 입력하고<br><b>Enter</b> 또는 <b>Space</b>로 터뜨려요. 바닥에 닿으면 하트가 하나 사라져요.</p>' +
      '<div class="ov-keys"><span><kbd>Enter</kbd> 제거</span><span><kbd>Space</kbd> 제거</span><span><kbd>Esc</kbd> 일시정지</span></div>' +
      '<button class="btn primary big" id="rainStart">시작하기</button>' +
      '<div class="ov-best" id="rainOvBest"></div>';
    showOverlay(true);
    renderRainTyped();
    updateOvBest();
  }

  function updateOvBest() {
    const el = $('rainOvBest');
    if (!el) return;
    const diff = $('rainDiff').querySelector('.on').dataset.diff;
    const best = state.stats.rain[diff] || 0;
    el.innerHTML = best ? '이 난이도 최고 <b>' + best + '</b>점' : '아직 기록이 없어요';
  }

  /* ── 뷰 전환 ─────────────────────────────────────── */
  let activeView = 'rain';
  function currentView() { return activeView; }

  const VIEW_SUB = {
    rain: '오늘도 한 단어',
    quote: '한 문장씩, 천천히',
    major: '기말까지, 정의 한 문장씩',
    stats: '쌓여 가는 기록'
  };

  function switchView(view) {
    if (view === activeView) {
      if (view === 'quote' || view === 'major') focusTypingSoon();
      return;
    }
    if (activeView === 'rain' && rain.running && !rain.paused && !rain.over) {
      pauseRain('tab');
    }
    activeView = view;
    document.querySelectorAll('.view').forEach(function (v) {
      v.classList.toggle('on', v.dataset.view === view);
    });
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('on', t.dataset.view === view);
    });
    $('brandSub').textContent = VIEW_SUB[view] || '';
    if (view === 'quote' || view === 'major') {
      if (!sess[view].target) buildQueue(view, true);
      focusTypingSoon();
    }
    if (view === 'stats') renderStats();
    updateHint();
  }

  /* ── 기록 화면 ───────────────────────────────────── */
  function fmtMin(sec) {
    sec = Math.round(sec || 0);
    if (sec < 60) return sec + '초';
    const m = Math.floor(sec / 60);
    if (m < 60) return m + '분';
    return Math.floor(m / 60) + '시간 ' + (m % 60) + '분';
  }

  function renderStats() {
    const st = state.stats;
    const t = todayStat();
    const todaySec = Math.round(t.seconds || 0);
    $('stToday').textContent = todaySec < 60 ? String(todaySec) : String(Math.floor(todaySec / 60));
    $('stTodayUnit').textContent = todaySec < 60 ? '초' : '분';
    const chars = t.chars || 0;
    $('stTodayChars').textContent = chars
      ? '오늘 ' + chars.toLocaleString() + '글자 · ' + (todaySec < 60
        ? Math.max(1, todaySec) + '초'
        : Math.floor(todaySec / 60) + '분 ' + (todaySec % 60) + '초')
      : '아직 시작 전이에요';
    $('stTotal').textContent = fmtMin(st.seconds || 0);
    $('stBestCpm').innerHTML = (st.bestCpm || 0) + '<span>타/분</span>';
    const acc = st.judged >= 10 ? Math.round((st.correct / st.judged) * 100) + '%' : '—';
    $('stAcc').textContent = acc;
    $('stSentences').textContent = String(st.sentences || 0);
    $('stRainSlow').textContent = String(st.rain.slow || 0);
    $('stRainNormal').textContent = String(st.rain.normal || 0);
    $('stRainFast').textContent = String(st.rain.fast || 0);

    const week = $('stWeek');
    week.innerHTML = '';
    const labels = ['일', '월', '화', '수', '목', '금', '토'];
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push(d);
    }
    const max = Math.max(60, ...days.map(function (d) {
      const k = dayKey(d);
      return (state.stats.days[k] && state.stats.days[k].seconds) || 0;
    }));
    days.forEach(function (d) {
      const k = dayKey(d);
      const sec = (state.stats.days[k] && state.stats.days[k].seconds) || 0;
      const bar = document.createElement('div');
      bar.className = 'bar' + (k === dayKey() ? ' today' : '');
      const i = document.createElement('i');
      i.style.height = Math.max(3, Math.round((sec / max) * 40)) + 'px';
      const b = document.createElement('b');
      b.textContent = sec ? (sec >= 60 ? Math.round(sec / 60) + 'm' : Math.round(sec) + 's') : '';
      const s = document.createElement('span');
      s.textContent = labels[d.getDay()];
      bar.appendChild(b); bar.appendChild(i); bar.appendChild(s);
      week.appendChild(bar);
    });
  }

  function updateChrome() {
    const t = todayStat();
    $('sbToday').textContent = '오늘 ' + Math.floor(t.seconds / 60) + '분';
    $('sbBest').textContent = '최고 ' + (state.stats.bestCpm || 0) + '타/분';
  }

  /* ── 시간 기록 ───────────────────────────────────── */
  let lastKeyAt = 0;
  document.addEventListener('keydown', function () { lastKeyAt = now(); }, true);
  setInterval(function () {
    if (!lastKeyAt) return;
    const active = activeView === 'rain' || activeView === 'quote' || activeView === 'major';
    if (!active || !document.hasFocus() || now() - lastKeyAt > 15000) return;
    const t = todayStat();
    t.seconds += 2;
    state.stats.seconds += 2;
    updateChrome();
    save();
  }, 2000);

  /* ── 내 문장 모달 ────────────────────────────────── */
  const modal = {
    kind: 'quote',
    item: null,
    open: false
  };

  function openModal(kind, item) {
    modal.kind = kind;
    modal.item = item || null;
    $('modalTitle').textContent = item ? '내 문장 고치기' : (kind === 'quote' ? '내 문장 추가' : '내 암기 문장 추가');
    $('modalDesc').textContent = kind === 'quote'
      ? '따라 치고 싶은 문장을 적어 주세요. 이 PC에만 저장돼요.'
      : '외우고 싶은 정의를 한 문장으로 적어 주세요. 과목과 장을 고르면 그 목록에 들어가요.';
    $('modalText').value = item ? item.text : '';
    $('modalExtra').innerHTML = kind === 'quote'
      ? '<div class="modal-row"><input id="modalSource" type="text" maxlength="40" placeholder="출처 (선택) · 예) 영화 &lt;코코&gt;"></div>'
      : '<div class="modal-row two">' +
        '<select id="modalSubject" class="select wide"><option value="실천론">사회복지실천론</option><option value="청문론">청소년문화론</option><option value="내 문장">기타</option></select>' +
        '<select id="modalChapter" class="select wide"><option value="">장 선택</option></select>' +
        '</div><div class="modal-row"><input id="modalSource" type="text" maxlength="40" placeholder="개념 이름 (선택) · 예) 비에스텍 7원칙"></div>';
    $('modalSource').value = item ? (item.source || '') : '';
    if (kind === 'major') {
      const chap = $('modalChapter');
      function fillChap(subj) {
        chap.innerHTML = '<option value="">장 선택</option>';
        const list = subj === '청문론' ? ['5장', '6장', '7장', '8장', '9장']
          : (subj === '실천론' ? ['5장', '6장', '7장', '8장', '9장', '10장', '11장', '12장'] : []);
        list.forEach(function (c) {
          const o = document.createElement('option');
          o.value = c; o.textContent = c;
          chap.appendChild(o);
        });
      }
      if (item && item.subject) $('modalSubject').value = item.subject;
      fillChap($('modalSubject').value);
      if (item && item.chapter) chap.value = item.chapter;
      $('modalSubject').addEventListener('change', function () { fillChap($('modalSubject').value); });
    }
    $('modalDelete').hidden = !item;
    $('modalWarn').hidden = true;
    $('modalScrim').hidden = false;
    $('modal').hidden = false;
    modal.open = true;
    setTimeout(function () { $('modalText').focus(); }, 30);
  }

  function closeModal() {
    modal.open = false;
    $('modalScrim').hidden = true;
    $('modal').hidden = true;
    focusTypingSoon();
  }

  function saveModal() {
    const text = ($('modalText').value || '').trim();
    if (text.length < 2) {
      $('modalWarn').hidden = false;
      return;
    }
    const kind = modal.kind;
    if (kind === 'quote') {
      const source = ($('modalSource').value || '').trim() || '내 문장';
      if (modal.item) {
        const t = (state.mine.quote || []).find(function (q) { return q.id === modal.item.id; });
        if (t) { t.text = text; t.source = source; }
      } else {
        state.mine.quote.push({ id: 'q' + now().toString(36), text: text, source: source });
      }
      save(true);
      ui.quoteFilter = 'mine';
      syncSeg($('qFilter'), 'filter', 'mine');
      buildQueue('quote', true);
      toast(modal.item ? '문장을 고쳤어요' : '내 문장에 담았어요');
    } else {
      const subject = ($('modalSubject') && $('modalSubject').value) || '내 문장';
      const chapter = ($('modalChapter') && $('modalChapter').value) || '';
      const tag = ($('modalSource').value || '').trim() || '내 문장';
      if (modal.item) {
        const t = (state.mine.major || []).find(function (m) { return m.id === modal.item.id; });
        if (t) { t.text = text; t.subject = subject; t.chapter = chapter; t.tag = tag; }
      } else {
        state.mine.major.push({ id: 'm' + now().toString(36), text: text, subject: subject, chapter: chapter, tag: tag });
      }
      save(true);
      $('mSubject').value = 'mine';
      fillChapters();
      buildQueue('major', true);
      toast(modal.item ? '문장을 고쳤어요' : '내 문장에 담았어요');
    }
    closeModal();
  }

  function deleteModalItem() {
    if (!modal.item) return;
    const kind = modal.kind;
    if (kind === 'quote') {
      state.mine.quote = (state.mine.quote || []).filter(function (q) { return q.id !== modal.item.id; });
    } else {
      state.mine.major = (state.mine.major || []).filter(function (m) { return m.id !== modal.item.id; });
    }
    save(true);
    buildQueue(kind, true);
    toast('내 문장에서 지웠어요');
    closeModal();
  }

  /* ── 토스트 ──────────────────────────────────────── */
  let toastTimer = 0;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    requestAnimationFrame(function () { t.classList.add('on'); });
    toastTimer = setTimeout(function () {
      t.classList.remove('on');
      setTimeout(function () { t.hidden = true; }, 220);
    }, 1900);
  }

  /* ── 필터 · 선택 UI ──────────────────────────────── */
  const ui = { quoteFilter: 'all' };

  function syncSeg(box, attr, value) {
    box.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('on', b.dataset[attr] === value);
    });
  }

  function fillChapters() {
    const subj = $('mSubject').value;
    const sel = $('mChapter');
    const keep = sel.value;
    sel.innerHTML = '<option value="all">전체 장</option>';
    let list = [];
    if (subj === '실천론') list = ['5장', '6장', '7장', '8장', '9장', '10장', '11장', '12장'];
    else if (subj === '청문론') list = ['5장', '6장', '7장', '8장', '9장', '10장'];
    else if (subj === 'all') list = ['5장', '6장', '7장', '8장', '9장', '10장', '11장', '12장'];
    else list = [];
    list.forEach(function (c) {
      const o = document.createElement('option');
      o.value = c; o.textContent = c;
      sel.appendChild(o);
    });
    if (Array.from(sel.options).some(function (o) { return o.value === keep; })) sel.value = keep;
  }

  /* ── 이벤트 연결 ─────────────────────────────────── */
  function bind() {
    /* 탭 */
    $('tabs').addEventListener('click', function (e) {
      const t = e.target.closest('.tab');
      if (!t) return;
      switchView(t.dataset.view);
    });

    /* 상단 도구 */
    $('btnTheme').addEventListener('click', function () {
      const cur = THEMES.indexOf(state.settings.theme);
      const next = THEMES[(cur + 1) % THEMES.length];
      applyTheme(next);
      toast(THEME_NAME[next]);
    });
    $('btnSound').addEventListener('click', function () {
      applySound(!state.settings.sound);
      if (state.settings.sound) Sfx.good();
    });
    $('btnSettings').addEventListener('click', function () { openSheet(); });
    $('sheetClose').addEventListener('click', preventDefaultAnd(closeSheet));
    $('sheetScrim').addEventListener('click', closeSheet);
    if (DESKTOP) {
      $('btnMin').hidden = false;
      $('btnClose').hidden = false;
      $('winSep').hidden = false;
      $('btnMin').addEventListener('click', function () { DESKTOP.minimize(); });
      $('btnClose').addEventListener('click', function () { DESKTOP.close(); });
      if (DESKTOP.togglePin) {
        $('btnPin').hidden = false;
        $('btnPin').addEventListener('click', function () {
          DESKTOP.togglePin().then(function (p) { setPinned(p); });
        });
        if (DESKTOP.isPinned) DESKTOP.isPinned().then(function (p) { setPinned(p); });
        if (DESKTOP.onPinChanged) DESKTOP.onPinChanged(setPinned);
        $('pinToggle').disabled = false;
        $('pinNote').textContent = '다른 창 위에 떠 있게 해요.';
        $('pinToggle').addEventListener('change', function () {
          DESKTOP.setPin($('pinToggle').checked).then(function (p) { setPinned(p); });
        });
      }
    }

    /* 설정 */
    document.querySelectorAll('[data-theme-pick]').forEach(function (b) {
      b.addEventListener('click', function () { applyTheme(b.dataset.themePick); });
    });
    $('opacity').addEventListener('input', function (e) { applyOpacity(e.target.value); });
    document.querySelectorAll('#fontSeg button').forEach(function (b) {
      b.addEventListener('click', function () { applyFont(b.dataset.font); });
    });
    $('soundToggle').addEventListener('change', function (e) { applySound(e.target.checked); });
    $('resetStats').addEventListener('click', function () {
      state.stats = JSON.parse(JSON.stringify(DEFAULTS.stats));
      save(true);
      renderStats();
      $('rainBest').textContent = '0';
      toast('타자 기록을 지웠어요');
    });

    /* 산성비 */
    $('rainSet').addEventListener('click', function (e) {
      const b = e.target.closest('button');
      if (!b) return;
      syncSeg($('rainSet'), 'set', b.dataset.set);
      if (rain.running) { stopRainToMenu(); }
      updateOvBest();
      focusTypingSoon();
    });
    $('rainDiff').addEventListener('click', function (e) {
      const b = e.target.closest('button');
      if (!b) return;
      syncSeg($('rainDiff'), 'diff', b.dataset.diff);
      $('rainBest').textContent = String(state.stats.rain[b.dataset.diff] || 0);
      if (rain.running) stopRainToMenu();
      updateOvBest();
      focusTypingSoon();
    });
    $('rainOverlay').addEventListener('click', function (e) {
      const b = e.target.closest('button');
      if (!b) return;
      const act = b.dataset.act || (b.id === 'rainResume' ? 'resume' : (b.id === 'rainAgain' ? 'again' : 'start'));
      if (act === 'start' || act === 'again') startRain();
      else if (act === 'resume') resumeRain();
    });
    $('rainPause').addEventListener('click', function () {
      if (!rain.running) return;
      if (rain.paused) resumeRain(); else pauseRain(false);
    });
    $('field').addEventListener('mousedown', function (e) {
      if (e.target.closest('button')) return;
      focusTyping();
    });

    /* 힐링 문장 */
    $('qFilter').addEventListener('click', function (e) {
      const b = e.target.closest('button');
      if (!b) return;
      ui.quoteFilter = b.dataset.filter;
      syncSeg($('qFilter'), 'filter', ui.quoteFilter);
      buildQueue('quote', true);
      focusTypingSoon();
    });
    $('qAdd').addEventListener('click', function () { openModal('quote'); });
    $('qSkip').addEventListener('click', function () { nextSentence('quote'); });
    $('qNext').addEventListener('click', function () { nextSentence('quote'); });
    $('qPad').addEventListener('mousedown', function (e) {
      if (e.target.closest('button')) return;
      focusTyping();
    });

    /* 전공 요점 */
    $('mSubject').addEventListener('change', function () {
      fillChapters();
      buildQueue('major', true);
      focusTypingSoon();
    });
    $('mChapter').addEventListener('change', function () {
      buildQueue('major', true);
      focusTypingSoon();
    });
    $('mAdd').addEventListener('click', function () { openModal('major'); });
    $('mSkip').addEventListener('click', function () { nextSentence('major'); });
    $('mNext').addEventListener('click', function () { nextSentence('major'); });
    $('mPad').addEventListener('mousedown', function (e) {
      if (e.target.closest('button')) return;
      focusTyping();
    });

    /* 모달 */
    $('modalCancel').addEventListener('click', closeModal);
    $('modalScrim').addEventListener('click', closeModal);
    $('modalSave').addEventListener('click', saveModal);
    $('modalDelete').addEventListener('click', deleteModalItem);
    $('modalText').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveModal(); }
      if (e.key === 'Escape') { e.preventDefault(); closeModal(); }
    });

    /* 바깥을 클릭하면 입력칸으로 돌아오기 (타자 게임이 계속 받도록) */
    document.addEventListener('mouseup', function (e) {
      if (modal.open || !$('sheet').hidden) return;
      if (e.target.closest('input, textarea, select, .modal, .sheet, .topbar')) return;
      if (activeView === 'quote' || activeView === 'major' || (activeView === 'rain' && rain.running)) {
        if (e.target.closest('.pad, .field, .typebar, .toolrow')) focusTyping();
      }
    });

    /* 창이 다른 곳을 보면 산성비는 잠시 멈춤 */
    window.addEventListener('blur', function () {
      if (activeView === 'rain' && rain.running && !rain.paused && !rain.over) pauseRain(true);
    });
    window.addEventListener('focus', function () {
      if (activeView === 'quote' || activeView === 'major' || (activeView === 'rain' && rain.running && !rain.paused)) focusTyping();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (modal.open) { closeModal(); return; }
        if (!$('sheet').hidden) { closeSheet(); return; }
      }
    }, true);

    /* 어딘가를 눌러 입력칸 포커스가 풀린 채로 타자를 시작하면, 첫 글자를 놓치더라도
       바로 입력칸으로 돌아와 다음 글자부터는 들어가게 한다 (v1.0.5) */
    document.addEventListener('keydown', function (e) {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (modal.open || !$('sheet').hidden) return;
      if (!e.key || e.key.length !== 1) return;
      const a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
      if (activeView === 'stats') return;
      focusTyping();
    }, true);

    /* PC 앱: 창이 앞으로 오면 바로 칠 수 있게 */
    if (DESKTOP && DESKTOP.onFocused) {
      DESKTOP.onFocused(function () {
        if (modal.open || !$('sheet').hidden) return;
        if (activeView === 'quote' || activeView === 'major' || (activeView === 'rain' && rain.running && !rain.paused)) {
          focusTyping();
        }
      });
    }
  }

  function preventDefaultAnd(fn) {
    return function (e) { if (e) e.preventDefault(); fn(); };
  }

  function setPinned(p) {
    $('btnPin').classList.toggle('on', !!p);
    $('pinToggle').checked = !!p;
  }

  function openSheet() {
    $('sheet').hidden = false;
    $('sheetScrim').hidden = false;
    $('opacity').value = String(state.settings.opacity);
    $('opVal').textContent = state.settings.opacity + '%';
  }
  function closeSheet() {
    $('sheet').hidden = true;
    $('sheetScrim').hidden = true;
    if (modal.open) return;
    focusTypingSoon();
  }

  /* ── 시작 ────────────────────────────────────────── */
  function init() {
    document.body.classList.toggle('desktop', !!DESKTOP);

    applyTheme(state.settings.theme);
    applyFont(state.settings.font || 'm');
    applySound(state.settings.sound !== false);
    applyOpacity(state.settings.opacity || 100);
    $('verNum').textContent = APP_VERSION;

    $('rainBest').textContent = String(state.stats.rain.normal || 0);
    drawLives();
    renderRainTyped();
    updateOvBest();
    updateChrome();
    fillChapters();
    buildQueue('quote', true);
    buildQueue('major', true);
    updateHint();
    bind();

    /* 첫 화면: 산성비 시작 카드 */
    stopRainToMenu();
    if (DESKTOP && DESKTOP.ready) DESKTOP.ready();
    setTimeout(updateChrome, 500);

    /* 웹(PWA)에서만 서비스 워커 등록 — PC 앱은 내장 파일을 그대로 씁니다 */
    if (!DESKTOP && 'serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () {});
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
