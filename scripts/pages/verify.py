"""Smoke test a local build or the live Pages URL with Playwright."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import sys
import threading
from playwright.sync_api import sync_playwright

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

if len(sys.argv) > 1 and sys.argv[1] != '--gpu':
    url = sys.argv[1]
else:
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory='out'))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{server.server_port}/office/'

with sync_playwright() as pw:
    hardware = '--gpu' in sys.argv
    browser = (pw.chromium.launch(channel='chrome', args=['--enable-gpu']) if hardware
               else pw.chromium.launch(args=['--enable-unsafe-swiftshader']))
    page = browser.new_page(viewport={'width': 1100, 'height': 740},
                            device_scale_factor=1 if hardware else .5)
    page.set_default_timeout(60000)
    errors, scenes = [], []
    def observe(response):
        if response.status >= 400:
            errors.append((response.status, response.url))
        if response.url.endswith('.spz'):
            scenes.append(response.url)
    page.on('response', observe)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: print(m.text[:190]) if m.type in ('warning', 'error') else None)
    page.emulate_media(reduced_motion='no-preference')
    page.goto(url if hardware else url + '?light', wait_until='domcontentloaded')
    page.wait_for_function("!document.querySelector('input').disabled", timeout=60000)
    expected = 'office-1920k.spz' if hardware else 'office.spz'
    assert scenes == [url + expected], scenes
    icon = page.locator('link[rel=icon]').evaluate('el => el.href')
    assert icon == url + 'favicon.ico', icon
    response = page.request.get(icon)
    assert response.ok and response.body()[:4] == b'\x00\x00\x01\x00'
    print('Loaded', expected, 'and favicon', response.status)
    assert page.locator('#play').inner_text() == 'Pause'
    page.wait_for_selector('text=3D overview')
    page.screenshot(path='out/start.jpg')
    page.wait_for_function("Number(document.querySelector('input').value)>0")
    canvas = page.locator('#stage canvas')
    rect = canvas.bounding_box()
    page.mouse.move(rect['x']+100,rect['y']+100)
    page.mouse.down()
    page.mouse.move(rect['x']+150,rect['y']+125)
    page.mouse.up()
    assert page.locator('#play').inner_text() == 'Play'
    stopped = page.locator('input').input_value()
    page.wait_for_timeout(350)
    assert page.locator('input').input_value() == stopped
    page.click('#play')
    page.wait_for_function("v=>Number(document.querySelector('input').value)>Number(v)",arg=stopped)
    page.click('#source')
    assert page.is_visible('#original')
    page.click('#source')
    for mode in ('Overview', 'Follow', 'First person', 'Auto tour'):
        page.select_option('select', label=mode)
        assert page.locator('select').input_value() == mode
    page.locator('input').press('End')
    page.wait_for_selector('text=5.27 / 5.27 m')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(1000)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path='out/end.jpg')
    page.click('#reset')
    page.wait_for_selector('text=0.00 / 5.27 m')
    if hardware:
        # The map marker must move independently of the paused A* playback.
        def marker():
            return page.locator('#map').evaluate("el=>el.toDataURL()")
        start = marker()
        page.keyboard.down('w')
        page.wait_for_selector('text=Manual drive')
        page.wait_for_timeout(800)
        page.keyboard.up('w')
        assert marker() != start
        page.keyboard.press('ArrowLeft')
        page.wait_for_timeout(200)
        stopped = marker()
        page.wait_for_timeout(300)
        assert marker() == stopped
        page.locator('[data-key=s]').hover()
        page.mouse.down()
        page.wait_for_timeout(500)
        page.mouse.up()
        assert marker() != stopped
        page.keyboard.down('s')
        page.wait_for_selector('output:text-is("Blocked")', timeout=15000)
        edge = marker()
        page.wait_for_timeout(250)
        page.keyboard.up('s')
        assert marker() == edge
        page.click('#play')
        page.wait_for_function("Number(document.querySelector('input').value)>0")
        page.click('#reset')
        page.emulate_media(reduced_motion='reduce')
        page.click('#quality')
        page.wait_for_function("!document.querySelector('input').disabled")
        assert page.locator('#play').inner_text() == 'Play'
        assert page.locator('input').input_value() == '0'
        assert scenes == [url + expected, url + 'office.spz'], scenes
        assert page.locator('#quality').evaluate('el => el.href') == url
    assert not errors, errors
    page.route('**/spark.js', lambda route: route.abort())
    page.reload(wait_until='domcontentloaded')
    page.wait_for_selector('text=Video preview · 3D needs WebGL 2')
    assert page.is_visible('video')
    print('Route playback, comparison, mobile layout, reset and fallback passed.')
    browser.close()
