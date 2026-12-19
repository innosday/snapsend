import { Link, deviceName } from './transfer.js';
import { PRESETS, compressImage, compressVideo, isImage, isVideo, canCompressVideo } from './compress.js';

/* global qrcode */
const $ = (id) => document.getElementById(id);
const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
document.body.classList.toggle('mobile', isMobile);

// ───────── 공통 유틸 ─────────
function fmtBytes(n) {
  if (!Number.isFinite(n)) return '-';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i === 0 ? 0 : n < 10 ? 1 : 0)}${u[i]}`;
}
const fmtSpeed = (bps) => `${fmtBytes(bps)}/s`;
const pct = (x) => `${Math.round(x * 100)}%`;

let toastTimer;
function toast(msg, ms = 3000) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function saveFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const canShareFiles = (files) => !!navigator.canShare && (() => {
  try { return navigator.canShare({ files }); } catch { return false; }
})();

async function shareFiles(files) {
  try {
    await navigator.share({ files });
  } catch (e) {
    if (e.name !== 'AbortError') toast('공유 실패: ' + e.message);
  }
}

// 전송/압축 중에는 화면이 꺼지지 않게
let wakeLock = null;
let awakeReasons = 0;
async function keepAwake(on) {
  awakeReasons = Math.max(0, awakeReasons + (on ? 1 : -1));
  try {
    if (awakeReasons > 0 && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (awakeReasons === 0 && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { /* 지원 안 함 */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && awakeReasons > 0) { awakeReasons--; keepAwake(true); }
});

// ───────── 화면 전환 ─────────
function showView(name) {
  $('pairView').hidden = name !== 'pair';
  $('mainView').hidden = name !== 'main';
}

function setBadge(state, text) {
  const b = $('connBadge');
  b.className = 'badge ' + state;
  b.textContent = text;
}

function setStatus(el, text, cls = '') {
  el.textContent = text;
  el.className = 'status ' + cls;
}

// ───────── 연결 ─────────
const link = new Link();
let role = null; // 'host' | 'join'

function renderQR(url) {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

async function startHost() {
  if (link.peer && role !== 'host') link.destroy();
  role = 'host';
  $('hostArea').hidden = false;
  $('startHostBtn').hidden = true;
  setStatus($('hostStatus'), '연결 준비 중…');
  setBadge('wait', '준비 중');
  try {
    const code = await link.host();
    const url = `${location.origin}${location.pathname}#c=${code}`;
    renderQR(url);
    $('hostCode').textContent = code;
    setStatus($('hostStatus'), '휴대폰 연결을 기다리는 중…');
    setBadge('wait', '대기 중');
  } catch (e) {
    console.error(e);
    setStatus($('hostStatus'), '연결 서버에 접속하지 못했어요. 인터넷 연결을 확인하고 새로고침해 주세요.', 'err');
    setBadge('off', '오류');
  }
}

async function doJoin(code) {
  if (!/^\d{6}$/.test(code)) {
    setStatus($('joinStatus'), '6자리 숫자를 입력하세요.', 'err');
    return;
  }
  if (role === 'host') link.destroy();
  role = 'join';
  setStatus($('joinStatus'), '연결 중…');
  setBadge('wait', '연결 중');
  try {
    await link.join(code);
    localStorage.setItem('fmt-last-code', code);
    sessionStorage.setItem('fmt-join', code); // 페이지가 다시 열리면 자동 재연결
  } catch (e) {
    console.error(e);
    setStatus($('joinStatus'), e.message || String(e), 'err');
    setBadge('off', '연결 안 됨');
  }
}

link.addEventListener('open', () => {
  setBadge('on', '연결됨');
  setStatus($('joinStatus'), '연결됐어요!', 'ok');
  setStatus($('hostStatus'), '연결됐어요!', 'ok');
  $('peerInfo').textContent = '🔗 연결됨';
  $('disconnectBtn').hidden = false;
  $('recvHint').textContent = '상대 기기에서 보낸 파일이 여기에 나타나요.';
  showView('main');
  toast('연결됐어요! 이제 파일을 보내세요.');
  updateButtons();
});

link.addEventListener('hello', (e) => {
  $('peerInfo').textContent = `🔗 ${e.detail} 와(과) 연결됨 · 이 기기: ${deviceName()}`;
});

