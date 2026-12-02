'use strict';

/* 타자 위젯 — 화면(app/)과 PC 창 사이의 다리
   window.typingWidget 이 있을 때만 웹 화면이 'PC 앱'으로 동작합니다. */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('typingWidget', {
  isDesktop: true,
  platform: process.platform,

  /* 창 제어 */
  minimize: function () { ipcRenderer.send('win:minimize'); },
  close: function () { ipcRenderer.send('win:close'); },
  setOpacity: function (v) { return ipcRenderer.invoke('win:setOpacity', v); },
  setBackground: function (color) { return ipcRenderer.invoke('win:setBackground', color); },

  /* 항상 위에 고정 */
  togglePin: function () { return ipcRenderer.invoke('win:togglePin'); },
  setPin: function (v) { return ipcRenderer.invoke('win:setPin', !!v); },
  isPinned: function () { return ipcRenderer.invoke('win:isPinned'); },
  onPinChanged: function (cb) {
    ipcRenderer.on('pin-changed', function (_e, v) { cb(!!v); });
  },

  /* 첫 화면이 그려졌다고 알려 창을 띄운다 */
  ready: function () { ipcRenderer.send('app:ready'); },
  version: function () { return ipcRenderer.invoke('app:version'); },
  onFocused: function (cb) { ipcRenderer.on('win:focused', function () { cb(); }); }
});
