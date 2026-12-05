#!/usr/bin/env python3
"""Real Chromium smoke test for the integrated Groove Gauge page.

Drives http://127.0.0.1:8124/index.html with Playwright + the bundled Chromium:
  * boots the original instrument and performs one real Lower;
  * uses the new handover panel: bundled ticket auto-load, Right-shoe run,
    common-receiver pad recompute (t=2), and a real Tape PNG download;
  * downloads the main height CSV;
  * opens a saved deliverable run.json through the header "Open run" control;
  * captures console/page errors and screenshots.
Run: PYTHONPATH=/opt/pointwise-env/site-packages python3 tools/browser-smoke.py
"""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path('/workspace')
OUT = ROOT / 'deliverables' / 'browser-smoke'
OUT.mkdir(parents=True, exist_ok=True)
CHROME = '/opt/pointwise-env/browsers/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
URL = 'http://127.0.0.1:8124/index.html'

result = {'checks': [], 'errors': []}
def check(name, ok, detail=''):
    result['checks'].append({'name': name, 'ok': bool(ok), 'detail': detail})
    print(('PASS' if ok else 'FAIL'), name, detail)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROME,
                                args=['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'])
    page = browser.new_page(viewport={'width': 1360, 'height': 1800}, accept_downloads=True)
    page.on('console', lambda m: result['errors'].append(f'console.{m.type}: {m.text}') if m.type == 'error' else None)
    page.on('pageerror', lambda e: result['errors'].append(f'pageerror: {e}'))

    page.goto(URL, wait_until='networkidle')
    page.wait_for_function("document.getElementById('ho-analysis').textContent.includes('180')", timeout=15000)
    check('handover ticket auto-loads 180 shapes in real browser',
          '仍相容真形: 180' in page.inner_text('#ho-analysis'))

    summary0 = page.inner_text('#summary')
    check('original instrument boots (Wide cap, 0 contacts)', 'Wide cap · 0 actual contacts' in summary0, summary0)
    page.click('#lower')
    page.wait_for_function("document.getElementById('summary').textContent.includes('1 actual contacts')", timeout=10000)
    check('original Lower performs one real stop', 'Wide cap · 1 actual contacts' in page.inner_text('#summary'))
    check('measurement log gains one row', page.eval_on_selector_all('#measurements > tr', 'e => e.length') == 1)

    page.fill('#ho-profile', '1, 5, 5, 5, 2, 1, 0, 3')
    page.click('#ho-run-right')
    page.wait_for_function(
        "document.querySelector('#ho-runs .ho-run-card') && document.querySelector('#ho-runs .ho-run-card').innerText.includes('(2, 1)')",
        timeout=15000)
    check('handover Right shoe run signs (2,1) in browser', '(2, 1)' in page.inner_text('#ho-status'), page.inner_text('#ho-status'))

    page.select_option('#ho-rail', 'common-receiver.csv')
    page.click('#ho-pad')
    page.wait_for_function("document.getElementById('ho-pad-result').textContent.includes('adopted t=2')", timeout=15000)
    pad_text = page.inner_text('#ho-pad-result')
    check('browser pad recompute adopts t=2', 'adopted t=2' in pad_text and 'foot 5: h=1' in pad_text)

    # Real browser PNG export from the handover run card (canvas -> blob -> download).
    with page.expect_download(timeout=20000) as dl:
        page.locator('#ho-runs .ho-run-card').get_by_role('button', name='Tape PNG').click()
    png_dl = dl.value
    png_path = OUT / 'browser-ho-right-tape.png'
    png_dl.save_as(str(png_path))
    png_bytes = png_path.read_bytes()
    check('browser-downloaded tape is a real 8x7 PNG',
          png_bytes[:8] == b'\x89PNG\r\n\x1a\n' and png_bytes[16:20] == b'\x00\x00\x00\x08' and png_bytes[20:24] == b'\x00\x00\x00\x07',
          f'{len(png_bytes)} bytes')

    # Real main-instrument height CSV download.
    with page.expect_download(timeout=20000) as dl:
        page.click('#height-log')
    csv_dl = dl.value
    csv_path = OUT / 'browser-main-heights.csv'
    csv_dl.save_as(str(csv_path))
    csv_text = csv_path.read_text()
    check('browser main height CSV has the real lower row',
          csv_text.startswith('order,station,head,height\n1,0,broad,4\n'), csv_text.strip().replace('\n', ' | '))

    # Original instrument "Download gauge PNG" button uses the same canvas tape path.
    with page.expect_download(timeout=20000) as dl:
        page.click('#image')
    img_dl = dl.value
    img_path = OUT / 'browser-main-tape.png'
    img_dl.save_as(str(img_path))
    img_bytes = img_path.read_bytes()
    check('original Download gauge PNG yields an 8x7 PNG',
          img_bytes[:8] == b'\x89PNG\r\n\x1a\n' and img_bytes[16:20] == b'\x00\x00\x00\x08' and img_bytes[20:24] == b'\x00\x00\x00\x07',
          f'{len(img_bytes)} bytes')

    # Reopen a saved deliverable run record through the actual header Open control.
    page.set_input_files('#file', str(ROOT / 'deliverables' / 'handover' / 'shoe-right' / 'run.json'))
    page.wait_for_function("document.getElementById('summary').textContent.includes('Right shoe · 8 actual contacts')", timeout=15000)
    check('Open run replays saved shoe-right record in browser',
          'Right shoe · 8 actual contacts' in page.inner_text('#summary'), page.inner_text('#summary'))
    check('reopened run reports complete', page.inner_text('#motion') == 'Run complete.')

    page.screenshot(path=str(OUT / 'page-top.png'), full_page=False)
    page.locator('#ho-panel').screenshot(path=str(OUT / 'ho-panel.png'))
    browser.close()

result['consoleErrors'] = result['errors']
result['allChecksPassed'] = all(c['ok'] for c in result['checks']) and not result['errors']
(OUT / 'browser-smoke-result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
print('\nconsole/page errors:', result['errors'] or 'none')
print('ALL PASS' if result['allChecksPassed'] else 'SOME CHECKS FAILED')
raise SystemExit(0 if result['allChecksPassed'] else 1)