link.addEventListener('close', () => {
  setBadge('off', '연결 끊김');
  $('peerInfo').textContent = '연결이 끊겼어요';
  $('disconnectBtn').hidden = true;
  if (role === 'host') setStatus($('hostStatus'), '연결이 끊겼어요. 다시 연결을 기다리는 중…');
  else setStatus($('joinStatus'), '연결이 끊겼어요. 다시 연결하려면 [연결]을 누르세요.', 'err');
  toast('연결이 끊겼어요');
  updateButtons();
});

link.addEventListener('error', (e) => {
  const err = e.detail;
  console.warn(err);
  const t = err?.type;
  if (t === 'network' || t === 'server-error' || t === 'socket-error') {
    if (!link.connected) toast('연결 서버와 통신이 원활하지 않아요. 잠시 후 다시 시도하세요.');
  } else if (t === 'webrtc' || t === 'negotiation-failed') {
    toast('기기 간 직접 연결에 실패했어요. 같은 Wi-Fi에 연결해 보세요.');
  }
});

// ───────── 압축 설정 ─────────
const SETTINGS_KEY = 'fmt-settings-v1';
const DEFAULT_SETTINGS = { preset: 'balanced', ...structuredClone(PRESETS.balanced) };
let settings = (() => {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY)) }; } catch { return structuredClone(DEFAULT_SETTINGS); }
})();

const PRESET_HINT = {
  original: '압축하지 않고 원본 그대로 보내요. 같은 Wi-Fi라면 대개 이게 제일 빨라요.',
  balanced: '사진은 2560px, 동영상은 1080p로 줄여요. 화질 차이는 거의 없고 용량은 보통 50~80% 줄어요.',
  small: '사진은 1920px, 동영상은 720p로 줄여요. 메신저 공유용으로 충분하고 용량이 가장 작아요.',
  custom: '세부 설정 값으로 압축해요.',
};

function writeForm() {
  const { image: im, video: vd } = settings;
  const base = PRESETS.balanced;
  $('imgOn').checked = !!im.enabled;
  $('imgMax').value = String(im.maxSide ?? base.image.maxSide);
  $('imgQ').value = String(im.quality ?? base.image.quality);
  $('imgQOut').textContent = Math.round(+$('imgQ').value * 100);
  $('imgFmt').value = im.format ?? base.image.format;
  $('vidOn').checked = !!vd.enabled;
  $('vidRes').value = String(vd.shortSide ?? base.video.shortSide);
  $('vidQ').value = vd.quality ?? base.video.quality;
  for (const b of $('preset').children) b.classList.toggle('active', b.dataset.preset === settings.preset);
  $('presetHint').textContent = PRESET_HINT[settings.preset] ?? '';
}

function readForm() {
  settings.image = {
    enabled: $('imgOn').checked,
    maxSide: +$('imgMax').value,
    quality: +$('imgQ').value,
    format: $('imgFmt').value,
  };
  settings.video = {
    enabled: $('vidOn').checked,
    shortSide: +$('vidRes').value,
    quality: $('vidQ').value,
  };
}

function onSettingsChanged() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  for (const it of queue) if (it.status !== 'sent') updateItem(it);
  updateSummary();
}

$('preset').addEventListener('click', (e) => {
  const name = e.target.closest('button')?.dataset.preset;
  if (!name) return;
  const p = PRESETS[name];
  settings.preset = name;
  // '원본' 프리셋이어도 세부 값은 유지하고 켜짐/꺼짐만 바꿈
  settings.image = { ...settings.image, ...(p.image.enabled ? p.image : { enabled: false }) };
  settings.video = { ...settings.video, ...(p.video.enabled ? p.video : { enabled: false }) };
  writeForm();
  onSettingsChanged();
});

$('customOpts').addEventListener('input', () => {
  readForm();
  $('imgQOut').textContent = Math.round(+$('imgQ').value * 100);
  settings.preset = 'custom';
  for (const b of $('preset').children) b.classList.remove('active');
  $('presetHint').textContent = PRESET_HINT.custom;
  onSettingsChanged();
});

if (!canCompressVideo()) {
  $('vidSupport').textContent = '⚠️ 이 브라우저는 동영상 압축(WebCodecs)을 지원하지 않아 동영상은 원본으로 전송돼요. 최신 Chrome/Safari(iOS 16.4+)를 사용하세요.';
}

