'use strict';

/* 타자 위젯 — Electron 메인 프로세스
   위젯 크기(680×560)로 뜨는 프레임 없는 창, 항상 위에 고정·투명도·창 위치 기억. */

const { app, BrowserWindow, ipcMain, Menu, screen, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const WIN_W = 680;
const WIN_H = 560;
const MIN_W = 520;
const MIN_H = 460;

const IS_MAC = process.platform === 'darwin';
const INDEX = path.join(__dirname, '..', 'index.html');

let win = null;
let pinned = false;
let quitting = false;

const STATE_FILE = path.join(app.getPath('userData'), 'window-state.json');

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function writeJSON(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
  } catch (e) { /* 기록 실패는 앱을 멈추지 않는다 */ }
}

/* 저장해 둔 창 자리 — 모니터를 뽑았거나 해상도가 바뀌어 화면 밖이면 기본값으로 */
function savedBounds() {
  const st = readJSON(STATE_FILE, null) || {};
  const b = st.bounds;
  if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.width) || !Number.isFinite(b.height)) {
    return null;
  }
  const width = Math.max(MIN_W, Math.min(1600, Math.round(b.width)));
  const height = Math.max(MIN_H, Math.min(1200, Math.round(b.height)));
  const visible = screen.getAllDisplays().some(function (d) {
    const a = d.workArea;
    return b.x < a.x + a.width - 60 && b.x + width > a.x + 60 && b.y < a.y + a.height - 40 && b.y + height > a.y + 20;
  });
  if (!visible) return null;
  return { x: Math.round(b.x), y: Math.round(b.y), width: width, height: height };
}

function defaultBounds() {
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(WIN_W, area.width - 40);
  const height = Math.min(WIN_H, area.height - 60);
  return {
    width: width,
    height: height,
    x: Math.round(area.x + area.width - width - 36),
    y: Math.round(area.y + 64)
  };
}

function saveBounds() {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  const prev = readJSON(STATE_FILE, {}) || {};
  prev.bounds = { x: b.x, y: b.y, width: b.width, height: b.height };
  prev.pinned = pinned;
  writeJSON(STATE_FILE, prev);
}

function createWindow() {
  const bounds = savedBounds() || defaultBounds();
  const st = readJSON(STATE_FILE, {}) || {};
  pinned = !!st.pinned;

  win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: MIN_W,
    minHeight: MIN_H,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    show: false,
    title: '타자 위젯',
    backgroundColor: '#f8f1e7',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    /* 투명 창 대신 일반 창을 씁니다 — 윈도우에서 가장자리 리사이즈가 살아 있고,
       투명도는 win.setOpacity로 조절해요. */
    focusable: true,
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  win.setAlwaysOnTop(pinned, 'floating');
  Menu.setApplicationMenu(null);

  win.loadFile(INDEX);

  /* 화면이 늦어도 창은 뜨게 — ready-to-show가 안 와도 1.2초 뒤 보여 준다 */
  const t1 = setTimeout(showWindow, 1200);
  win.once('ready-to-show', function () {
    clearTimeout(t1);
    showWindow();
  });

  win.on('resize', debounce(saveBounds, 400));
  win.on('move', debounce(saveBounds, 600));
  win.on('close', saveBounds);
  win.on('closed', function () { win = null; });

  /* 외부 링크는 기본 브라우저로 */
  win.webContents.setWindowOpenHandler(function (details) {
    if (/^https?:/i.test(details.url)) shell.openExternal(details.url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', function (e, url) {
    if (!url.startsWith('file://')) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  /* 창이 다시 앞으로 오면 화면에 포커스를 준다 (입력칸이 바로 살아나게) */
  win.on('focus', function () {
    if (win && !win.isDestroyed()) win.webContents.send('win:focused');
  });
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function debounce(fn, ms) {
  let t = 0;
  return function () {
    clearTimeout(t);
    t = setTimeout(fn, ms);
  };
}

/* 같은 앱을 또 열면 기존 창을 앞으로 */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', function () { showWindow(); });

  app.whenReady().then(function () {
    createWindow();
    app.on('activate', function () {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showWindow();
    });
  });

  app.on('window-all-closed', function () {
    if (quitting || !IS_MAC) app.quit();
  });
}

/* ── IPC ─────────────────────────────────────────── */
ipcMain.handle('win:togglePin', function () {
  pinned = !pinned;
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(pinned, 'floating');
  saveBounds();
  return pinned;
});

ipcMain.handle('win:setPin', function (_e, v) {
  pinned = !!v;
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(pinned, 'floating');
  saveBounds();
  return pinned;
});

ipcMain.handle('win:isPinned', function () { return pinned; });

ipcMain.handle('win:setOpacity', function (_e, v) {
  const n = Math.max(0.35, Math.min(1, Number(v) || 1));
  if (win && !win.isDestroyed() && win.setOpacity) win.setOpacity(n);
  return n;
});

ipcMain.handle('win:setBackground', function (_e, color) {
  if (win && !win.isDestroyed() && /^#[0-9a-f]{6}$/i.test(String(color || ''))) {
    win.setBackgroundColor(String(color));
  }
  return true;
});

ipcMain.on('win:minimize', function () {
  if (win && !win.isDestroyed()) win.minimize();
});

ipcMain.on('win:close', function () {
  if (win && !win.isDestroyed()) win.close();
});

ipcMain.on('app:ready', function () { showWindow(); });

ipcMain.handle('app:version', function () { return app.getVersion(); });
