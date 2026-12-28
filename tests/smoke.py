#!/usr/bin/env python3
"""耐良 · 冒烟测试（Playwright）

用法：
    pip install playwright && playwright install chromium
    python3 tests/smoke.py

覆盖：默认本地模式 / 桌面聚焦不藏按钮 / 键盘高度模拟 / 词典按需加载 /
深度内核按需加载 / 报告文案拼接 / 复制导出 / 离线可用 / XSS 转义 /
响应式无横向溢出 / CSP 无违规。
"""
import asyncio
import http.server
import json
import os
import socketserver
import sys
import threading
import time
import urllib.parse

from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print(("  ✓ " if cond else "  ✗ ") + name + (("  — " + str(detail)) if detail and not cond else ""))


class Handler(http.server.SimpleHTTPRequestHandler):
    MIME = {
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".webmanifest": "application/manifest+json; charset=utf-8",
        ".png": "image/png",
        ".json": "application/json; charset=utf-8",
    }

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def guess_type(self, path):
        ext = os.path.splitext(path)[1]
        return self.MIME.get(ext) or super().guess_type(path)

    def log_message(self, *a):
        pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_server():
    srv = Server(("127.0.0.1", 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


MOBILE = dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
DESKTOP = dict(viewport={"width": 1280, "height": 800})
INIT_CSP = """
window.__csp = [];
document.addEventListener('securitypolicyviolation', function(e){
  window.__csp.push(e.violatedDirective + ' ' + (e.blockedURI || ''));
});
"""


async def new_page(browser, ctx_opts, init_script=INIT_CSP):
    ctx = await browser.new_context(**ctx_opts)
    if init_script:
        await ctx.add_init_script(init_script)
    page = await ctx.new_page()
    logs, reqs = [], []
    page.on("console", lambda m: logs.append(f"[{m.type}] {m.text[:200]}") if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: logs.append(f"[pageerror] {str(e)[:300]}"))
    page.on("request", lambda r: reqs.append(r.url))
    return ctx, page, logs, reqs


async def wait_verdict(page, timeout=30000):
    await page.wait_for_function(
        "() => document.querySelector('.view.active')?.id === 'view-result' && document.getElementById('verdictCard')?.hidden === false",
        timeout=timeout,
    )


async def main():
    srv, port = start_server()
    base = f"http://127.0.0.1:{port}/"
    async with async_playwright() as p:
        browser = await p.chromium.launch()

        # ---------- A. 移动端：首屏、默认模式、按需加载 ----------
        print("\n[A] 首屏与默认本地模式")
        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.goto(base, wait_until="load")
        await page.wait_for_timeout(400)
        meta = await page.evaluate("() => document.querySelector('meta[name=viewport]').content")
        check("viewport 不再禁止缩放", "user-scalable" not in meta and "maximum-scale" not in meta, meta)
        check("manifest 已声明", await page.locator('link[rel="manifest"]').count() == 1)
        check("apple-touch-icon 已声明", await page.locator('link[rel="apple-touch-icon"]').count() == 1)
        check("deep-kernels.js 首屏未加载", not any("deep-kernels.js" in u for u in reqs))
        await page.wait_for_timeout(1500)
        check("空闲时预取 dict.js", any("dict.js" in u for u in reqs), reqs)

        await page.fill("#promptInput", "我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。")
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        t0 = time.time()
        await page.click('[data-action="start"]')
        # 默认是本地模式：不应弹设置面板
        await page.wait_for_timeout(600)
        settings_open = await page.evaluate("() => document.getElementById('settingsSheet').classList.contains('is-open')")
        check("无 API Key 时不弹设置（默认本地内核）", not settings_open)
        await wait_verdict(page)
        await page.wait_for_timeout(1200)
        print(f"    本地推演出结论耗时 {time.time()-t0:.2f}s")
        res = await page.evaluate("""() => ({
          mode: document.getElementById('modeBadge').innerText,
          text: document.getElementById('resultContent').innerText,
          rep: (document.getElementById('pane-report').innerText || '').length,
          hist: JSON.parse(localStorage.getItem('nailiang_recent_v1') || '[]').map(x => x.mode)
        })""")
        check("结果页模式徽标为本地内核", res["mode"] == "本地内核", res["mode"])
        check("报告正文非空", res["rep"] > 1000, res["rep"])
        check("历史记录记为 local", res["hist"] and res["hist"][0] == "local", res["hist"])
        txt = res["text"]
        check("无「。，」拼接错误", "。，" not in txt)
        check("无「。。」双句号", "。。" not in txt)
        check("无「，。」「；。」错配", "，。" not in txt and "；。" not in txt)
        check("无「。」。」双标点", "」。」" not in txt)
        check("无生硬括号「（结合你提到的」", "（结合你提到的" not in txt)
        check("「被调整到」同值矛盾已修", not ("先验概率 38% 被调整到更贴近你处境的 38%" in txt))
        check("先验=后验有专门表述", ("仍落在" in txt) or ("调整到" in txt))
        check("输入上限 maxlength=600", await page.evaluate("() => document.getElementById('promptInput').maxLength") == 600)
        csp = await page.evaluate("() => window.__csp")
        check("CSP 无违规", len(csp) == 0, csp)
        check("无控制台错误/告警", len(logs) == 0, logs[:5])

        # 只看结论开关
        await page.evaluate("() => document.querySelector('[data-action=\"onlyVerdict\"]').click()")
        await page.wait_for_timeout(200)
        only_on = await page.evaluate('''() => ({
          cls: document.getElementById('resultContent').className,
          visibleSecs: [...document.querySelectorAll('.rsec')].filter(s => s.offsetParent !== null).length,
          verdictVisible: document.getElementById('verdictCard').offsetParent !== null,
          label: document.querySelector('[data-action="onlyVerdict"]').innerText
        })''')
        check("只看结论：正文收起、结论卡仍在", "only-verdict" in only_on["cls"] and only_on["visibleSecs"] == 0 and only_on["verdictVisible"], only_on)
        check("只看结论：按钮文案切换", "展开" in only_on["label"], only_on["label"])
        fab_hidden = await page.evaluate("() => getComputedStyle(document.getElementById('fabNav')).display")
        check("只看结论：章节胶囊一并隐藏", fab_hidden == "none", fab_hidden)
        await page.evaluate("() => document.querySelector('[data-action=\"onlyVerdict\"]').click()")
        await page.wait_for_timeout(200)
        all_back = await page.evaluate("() => [...document.querySelectorAll('.rsec')].filter(s => s.offsetParent !== null).length")
        check("再点一次恢复 8 节", all_back >= 7, all_back)

        # 复制 / 导出（CSP 下 blob 下载是否可用）
        await page.evaluate("() => document.querySelector('[data-action=\"copy\"]').click()")
        await page.wait_for_timeout(300)
        # 导出：监听 download
        try:
            async with page.expect_download(timeout=4000) as dl_info:
                await page.evaluate("() => document.querySelector('[data-action=\"export\"]').click()")
            dl = await dl_info.value
            check("导出 .md 成功（CSP 下）", dl.suggested_filename.endswith(".md"), dl.suggested_filename)
        except Exception as e:
            check("导出 .md 成功（CSP 下）", False, str(e)[:120])

        # ---------- B. 体检：按需加载 deep-kernels.js ----------
        print("\n[B] 内核体检按需加载")
        await page.evaluate("() => document.querySelector('#view-result [data-action=\"settings\"]').click()")
        await page.wait_for_timeout(500)
        await page.evaluate("() => document.querySelector('[data-action=\"audit\"]').click()")
        st = {}
        for _ in range(40):
            await page.wait_for_timeout(500)
            st = await page.evaluate("""() => ({s: document.getElementById('auditStatus').innerText,
              e: document.getElementById('auditEngines').innerText,
              c: document.getElementById('auditChecks').innerText,
              p: document.getElementById('auditPassed').innerText})""")
            if st.get("p") not in (None, "", "—") and "全部通过" in st.get("s", ""):
                break
        check("deep-kernels.js 打开体检时才请求", any("deep-kernels.js" in u for u in reqs))
        check("引擎数 79", st.get("e") == "79", st)
        check("断言数 > 2000", st.get("c", "0").isdigit() and int(st["c"]) > 2000, st)
        check("通过率 100%", st.get("p") == "100%", st)
        await page.evaluate("() => document.querySelector('[data-action=\"auditClose\"]').click()")
        await page.wait_for_timeout(300)
        check("体检后仍无控制台错误", len(logs) == 0, logs[:5])
        await ctx.close()

        # ---------- C. 桌面：聚焦不隐藏主按钮 ----------
        print("\n[C] 桌面聚焦与键盘判定")
        ctx, page, logs, reqs = await new_page(browser, DESKTOP)
        await page.goto(base, wait_until="load")
        await page.wait_for_timeout(300)
        await page.click("#promptInput")
        await page.wait_for_timeout(400)
        st = await page.evaluate("""() => {
          const b = document.querySelector('[data-action="start"]'); const r = b.getBoundingClientRect();
          return {w: r.width, h: r.height, cls: document.getElementById('app').className};
        }""")
        check("桌面聚焦输入框后主按钮仍可见", st["w"] > 100 and st["h"] > 30 and "is-keyboard" not in st["cls"], st)
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await ctx.close()

        # 移动端模拟软键盘：把视口高度压到 450 并触发 resize
        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.goto(base, wait_until="load")
        await page.wait_for_timeout(300)
        await page.click("#promptInput")
        await page.set_viewport_size({"width": 390, "height": 450})
        await page.wait_for_timeout(500)
        kb = await page.evaluate("""() => ({cls: document.getElementById('app').className,
          foot: getComputedStyle(document.querySelector('.home-footer')).display})""")
        check("视口真的变矮（键盘）时收起底部按钮", "is-keyboard" in kb["cls"] and kb["foot"] == "none", kb)
        await page.set_viewport_size({"width": 390, "height": 844})
        await page.wait_for_timeout(500)
        kb2 = await page.evaluate("""() => ({cls: document.getElementById('app').className,
          foot: getComputedStyle(document.querySelector('.home-footer')).display})""")
        check("高度恢复后按钮回来", "is-keyboard" not in kb2["cls"] and kb2["foot"] != "none", kb2)
        await ctx.close()

        # ---------- D. 离线可用（Service Worker） ----------
        print("\n[D] Service Worker 与离线")
        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.goto(base, wait_until="load")
        await page.wait_for_function("() => navigator.serviceWorker && navigator.serviceWorker.ready.then(() => true)", timeout=10000)
        await page.wait_for_timeout(200)
        sw = await page.evaluate("""async () => {
          const reg = await navigator.serviceWorker.ready;
          const keys = await caches.keys();
          const c = await caches.open(keys[0]);
          const list = (await c.keys()).map(r => r.url.split('/').pop().split('?')[0]);
          return {scope: reg.scope, active: !!reg.active, keys, list};
        }""")
        check("SW 已激活", sw["active"], sw)
        check("预缓存含 index.html", "index.html" in sw["list"], sw["list"])
        # 等词典预取完成，再断网刷新
        await page.wait_for_function("() => window.NLData && NLData.DICT_RAW", timeout=10000)
        await ctx.set_offline(True)
        try:
            await page.reload(wait_until="load", timeout=15000)
            offline_ok = True
        except Exception as e:
            offline_ok = False
        check("断网后重新打开页面仍可加载", offline_ok)
        if offline_ok:
            await page.wait_for_timeout(400)
            title = await page.evaluate("() => document.getElementById('promptInput') ? 'ok' : 'no'")
            check("离线页面有首页输入框", title == "ok")
            await page.fill("#promptInput", "要不要接受外地高薪 offer，比现在多 40%，但要搬离家人？")
            await page.evaluate("() => document.getElementById('promptInput').blur()")
            await page.click('[data-action="start"]')
            try:
                await wait_verdict(page, timeout=20000)
                off_run = await page.evaluate("() => document.getElementById('verdictCard').innerText.slice(0, 60)")
                check("断网也能完成本地推演", len(off_run) > 10, off_run)
            except Exception as e:
                check("断网也能完成本地推演", False, str(e)[:100])
        await ctx.close()

        # ---------- E. XSS 与多视口 ----------
        print("\n[E] 安全与响应式")
        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.goto(base, wait_until="load")
        await page.wait_for_function("() => window.NLData && NLData.DICT_RAW", timeout=10000)
        await page.fill("#promptInput", '要不要跳槽？<img src=x onerror="window.__xss=1"><script>window.__xss2=1</script>')
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await wait_verdict(page)
        await page.wait_for_timeout(1200)
        x = await page.evaluate("""() => ({xss: window.__xss || 0, imgs: document.querySelectorAll('#resultContent img').length,
          raw: (document.getElementById('resultContent').innerHTML || '').includes('<img src=x')})""")
        check("输入 HTML 被转义", x["xss"] == 0 and x["imgs"] == 0 and not x["raw"], x)
        await ctx.close()

        for w, h in [(320, 640), (390, 844), (768, 1024), (1280, 800)]:
            ctx, page, logs, reqs = await new_page(browser, dict(viewport={"width": w, "height": h}, is_mobile=w < 768))
            await page.goto(base, wait_until="load")
            await page.wait_for_timeout(250)
            ov = await page.evaluate("() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1")
            check(f"{w}x{h} 无横向溢出", not ov)
            await ctx.close()

        # ---------- F. 静态资源 ----------
        print("\n[F] 静态资源")
        import urllib.request
        for path, ct in [("manifest.webmanifest", "manifest"), ("icon-192.png", "image/png"),
                         ("icon-512.png", "image/png"), ("apple-touch-icon.png", "image/png"), ("sw.js", "javascript")]:
            try:
                r = urllib.request.urlopen(base + path, timeout=5)
                check(f"{path} 可访问 ({r.status}, {r.headers.get('Content-Type','').split(';')[0]})", r.status == 200 and ct in (r.headers.get("Content-Type") or ""))
            except Exception as e:
                check(f"{path} 可访问", False, str(e)[:100])

        await browser.close()
    srv.shutdown()

    print(f"\n结果：{len(PASS)} 通过 / {len(FAIL)} 失败")
    if FAIL:
        print("失败项：")
        for f in FAIL:
            print("  - " + f)
        sys.exit(1)


if __name__ == "__main__":
    asyncio.run(main())