// ───────── 보내기 목록 ─────────
/** @type {Array<{id:number,file:File,kind:string,out:File|null,outKey:string|null,note:string,status:string,progress:number,speed:number,el:HTMLElement,url?:string}>} */
let queue = [];
let seq = 0;
let busy = false;
let control = null;

function keyFor(it) {
  if (it.kind === 'image' && settings.image.enabled) return 'img:' + JSON.stringify(settings.image);
  if (it.kind === 'video' && settings.video.enabled && canCompressVideo()) return 'vid:' + JSON.stringify(settings.video);
  return 'orig';
}

function makeItemEl(thumbHTML) {
  const li = document.createElement('li');
  li.className = 'item';
  li.innerHTML = `<div class="thumb">${thumbHTML}</div>
    <div style="min-width:0"><div class="name"></div><div class="meta"></div><div class="bar" hidden><i></i></div></div>
    <div class="side"></div>`;
  return li;
}

// 썸네일은 작은 JPEG 로 따로 만들어서 표시 (원본 사진을 그대로 <img> 로 띄우면
// 장당 수십 MB 메모리를 써서 iPhone Safari 가 페이지를 강제로 다시 불러올 수 있음)
const THUMB = 112;
let thumbChain = Promise.resolve();
function fillSmallThumb(file, thumbEl) {
  thumbChain = thumbChain.then(async () => {
    if (!thumbEl.isConnected) return;
    let src = null;
    let tmpUrl = null;
    try {
      try {
        src = await createImageBitmap(file, { imageOrientation: 'from-image', resizeWidth: THUMB * 2, resizeQuality: 'medium' });
      } catch {
        tmpUrl = URL.createObjectURL(file);
        src = await new Promise((res, rej) => {
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = rej;
          img.src = tmpUrl;
        });
      }
      const w = src.width;
      const h = src.height;
      const sc = Math.min(1, (THUMB * 2) / Math.min(w, h));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * sc));
      c.height = Math.max(1, Math.round(h * sc));
      c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.7));
      if (!blob || !thumbEl.isConnected) return;
      const url = URL.createObjectURL(blob);
      const img = document.createElement('img');
      img.alt = '';
      img.src = url;
      thumbEl.replaceChildren(img);
    } catch {
      /* 표시할 수 없는 형식(PC 의 HEIC 등) → 아이콘 유지 */
    } finally {
      src?.close?.();
      if (tmpUrl) URL.revokeObjectURL(tmpUrl);
    }
  });
}

function thumbFor(file, kind, allowVideo) {
  if (kind === 'image') return { url: null, html: '🖼️', lazyImage: true };
  if (kind === 'video' && allowVideo) {
    const url = URL.createObjectURL(file);
    return { url, html: `<video src="${url}#t=0.1" muted playsinline preload="metadata"></video>` };
  }
  return { url: null, html: kind === 'video' ? '🎬' : '📄' };
}

function addFiles(files) {
  for (const file of files) {
    const kind = isImage(file) ? 'image' : isVideo(file) ? 'video' : 'other';
    const th = thumbFor(file, kind, false);
    const it = { id: ++seq, file, kind, out: null, outKey: null, note: '', status: 'ready', progress: 0, speed: 0, url: th.url };
    it.el = makeItemEl(th.html);
    if (th.lazyImage) fillSmallThumb(file, it.el.querySelector('.thumb'));
    it.el.querySelector('.name').textContent = file.name;
    it.el.querySelector('.side').addEventListener('click', (e) => {
      const act = e.target.closest('button')?.dataset.act;
      if (act === 'remove') removeItem(it);
      if (act === 'save' && it.out && !it.out.stub) saveFile(it.out);
    });
    queue.push(it);
    $('queue').appendChild(it.el);
    updateItem(it);
  }
  updateSummary();
  updateButtons();
}

function removeItem(it) {
  if (busy) return;
  if (it.url) URL.revokeObjectURL(it.url);
  it.el.remove();
  queue = queue.filter((x) => x !== it);
  updateSummary();
  updateButtons();
}

function compressionText(it) {
  if (it.note) return `<span class="muted">${it.note}</span>`;
  if (it.out && it.out !== it.file) {
    const saved = 1 - it.out.size / it.file.size;
    return `${fmtBytes(it.file.size)} → <span class="good">${fmtBytes(it.out.size)} (−${pct(saved)})</span>`;
  }
  return fmtBytes(it.file.size);
}

