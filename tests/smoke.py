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

        # ---------- G. 说法层：分诊 / 钩子 / 逐节 AI 重说 ----------
        print("\n[G] 维度分诊与逐节说法")
        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.goto(base, wait_until="load")
        await page.wait_for_timeout(400)
        q1 = "我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。"
        await page.fill("#promptInput", q1)
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await wait_verdict(page)
        await page.wait_for_timeout(900)
        g = await page.evaluate("""() => ({
          bars: document.querySelectorAll('#resultContent .rsec > .triage').length,
          quiet: [...document.querySelectorAll('#resultContent .rsec.is-quiet')].map(s => s.id),
          tags: [...document.querySelectorAll('#resultContent .triage__tag')].map(x => x.textContent),
          hints: [...document.querySelectorAll('#resultContent .viz-card__hint, #resultContent .ker__lead')].map(x => x.textContent),
          csp: window.__csp
        })""")
        check("每节一条分诊说明（8 条）", g["bars"] == 8, g["bars"])
        check("分诊标出本次重点", g["tags"].count("本次重点") >= 6, g["tags"])
        check("至少有 1 节这次没触发", len(g["quiet"]) >= 1, g["quiet"])
        joined = " ".join(g["hints"])
        check("引导语引用了用户原话信息", ("8 万" in joined) or ("自由" in joined), joined[:100])
        if g["quiet"]:
            qid = g["quiet"][0]
            hid = await page.evaluate("(id) => { const s = document.getElementById(id); const p = s.querySelector(':scope > div[id^=pane-]'); return p ? p.offsetHeight : -1; }", qid)
            check("没触发的节默认收起正文", hid == 0, hid)
            await page.click(f'[data-action="triageToggle"][data-sec="{qid}"]')
            await page.wait_for_timeout(250)
            seen = await page.evaluate("(id) => { const s = document.getElementById(id); const p = s.querySelector(':scope > div[id^=pane-]'); return { h: p.offsetHeight, open: s.classList.contains('is-open') }; }", qid)
            check("点「展开看看」后正文展开", seen["h"] > 0 and seen["open"], seen)

        await page.click('[data-action="newQuestion"]')
        await page.wait_for_timeout(300)
        q2 = "要不要跟朋友合伙开奶茶店？我出 15 万，他说半年能回本，但我怕他中途撂挑子不干。"
        await page.fill("#promptInput", q2)
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await wait_verdict(page)
        await page.wait_for_timeout(900)
        g2 = await page.evaluate("""() => ({
          hints: [...document.querySelectorAll('#resultContent .viz-card__hint, #resultContent .ker__lead')].map(x => x.textContent),
          csp: window.__csp
        })""")
        check("换个问题引导语跟着变", g2["hints"] != g["hints"])
        check("说法层无 CSP 违规/控制台报错", len(g2["csp"]) == 0 and len(logs) == 0, (g2["csp"], logs[:3]))
        await ctx.close()

        # ---------- H. AI 全量生成（mock 兼容接口） ----------
        print("\n[H] AI 模式：10 个环节全部由 AI 生成")
        AI_A = {
            "verdict": {"best":"B","headline":"先别裸辞，用三个月接单验证再走","path":"先稳住主业，业余试单",
              "tags":[{"k":"代价","v":"中"},{"k":"第二名","v":"A 22%"},{"k":"领先幅度","v":"差 22 点"}],
              "note":"B 领先 22 个点，主要靠你说的 8 万存款撑出来的缓冲。",
              "honest":"这些百分比是 AI 按你的描述估的，补一个数字就会变。"},
            "paths": [
              {"id":"A","t":"立刻辞职全力接单","p":22},
              {"id":"B","t":"先稳住主业业余试单","p":44},
              {"id":"C","t":"放弃自由职业留下","p":18},
              {"id":"D","t":"边找工作边试单","p":16}],
            "prob": {"hint":"你提到的 8 万存款，把「先稳住」这条路的概率往上挪了不少。",
              "rows":[{"id":"A","prior":30,"post":22},{"id":"B","prior":30,"post":44},{"id":"C","prior":25,"post":18},{"id":"D","prior":15,"post":16}],
              "foot":"四条路合计 100%，AI 按你的描述做的排序估计。"},
            "scenario": {"base":"B","fragility":38,"hint":"走 B 这条路，更可能落进不温不火的中性局面。","scenarios":[
                {"key":"up","label":"乐观","p":34,"trigger":"三个月内接到两个稳定小单","landscape":"副业收入接近主业的六成，接单节奏踩出来了。","action":"别急着辞职，先把第二个客户维护住。"},
                {"key":"flat","label":"中性","p":46,"trigger":"偶尔有单但接不满","landscape":"主业和试单两头跑，8 万存款基本没动。","action":"定个 90 天复盘日，还在原地就换方法。"},
                {"key":"down","label":"悲观","p":20,"trigger":"半年接不到稳定客户","landscape":"精力被拖散，主业也受影响，8 万存款开始往下走。","action":"提前写好止损线，接单连续两个月为负就停。"}],
              "fork":{"up":"客户主动回头找第二次","down":"连续两周没新询价","window":"90 天内"},"note":"脆弱度 38%，三份剧本都有余地。"},
            "chain": {"chains":[
                {"id":"A","narrowing":True,"lead":"立刻辞职：代价高，到第 3 步就很难回头。","note":"辞职之后最贵的回退点是重新找工作。","steps":[{"actor":"你","text":"你先递了辞职信，8 万存款变成唯一的缓冲。"},{"actor":"环境","text":"前两个月几乎没有稳定客户上门。"},{"actor":"局面","text":"存款按每月一万多往下掉，你开始接不合适的单。"},{"actor":"后续","text":"这时再决定要不要回头找工作。"}]},
                {"id":"B","narrowing":False,"lead":"先稳住主业：代价中，前两步都还能退。","note":"最便宜的回退点在第 1、2 步之间。","steps":[{"actor":"你","text":"你先用周末接一单最小试单，不动主业。"},{"actor":"环境","text":"客户对新人的报价和交付速度会有回应。"},{"actor":"局面","text":"三个月后大概能看出接单有没有可持续性。"},{"actor":"后续","text":"那时再决定要不要把辞职提上日程。"}]},
                {"id":"C","narrowing":False,"lead":"放弃自由职业：代价低，但机会成本不小。","note":"适合把这次当成一次试错后的收尾。","steps":[{"actor":"你","text":"你先把自由职业的邀约推掉，专心主业。"},{"actor":"环境","text":"主业里的机会短期内会重新集中到你身上。"},{"actor":"局面","text":"半年后看到别人接单你会开始怀疑自己。"},{"actor":"后续","text":"那时再决定要不要重来一次。"}]},
                {"id":"D","narrowing":False,"lead":"边找工作边试单：代价中，退路最多。","note":"找工作本身也能反过来验证你的市场价值。","steps":[{"actor":"你","text":"你先投几份同类岗位，同时留一条试单渠道。"},{"actor":"环境","text":"面试反馈会告诉你市场愿意为你付多少。"},{"actor":"局面","text":"两边的信息凑齐后，选择会变清楚。"},{"actor":"后续","text":"再决定是留在新岗位还是接单。"}]}],
              "foot":"第 4 步才需要做真正的决定，现在不用答应后面几步。"},
            "radar": {"risks":[
                {"id":"A","dims":{"fin":4.6,"emo":3.8,"tim":4.2,"opp":3.5,"rev":4.5,"rel":3.2},"mitigations":["先算清 8 万存款能撑几个月","留一笔只用于回退的钱"],"hint":"立刻辞职最吃紧的是财务和可逆，8 万存款撑不了太久。"},
                {"id":"B","dims":{"fin":2.4,"emo":2.2,"tim":3.1,"opp":2.6,"rev":1.8,"rel":2.2},"mitigations":["给周末试单定一个上限时长","90 天复盘一次"],"hint":"先稳住主业这一条，最吃紧的是时间，但不是致命。"},
                {"id":"C","dims":{"fin":1.6,"emo":3.4,"tim":2.2,"opp":4.1,"rev":1.5,"rel":1.8},"mitigations":["把放弃的机会写成清单","留一条业余作品渠道"],"hint":"放弃这条路最吃紧的是机会成本。"},
                {"id":"D","dims":{"fin":2.0,"emo":2.8,"tim":3.4,"opp":2.0,"rev":2.2,"rel":1.8},"mitigations":["面试和试单分开时段","每周复盘一次"],"hint":"边找边试最吃紧的是时间精力两头烧。"}]},
            "signals": {"hint":"先做今天那一件，剩下的每 7 天对一次。",
              "today":["把 8 万存款按每月支出现在算清","找两个潜在客户聊一次需求","周末接一单最小试单"],
              "watch":[{"text":"客户主动回头找第二次","type":"good","freq":"每周"},{"text":"连续两周没新询价","type":"bad","freq":"每周"},{"text":"主业是否开始要求加班","type":"fact","freq":"每周"},{"text":"存款余额每月变化","type":"fact","freq":"每月"}],
              "checkin":"每 7 天回看一次今日动作，连续两周没变化就是一个信号。"}
        }
        AI_B = {
            "sens": {"summary":"结论对「现金缓冲」最敏感，8 万存款再薄一点，最可能的路就会从 B 换人。",
              "verdictTitle":"结论最怕「现金缓冲」偏薄","verdictSub":"把缓冲推到最薄的一端，最可能的路从 B 换成 A。",
              "note":"一次只动一个假设，其余保持现状；看的是稳不稳，不是新预测。",
              "knobs":[
                {"id":"buffer","label":"现金缓冲","plain":"8 万存款能撑多久，决定你能不能等。","lowLabel":"缓冲偏薄","highLabel":"缓冲充足","effect":"缓冲最薄时，最可能的路会从 B 换成 A。","flip":True,
                  "base":[22,44,18,16],"low":[38,30,16,16],"high":[14,52,18,16],"lowBest":"A","highBest":"B"},
                {"id":"info","label":"信息完备度","plain":"客户需求了解得越清楚，越敢接单。","lowLabel":"信息缺口大","highLabel":"信息已补齐","effect":"信息越少，A 和 B 的差距会缩小。","flip":False,
                  "base":[22,44,18,16],"low":[27,39,18,16],"high":[18,48,18,16],"lowBest":"B","highBest":"B"},
                {"id":"urgency","label":"时间压力","plain":"越被催着走，越容易直接辞职。","lowLabel":"时间宽裕","highLabel":"迫在眉睫","effect":"迫在眉睫时 A 会追上来一些。","flip":False,
                  "base":[22,44,18,16],"low":[19,47,18,16],"high":[29,38,17,16],"lowBest":"B","highBest":"B"},
                {"id":"aversion","label":"风险规避","plain":"越怕出错越愿意留在主业。","lowLabel":"愿意承担","highLabel":"厌恶风险","effect":"两头都只动概率，不换最可能的路。","flip":False,
                  "base":[22,44,18,16],"low":[28,39,17,16],"high":[17,47,19,17],"lowBest":"B","highBest":"B"}]},
            "insight": {"lead":"这个结论是按你说的 8 万存款和没稳定客户一步步推出来的。",
              "steps":[{"title":"先读懂你的问题","text":"你说的是辞职做自由职业，钱有 8 万，客户还不稳定。"},
                {"title":"参照了哪些经验","text":"类似的选择通常看现金能撑多久、试单周期和家庭态度。"},
                {"title":"四条路和概率是怎么来的","text":"先按这类事的一般走法给个底，再按你的 8 万和客户情况往上调。"},
                {"title":"这个结论有多可信","text":"B 领先 A 约 22 个点，排序比较清楚，但仍会随新事实变。"}],
              "caveat":"补一个客户或存款的新数字，重推一次排序就可能变。",
              "metrics":[{"label":"主领域","value":"职业","sub":"AI 判断"},{"label":"情绪强度","value":"58%","sub":"偏焦虑"},{"label":"紧迫度","value":"高","sub":"你提到现在"},{"label":"可逆性","value":"一般","sub":"辞职难回头"},{"label":"一二名差距","value":"22 点","sub":"排序较清楚"}]},
            "triage": {"report":{"focus":True,"reason":"整份报告由 AI 重写，先读它最省时间。"},
              "prob":{"focus":True,"reason":"你提到的 8 万存款把 B 路从三成推到四成四，值得对着看。"},
              "scenario":{"focus":True,"reason":"最坏的悲观情景占两成，先看那格怎么应对。"},
              "chain":{"focus":False,"reason":"四条路都是常规模板，先收着，想看再展开。"},
              "radar":{"focus":True,"reason":"财务和可逆两项最吃紧，8 万存款是核心缓冲。"},
              "signals":{"focus":True,"reason":"今天那三件事具体、能直接做。"},
              "sens":{"focus":False,"reason":"四个假设推到头结论没翻盘，暂时不用细看。"},
              "insight":{"focus":True,"reason":"AI 把推导过程摊开了，较真的人可以看。"}},
            "followups":["8 万存款具体能撑几个月？","如果三个月接不到单怎么办？","家里人对辞职怎么看？"]
        }
        bad = {"b": False, "all": False}
        seen_sys = []

        async def chat(route):
            try:
                body = json.loads(route.request.post_data or "{}")
            except Exception:
                body = {}
            msgs = body.get("messages") or [{}]
            sysmsg = msgs[0].get("content", "") if msgs else ""
            seen_sys.append(sysmsg)
            if "（第 2 组，共 2 组）" in sysmsg:
                content = "坏数据" if (bad["all"] or bad["b"]) else json.dumps(AI_B, ensure_ascii=False)
            elif "第 1 组（共 2 组）" in sysmsg:
                content = "这不是 JSON" if bad["all"] else json.dumps(AI_A, ensure_ascii=False)
            elif "热点选题" in sysmsg:
                content = "[]"
            elif "冷静的决策推演师" in sysmsg:
                content = "## 一、先稳住\n\n模拟报告正文。\n"
            else:
                content = "模拟追问回复：先把 8 万存款能撑几个月算清。"
            sse = "data: " + json.dumps({"choices": [{"delta": {"content": content}}]}, ensure_ascii=False) + "\ndata: [DONE]\n\n"
            await route.fulfill(status=200, headers={"content-type": "text/event-stream"}, body=sse)

        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.route("**/chat/completions", chat)
        await page.goto(base, wait_until="load")
        await page.evaluate("""() => localStorage.setItem('nailiang_settings_v1', JSON.stringify({
            baseUrl:'https://mock.local/v1', apiKey:'sk-test', model:'mock-1', theme:'ink', prefetch:false, mode:'ai'}))""")
        await page.reload(wait_until="load")
        await page.wait_for_timeout(500)
        qa = "我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。"
        qb = "要不要跟朋友合伙开奶茶店？我出 15 万，他说半年能回本，但我怕他中途撂挑子不干。"
        qc = "我到底要不要今年买一辆十万左右的二手车代步？"

        async def ask(q, wait_ai=True):
            in_res = await page.evaluate("() => document.querySelector('.view.active')?.id === 'view-result'")
            if in_res:
                await page.click('[data-action="newQuestion"]')
                await page.wait_for_timeout(300)
            await page.fill("#promptInput", q)
            await page.evaluate("() => document.getElementById('promptInput').blur()")
            await page.click('[data-action="start"]')
            if wait_ai:
                await page.wait_for_function(
                    "() => document.querySelectorAll('#resultContent .rsec > .triage').length === 8 && "
                    "!!document.querySelector('.verdict__src')", timeout=30000)
            else:
                await page.wait_for_function(
                    "() => document.querySelectorAll('#resultContent .rsec > .triage').length === 8", timeout=30000)

        await ask(qa)
        await page.wait_for_timeout(500)
        h = await page.evaluate("""() => ({
          prob: (document.querySelector('.verdict__prob') || {}).textContent || '',
          headline: (document.querySelector('.verdict__headline') || {}).textContent || '',
          srcNote: (document.querySelector('.verdict__src') || {}).textContent || '',
          srcs: [...document.querySelectorAll('#resultContent .triage__src')].map(x => x.textContent),
          probHint: (document.querySelector('#pane-prob .viz-card__hint') || {}).textContent || '',
          pnames: [...document.querySelectorAll('#pane-prob .pchart__name')].map(x => x.textContent),
          scHint: (document.querySelector('#pane-scenario .viz-card__hint') || {}).textContent || '',
          chLead: (document.querySelector('#pane-chain .chain-lead') || {}).textContent || '',
          chFoot: (document.querySelector('#pane-chain .chain-foot') || {}).textContent || '',
          radarHint: (document.querySelector('#pane-radar .viz-card__hint') || {}).textContent || '',
          sigHint: (document.querySelector('#pane-signals .viz-card__hint') || {}).textContent || '',
          sensTitle: (document.querySelector('#pane-sens .sens-verdict b') || {}).textContent || '',
          sensFoot: (document.querySelector('#pane-sens .chain-foot') || {}).textContent || '',
          insLead: (document.querySelector('#pane-insight .ker__lead') || {}).textContent || '',
          chips: [...document.querySelectorAll('.followup-chip')].map(x => x.textContent),
          echo: (document.querySelector('.verdict__echo') || {}).textContent || '',
          csp: window.__csp
        })""")
        check("AI 模式结论由 AI 生成（标题/结论句/数字）",
              h["headline"] == "先别裸辞，用三个月接单验证再走" and h["prob"].startswith("44") and
              "AI" in h["srcNote"], (h["headline"], h["prob"], h["srcNote"]))
        check("8 节来源全部标「AI 生成」", len(h["srcs"]) == 8 and all(x == "AI 生成" for x in h["srcs"]), h["srcs"])
        check("AI 模式同时给出本地第二意见（并标出差异）",
              "第二意见 · 本地模型" in h["echo"] and "最大差" in h["echo"], h["echo"][:60])
        check("概率/概率说明由 AI 生成", "8 万存款" in h["probHint"] and "先稳住主业业余试单" in h["pnames"], (h["probHint"], h["pnames"]))
        check("情景/推演/风险/清单由 AI 生成",
              "走 B 这条路" in h["scHint"] and "立刻辞职：代价高" in h["chLead"] and
              "第 4 步才需要" in h["chFoot"] and "财务和可逆" in h["radarHint"] and "先做今天那一件" in h["sigHint"],
              (h["scHint"][:20], h["chLead"][:20], h["radarHint"][:20], h["sigHint"][:20]))
        check("敏感性与内核由 AI 生成",
              h["sensTitle"] == "结论最怕「现金缓冲」偏薄" and "不是新预测" in h["sensFoot"] and
              "8 万存款和没稳定客户" in h["insLead"], (h["sensTitle"], h["sensFoot"], h["insLead"]))
        check("追问建议由 AI 生成（3 条）", len(h["chips"]) == 3 and "8 万存款具体能撑几个月？" in h["chips"], h["chips"])
        check("AI 请求同时包含 A/B 两组专用提示词",
              any("第 1 组（共 2 组）" in x for x in seen_sys) and any("（第 2 组，共 2 组）" in x for x in seen_sys), len(seen_sys))

        # 敏感性滑块按 AI 两端概率插值
        await page.evaluate("""() => {
          const el = document.querySelector('#pane-sens input[data-knob="buffer"]');
          el.value = '1';
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }""")
        await page.wait_for_timeout(200)
        live = await page.evaluate("""() => ({
          nums: [...document.querySelectorAll('#pane-sens .sens-live__num')].map(x => x.textContent),
          best: (document.querySelector('#pane-sens .sens-live__best') || {}).textContent || ''
        })""")
        check("敏感性滑块按 AI 端点概率实时重算", live["nums"] == ["14%", "52%", "18%", "16%"] and "B" in live["best"], live)

        # B 组坏 JSON：只有敏感性/内核回退，其余仍是 AI
        bad["b"] = True
        await ask(qb)
        await page.wait_for_timeout(500)
        pb = await page.evaluate("""() => ({
          srcNote: (document.querySelector('.verdict__src') || {}).textContent || '',
          headline: (document.querySelector('.verdict__headline') || {}).textContent || '',
          srcs: [...document.querySelectorAll('#resultContent .triage__src')].map(x => x.textContent),
          fb: [...document.querySelectorAll('#resultContent .triage--fallback')].map(x => x.getAttribute('data-triage')),
          chipLabel: (document.querySelector('.followup__suggest-label') || {}).textContent || '',
          csp: window.__csp
        })""")
        check("B 组坏 JSON 时只有敏感性/内核回退本地",
              pb["fb"] == ["sens", "insight"] and pb["headline"] == "先别裸辞，用三个月接单验证再走" and
              "部分本地兜底" in pb["srcNote"], pb)
        check("部分回退时追问建议标「本地给的追问方向」", pb["chipLabel"] == "本地给的追问方向", pb["chipLabel"])

        # 两组都坏：整页本地兜底，不留占位
        bad["b"] = False
        bad["all"] = True
        await ask(qc, wait_ai=False)
        await page.wait_for_function(
            "() => { const e = document.querySelector('.verdict__src'); return e && e.textContent.indexOf('本地兜底（AI 未返回）') >= 0; }",
            timeout=30000)
        await page.wait_for_timeout(400)
        pf = await page.evaluate("""() => ({
          pending: !!document.querySelector('.verdict--pending'),
          srcNote: (document.querySelector('.verdict__src') || {}).textContent || '',
          srcs: [...document.querySelectorAll('#resultContent .triage__src')].map(x => x.textContent),
          csp: window.__csp
        })""")
        check("两组都失败时整页回退本地并标明原因",
              (not pf["pending"]) and "本地兜底（AI 未返回）" in pf["srcNote"] and
              pf["srcs"].count("本地兜底") == 7 and pf["srcs"][0] == "AI 生成", pf)
        check("AI 模式全程无 CSP 违规 / 控制台报错", len(pf["csp"]) == 0 and len(logs) == 0, (pf["csp"], logs[:3]))
        await ctx.close()

        # ---------- I. 问法分型 / 补充三问 / 小店算账 / 决策日志 ----------
        print("\n[I] 问法分型 · 补充三问 · 小店算账 · 到期回访")
        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.route("**/api.github.com/**", lambda route: route.fulfill(status=200, headers={"content-type": "application/json"}, body='{"content":"","sha":"x"}'))
        await page.goto(base, wait_until="load")
        await page.wait_for_timeout(400)

        async def ask_i(q, wait=700):
            in_res = await page.evaluate("() => document.querySelector('.view.active')?.id === 'view-result'")
            if in_res:
                await page.click('[data-action="newQuestion"]')
                await page.wait_for_timeout(300)
            await page.fill("#promptInput", q)
            await page.evaluate("() => document.getElementById('promptInput').blur()")
            await page.click('[data-action="start"]')
            await wait_verdict(page)
            await page.wait_for_timeout(wait)

        # 补充三问
        await page.click("#extraBox summary")
        await page.fill("#extraMoney", "8 万，3 个月")
        await page.fill("#extraFear", "存款见底")
        await page.click('#extraWho .extra-chip[data-who="家人"]')
        await page.wait_for_timeout(120)
        await page.fill("#promptInput", "我该不该现在辞职，去做那个自由职业的机会？")
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await wait_verdict(page)
        await page.wait_for_timeout(700)
        i1 = await page.evaluate("""() => ({
          extra: (document.querySelector('.verdict__extra') || {}).textContent || '',
          ask: (document.querySelector('.verdict__ask-tag') || {}).textContent || '',
          stay: (document.querySelector('.verdict__stay') || {}).textContent || '',
          csp: window.__csp
        })""")
        check("补充三问并进推演（结论卡标明已算入）",
              "8 万" in i1["extra"] and "存款见底" in i1["extra"] and "家人" in i1["extra"], i1["extra"])
        check("问法识别为「要不要做」", i1["ask"] == "问法 · 要不要做", i1["ask"])

        await page.click('[data-action="newQuestion"]')
        await page.wait_for_timeout(300)
        await ask_i("要不要借 3 万给表哥应急？他说三个月还，但我怕他不还。", 600)
        stay = await page.evaluate("() => (document.querySelector('.verdict__stay') || {}).textContent || ''")
        check("结论卡给出「不做的账」（现状那条的概率与最紧维度）",
              "不做的账" in stay and "%" in stay, stay[:50])

        await page.click('[data-action="newQuestion"]')
        await page.wait_for_timeout(350)
        cleared = await page.evaluate("""() => ({
          money: document.getElementById('extraMoney').value,
          pressed: document.querySelectorAll('#extraWho .extra-chip[aria-pressed="true"]').length,
          open: document.getElementById('extraBox').open
        })""")
        check("换一个问题后补充自动清空", cleared["money"] == "" and cleared["pressed"] == 0 and not cleared["open"], cleared)

        # 二选一
        await page.fill("#promptInput", "我该考研还是直接就业？")
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await wait_verdict(page)
        await page.wait_for_timeout(700)
        i2 = await page.evaluate("""() => ({
          tag: (document.querySelector('.verdict__ask-tag') || {}).textContent || '',
          txt: (document.querySelector('.verdict__ask-txt') || {}).textContent || ''
        })""")
        check("二选一：抽出两边选项", i2["tag"] == "问法 · 二选一" and "考研" in i2["txt"] and "就业" in i2["txt"], i2)

        # 摆摊：领域 + 保本算账
        await ask_i("我想在小区门口摆摊卖早餐，月租 3000，豆浆卖 4 块成本 1 块 5，一天卖 100 份，设备投入 1 万，该不该干？", 800)
        i3 = await page.evaluate("""() => ({
          shopVisible: !document.getElementById('secShop').hidden,
          out: (document.getElementById('shopOut') || {}).textContent || '',
          domain: (document.querySelector('#pane-insight .metric__val') || {}).textContent || '',
          jump: [...document.querySelectorAll('#fabList .fab-item__t')].map(x => x.textContent),
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
        })""")
        check("摆摊问题进「摆摊与开店」领域", i3["shopVisible"] and i3["domain"] == "摆摊与开店", (i3["shopVisible"], i3["domain"]))
        check("保本算账：默认 23 份/天，日赚 10500", "23" in i3["out"] and "10500" in i3["out"], i3["out"][:50])
        check("章节导航出现「算账」", "算账" in i3["jump"], i3["jump"])
        check("摆摊算账面板无横向溢出", not i3["overflow"])
        await page.fill("#shopFixed", "6000")
        await page.dispatch_event("#shopFixed", "input")
        await page.wait_for_timeout(200)
        i4 = await page.evaluate("() => (document.getElementById('shopOut') || {}).textContent || ''")
        check("改固定支出后当场重算（45 份/天）", "45" in i4 and "7500" in i4, i4[:60])

        # 钉住 + 到期回访
        await page.click('[data-action="journalOpen"]')
        await page.wait_for_timeout(250)
        await page.click('#journalDue [data-days="7"]')
        await page.click('[data-action="journalSave"]')
        await page.wait_for_timeout(300)
        j = await page.evaluate("""() => {
          const a = JSON.parse(localStorage.getItem('nailiang_decisions_v1') || '[]');
          return { n: a.length, days: a[0] ? Math.round((a[0].due - a[0].ts) / 86400000) : -1,
                   pin: (document.querySelector('[data-action="journalOpen"]') || {}).textContent || '',
                   tip: (document.querySelector('.verdict__pinned') || {}).textContent || '',
                   open: document.getElementById('journalSheet').classList.contains('is-open') };
        }""")
        check("钉住：写入本机决策日志（7 天后回访）",
              j["n"] == 1 and j["days"] == 7 and "已钉住" in j["pin"] and not j["open"], j)
        check("钉住后面板给出回访提示", "7 天后" in j["tip"], j["tip"])
        await page.evaluate("""() => {
          const a = JSON.parse(localStorage.getItem('nailiang_decisions_v1') || '[]');
          a[0].due = Date.now() - 3600000;
          localStorage.setItem('nailiang_decisions_v1', JSON.stringify(a));
        }""")
        await page.reload(wait_until="load")
        await page.wait_for_timeout(500)
        d = await page.evaluate("""() => {
          const z = document.getElementById('dueZone');
          return { vis: !z.hidden, text: z.innerText || '', btns: z.querySelectorAll('.due-btn').length,
                   overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 };
        }""")
        check("到期：首页出现回访卡（问题/当时结论/三个选项）",
              d["vis"] and "现在怎么样了" in d["text"] and "摆摊卖早餐" in d["text"] and d["btns"] == 3, d["text"][:80])
        check("回访卡无横向溢出", not d["overflow"])
        await page.click('.due-btn--good')
        await page.wait_for_timeout(300)
        d2 = await page.evaluate("""() => {
          const a = JSON.parse(localStorage.getItem('nailiang_decisions_v1') || '[]');
          return { outcome: a[0].outcome, hidden: document.getElementById('dueZone').hidden };
        }""")
        check("点「成了」写入结果并收起回访卡", d2["outcome"] == "good" and d2["hidden"], d2)

        # 三条结案 → 校准 + 档案日志
        await page.evaluate("""() => {
          const a = JSON.parse(localStorage.getItem('nailiang_decisions_v1') || '[]');
          a.push({ id:'t2', q:'测试两条', ts:Date.now(), due:Date.now(), plan:'', verdict:'', bestP:80, outcome:'good', note:'', closedAt:Date.now() });
          a.push({ id:'t3', q:'测试三条', ts:Date.now(), due:Date.now(), plan:'', verdict:'', bestP:70, outcome:'bad', note:'', closedAt:Date.now() });
          localStorage.setItem('nailiang_decisions_v1', JSON.stringify(a));
        }""")
        await page.reload(wait_until="load")
        await page.wait_for_timeout(500)
        await page.click('[data-action="openCloud"]')
        await page.wait_for_function("() => ((document.getElementById('journalArchive') || {}).innerText || '').length > 10", timeout=8000)
        arc = await page.evaluate("() => (document.getElementById('journalArchive') || {}).innerText || ''")
        check("档案里显示决策日志与个人校准", "决策日志" in arc and "校准" in arc and "测试两条" in arc, arc[:100])
        check("新界面无 CSP 违规 / 控制台报错", len(logs) == 0, logs[:3])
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
