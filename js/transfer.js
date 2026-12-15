// WebRTC(P2P) 파일 전송
// 파일은 서버를 거치지 않고 두 기기 사이에서 직접 전송됩니다.
// PeerJS 서버는 처음 연결(시그널링)할 때만 사용합니다.
/* global Peer */
import { ICE_SERVERS, PEER_SERVER, ID_PREFIX } from './config.js';

const CHUNK = 64 * 1024; // 한 번에 보내는 조각 크기 (Safari 호환을 위해 64KB)
const READ_SIZE = 2 * 1024 * 1024; // 파일에서 한 번에 읽는 크기
const HIGH_WATER = 8 * 1024 * 1024; // 전송 버퍼가 이 이상이면 잠시 대기
const LOW_WATER = 1 * 1024 * 1024;
const DISK_FLUSH = 4 * 1024 * 1024; // 폴더 저장 시 모아서 쓰는 크기

export function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android 휴대폰' : 'Android 태블릿';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/CrOS/.test(ua)) return 'Chromebook';
  if (/Linux/.test(ua)) return 'Linux PC';
  return '알 수 없는 기기';
}

export class Link extends EventTarget {
  constructor() {
    super();
    this.peer = null;
    this.conn = null;
    this.code = null;
    this.remoteName = '';
    this.dirHandle = null; // PC 에서 "저장 폴더 지정" 시 디스크로 바로 저장
    this.rx = null;
    this.rxChain = Promise.resolve();
    this.acks = new Map();
    this.pendingJoin = null;
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  get connected() {
    return !!(this.conn && this.conn.open && this.conn.dataChannel?.readyState === 'open');
  }

  #peerOptions() {
    return { ...PEER_SERVER, config: { iceServers: ICE_SERVERS }, debug: 1 };
  }

  #setupPeer(peer) {
    peer.on('connection', (conn) => this.#attach(conn));
    peer.on('disconnected', () => {
      // 시그널링 서버와만 끊긴 것 → 이미 연결된 P2P 는 유지됨. 다시 붙어서 새 연결도 받을 수 있게.
      setTimeout(() => { if (!peer.destroyed && peer.disconnected) peer.reconnect(); }, 1500);
    });
    peer.on('error', (err) => {
      if (err.type === 'peer-unavailable' && this.pendingJoin) {
        this.pendingJoin.reject(new Error('해당 코드의 기기를 찾지 못했어요. 코드를 확인하거나 PC 화면을 새로고침해 보세요.'));
        this.pendingJoin = null;
        return;
      }
      if (this.pendingJoin) {
        this.pendingJoin.reject(err);
        this.pendingJoin = null;
        return;
      }
      this.emit('error', err);
    });
  }

