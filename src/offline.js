'use strict';
(() => {
  const page = document.documentElement;
  const sw = navigator.serviceWorker;
  let registration, starting, verifying, checkedRevision;
  let lastProgress = 0;
  const retry = () => initialize(true);

  function status(text, action, temporary) {
    if (state !== 'running' && state !== 'starting') notice(text, action, temporary);
  }

  function failed(quota) {
    if (page.dataset.offline === 'ready') return;
    page.dataset.offline = 'incomplete';
    status(quota ? 'Освободите место на устройстве.' : 'Для загрузки нужен интернет.', retry);
  }

  function verify() {
    if (verifying || !registration?.active) return;
    verifying = true;
    const channel = new MessageChannel();
    const timeout = setTimeout(() => {
      verifying = false;
      channel.port1.close();
      failed(false);
    }, 90000);
    channel.port1.onmessage = ({data}) => {
      clearTimeout(timeout);
      verifying = false;
      channel.port1.close();
      if (data.error) return failed(data.quota);
      checkedRevision = data.revision;
      page.dataset.offline = 'ready';
      page.dataset.revision = checkedRevision;
      page.dataset.bytes = data.bytes;
      status('Готово к работе без интернета', null, true);
    };
    registration.active.postMessage('verify', [channel.port2]);
  }

  async function initialize(update) {
    if (starting) return;
    starting = true;
    try {
      if (!sw) throw Error('Service Worker unavailable');
      if (!registration) registration = await sw.getRegistration('./');
      if (!registration || (!registration.active && !registration.installing)) {
        registration = await sw.register('./sw.js', {scope: './', updateViaCache: 'none'});
        update = false;
      }
      registration.addEventListener('updatefound', watchInstall);
      watchInstall();
      if (!checkedRevision) verify();
      if (update && navigator.onLine && registration.active) await registration.update();
    } catch { failed(false); }
    finally { starting = false; }
  }

  function watchInstall() {
    const installing = registration.installing;
    if (!installing) return;
    installing.addEventListener('statechange', () => {
      if (installing.state === 'redundant' && !registration.active) failed(false);
      if (installing.state === 'activated') verify();
    });
  }

  if (!sw) {
    status('Для автономной работы откройте приложение в Safari.');
    return;
  }
  page.dataset.offline = 'loading';
  status('Подготовка к работе без интернета…');
  sw.addEventListener('controllerchange', verify);
  sw.addEventListener('message', ({data}) => {
    if (checkedRevision || (registration?.active && !verifying)) return;
    if (data.type === 'failure') failed(data.quota);
    if (data.type === 'progress') {
      page.dataset.offline = 'loading';
      const progress = Math.floor(100 * data.bytes / data.total);
      if (progress > lastProgress) {
        lastProgress = progress;
        status('Загрузка ресурсов · ' + progress + '%');
      }
    }
  });
  navigator.storage?.persist?.().catch(() => {});
  initialize(true);
  window.addEventListener('online', retry);
  setInterval(() => {
    if (!document.hidden && navigator.onLine && registration) registration.update().catch(() => {});
  }, 3600000);
})();
