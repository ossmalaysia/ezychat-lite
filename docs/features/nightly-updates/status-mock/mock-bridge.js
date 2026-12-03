// MOCK ONLY (nightly-updates): stands in for the desktop preload bridges (window.wati, window.watiUpdates)
// so the real Status & Service page logic (status.js) runs in a browser. Nothing is installed or started.
// Query: ?lang=en|ms|zh-CN&scenario=<id>. Choices are kept in localStorage.
/* global window, document, localStorage, location */
(function () {
  'use strict';
  var params = new URLSearchParams(location.search);
  var lang = params.get('lang') || localStorage.getItem('mock.lang') || 'en';
  var SCENARIOS = [
    'service',
    'standalone',
    'unpacked',
    'updatedLastNight',
    'failedRolledBack',
    'waitingQuiet',
    'upToDate',
  ];
  var scenario = params.get('scenario') || localStorage.getItem('mock.scenario') || 'service';
  if (SCENARIOS.indexOf(scenario) < 0) scenario = 'service';
  var saved = JSON.parse(
    localStorage.getItem('mock.nightly') || '{"enabled":false,"time":"03:00"}',
  );
  if (params.get('nightly') === 'on') saved.enabled = true;
  if (params.get('nightly') === 'off') saved.enabled = false;
  var listeners = [];
  var updateListeners = [];
  var CURRENT = '0.1.41';
  var NEXT = '0.1.42';

  function nightly() {
    var blocked =
      scenario === 'standalone' ? 'needsService' : scenario === 'unpacked' ? 'notInstalled' : null;
    return {
      enabled: saved.enabled,
      time: saved.time,
      blocked: blocked,
      available: scenario === 'upToDate' || scenario === 'updatedLastNight' ? null : NEXT,
      waitingUntil: scenario === 'waitingQuiet' ? '05:00' : null,
      last:
        scenario === 'updatedLastNight'
          ? { status: 'success', from: '0.1.40', version: CURRENT, time: '03:04' }
          : scenario === 'failedRolledBack'
            ? { status: 'rolled_back', from: CURRENT, version: NEXT, time: '03:06' }
            : null,
    };
  }

  function status() {
    var service = scenario !== 'standalone';
    return {
      locale: lang,
      intlTag: lang === 'zh-CN' ? 'zh-CN' : lang === 'ms' ? 'ms-MY' : 'en-GB',
      strings: window.MOCK_STRINGS[lang],
      productName: 'EzyChat Enterprise',
      version: CURRENT,
      serverVersion: CURRENT,
      mode: service ? 'client' : 'standalone',
      serverState: service ? 'external' : 'running',
      serverMode: service ? 'service' : 'standalone',
      url: 'http://127.0.0.1:7440',
      dataDir: service
        ? 'C:\\ProgramData\\ezychat-enterprise'
        : 'C:\\Users\\aisyah\\AppData\\Roaming\\EzyChat Enterprise\\data',
      keepInTray: true,
      serviceSupported: true,
      serviceState: service ? 'running' : 'not-installed',
      busy: null,
      logs: [
        '{"level":30,"mod":"wa","msg":"connection open"}',
        '{"level":30,"mod":"desktop-updates","event":"nightly_check","version":"' + NEXT + '"}',
      ],
      nightly: nightly(),
    };
  }

  function updateState() {
    var available = scenario !== 'upToDate' && scenario !== 'updatedLastNight';
    return {
      isHost: true,
      status: available ? 'available' : 'current',
      currentVersion: CURRENT,
      checkedAt: '2026-12-03T09:12:00+08:00',
      release: available
        ? {
            version: NEXT,
            name: 'v' + NEXT,
            notes: '',
            publishedAt: '2026-12-03T00:00:00Z',
            prerelease: false,
            releaseUrl: 'https://dl.ezychat.ai/enterprise',
            downloadUrl:
              'https://dl.ezychat.ai/enterprise/v' +
              NEXT +
              '/EzyChat-Enterprise-' +
              NEXT +
              '-win-x64.exe',
            assetName: 'EzyChat-Enterprise-' + NEXT + '-win-x64.exe',
            assetSize: 98765432,
            assetSha256: 'a'.repeat(64),
          }
        : null,
      error: null,
      transfer: {
        status: 'idle',
        version: null,
        downloadedBytes: 0,
        totalBytes: null,
        error: null,
      },
      canInstall: scenario !== 'unpacked',
      installUnavailableReason:
        scenario === 'unpacked'
          ? 'Install EzyChat Enterprise in Program Files to use automatic updates. Unpacked builds can download the installer.'
          : null,
      lastInstall: null,
    };
  }

  function changed() {
    listeners.forEach(function (fn) {
      fn();
    });
  }
  var noop = function () {
    return Promise.resolve();
  };

  window.wati = {
    getStatus: function () {
      return Promise.resolve(status());
    },
    onStatusChanged: function (fn) {
      listeners.push(fn);
    },
    // Proposed: the window writes the shared setting (the same one Settings → General writes).
    setNightlyUpdates: function (value) {
      saved = { enabled: !!value.enabled, time: value.time || saved.time };
      localStorage.setItem('mock.nightly', JSON.stringify(saved));
      changed();
      return Promise.resolve();
    },
    setKeepInTray: noop,
    openMain: noop,
    openLogs: noop,
    resetAdmin: noop,
    enableService: noop,
    disableService: noop,
    startService: noop,
    stopService: noop,
  };
  window.watiUpdates = {
    getState: function () {
      return Promise.resolve(updateState());
    },
    check: function () {
      return Promise.resolve(updateState());
    },
    openDownload: noop,
    openRelease: noop,
    installUpdate: noop,
    cancelDownload: noop,
    onChanged: function (fn) {
      updateListeners.push(fn);
      return function () {};
    },
  };

  // The dashed "Mock only" strip: scenario and language.
  document.addEventListener('DOMContentLoaded', function () {
    var pick = document.getElementById('mock-scenario');
    var langPick = document.getElementById('mock-lang');
    if (!pick || !langPick) return;
    pick.value = scenario;
    langPick.value = lang;
    pick.addEventListener('change', function () {
      localStorage.setItem('mock.scenario', pick.value);
      location.search = '';
    });
    langPick.addEventListener('change', function () {
      localStorage.setItem('mock.lang', langPick.value);
      location.search = '';
    });
  });
})();