function updateItem(it) {
  const meta = it.el.querySelector('.meta');
  const bar = it.el.querySelector('.bar');
  const fill = bar.firstElementChild;
  const side = it.el.querySelector('.side');
  const stale = it.out && it.outKey !== keyFor(it);
  let html = '';
  bar.hidden = true;
  bar.className = 'bar';

  switch (it.status) {
    case 'ready':
    case 'compressed':
      if (it.out && !stale) html = compressionText(it);
      else html = `${fmtBytes(it.file.size)}${keyFor(it) === 'orig' ? ' · 원본 전송' : ' · 전송 시 압축'}`;
      break;
    case 'compressing':
      html = `압축 중… ${it.kind === 'video' ? pct(it.progress) : ''}`;
      bar.hidden = false;
      bar.classList.add('comp');
      fill.style.width = it.kind === 'video' ? pct(it.progress) : '100%';
      break;
    case 'sending':
      html = `전송 중 ${pct(it.progress)} · ${fmtSpeed(it.speed)} · ${compressionText(it)}`;
      bar.hidden = false;
      fill.style.width = pct(it.progress);
      break;
    case 'sent':
      html = `✓ 전송 완료 · ${compressionText(it)}`;
      bar.hidden = false;
      bar.classList.add('done');
      fill.style.width = '100%';
      break;
    case 'error':
      html = `<span class="bad">✕ ${it.error}</span>`;
      break;
  }
  meta.innerHTML = html;

  const canSave = it.out && !stale && it.out !== it.file && !it.out.stub;
  side.innerHTML = (canSave ? '<button data-act="save" title="압축된 파일 저장">⬇</button>' : '') +
    (!busy ? '<button data-act="remove" title="목록에서 빼기">✕</button>' : '');
}

// 진행률 갱신은 화면 프레임 단위로 모아서
const dirty = new Set();
let raf = 0;
function scheduleUpdate(it) {
  dirty.add(it);
  if (!raf) {
    raf = requestAnimationFrame(() => {
      raf = 0;
      for (const x of dirty) x.recv ? updateRecv(x) : updateItem(x);
      dirty.clear();
      updateSummary();
    });
  }
}

let sendStats = null;
function updateSummary() {
  if (!queue.length) {
    $('summary').textContent = '';
    return;
  }
  const total = queue.reduce((s, it) => s + it.file.size, 0);
  const done = queue.filter((it) => it.out && it.outKey === keyFor(it));
  let text = `${queue.length}개 · 원본 ${fmtBytes(total)}`;
  if (done.length && done.some((it) => it.out !== it.file)) {
    const before = done.reduce((s, it) => s + it.file.size, 0);
    const after = done.reduce((s, it) => s + it.out.size, 0);
    text += ` · 압축된 ${done.length}개: ${fmtBytes(before)} → ${fmtBytes(after)} (−${pct(1 - after / before)})`;
  }
  if (sendStats) {
    const sec = (performance.now() - sendStats.t0) / 1000;
    const sentBytes = sendStats.bytesDone + (sendStats.current?.progress ?? 0) * (sendStats.current?.out?.size ?? 0);
    text += ` · 전송 ${sendStats.count}/${sendStats.total} · 평균 ${fmtSpeed(sentBytes / Math.max(sec, 0.1))}`;
  }
  $('summary').textContent = text;
}

function updateButtons() {
  const has = queue.length > 0;
  const pending = queue.some((it) => it.status !== 'sent');
  $('sendBtn').disabled = busy || !has || !pending;
  $('sendBtn').textContent = has && !pending ? '✓ 모두 전송됨'
    : link.connected ? '전송' : '전송 (먼저 기기를 연결하세요)';
  $('compressBtn').disabled = busy || !has;
  $('saveBtn').disabled = busy || !has;
  $('clearBtn').disabled = busy || !has;
  $('stopBtn').hidden = !busy;
  $('saveAllBtn').disabled = !received.length;
  $('shareAllBtn').hidden = !(isMobile && received.length && canShareFiles(received.map((r) => r.file)));
}

function setBusy(on) {
  busy = on;
  keepAwake(on);
  for (const it of queue) updateItem(it);
  updateButtons();
}

