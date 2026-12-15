// 연결 설정
// - 같은 Wi-Fi 에서는 STUN 만으로 대부분 바로 연결됩니다.
// - 휴대폰 데이터(LTE/5G) ↔ 집/회사 PC 처럼 서로 다른 네트워크에서 연결이 안 되면
//   TURN 서버를 아래 ICE_SERVERS 에 추가하세요. (예: metered.ca, Cloudflare Calls 의 무료 TURN)
//   { urls: 'turn:서버주소:3478', username: '아이디', credential: '비밀번호' }

export const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

// PeerJS 시그널링 서버 (연결 중개만 하고 파일은 거치지 않습니다).
// 비워두면 PeerJS 무료 공용 서버(0.peerjs.com)를 사용합니다.
// 직접 운영하려면: { host: 'my-peer-server.example.com', port: 443, path: '/', secure: true }
export const PEER_SERVER = {};

// 다른 사이트와 ID 가 겹치지 않도록 붙이는 접두사
export const ID_PREFIX = 'fmt-snd-v1-';
