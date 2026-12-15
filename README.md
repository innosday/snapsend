# ⚡ 빠른 사진·동영상 전송

휴대폰의 사진·동영상을 **노트북/PC로 바로 보내는** 웹사이트입니다. 앱 설치나 로그인 없이 브라우저만 있으면 됩니다.
GitHub Pages에 그대로 올려서 쓸 수 있는 정적 사이트입니다.

## 기능

- **QR 코드로 연결**: PC에서 사이트를 열면 QR 코드가 뜹니다. 휴대폰 카메라로 찍으면 바로 연결됩니다. 6자리 코드를 직접 입력해도 됩니다.
- **P2P 직접 전송 (WebRTC)**: 파일은 서버를 거치지 않고 두 기기 사이에서 바로 전송됩니다. 같은 Wi-Fi라면 가장 빠릅니다.
- **양방향**: 휴대폰 → PC, PC → 휴대폰 모두 됩니다.
- **용량 줄이기 (기기 안에서 처리)**
  - 사진: 해상도 축소(최대 4K/2560/1920/1280px), JPEG·WebP 재압축, 품질 조절
  - 동영상: 1080p/720p/480p H.264 MP4로 재인코딩 (WebCodecs 하드웨어 인코더 + [Mediabunny](https://mediabunny.dev))
  - 프리셋: 원본 그대로 / 균형(추천) / 최대 압축
  - 압축 결과가 원본보다 크거나, 기기에서 처리할 수 없는 형식이면 자동으로 원본을 보냅니다.
  - 다음 파일 압축과 현재 파일 전송이 동시에 진행됩니다.
- **연결 없이 압축만**: 압축한 파일을 그 기기에 바로 저장할 수 있습니다. 휴대폰에서는 공유 시트를 거쳐 사진 앱에 저장합니다.
- **PC 저장 폴더 지정** (Chrome/Edge): 받은 파일을 메모리에 모으지 않고 고른 폴더에 바로 씁니다. 큰 동영상도 문제없습니다.
- 전송 중 화면 꺼짐 방지(Wake Lock), 전송 속도·진행률·압축률 표시, 다크 모드

## GitHub Pages로 배포하기

1. 이 폴더의 파일을 GitHub 저장소에 올립니다.
2. 저장소의 **Settings → Pages**에서 *Source*를 `Deploy from a branch`, 브랜치를 `main`, 폴더를 `/ (root)`로 정하고 저장합니다.
3. 1~2분 뒤 `https://<아이디>.github.io/<저장소이름>/` 으로 접속합니다.

> HTTPS가 필요합니다. 카메라 QR, 공유, WebCodecs가 HTTPS에서만 동작하는데, GitHub Pages는 기본으로 HTTPS입니다.

## 사용 방법

1. **PC**에서 사이트를 엽니다. QR 코드와 6자리 코드가 나타납니다.
2. **휴대폰** 카메라로 QR을 찍습니다. 같은 주소를 열고 코드를 입력해도 됩니다.
3. 휴대폰에서 **사진·동영상 선택** → 압축 프리셋 선택 → **전송**
4. PC의 "받은 파일"에서 저장합니다. "받으면 바로 다운로드"를 켜거나 "저장 폴더 지정"을 쓸 수 있습니다.

## 브라우저 지원

| 기능 | 지원 |
|---|---|
| 전송 | 최신 Chrome, Edge, Safari, Firefox, Samsung Internet |
| 사진 압축 | 모든 최신 브라우저 |
| 동영상 압축 | Chrome/Edge 94+, Android Chrome, Safari 16.4+(iOS 16.4+) |
| 저장 폴더 지정 | PC Chrome/Edge |

## 알아둘 점

- 처음 연결할 때만 [PeerJS 무료 공용 서버](https://peerjs.com)로 연결 정보를 주고받습니다. 파일 데이터는 이 서버를 거치지 않습니다.
- 휴대폰 데이터(LTE/5G)와 집 PC처럼 서로 다른 네트워크에서는 NAT 때문에 연결이 안 될 수 있습니다. 이럴 때는 `js/config.js`의 `ICE_SERVERS`에 TURN 서버를 추가하세요.
- 사진을 압축하면 촬영 위치 같은 EXIF 메타데이터가 지워집니다. 원본이 필요하면 "원본 그대로"를 고르세요.
- iPhone에서는 전송하는 동안 Safari 탭을 열어 두세요. 백그라운드로 가면 전송이 멈춥니다.

## 구조

```
index.html          화면
css/style.css       스타일
js/app.js           UI·전송 흐름
js/transfer.js      WebRTC 연결, 청크 전송, 흐름 제어
js/compress.js      사진(Canvas)·동영상(WebCodecs) 압축
js/config.js        STUN/TURN, 시그널링 서버 설정
vendor/             PeerJS(MIT), Mediabunny(MPL-2.0), qrcode-generator(MIT)
```

빌드 과정은 없습니다. 로컬에서 확인할 때는 `python3 -m http.server`를 실행하고 `http://localhost:8000`으로 접속하세요. 휴대폰 테스트는 HTTPS가 필요하므로 GitHub Pages에 올려서 하세요.