/** 필요하면 압축. 압축 결과(또는 원본)를 it.out 에 저장 */
async function prepare(it, ctl) {
  const key = keyFor(it);
  if (it.out && !it.out.stub && it.outKey === key) return;
  const wasSent = it.status === 'sent';
  if (key === 'orig') {
    it.out = it.file;
    it.outKey = key;
    it.note = '';
    return;
  }
  it.status = 'compressing';
  it.progress = 0;
  scheduleUpdate(it);
  try {
    const opts = it.kind === 'image' ? settings.image : settings.video;
    const res = it.kind === 'image'
      ? await compressImage(it.file, opts)
      : await compressVideo(it.file, opts, (p) => { it.progress = p; scheduleUpdate(it); }, ctl);
    it.out = res.file;
    it.note = res.note ?? '';
  } catch (e) {
    if (ctl?.cancelled) {
      it.status = 'ready';
      scheduleUpdate(it);
      throw e;
    }
    it.out = it.file;
    it.note = '압축 실패 → 원본 전송';
  }
  it.outKey = key;
  it.status = wasSent ? 'sent' : 'compressed';
  scheduleUpdate(it);
}

async function compressAll() {
  const ctl = (control = { cancelled: false });
  setBusy(true);
  try {
    for (const it of queue) {
      if (ctl.cancelled) break;
      if (it.status === 'sent' && !it.out?.stub) continue;
      await prepare(it, ctl);
    }
  } catch (e) {
    if (!ctl.cancelled) toast('압축 중 오류: ' + e.message);
  } finally {
    setBusy(false);
    updateSummary();
  }
  return !ctl.cancelled;
}

const waitingToSend = () => queue.some((it) => it.status === 'ready' || it.status === 'compressed');

function maybeAutoSend() {
  if ($('autoSend').checked && link.connected && !busy && waitingToSend()) sendAll();
}

async function sendAll() {
  if (!link.connected) {
    toast('먼저 기기를 연결하세요. (상단 "연결 화면")');
    return;
  }
  const list = queue.filter((it) => it.status !== 'sent');
  if (!list.length) return;

  const ctl = (control = { cancelled: false });
  setBusy(true);
  sendStats = { t0: performance.now(), bytesDone: 0, count: 0, total: list.length, current: null };
  const prep = (it) => prepare(it, ctl).catch(() => {});
  let ok = false;
  try {
    // 다음 파일 압축을 현재 파일 전송과 동시에 진행
    let next = prep(list[0]);
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      await next;
      if (ctl.cancelled) break;
      next = i + 1 < list.length ? prep(list[i + 1]) : null;
      if (!it.out) continue;

      it.status = 'sending';
      it.progress = 0;
      sendStats.current = it;
      const t0 = performance.now();
      try {
        await link.sendFile(it.out, (sent, total) => {
          it.progress = total ? sent / total : 1;
          it.speed = sent / Math.max((performance.now() - t0) / 1000, 0.05);
          scheduleUpdate(it);
        }, ctl);
      } catch (e) {
        it.status = ctl.cancelled ? 'ready' : 'error';
        it.error = e.message;
        scheduleUpdate(it);
        throw e;
      }
      it.status = 'sent';
      sendStats.bytesDone += it.out.size;
      if (it.out !== it.file) it.out = { stub: true, size: it.out.size, name: it.out.name };
      sendStats.count++;
      sendStats.current = null;
      scheduleUpdate(it);
    }
    if (!ctl.cancelled) {
      const sec = (performance.now() - sendStats.t0) / 1000;
      toast(`✓ ${sendStats.count}개 전송 완료 (${fmtBytes(sendStats.bytesDone)}, ${sec.toFixed(1)}초)`, 5000);
      ok = true;
    }
  } catch (e) {
    if (!ctl.cancelled) toast('전송 실패: ' + e.message, 5000);
  } finally {
    ctl.cancelled = true; // 남은 미리 압축 중단
    ctl.cancel?.();
    sendStats = null;
    setBusy(false);
    updateSummary();
  }
  // 보내는 동안 새로 고른 파일이 있으면 이어서 전송
  if (ok) setTimeout(maybeAutoSend, 0);
}

async function saveLocal() {
  const needsWork = queue.some((it) => !(it.out && !it.out.stub && it.outKey === keyFor(it)));
  if (needsWork) {
    const ok = await compressAll();
    if (!ok) return;
    if (isMobile && canShareFiles(queue.map((it) => it.out))) {
      // 공유 창은 버튼을 누른 직후에만 열 수 있어서, 압축 후엔 한 번 더 눌러야 함
      toast('압축 완료! [이 기기에 저장]을 한 번 더 누르세요.', 5000);
      return;
    }
  }
  const files = queue.map((it) => it.out);
  if (isMobile && canShareFiles(files)) {
    await shareFiles(files);
  } else {
    for (const f of files) saveFile(f);
  }
}

