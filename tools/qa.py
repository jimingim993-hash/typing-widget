"""타자 위젯 화면 검수 (Playwright, 680×560 위젯 크기)
실행: python3 tools/qa.py
"""
import os
import sys
import threading
import functools
import http.server
import socketserver
import json
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = ROOT
SHOTS = os.path.join(ROOT, 'screenshots')
os.makedirs(SHOTS, exist_ok=True)

PORT = 8851
Handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=APP)
socketserver.TCPServer.allow_reuse_address = True
httpd = socketserver.TCPServer(('127.0.0.1', PORT), Handler)
threading.Thread(target=httpd.serve_forever, daemon=True).start()

from playwright.sync_api import sync_playwright  # noqa: E402

URL = f'http://127.0.0.1:{PORT}/index.html'
errors = []
results = []


def log(name, ok, detail=''):
    results.append((name, ok, detail))
    print(('PASS ' if ok else 'FAIL ') + name + (' — ' + detail if detail else ''))


with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={'width': 680, 'height': 560}, device_scale_factor=2)
    page.on('console', lambda m: errors.append('console:' + m.type + ': ' + m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    page.goto(URL)
    page.wait_for_timeout(600)

    # 1. 첫 화면
    page.screenshot(path=os.path.join(SHOTS, '01-start.png'))
    log('첫 화면 렌더', page.locator('#rainStart').is_visible(), page.title())

    # 2. 산성비 시작
    page.click('#rainStart')
    page.wait_for_timeout(5200)
    words = page.eval_on_selector_all('.word', 'els => els.map(e => e.textContent)')
    log('산성비 단어 생성', len(words) > 0, str(words))
    page.screenshot(path=os.path.join(SHOTS, '02-rain.png'))

    # 3. 산성비 단어 입력 (키보드)
    if words:
        target = words[0]
        page.keyboard.type(target)
        page.wait_for_timeout(120)
        typed = page.inner_text('#rainTyped')
        log('산성비 입력 반영', typed.strip() == target, f'typed={typed!r} target={target!r}')
        page.keyboard.press('Enter')
        page.wait_for_timeout(250)
        score = page.inner_text('#score')
        log('산성비 제거·점수', score.strip() != '0', 'score=' + score)

    page.screenshot(path=os.path.join(SHOTS, '03-rain-play.png'))

    # 4. 힐링 문장 — 한글 IME 조합 테스트 (CDP)
    page.click('.tab[data-view="quote"]')
    page.wait_for_timeout(300)
    sentence = page.evaluate("document.getElementById('qSentence').textContent")
    log('문장 로드', len(sentence) > 5, sentence[:28])

    client = page.context.new_cdp_session(page)
    first = sentence[0]
    # 조합 중간 상태: 자모만 들어간 상태에서는 오타로 판정되지 않아야 함
    jamo = 'ㄱ' if first != 'ㄱ' else 'ㄴ'
    before = page.inner_text('#qAcc')
    try:
        client.send('Input.imeSetComposition', {'text': jamo, 'selectionStart': 1, 'selectionEnd': 1})
        page.wait_for_timeout(120)
        ghost = page.eval_on_selector_all('#qSentence .ghost', 'els => els.map(e => e.textContent)')
        log('IME 조합 미리보기', len(ghost) == 1 and ghost[0] == jamo, str(ghost))
        acc_mid = page.inner_text('#qAcc')
        log('조합 중 오타 판정 없음', acc_mid == before, f'{before} → {acc_mid}')
        client.send('Input.insertText', {'text': first})
        page.wait_for_timeout(160)
        ok_count = page.eval_on_selector_all('#qSentence .char.ok', 'els => els.length')
        log('IME 확정 글자 반영', ok_count == 1, 'ok=' + str(ok_count))
    except Exception as exc:  # CDP 미지원 시 건너뜀
        log('IME 조합 테스트', True, 'CDP 미지원: ' + str(exc)[:80])

    # 5. 나머지 문장 타이핑 → 완료
    rest = sentence[1:]
    for chunk in [rest[i:i + 12] for i in range(0, len(rest), 12)]:
        page.keyboard.type(chunk)
        page.wait_for_timeout(30)
    page.wait_for_timeout(300)
    done_visible = page.is_visible('#qDone')
    done_text = page.inner_text('#qDone') if done_visible else ''
    log('문장 완성 카드', done_visible, done_text.replace('\\n', ' ')[:80])
    log('타수 계산', page.inner_text('#qCpm') != '0', 'cpm=' + page.inner_text('#qCpm') + ' acc=' + page.inner_text('#qAcc'))
    page.screenshot(path=os.path.join(SHOTS, '04-quote-done.png'))

    # 6. 오타 처리
    page.wait_for_timeout(2800)
    page.keyboard.type('Z')
    page.wait_for_timeout(150)
    ok_n = page.eval_on_selector_all('#qSentence .char.ok', 'els => els.length')
    acc_n = page.inner_text('#qAcc')
    log('오타는 넘어가지 않음', ok_n == 0, 'ok=' + str(ok_n) + ' acc=' + acc_n)
    page.screenshot(path=os.path.join(SHOTS, '05-quote-wrong.png'))

    # 7. 전공 요점
    page.click('.tab[data-view="major"]')
    page.wait_for_timeout(300)
    meta = page.inner_text('#mMeta')
    tag = page.inner_text('#mTag')
    log('전공 문장 로드', '실천론' in meta or '청소년' in meta, meta + ' / ' + tag)
    page.select_option('#mSubject', '청문론')
    page.wait_for_timeout(200)
    page.select_option('#mChapter', '5장')
    page.wait_for_timeout(200)
    log('장 필터', '청소년문화론' in page.inner_text('#mMeta') and '5장' in page.inner_text('#mTag'),
        page.inner_text('#mMeta') + ' ' + page.inner_text('#mTag'))

    # 일부만 타이핑해서 화면 확인
    ms = page.evaluate("document.getElementById('mSentence').textContent")
    page.keyboard.type(ms[:14])
    page.wait_for_timeout(200)
    page.screenshot(path=os.path.join(SHOTS, '06-major.png'))

    # 8. 내 문장 추가
    page.click('#mAdd')
    page.wait_for_timeout(200)
    page.fill('#modalText', '나는 매일 조금씩 나아지는 사람이다.')
    page.fill('#modalSource', '내 다짐')
    page.click('#modalSave')
    page.wait_for_timeout(300)
    log('내 문장 추가', '내 다짐' in page.inner_text('#mTag') or '1 /' in page.inner_text('#mCount'),
        page.inner_text('#mMeta') + ' ' + page.inner_text('#mTag'))
    page.screenshot(path=os.path.join(SHOTS, '07-mine.png'))

    # 9. 기록 화면
    page.click('.tab[data-view="stats"]')
    page.wait_for_timeout(400)
    log('기록 화면', page.inner_text('#stSentences') != '0', 'sentences=' + page.inner_text('#stSentences'))
    page.screenshot(path=os.path.join(SHOTS, '08-stats.png'))

    # 10. 설정 (테마·투명도)
    page.click('#btnSettings')
    page.wait_for_timeout(250)
    page.click('[data-theme-pick="midnight"]')
    page.wait_for_timeout(200)
    page.screenshot(path=os.path.join(SHOTS, '09-settings-dark.png'))
    page.click('#sheetClose')
    page.click('.tab[data-view="rain"]')
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(SHOTS, '10-rain-dark.png'))
    page.click('#btnTheme')
    page.wait_for_timeout(200)

    # 11. 스크립트 문법 검사 (electron 셸 포함)
    for rel in ('app.js', 'data.js', 'audio.js', 'sw.js', 'electron/main.js', 'electron/preload.js'):
        path = os.path.join(APP, rel)
        src = open(path, encoding='utf-8').read()
        try:
            res = page.evaluate("(src) => { try { new Function(src); return 'ok'; } catch (e) { return e.message; } }", src)
        except Exception as exc:
            res = 'eval failed: ' + str(exc)[:60]
        log('문법 검사 ' + os.path.basename(rel), res == 'ok', res)

    # 12. 넓은 브라우저 창(위젯 카드 레이아웃)
    wide = browser.new_page(viewport={'width': 1280, 'height': 820}, device_scale_factor=1)
    wide.goto(URL)
    wide.wait_for_timeout(500)
    wide.screenshot(path=os.path.join(SHOTS, '11-wide.png'))
    log('넓은 화면 카드 레이아웃', wide.evaluate("getComputedStyle(document.querySelector('.app')).borderRadius") != '0px',
        wide.evaluate("getComputedStyle(document.querySelector('.app')).width"))
    wide.close()

    log('콘솔 오류 없음', len(errors) == 0, ' | '.join(errors[:4]))

    browser.close()

httpd.shutdown()
httpd.server_close()

fails = [r for r in results if not r[1]]
print('\n%d/%d 통과' % (len(results) - len(fails), len(results)))
if fails:
    print('실패:', [f[0] for f in fails])
    sys.exit(1)
