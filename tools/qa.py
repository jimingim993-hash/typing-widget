"""타자 위젯 화면·입력 검수 (Playwright, 680×560 위젯 크기)

실행: python3 tools/qa.py
  - 브라우저 라이브러리가 없는 환경이면 LD_LIBRARY_PATH 로 크로미움 의존 라이브러리를 잡아 준다.

검사 항목
  1) 첫 화면·세 모드 진입
  2) 산성비: 단어 생성 → 입력 → Enter 제거 → 점수, 한글 조합 입력
  3) 힐링 문장 / 전공 요점: 탭을 누른 직후 바로 타자가 입력칸으로 들어가는지(포커스)
  4) 한글 IME: 조합 중에는 판정을 미루고, 본문 문장이 변하지 않는지(글자 중복 없음)
  5) 완성 → 완료 카드·타수·정확도, 자동 다음 문장
  6) 오타 → 백스페이스 수정 → 정확도에 흔적이 남는지
  7) 내 문장 추가(힐링·전공)
  8) 기록 화면, 설정(테마·투명도)
  9) 콘솔/페이지 오류 0건, 스크립트 문법, 넓은 창 레이아웃
"""
import os
import sys
import threading
import functools
import http.server
import socketserver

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


def shot(page, name):
    page.screenshot(path=os.path.join(SHOTS, name))


def active(page):
    return page.evaluate("document.activeElement ? document.activeElement.tagName + '#' + document.activeElement.id : 'none'")


def sentence_text(page, kind):
    return page.evaluate("document.getElementById('%sSentence').textContent" % ('q' if kind == 'quote' else 'm'))


