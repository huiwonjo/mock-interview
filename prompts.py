# -*- coding: utf-8 -*-
"""면접관 역할·꼬리질문 규칙·코칭/리포트 양식 지시문."""

SYSTEM_SHORT = "너는 한국어로 모의면접을 진행하고 평가하는 숙련된 면접관이자 면접 코치다. 지시된 출력 형식만 지킨다."


def setup_block(setup: dict) -> str:
    parts = []
    if setup.get("org"):
        parts.append(f"[지원 기관·회사]\n{setup['org'].strip()}")
    if setup.get("posting"):
        parts.append(f"[지원 공고·직무]\n{setup['posting'].strip()}")
    if setup.get("resume"):
        parts.append(f"[지원자 자기소개서·이력서]\n{setup['resume'].strip()}")
    if not parts:
        parts.append("[지원 정보]\n별도 정보 없음. 신입·주니어 지원자 대상의 일반 직무 면접으로 진행한다.")
    return "\n\n".join(parts)


def transcript_block(history: list) -> str:
    if not history:
        return "(아직 대화 없음. 이번이 면접의 첫 발화다.)"
    lines = []
    for h in history:
        who = "면접관" if h.get("role") == "interviewer" else "지원자"
        tag = ""
        if h.get("role") == "interviewer":
            tag = {"main": " [본질문]", "follow": " [꼬리질문]", "end": " [마무리]"}.get(h.get("kind", ""), "")
        lines.append(f"{who}{tag}: {h.get('text', '').strip()}")
    return "\n".join(lines)


def turn_prompt(setup: dict, history: list, allowed: list, main_count: int, total: int, practice: bool) -> str:
    choice_desc = {
        "main": f"main = 새 본질문 (현재 {main_count}/{total}개 진행, 이번이 {main_count + 1}번째)",
        "follow": "follow = 직전 답변에 대한 꼬리질문",
        "end": "end = 면접 마무리 인사 (질문 없음)",
    }
    allowed_text = "\n".join(f"- {choice_desc[k]}" for k in allowed)

    coaching_rule = ""
    coaching_schema = '"coaching": null,'
    if practice and history and history[-1].get("role") == "candidate":
        coaching_rule = """
[연습 모드 코칭]
지원자의 직전 답변 하나만 평가해 coaching에 담는다.
- good: 잘한 점 1가지 (구체적으로, 1문장)
- fix: 가장 먼저 고칠 점 1가지와 고치는 방법 (1~2문장)
- better: 지원자의 실제 경험·내용을 살려 다시 말한 모범 답변 (말하듯 3~5문장, 없는 사실은 지어내지 말고 '예: 구체 수치' 처럼 자리만 표시)
"""
        coaching_schema = '"coaching": {"good": "...", "fix": "...", "better": "..."},'

    return f"""{setup_block(setup)}

[지금까지의 면접 대화]
{transcript_block(history)}

[면접관 진행 규칙]
- 실제 면접관처럼 정중한 구어체 존댓말로 말한다. 음성으로 읽히므로 괄호, 기호, 목록, 이모지, 영어 약어 남발 금지.
- 한 번에 질문은 딱 하나. 짧은 반응("네, 말씀 잘 들었습니다" 등) 포함 2~3문장 이내.
- 면접 중에는 칭찬·평가·조언을 하지 않는다. 반응은 중립적으로.
- 꼬리질문: 직전 답변의 실제 표현을 짚어서 묻는다. 모호한 주장, 근거 없는 성과, 본인 역할, 수치의 근거, 어려움을 어떻게 해결했는지, 배운 점, 다른 선택지는 없었는지를 파고든다. 답변이 이미 충분히 구체적이면 꼬리질문 대신 다음 본질문으로 넘어간다.
- 본질문: 지원 정보에 맞춰 자기소개, 지원동기, 직무역량, 경험 사례, 협업·갈등, 기관·회사 이해, 입사 후 포부 등을 고르게 다루고 이미 다룬 주제는 반복하지 않는다. 자기소개서가 있으면 그 내용에서 검증할 만한 대목을 골라 묻는다.
- 첫 발화라면 짧게 인사한 뒤 첫 본질문을 한다(보통 1분 자기소개).
- 마무리라면 수고했다는 인사와 함께 면접을 마친다고 말한다.
{coaching_rule}
[이번 차례에 고를 수 있는 것]
{allowed_text}

[출력 형식]
아래 JSON 하나만 출력한다. 코드블록·설명 금지.
{{{coaching_schema}
 "kind": "{'|'.join(allowed)}",
 "say": "면접관이 소리 내어 말할 문장"}}"""


def report_prompt(setup: dict, history: list, mode: str) -> str:
    return f"""{setup_block(setup)}

[모의면접 전체 대화] (지원자 답변은 음성 인식으로 받아 적은 것이라 맞춤법·띄어쓰기 오류는 평가하지 않는다)
{transcript_block(history)}

위 모의면접을 면접 코치로서 평가해 아래 마크다운 형식 그대로 한국어 리포트를 작성한다.
지원자가 실제로 말한 내용을 근거로 들고, 없는 경험을 지어내지 않는다. 모범 답변은 지원자의 실제 경험을 살려 다시 쓰고, 정보가 부족한 곳은 [구체 수치]처럼 자리만 표시한다.
표는 쓰지 않는다. 코드블록으로 감싸지 않는다.

# 모의면접 리포트

## 총점: OO / 100
(전체 인상 3문장 이내)

## 항목별 평가
- **논리 구조** (O/5): 한 줄 평
- **구체성·근거** (O/5): 한 줄 평
- **직무·기관 연결** (O/5): 한 줄 평
- **전달력·말버릇** (O/5): 한 줄 평 (반복 표현, 장황함, 결론 지연 등)

## 질문별 피드백
(본질문마다, 딸린 꼬리질문은 같은 항목 안에서 함께 다룬다)

### Q1. 질문 요약 — O/10
- **잘한 점**: ...
- **고칠 점**: ...
- **이렇게 말해보기**: (말하듯 3~6문장 모범 답변)

## 다음 연습 과제
1. ...
2. ...
3. ...
"""