// ───────── 받은 파일 ─────────
const received = [];
let currentRecv = null;

function updateRecv(r) {
  const meta = r.el.querySelector('.meta');
  const bar = r.el.querySelector('.bar');
  const fill = bar.firstElementChild;
  if (r.state === 'receiving') {
    bar.hidden = false;
    fill.style.width = pct(r.received / Math.max(r.size, 1));
    meta.textContent = `받는 중 ${pct(r.received / Math.max(r.size, 1))} · ${fmtBytes(r.received)} / ${fmtBytes(r.size)} · ${fmtSpeed(r.speed)}`;
  }
}

link.addEventListener('rx-start', (e) => {
  const { meta } = e.detail;
  keepAwake(true);
  const el = makeItemEl(meta.type?.startsWith('video') ? '🎬' : meta.type?.startsWith('image') ? '🖼️' : '📄');
  el.querySelector('.name').textContent = meta.name;
  $('received').prepend(el);
  currentRecv = { recv: true, el, size: meta.size, received: 0, speed: 0, state: 'receiving' };
  updateRecv(currentRecv);
});

link.addEventListener('rx-progress', (e) => {
  if (!currentRecv) return;
  currentRecv.received = e.detail.received;
  currentRecv.speed = e.detail.received / Math.max(e.detail.elapsed / 1000, 0.05);
  scheduleUpdate(currentRecv);
});

link.addEventListener('rx-abort', () => {
  keepAwake(false);
  if (currentRecv) {
    currentRecv.state = 'aborted';
    currentRecv.el.querySelector('.bar').hidden = true;
    currentRecv.el.querySelector('.meta').innerHTML = '<span class="bad">✕ 받는 중 취소됨</span>';
    currentRecv = null;
  }
});

link.addEventListener('rx-done', (e) => {
  keepAwake(false);
  const { file, ok, savedToDisk, savedName, elapsed } = e.detail;
  const r = currentRecv;
  currentRecv = null;
  if (!r) return;
  r.state = 'done';
  r.file = file;

  const kind = isImage(file) ? 'image' : isVideo(file) ? 'video' : 'other';
  const th = thumbFor(file, kind, !isMobile);
  r.url = th.url;
  r.el.querySelector('.thumb').innerHTML = th.html;
  if (th.lazyImage) fillSmallThumb(file, r.el.querySelector('.thumb'));
  const bar = r.el.querySelector('.bar');
  bar.className = 'bar done';
  bar.firstElementChild.style.width = '100%';
  const speed = fmtSpeed(file.size / Math.max(elapsed / 1000, 0.05));
  r.el.querySelector('.meta').innerHTML = ok
    ? `✓ ${fmtBytes(file.size)} · ${speed}${savedToDisk ? ` · 📁 "${savedName}"로 저장됨` : ''}`
    : '<span class="bad">⚠️ 파일이 일부 손상됐을 수 있어요 (크기 불일치)</span>';

  const side = r.el.querySelector('.side');
  side.innerHTML = '<button data-act="save" title="저장">⬇</button>' +
    (isMobile && canShareFiles([file]) ? '<button data-act="share" title="공유/사진 앱에 저장">↗</button>' : '');
  side.addEventListener('click', (ev) => {
    const act = ev.target.closest('button')?.dataset.act;
    if (act === 'save') saveFile(file);
    if (act === 'share') shareFiles([file]);
  });

  received.push(r);
  if ($('autoSave').checked && !savedToDisk) saveFile(file);
  updateButtons();
});

// ───────── 이벤트 연결 ─────────
// iPhone 은 큰 동영상을 고르는 동안 메모리가 부족하면 페이지를 강제로 다시 불러옴.
// 선택 창을 여는 순간 표시해 두고, 다시 열렸을 때 남아 있으면 안내를 띄움.
const PICK_FLAG = 'fmt-picking';
for (const id of ['fileInput', 'anyFileInput']) {
  $(id).addEventListener('click', () => sessionStorage.setItem(PICK_FLAG, String(Date.now())));
  $(id).addEventListener('cancel', () => sessionStorage.removeItem(PICK_FLAG));
}