  /** 받는 쪽(주로 PC): 6자리 코드를 만들고 연결을 기다림 */
  host() {
    return new Promise((resolve, reject) => {
      const tryOpen = (attempt) => {
        const code = String(Math.floor(100000 + Math.random() * 900000));
        const peer = new Peer(ID_PREFIX + code, this.#peerOptions());
        let opened = false;
        peer.on('open', () => {
          opened = true;
          this.peer = peer;
          this.code = code;
          this.#setupPeer(peer);
          resolve(code);
        });
        peer.on('error', (err) => {
          if (opened) return;
          peer.destroy();
          if (err.type === 'unavailable-id' && attempt < 5) tryOpen(attempt + 1);
          else reject(err);
        });
      };
      tryOpen(0);
    });
  }

  /** 보내는 쪽(주로 휴대폰): 코드로 접속 */
  async join(code) {
    if (!this.peer || this.peer.destroyed) {
      this.peer = await new Promise((resolve, reject) => {
        const peer = new Peer(this.#peerOptions());
        peer.once('open', () => resolve(peer));
        peer.once('error', reject);
      });
      this.#setupPeer(this.peer);
    } else if (this.peer.disconnected) {
      this.peer.reconnect();
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingJoin) {
          this.pendingJoin = null;
          conn.close();
          reject(new Error('연결 시간이 초과됐어요. 두 기기가 같은 Wi-Fi 인지 확인해 보세요.'));
        }
      }, 25000);
      this.pendingJoin = {
        resolve: () => { clearTimeout(timer); resolve(); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      };
      const conn = this.peer.connect(ID_PREFIX + code, { serialization: 'raw', reliable: true });
      this.#attach(conn);
    });
  }

  #attach(conn) {
    if (this.conn && this.conn !== conn) {
      try { this.conn.close(); } catch { /* ignore */ }
    }
    this.conn = conn;
    conn.on('open', () => {
      if (this.conn !== conn) return;
      conn.dataChannel.bufferedAmountLowThreshold = LOW_WATER;
      this.#sendJSON({ t: 'hello', name: deviceName() });
      this.pendingJoin?.resolve();
      this.pendingJoin = null;
      this.emit('open');
    });
    conn.on('data', (d) => {
      this.rxChain = this.rxChain.then(() => this.#onData(d)).catch((e) => {
        console.error(e);
        this.emit('error', e);
      });
    });
    conn.on('close', () => {
      if (this.conn !== conn) return;
      this.conn = null;
      for (const a of this.acks.values()) a.reject(new Error('연결이 끊겼어요'));
      this.acks.clear();
      this.rxChain = this.rxChain.then(() => this.#rxAbort());
      this.emit('close');
    });
    conn.on('error', (e) => this.emit('error', e));
  }

  disconnect() {
    this.conn?.close();
  }

  destroy() {
    this.conn?.close();
    this.peer?.destroy();
    this.peer = null;
  }

  #sendJSON(obj) {
    this.conn.dataChannel.send(JSON.stringify(obj));
  }

  // ───────── 보내기 ─────────

  #drain(dc) {
    return new Promise((resolve) => {
      const done = () => {
        clearInterval(iv);
        dc.removeEventListener('bufferedamountlow', done);
        dc.removeEventListener('close', done);
        resolve();
      };
      dc.addEventListener('bufferedamountlow', done);
      dc.addEventListener('close', done);
      const iv = setInterval(() => {
        if (dc.bufferedAmount <= LOW_WATER || dc.readyState !== 'open') done();
      }, 50);
    });
  }

  /**
   * 파일 하나 전송. 받는 쪽이 다 받았다고 확인(ack)할 때 resolve.
   * @param {(sent:number,total:number)=>void} onProgress
   */
  async sendFile(file, onProgress, control = {}) {
    if (!this.connected) throw new Error('연결되어 있지 않아요');
    const dc = this.conn.dataChannel;
    const id = Math.random().toString(36).slice(2) + Date.now().toString(36);

    const acked = new Promise((resolve, reject) => this.acks.set(id, { resolve, reject }));
    acked.catch(() => {}); // 아래에서 await

    this.#sendJSON({
      t: 'meta', id, name: file.name, size: file.size,
      type: file.type, lastModified: file.lastModified,
    });

    const read = (off) => file.slice(off, off + READ_SIZE).arrayBuffer();
    let off = 0;
    let nextRead = file.size > 0 ? read(0) : null;
    while (off < file.size) {
      const buf = await nextRead;
      const after = off + buf.byteLength;
      nextRead = after < file.size ? read(after) : null; // 다음 조각을 미리 읽어둠
      for (let p = 0; p < buf.byteLength; p += CHUNK) {
        if (control.cancelled) {
          this.#sendJSON({ t: 'abort', id });
          this.acks.delete(id);
          throw new Error('취소됨');
        }
        if (dc.bufferedAmount > HIGH_WATER) await this.#drain(dc);
        if (dc.readyState !== 'open') throw new Error('연결이 끊겼어요');
        dc.send(new Uint8Array(buf, p, Math.min(CHUNK, buf.byteLength - p)));
      }
      off = after;
      onProgress?.(Math.max(0, off - dc.bufferedAmount), file.size);
    }
    this.#sendJSON({ t: 'end', id });

    // 버퍼가 비워지는 동안 진행률 갱신
    const iv = setInterval(() => {
      if (dc.readyState === 'open') onProgress?.(Math.max(0, file.size - dc.bufferedAmount), file.size);
    }, 100);
    try {
      await acked;
    } finally {
      clearInterval(iv);
    }
    onProgress?.(file.size, file.size);
  }

  // ───────── 받기 ─────────

  async #onData(d) {
    if (typeof d === 'string') {
      const m = JSON.parse(d);
      switch (m.t) {
        case 'hello':
          this.remoteName = m.name;
          this.emit('hello', m.name);
          break;
        case 'meta':
          await this.#rxStart(m);
          break;
        case 'end':
          await this.#rxEnd(m);
          break;
        case 'abort':
          await this.#rxAbort();
          break;
        case 'ack': {
          const a = this.acks.get(m.id);
          this.acks.delete(m.id);
          a?.resolve();
          break;
        }
      }
      return;
    }
    await this.#rxChunk(d);
  }

  async #uniqueName(dir, name) {
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 0; i < 1000; i++) {
      const n = i === 0 ? name : `${base} (${i})${ext}`;
      try {
        await dir.getFileHandle(n);
      } catch {
        return n; // 없음 → 사용 가능
      }
    }
    return `${base}-${Date.now()}${ext}`;
  }

  async #rxStart(meta) {
    await this.#rxAbort();
    const rx = { meta, chunks: [], pending: [], pendingSize: 0, received: 0, writable: null, savedName: meta.name, t0: performance.now() };
    if (this.dirHandle) {
      try {
        rx.savedName = await this.#uniqueName(this.dirHandle, meta.name);
        const fh = await this.dirHandle.getFileHandle(rx.savedName, { create: true });
        rx.writable = await fh.createWritable();
        rx.fileHandle = fh;
      } catch (e) {
        console.warn('폴더에 쓰기 실패 → 메모리로 받음', e);
        rx.writable = null;
      }
    }
    this.rx = rx;
    this.emit('rx-start', { meta });
  }

  async #rxChunk(buf) {
    const rx = this.rx;
    if (!rx) return;
    rx.received += buf.byteLength;
    if (rx.writable) {
      rx.pending.push(buf);
      rx.pendingSize += buf.byteLength;
      if (rx.pendingSize >= DISK_FLUSH) await this.#flush(rx);
    } else {
      rx.chunks.push(buf);
    }
    this.emit('rx-progress', { meta: rx.meta, received: rx.received, elapsed: performance.now() - rx.t0 });
  }

  async #flush(rx) {
    if (!rx.pending.length) return;
    const blob = new Blob(rx.pending);
    rx.pending = [];
    rx.pendingSize = 0;
    await rx.writable.write(blob);
  }

  async #rxEnd(m) {
    const rx = this.rx;
    if (!rx || rx.meta.id !== m.id) return;
    this.rx = null;
    let file;
    if (rx.writable) {
      await this.#flush(rx);
      await rx.writable.close();
      file = await rx.fileHandle.getFile();
    } else {
      file = new File(rx.chunks, rx.meta.name, {
        type: rx.meta.type || 'application/octet-stream',
        lastModified: rx.meta.lastModified || Date.now(),
      });
    }
    if (this.connected) this.#sendJSON({ t: 'ack', id: m.id });
    const ok = rx.received === rx.meta.size;
    this.emit('rx-done', {
      meta: rx.meta, file, ok, savedToDisk: !!rx.writable, savedName: rx.savedName,
      elapsed: performance.now() - rx.t0,
    });
  }

  async #rxAbort() {
    const rx = this.rx;
    if (!rx) return;
    this.rx = null;
    if (rx.writable) {
      try { await rx.writable.abort(); } catch { /* ignore */ }
      try { await this.dirHandle.removeEntry(rx.savedName); } catch { /* ignore */ }
    }
    this.emit('rx-abort', { meta: rx.meta });
  }
}
