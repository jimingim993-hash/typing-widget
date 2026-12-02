"""내 문장 추가 → 편집 → 삭제 흐름 검수 (Playwright)
실행: LD_LIBRARY_PATH=/workspace/.libs python3 tools/qa_edit.py
"""
import os
import functools
import http.server
import socketserver
import threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8899

socketserver.TCPServer.allow_reuse_address = True
Handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
httpd = socketserver.TCPServer(('127.0.0.1', PORT), Handler)
threading.Thread(target=httpd.serve_forever, daemon=True).start()

from playwright.sync_api import sync_playwright  # noqa: E402

ok = True
def log(name, cond, detail=''):
    global ok
    ok = ok and bool(cond)
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + detail if detail else ''))

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 680, 'height': 560})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(f'http://127.0.0.1:{PORT}/index.html')
    pg.wait_for_timeout(400)

    # 힐링 문장 → 내 문장 필터 → 추가
    pg.click('.tab[data-view="quote"]')
    pg.wait_for_timeout(200)
    pg.click('#qFilter button[data-filter="mine"]')
    pg.wait_for_timeout(200)
    pg.click('#qAdd')
    pg.wait_for_timeout(200)
    pg.fill('#modalText', '처음 적은 문장입니다.')
    pg.fill('#modalSource', '내 노트')
    pg.click('#modalSave')
    pg.wait_for_timeout(300)
    log('추가 후 문장 표시', '처음 적은 문장입니다.' in pg.evaluate("document.getElementById('qSentence').textContent"))
    log('편집 버튼 노출', pg.is_visible('.chip-edit'))

    # 편집
    pg.click('.chip-edit')
    pg.wait_for_timeout(200)
    pg.fill('#modalText', '고쳐 쓴 문장입니다.')
    pg.click('#modalSave')
    pg.wait_for_timeout(300)
    txt = pg.evaluate("document.getElementById('qSentence').textContent")
    log('편집 반영', '고쳐 쓴 문장입니다.' in txt, txt[:30])

    # 새로고침 후에도 남는지 (localStorage)
    pg.reload()
    pg.wait_for_timeout(500)
    pg.click('.tab[data-view="quote"]')
    pg.click('#qFilter button[data-filter="mine"]')
    pg.wait_for_timeout(300)
    txt = pg.evaluate("document.getElementById('qSentence').textContent")
    log('새로고침 후 유지', '고쳐 쓴 문장입니다.' in txt, txt[:30])

    # 삭제
    pg.click('#btnSettings')  # 포커스 정리 겸 열었다 닫기
    pg.click('#sheetClose')
    pg.click('.chip-edit')
    pg.wait_for_timeout(200)
    pg.click('#modalDelete')
    pg.wait_for_timeout(300)
    txt = pg.evaluate("document.getElementById('qSentence').textContent")
    log('삭제 후 안내 문장', '아직 담은 문장이 없어요' in txt, txt[:30])

    # 전공 모드 내 문장 추가(과목·장 지정)
    pg.click('.tab[data-view="major"]')
    pg.wait_for_timeout(200)
    pg.click('#mAdd')
    pg.wait_for_timeout(200)
    pg.fill('#modalText', '내가 외울 정의 한 문장.')
    pg.select_option('#modalSubject', '청문론')
    pg.wait_for_timeout(100)
    pg.select_option('#modalChapter', '7장')
    pg.fill('#modalSource', '은어 4특징')
    pg.click('#modalSave')
    pg.wait_for_timeout(300)
    meta = pg.inner_text('#mMeta')
    tag = pg.inner_text('#mTag')
    log('전공 내 문장 저장', '청소년문화론' in meta and '7장' in tag, meta + ' / ' + tag)

    log('콘솔 오류 없음', len(errs) == 0, ' | '.join(errs[:3]))
    pg.screenshot(path=os.path.join(ROOT, 'screenshots', '12-my-sentence.png'))
    b.close()

httpd.shutdown()
httpd.server_close()
print('\n전체 통과' if ok else '\n실패 있음')
raise SystemExit(0 if ok else 1)