with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={'width': 680, 'height': 560}, device_scale_factor=2)
    page.on('console', lambda m: errors.append('console:' + m.type + ': ' + m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    page.goto(URL)
    page.wait_for_timeout(700)
    cdp = page.context.new_cdp_session(page)

    # 1. 첫 화면
    shot(page, '01-start.png')
    log('첫 화면 렌더', page.locator('#rainStart').is_visible(), page.title())

    # 2. 산성비 시작 + 단어 생성
    page.click('#rainStart')
    page.wait_for_timeout(5200)
    words = page.eval_on_selector_all('.word', 'els => els.map(e => e.textContent)')
    log('산성비 단어 생성', len(words) > 0, str(words))

    # 3. 산성비 한 단어 입력 + Enter
    if words:
        target = words[0]
        page.click('#rainInput')
        page.keyboard.type(target)
        page.wait_for_timeout(150)
        log('산성비 입력 반영', page.evaluate("document.getElementById('rainInput').value") == target, 'target=' + target)
        page.keyboard.press('Enter')
        page.wait_for_timeout(250)
        score = page.inner_text('#score')
        log('산성비 제거·점수', score.strip() != '0', 'score=' + score)
    shot(page, '02-rain.png')

    # 4. 산성비 한글 조합 입력(IME) → 확정 → Enter
    page.wait_for_timeout(1200)
    words2 = page.eval_on_selector_all('.word', 'els => els.map(e => e.textContent)')
    if words2:
        w = words2[-1]
        page.click('#rainInput')
        page.evaluate("document.getElementById('rainInput').value = ''")
        ch = list(w)
        for i in range(1, len(ch) + 1):
            cdp.send('Input.imeSetComposition', {'text': ''.join(ch[:i]), 'selectionStart': i, 'selectionEnd': i})
            page.wait_for_timeout(40)
        cdp.send('Input.insertText', {'text': ''.join(ch)})
        page.wait_for_timeout(150)
        typed_val = page.evaluate("document.getElementById('rainInput').value")
        page.keyboard.press('Enter')
        page.wait_for_timeout(250)
        score2 = page.inner_text('#score')
        log('산성비 한글 조합 입력·제거', typed_val == w and score2 != '0', f'{w} / value={typed_val!r} score={score2}')

    # 5. 힐링 문장 — 탭을 누른 직후 바로 치면 입력칸으로 들어가야 한다
    page.click('.tab[data-view="quote"]')
    page.wait_for_timeout(320)
    log('힐링 탭 진입 후 포커스', active(page) == 'INPUT#qInput', active(page))
    base = sentence_text(page, 'quote')
    log('힐링 문장 로드', len(base) > 5, base[:26])

    page.evaluate("document.getElementById('qInput').value = ''")
    page.keyboard.type(base[:3])
    page.wait_for_timeout(150)
    log('탭 전환 직후 타자 입력', page.evaluate("document.getElementById('qInput').value") == base[:3],
        repr(page.evaluate("document.getElementById('qInput').value")))

    # 6. IME 조합 중 — 본문 문장은 그대로, 오타 판정은 미룸
    page.evaluate("document.getElementById('qInput').value = ''")
    page.evaluate("document.getElementById('qInput').dispatchEvent(new Event('input'))")
    page.wait_for_timeout(100)
    before_text = sentence_text(page, 'quote')
    before_acc = page.inner_text('#qAcc')
    first = base[0]
    jamo = 'ㄱ' if first != 'ㄱ' else 'ㄴ'
    cdp.send('Input.imeSetComposition', {'text': jamo, 'selectionStart': 1, 'selectionEnd': 1})
    page.wait_for_timeout(150)
    mid_text = sentence_text(page, 'quote')
    mid_acc = page.inner_text('#qAcc')
    log('조합 중 본문 문장 그대로(중복 없음)', mid_text == before_text, 'len %d → %d' % (len(before_text), len(mid_text)))
    log('조합 중 오타 판정 없음', mid_acc == before_acc, f'{before_acc} → {mid_acc}')
    cdp.send('Input.imeSetComposition', {'text': first, 'selectionStart': 1, 'selectionEnd': 1})
    page.wait_for_timeout(80)
    cdp.send('Input.insertText', {'text': first})
    page.wait_for_timeout(200)
    ok_n = page.eval_on_selector_all('#qSentence .char.ok', 'els => els.length')
    log('IME 확정 글자 반영', ok_n == 1, 'ok=' + str(ok_n))
    shot(page, '03-ime.png')

    # 7. 나머지 문장 완성
    rest = base[1:]
    for chunk in [rest[i:i + 10] for i in range(0, len(rest), 10)]:
        page.keyboard.type(chunk)
        page.wait_for_timeout(25)
    page.wait_for_timeout(350)
    done_visible = page.is_visible('#qDone')
    done_text = page.inner_text('#qDoneText') if done_visible else ''
    log('문장 완성 카드', done_visible, done_text[:60])
    log('정확도 100%', page.inner_text('#qAcc') == '100', 'acc=' + page.inner_text('#qAcc') + ' cpm=' + page.inner_text('#qCpm'))
    log('본문 문장 오염 없음(우리는→우리는는)', sentence_text(page, 'quote') == base, sentence_text(page, 'quote')[:20])
    shot(page, '04-quote-done.png')

    # 8. 자동 다음 문장
    page.wait_for_timeout(2900)
    log('완성 후 자동 다음 문장', sentence_text(page, 'quote') != base, sentence_text(page, 'quote')[:20])

    # 9. 오타 → 백스페이스 수정 → 정확도에 흔적
    page.wait_for_timeout(200)
    t2 = sentence_text(page, 'quote')
    page.click('#qInput')
    page.evaluate("document.getElementById('qInput').value = ''")
    page.evaluate("document.getElementById('qInput').dispatchEvent(new Event('input'))")
    page.wait_for_timeout(100)
    cut = 5
    page.keyboard.type(t2[:cut])
    page.keyboard.type('Z')
    page.wait_for_timeout(120)
    wrong_n = page.eval_on_selector_all('#qSentence .char.wrong', 'els => els.length')
    log('오타 표시', wrong_n >= 1, 'wrong=' + str(wrong_n))
    page.keyboard.press('Backspace')
    page.wait_for_timeout(80)
    page.keyboard.type(t2[cut:])
    page.wait_for_timeout(350)
    acc2 = page.inner_text('#qAcc')
    log('고쳐도 정확도에 남음', acc2 != '100' and int(acc2) >= 90, 'acc=' + acc2)
    log('수정 후 문장 완성', page.is_visible('#qDone'), 'done=' + str(page.is_visible('#qDone')))
    shot(page, '05-quote-typo.png')

    # 10. 전공 요점 — 필터 · 입력 · 완성
    page.click('.tab[data-view="major"]')
    page.wait_for_timeout(320)
    log('전공 탭 진입 후 포커스', active(page) == 'INPUT#mInput', active(page))
    page.select_option('#mSubject', '청문론')
    page.wait_for_timeout(250)
    page.select_option('#mChapter', '10장')
    page.wait_for_timeout(300)
    meta, tag = page.inner_text('#mMeta'), page.inner_text('#mTag')
    log('청문론 10장 필터', '청소년문화론' in meta and '10장' in tag, meta + ' / ' + tag)
    page.wait_for_timeout(250)
    log('필터 후 포커스 유지', active(page) == 'INPUT#mInput', active(page))
    ms = sentence_text(page, 'major')
    page.click('#mInput')
    page.keyboard.type(ms)
    page.wait_for_timeout(400)
    log('전공 문장 완성', page.is_visible('#mDone'), ms[:24])
    shot(page, '06-major-done.png')

    # 11. 내 문장 추가 (전공)
    page.click('#mAdd')
    page.wait_for_timeout(250)
    page.fill('#modalText', '나는 매일 조금씩 나아지는 사람이다.')
    page.fill('#modalSource', '내 다짐')
    page.click('#modalSave')
    page.wait_for_timeout(350)
    log('내 문장 추가', '내 다짐' in page.inner_text('#mTag'), page.inner_text('#mMeta') + ' ' + page.inner_text('#mTag'))
    log('저장 후 포커스 복귀', active(page) == 'INPUT#mInput', active(page))
    shot(page, '07-mine.png')

    # 12. 기록 화면
    page.click('.tab[data-view="stats"]')
    page.wait_for_timeout(400)
    sent = page.inner_text('#stSentences')
    log('기록 화면 — 완성 문장 수', sent not in ('0', ''), 'sentences=' + sent)
    shot(page, '08-stats.png')

    # 13. 설정 — 테마·투명도
    page.click('#btnSettings')
    page.wait_for_timeout(250)
    page.click('[data-theme-pick="midnight"]')
    page.wait_for_timeout(200)
    log('테마 변경', page.evaluate("document.body.dataset.theme") == 'midnight', page.evaluate("document.body.dataset.theme"))
    shot(page, '09-settings-dark.png')
    page.click('#sheetClose')
    page.wait_for_timeout(200)
    page.click('.tab[data-view="rain"]')
    page.wait_for_timeout(300)
    shot(page, '10-rain-dark.png')
    page.click('#btnTheme')
    page.wait_for_timeout(200)

    # 14. 스크립트 문법
    for rel in ('app.js', 'data.js', 'audio.js', 'sw.js', 'electron/main.js', 'electron/preload.js'):
        src = open(os.path.join(APP, rel), encoding='utf-8').read()
        res = page.evaluate("(src) => { try { new Function(src); return 'ok'; } catch (e) { return e.message; } }", src)
        log('문법 검사 ' + os.path.basename(rel), res == 'ok', res if res != 'ok' else '')

    # 15. 넓은 창
    wide = browser.new_page(viewport={'width': 1280, 'height': 820}, device_scale_factor=1)
    wide.goto(URL)
    wide.wait_for_timeout(600)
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
