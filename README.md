# 모의면접 도우미

AI 면접관이 **음성으로** 질문하고, 답변을 듣고 **꼬리질문**을 이어가며, 어디를 어떻게 고칠지 **코칭·리포트**해 주는 개인용 모의면접 사이트.

- 음성 반응 오브 면접관: 면접관이 말할 때 실제 목소리 크기에 맞춰 오브가 흐물거리며 회전 (원본: 21st.dev voice-powered-orb, ogl 셰이더)
- 실전 모드(끝나고 리포트) / 연습 모드(답변마다 코칭·예시 답변)
- 지원 기관·공고·자기소개서를 넣으면 그 내용에 맞춘 질문
- 휴대폰에서도 사용 (Cloudflare 고정 주소 + 접속 열쇠)

## 구조

```
브라우저(PC·휴대폰)
  ├─ 화면: static/ (HTML·CSS·JS, 음성 반응 오브 orb.js)
  ├─ 말 → 글자: 브라우저 내장 음성 인식 (크롬·엣지·사파리)
  └─ /api/* ──► server.py (내 PC, Python 표준 라이브러리)
                  ├─ 면접관 두뇌: claude -p (Claude 구독 CLI, API 키 불필요)
                  └─ 면접관 목소리: edge-tts (무료 한국어 신경망 음성)

휴대폰 고정 주소:
휴대폰 → Cloudflare Worker(cloudflare/worker.js, 화면 + /api 전달)
       → cloudflared 임시 터널 → 내 PC의 server.py
```

면접관 두뇌가 각자 PC의 Claude 구독을 쓰기 때문에 **PC에서 도우미가 켜져 있는 동안만** 동작한다.

## 실행 (Windows)

준비물: Python 3.12, [Claude Code](https://claude.com/claude-code) CLI 로그인, 크롬 또는 엣지

```bash
pip install edge-tts "qrcode[pil]"
python server.py          # http://localhost:3941 자동으로 열림
```

또는 `면접도우미 열기.bat` 더블클릭 (Python 경로는 PC에 맞게 수정).

## 휴대폰 고정 주소 (선택)

1. `winget install Cloudflare.cloudflared`
2. KV 만들기: `npx wrangler kv namespace create mock-interview-relay` → `wrangler.jsonc` 의 id 교체
3. 등록용 비밀값 만들기: 임의 문자열을 `.register_key` 파일에 저장하고 `npx wrangler secret put REGISTER_KEY` 로 같은 값 등록
4. `npx wrangler deploy` → 나온 주소를 `.cloudflare.json` 에 `{"site": "https://..."}` 로 저장
5. 도우미를 다시 켜면 자동 연결. PC 화면 「휴대폰 연결」의 QR로 휴대폰에서 한 번 접속(접속 열쇠 저장)

`.cloudflare.json` 이 없으면 「휴대폰 연결」은 매번 바뀌는 임시 주소로 동작한다.

## 보안

- `/api/*` 는 이 PC에서 직접 연 경우가 아니면 접속 열쇠(`.access_key`, 처음 실행 시 자동 생성)가 있어야 응답
- 터널 켜기·끄기는 PC에서 직접 연 화면에서만 가능
- Worker의 주소 등록은 `REGISTER_KEY` 가 있어야 하고 `*.trycloudflare.com` 주소만 허용
- 면접 기록(`results/`), 열쇠 파일들은 `.gitignore` 로 저장소에서 제외

## 출처

- 오브: [21st.dev voice-powered-orb](https://21st.dev/community/components?q=ai&preview=%2F%40isaiahbjork%2Fcomponents%2Fvoice-powered-orb) (@isaiahbjork) 셰이더를 React 없이 쓰도록 옮김. 마이크 대신 면접관 목소리에 반응

자세한 사용법: [사용안내.md](사용안내.md)