for (const id of ['fileInput', 'anyFileInput']) {
  $(id).addEventListener('change', (e) => {
    sessionStorage.removeItem(PICK_FLAG);
    addFiles(e.target.files);
    e.target.value = '';
    maybeAutoSend();
  });
}

// "선택하면 바로 전송": 연결돼 있으면 파일을 고르자마자 전송 시작
$('autoSend').checked = localStorage.getItem('fmt-autosend') !== '0';
$('autoSend').addEventListener('change', (e) => {
  localStorage.setItem('fmt-autosend', e.target.checked ? '1' : '0');
  maybeAutoSend();
});
$('iosHint').hidden = !/iPhone|iPad|iPod/.test(navigator.userAgent) &&
  !(/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const drop = $('drop');
for (const ev of ['dragenter', 'dragover']) {
  document.addEventListener(ev, (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    drop.classList.add('over');
  });
}
for (const ev of ['dragleave', 'drop']) document.addEventListener(ev, () => drop.classList.remove('over'));
document.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  if ($('mainView').hidden) { showView('main'); }
  addFiles(e.dataTransfer.files);
  maybeAutoSend();
});

$('sendBtn').addEventListener('click', sendAll);
$('compressBtn').addEventListener('click', compressAll);
$('saveBtn').addEventListener('click', saveLocal);
$('stopBtn').addEventListener('click', () => {
  if (!control) return;
  control.cancelled = true;
  control.cancel?.();
  toast('중지했어요');
});
$('clearBtn').addEventListener('click', () => {
  if (busy) return;
  for (const it of [...queue]) removeItem(it);
});

$('saveAllBtn').addEventListener('click', () => {
  for (const r of received) saveFile(r.file);
});
$('shareAllBtn').addEventListener('click', () => shareFiles(received.map((r) => r.file)));

$('autoSave').checked = localStorage.getItem('fmt-autosave') === '1';
$('autoSave').addEventListener('change', (e) => localStorage.setItem('fmt-autosave', e.target.checked ? '1' : '0'));

if ('showDirectoryPicker' in window && !isMobile) {
  $('pickDirBtn').hidden = false;
  $('pickDirBtn').addEventListener('click', async () => {
    try {
      const dir = await window.showDirectoryPicker({ id: 'fmt-recv', mode: 'readwrite' });
      link.dirHandle = dir;
      $('dirName').textContent = `📁 ${dir.name} 폴더에 바로 저장`;
      $('autoSave').checked = false;
      $('autoSave').disabled = true;
    } catch (e) {
      if (e.name !== 'AbortError') toast('폴더를 열 수 없어요: ' + e.message);
    }
  });
}

$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  doJoin($('joinCode').value.trim());
});
$('joinCode').addEventListener('input', (e) => {
  e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
});
$('startHostBtn').addEventListener('click', startHost);
$('offlineBtn').addEventListener('click', () => showView('main'));
$('backBtn').addEventListener('click', () => showView('pair'));
$('disconnectBtn').addEventListener('click', () => {
  sessionStorage.removeItem('fmt-join');
  link.disconnect();
});

window.addEventListener('beforeunload', (e) => {
  if (busy || currentRecv) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ───────── 시작 ─────────
writeForm();
updateButtons();

const pickedAt = +sessionStorage.getItem(PICK_FLAG);
sessionStorage.removeItem(PICK_FLAG);
if (pickedAt && Date.now() - pickedAt < 30 * 60 * 1000) {
  $('notice').hidden = false;
}
$('noticeClose').addEventListener('click', () => { $('notice').hidden = true; });

const hashCode = (location.hash.match(/c=(\d{6})/) || [])[1];
const rejoinCode = sessionStorage.getItem('fmt-join');
if (hashCode) {
  // QR 코드로 열림 → 바로 연결
  history.replaceState(null, '', location.pathname + location.search);
  $('hostArea').hidden = true;
  $('startHostBtn').hidden = false;
  $('joinCode').value = hashCode;
  doJoin(hashCode);
} else if (rejoinCode) {
  // 페이지가 다시 열림 → 이전 연결로 자동 재연결
  $('hostArea').hidden = true;
  $('startHostBtn').hidden = false;
  $('joinCode').value = rejoinCode;
  doJoin(rejoinCode);
} else if (!isMobile) {
  startHost();
} else {
  $('hostArea').hidden = true;
  $('startHostBtn').hidden = false;
  const last = localStorage.getItem('fmt-last-code');
  if (last) $('joinCode').value = last;
}
