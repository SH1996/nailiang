#!/usr/bin/env python3
"""耐良 · 冒烟测试（Playwright）

用法：
    pip install playwright && playwright install chromium
    python3 tests/smoke.py

覆盖：默认本地模式 / 桌面聚焦不藏按钮 / 键盘高度模拟 / 词典按需加载 /
深度内核按需加载 / 报告文案拼接 / 复制导出 / 离线可用 / XSS 转义 /
响应式无横向溢出 / CSP 无违规 / 宽松 JSON 解析 / 对弈模式端到端 /
弹层焦点 / 云端与设置失败反馈 / 清除本机数据 / 两遍互证 / 分歧定夺 / 本地复核 / 经验回流 / 追问折叠 / 万级人生账本与年龄精挑 /
分步降档与跨会话缓存 / 反例回流（本地复算 + AI 反例审查 + 教训生效与防污染）/ 页面级重构（全局合并 · 推演换路 · 试算重推 · 人生账补充 · 反例联网搜索 · 对弈内嵌）（共 268 项）。
"""
import asyncio
import http.server
import json
import os
import re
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
        check("空闲时预取 life.js（人生大账词库不再内联进首屏）", any("life.js" in u for u in reqs), reqs)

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
        check("报告正文非空，且不再长篇大论（500~1800 字）", 500 < res["rep"] < 1800, res["rep"])
        check("历史记录记为 local", res["hist"] and res["hist"][0] == "local", res["hist"])
        txt = res["text"]
        check("无「。，」拼接错误", "。，" not in txt)
        check("无「。。」双句号", "。。" not in txt)
        check("无「，。」「；。」错配", "，。" not in txt and "；。" not in txt)
        check("无「。」。」双标点", "」。」" not in txt)
        check("无生硬括号「（结合你提到的」", "（结合你提到的" not in txt)
        check("「被调整到」同值矛盾已修", not ("先验概率 38% 被调整到更贴近你处境的 38%" in txt))
        check("报告里不再出现内部术语（先验 / 后验 / 贝叶斯）", not any(w in txt for w in ["先验", "后验", "贝叶斯", "蒙特卡洛"]))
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
        fab_gone = await page.evaluate("() => !document.getElementById('fabNav') && !document.getElementById('fabList')")
        check("右侧章节目录弹窗已去掉", fab_gone, fab_gone)
        await page.evaluate("() => document.querySelector('[data-action=\"onlyVerdict\"]').click()")
        await page.wait_for_timeout(200)
        all_back = await page.evaluate("() => [...document.querySelectorAll('.rsec')].filter(s => s.offsetParent !== null).length")
        check("再点一次恢复完整推演（全局 / 推演与对弈 / 人生账 / 反例）", all_back >= 4, all_back)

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
          bars: document.querySelectorAll('#resultContent .triage').length,
          quiet: [...document.querySelectorAll('#resultContent .is-quiet')].map(s => s.id),
          tags: [...document.querySelectorAll('#resultContent .triage__tag')].map(x => x.textContent),
          hints: [...document.querySelectorAll('#resultContent .viz-card__hint, #resultContent .ker__lead')].map(x => x.textContent),
          csp: window.__csp
        })""")
        check("每节一条分诊说明（8 条）", g["bars"] == 8, g["bars"])
        check("分诊标出「先看这个」", g["tags"].count("先看这个") >= 6, g["tags"])
        check("至少有 1 节这次没触发", len(g["quiet"]) >= 1, g["quiet"])
        joined = " ".join(g["hints"])
        check("引导语引用了用户原话信息", ("8 万" in joined) or ("自由" in joined), joined[:100])
        lf = await page.evaluate("""() => ({
          title: (document.querySelector('#secLife .rsec__title') || {}).textContent || '',
          lead: (document.querySelector('#pane-life .life__lead-tx') || {}).textContent || '',
          rows: [...document.querySelectorAll('#pane-life .life__list:not(.life__list--all) > .life__row')].map(x => ({
            name: (x.querySelector('.life__name') || {}).textContent || '',
            p: (x.querySelector('.life__p') || {}).textContent || '',
            rel: x.classList.contains('is-rel') })),
          all: (document.querySelector('#pane-life .life__all summary') || {}).textContent || '',
          tiers: [...document.querySelectorAll('#pane-life .life__tierchip')].map(x => x.textContent),
          pick: (document.querySelector('#pane-life .life__pick-s') || {}).textContent || '',
          whens: [...document.querySelectorAll('#pane-life .life__list:not(.life__list--all) > .life__row .life__when')].map(x => x.textContent),
          over: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
        })""")
        lrows = lf["rows"]
        check("本地模式也有一生大账章节：主列表按离现在近 + 金额大挑，远的丧葬账不上前",
              lf["title"] == "这一生要花的大账" and "50,010 笔" in lf["all"] and len(lrows) >= 10 and
              lrows[0]["name"] == "应急备用金" and len(lf["whens"]) == len(lrows) and
              "离现在近 · 金额大 · 跟这次有关" in lf["pick"] and
              not any(("丧葬" in x["name"] or "墓地" in x["name"] or "丧事" in x["name"]) for x in lrows) and
              not lf["over"],
              (lf["title"], lf["all"], [x["name"] for x in lrows[:5]], lf["pick"], lf["over"]))
        check("人生账本按花钱等级分档（轻 / 中 / 重 / 巨）",
              len(lf["tiers"]) == 4 and all(k in lf["tiers"][i] for i, k in enumerate(["轻", "中", "重", "巨"])),
              lf["tiers"])
        check("本地人生账本和这次决定挂钩：辞职题标出应急备用金等 4 笔",
              "和这次决定直接相关的有 4 笔" in lf["lead"] and
              [x["name"] for x in lrows if x["rel"]][:1] == ["应急备用金"] and
              "失业空窗期开销" in [x["name"] for x in lrows if x["rel"]], lf["lead"])

        lmeta = await page.evaluate("""() => {
          const sec = document.getElementById('secLife');
          return {
            stats: [...sec.querySelectorAll('.life__stat')].map(x => x.innerText.replace(/\s+/g, ' ')),
            cities: [...sec.querySelectorAll('[data-action="lifeCity"]')].map(x => x.textContent),
            stds: [...sec.querySelectorAll('[data-action="lifeStd"]')].map(x => x.textContent),
            note: (sec.querySelector('.life__profile-note') || {}).textContent || ''
          };
        }""")
        check("人生账本显示五万级词库：50,010 笔 = 1,667 个账目 × 6 档城市 × 5 档生活标准",
              any("50,010" in x for x in lmeta["stats"]) and any("1,667 笔" in x for x in lmeta["stats"]) and
              any("跟这次有关 4 笔" in x for x in lmeta["stats"]), lmeta["stats"])
        check("档位栏有 6 档城市和 5 档生活标准，默认按二线·普通算",
              lmeta["cities"] == ["一线", "新一线", "二线", "三线", "县城", "农村"] and
              lmeta["stds"] == ["省着过", "普通", "体面", "讲究", "豪华"] and
              "二线（省会与强地级市）× 普通（按大多数人来）" in lmeta["note"] and
              "已按你问题里的说法推断" in lmeta["note"], (lmeta["cities"], lmeta["stds"], lmeta["note"]))
        # 切到一线 + 体面：金额与总额当场重算，相关账不丢
        await page.click('#secLife [data-action="lifeCity"][data-id="t1"]')
        await page.wait_for_timeout(300)
        await page.click('#secLife [data-action="lifeStd"][data-id="s3"]')
        await page.wait_for_timeout(300)
        lsw = await page.evaluate("""() => {
          const sec = document.getElementById('secLife');
          const rows = [...sec.querySelectorAll('.life__list:not(.life__list--all) > .life__row')];
          const em = rows.find(r => (r.querySelector('.life__name') || {}).textContent === '应急备用金');
          return {
            stats: [...sec.querySelectorAll('.life__stat')].map(x => x.innerText.replace(/\s+/g, ' ')),
            emCost: em ? (em.querySelector('.life__cost') || {}).textContent : '',
            rel: rows.filter(r => r.classList.contains('is-rel')).map(r => (r.querySelector('.life__name') || {}).textContent),
            active: [...sec.querySelectorAll('[data-action="lifeCity"].is-active, [data-action="lifeStd"].is-active')].map(x => x.textContent)
          };
        }""")
        check("换城市与生活标准：总额和每笔金额当场重算，相关账仍标出",
              any("一线 · 体面" in x for x in lsw["stats"]) and any("760–4850 万" in x for x in lsw["stats"]) and
              lsw["emCost"] == "约 5.6–42 万" and
              lsw["rel"] == ["应急备用金", "失业空窗期开销", "自己交社保医保", "副业试错成本"] and
              lsw["active"] == ["一线", "体面"], lsw)
        # 翻词库：默认一页 40 笔，再翻 40 笔
        await page.evaluate("() => { document.querySelector('#secLife .life__all').open = true; }")
        await page.wait_for_timeout(250)
        lb = await page.evaluate("""() => ({
          found: (document.getElementById('lifeFound') || {}).textContent || '',
          rows: document.querySelectorAll('#lifeAllList > .life__row').length,
          more: (document.getElementById('lifeMore') || {}).textContent || '',
          hidden: document.getElementById('lifeMore').hidden
        })""")
        await page.click('[data-action="lifeMore"]')
        await page.wait_for_timeout(200)
        lb2 = await page.evaluate("() => document.querySelectorAll('#lifeAllList > .life__row').length")
        check("翻词库：当前档位 1,667 笔分页看，一页 40 笔再翻 40 笔",
              "共 1,667 笔" in lb["found"] and lb["rows"] == 40 and not lb["hidden"] and lb2 == 80, (lb, lb2))
        # 搜「月子」：在 50,010 笔里跨档位搜到 270 笔
        await page.fill('#lifeSearch', '月子')
        await page.wait_for_timeout(350)
        ls = await page.evaluate("""() => ({
          found: (document.getElementById('lifeFound') || {}).textContent || '',
          rows: [...document.querySelectorAll('#lifeAllList > .life__row')].slice(0, 3).map(x => ({
            name: (x.querySelector('.life__name') || {}).textContent || '',
            ver: (x.querySelector('.life__ver') || {}).textContent || '',
            cost: (x.querySelector('.life__cost') || {}).textContent || ''
          })),
          moreHidden: document.getElementById('lifeMore').hidden
        })""")
        check("搜词翻遍 50,010 笔词库：月子找到 270 笔，列出各城市与生活标准的金额版本",
              "找到 270 笔" in ls["found"] and "跨城市与生活标准" in ls["found"] and len(ls["rows"]) == 3 and
              all(("月子" in x["name"] or "产后" in x["name"] or "月嫂" in x["name"]) and " · " in x["ver"] for x in ls["rows"]) and
              not ls["moreHidden"], ls)
        # 搜索 + 阶段收窄：保险 1100 笔 → 只看养娃 120 笔
        await page.fill('#lifeSearch', '保险')
        await page.wait_for_timeout(350)
        lsk = await page.evaluate("() => (document.getElementById('lifeFound') || {}).textContent || ''")
        await page.click('[data-action="lifeStage"][data-stage="kids"]')
        await page.wait_for_timeout(300)
        lsk2 = await page.evaluate("() => (document.getElementById('lifeFound') || {}).textContent || ''")
        check("搜索后按阶段收窄：保险 1,110 笔，限养娃 120 笔",
              "找到 1,110 笔" in lsk and "找到 120 笔" in lsk2 and "养娃" in lsk2, (lsk, lsk2))
        await page.fill('#lifeSearch', '')
        await page.wait_for_timeout(200)
        await page.click('[data-action="lifeStage"][data-stage=""]')
        await page.wait_for_timeout(200)
        await page.click('[data-action="lifeScope"][data-scope="all"]')
        await page.wait_for_timeout(350)
        lall = await page.evaluate("""() => ({
          found: (document.getElementById('lifeFound') || {}).textContent || '',
          rows: [...document.querySelectorAll('#lifeAllList > .life__row')].slice(0, 3).map(x => ({
            name: (x.querySelector('.life__name') || {}).textContent || '',
            ver: (x.querySelector('.life__ver') || {}).textContent || '',
            cost: (x.querySelector('.life__cost') || {}).textContent || ''
          })),
          more: (document.getElementById('lifeMore') || {}).textContent || ''
        })""")
        check("词库范围可切到全部 50,010 笔：同一笔账挨着列出 30 个档位版本",
              "全部 50,010 笔" in lall["found"] and len(lall["rows"]) == 3 and
              lall["rows"][0]["name"] == lall["rows"][1]["name"] == lall["rows"][2]["name"] and
              len({x["ver"] for x in lall["rows"]}) == 3 and "40 / 50,010" in lall["more"], lall)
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
        g2life = await page.evaluate("""() => ({
          lead: (document.querySelector('#pane-life .life__lead-tx') || {}).textContent || '',
          rel: [...document.querySelectorAll('#pane-life .life__list:not(.life__list--all) > .life__row.is-rel .life__name')].map(x => x.textContent),
          sp: document.querySelectorAll('#pane-life .life__list:not(.life__list--all) > .life__row .life__tag--sp').length,
          note: (document.querySelector('#pane-life .life__profile-note') || {}).textContent || ''
        })""")
        check("换个问题人生账本跟着换：合伙题抬出创业本金 / 创业失败 / 店面租金 / 合伙翻脸并标特殊情况",
              "创业或开店本金" in g2life["rel"] and "创业失败亏掉的钱" in g2life["rel"] and
              "店面租金与转让费" in g2life["rel"] and "合伙翻脸或欠款" in g2life["rel"] and
              "和这次决定直接相关的有 4 笔" in g2life["lead"] and
              g2life["sp"] >= 2 and "一线（北上广深）× 体面（不想太将就）" in g2life["note"], g2life)
        check("说法层无 CSP 违规/控制台报错", len(g2["csp"]) == 0 and len(logs) == 0, (g2["csp"], logs[:3]))
        await ctx.close()

        # ---------- H. AI 全量生成（mock 兼容接口） ----------
        print("\n[H] AI 模式：11 个环节全部由 AI 生成")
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
            "followups":["8 万存款具体能撑几个月？","如果三个月接不到单怎么办？","家里人对辞职怎么看？"],
            "life": {"lead":"这一生先备应急金、社保和养老；辞职后最先要用的是应急备用金。",
              "picks":[
                {"id":"emergency","why":"辞职后没工资，头几个月靠它撑。"},
                {"id":"unemp","why":"空窗期的房租饭钱照付。"},
                {"id":"social","why":"断了要补，自己交每月一千多。"},
                {"id":"side_gig","why":"先用小钱试单，别先砸大钱。"},
                {"id":"funeral","why":"每个人最后都会遇上的一笔。"},
                {"id":"k12_misc","why":"孩子上学的固定开销，月月有。"}]}
        }
        # 三步提示词对应的三份返回：C（定结论）/ O（走一遍）/ M（补底细）
        AI_C = {"facts": ["存款 8 万", "没有稳定客户", "朋友口头答应介绍"], "verdict": AI_A["verdict"],
                "paths": AI_A["paths"], "prob": AI_A["prob"]}
        AI_O = {"scenario": AI_A["scenario"], "chain": AI_A["chain"], "radar": AI_A["radar"], "signals": AI_A["signals"]}
        AI_M = AI_B
        bad = {"b": False, "all": False}
        seen_sys = []
        h_bodies = []

        async def chat(route):
            try:
                body = json.loads(route.request.post_data or "{}")
            except Exception:
                body = {}
            msgs = body.get("messages") or [{}]
            sysmsg = msgs[0].get("content", "") if msgs else ""
            seen_sys.append(sysmsg)
            h_bodies.append(body)
            if "把底细补上" in sysmsg:
                content = "坏数据" if (bad["all"] or bad["b"]) else json.dumps(AI_M, ensure_ascii=False)
            elif "把最可能那条路走一遍" in sysmsg:
                content = "坏数据" if bad["all"] else json.dumps(AI_O, ensure_ascii=False)
            elif "只做一件事：先定结论" in sysmsg:
                content = "这不是 JSON" if bad["all"] else json.dumps(AI_C, ensure_ascii=False)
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
                    "() => document.querySelectorAll('#resultContent .triage').length === 8 && "
                    "!!document.querySelector('.verdict__src')", timeout=30000)
            else:
                await page.wait_for_function(
                    "() => document.querySelectorAll('#resultContent .triage').length === 8", timeout=30000)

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
          facts: (document.querySelector('.verdict__facts') || {}).textContent || '',
          chainActive: (document.querySelector('#simFocus .sim-pick__item.is-active b') || {}).textContent || '',
          radarActive: (document.querySelector('#pane-radar .radar__chip.is-active') || {}).textContent || '',
          stopShown: !document.getElementById('stopBtn').hidden,
          mergedGlobal: ['secProb','secRadar','secSignals','secSens','secInsight'].map(id => !!document.querySelector('#secReport #' + id)).filter(Boolean).length,
          mergedSim: !!document.querySelector('#secSim #secScenario') && !!document.querySelector('#secSim #secChain') && !!document.querySelector('#secSim #chessBlock'),
          standaloneOld: ['secProb','secRadar','secSignals','secSens','secInsight','secScenario','secChain'].filter(id => { const e = document.getElementById(id); return e && e.classList.contains('rsec'); }).length,
          hasFab: !!document.getElementById('fabNav'),
          lifeTitle: (document.querySelector('#secLife .rsec__title') || {}).textContent || '',
          lifeLead: (document.querySelector('#pane-life .life__lead-tx') || {}).textContent || '',
          lifeSrc: (document.querySelector('#pane-life .life__src') || {}).textContent || '',
          lifeRows: [...document.querySelectorAll('#pane-life .life__list:not(.life__list--all) > .life__row')].map(x => ({
            name: (x.querySelector('.life__name') || {}).textContent || '',
            p: (x.querySelector('.life__p') || {}).textContent || '',
            rel: x.classList.contains('is-rel'),
            why: (x.querySelector('.life__why') || {}).textContent || ''
          })),
          lifeCount: (document.querySelector('#pane-life .life__all summary') || {}).textContent || '',
          csp: window.__csp
        })""")
        check("AI 模式结论由 AI 生成（标题/结论句/数字）",
              h["headline"] == "先别裸辞，用三个月接单验证再走" and h["prob"].startswith("44") and
              "AI" in h["srcNote"], (h["headline"], h["prob"], h["srcNote"]))
        check("8 节来源全部标「AI 生成」", len(h["srcs"]) == 8 and all(x == "AI 生成" for x in h["srcs"]), h["srcs"])
        check("AI 模式同时给出本地第二意见（重排后按标题对齐，对不上就说本地更看好哪条）",
              "第二意见 · 本地模型" in h["echo"] and "更看好「先不辞，业余先接一单」" in h["echo"] and
              "两边的分法不同" in h["echo"], h["echo"][:80])
        check("概率/概率说明由 AI 生成", "8 万存款" in h["probHint"] and "先稳住主业业余试单" in h["pnames"], (h["probHint"], h["pnames"]))
        check("情景/推演/风险/清单由 AI 生成",
              "走 B 这条路" in h["scHint"] and "先稳住主业：代价中" in h["chLead"] and
              "第 4 步才需要" in h["chFoot"] and "最吃紧的是时间" in h["radarHint"] and "先做今天那一件" in h["sigHint"],
              (h["scHint"][:20], h["chLead"][:20], h["radarHint"][:20], h["sigHint"][:20]))
        check("AI 重排四条路后，往后几步与代价雷达默认落在最可能的那条路（B）",
              h["chainActive"] == "B" and h["radarActive"].startswith("B"), (h["chainActive"], h["radarActive"]))
        check("AI 全部生成完后不再留着「停止」按钮", h["stopShown"] is False, h["stopShown"])
        check("页面级合并：5 个模块收进「全局总结」、3 块收进「推演与对弈」，旧独立节与右侧目录都已去掉",
              h["mergedGlobal"] == 5 and h["mergedSim"] and h["standaloneOld"] == 0 and not h["hasFab"],
              (h["mergedGlobal"], h["mergedSim"], h["standaloneOld"], h["hasFab"]))
        check("敏感性与内核由 AI 生成",
              h["sensTitle"] == "结论最怕「现金缓冲」偏薄" and "不是新预测" in h["sensFoot"] and
              "8 万存款和没稳定客户" in h["insLead"], (h["sensTitle"], h["sensFoot"], h["insLead"]))
        life_rows = h["lifeRows"]
        check("人生账本：本地词库定可能、AI 写总结，主列表按离现在近 + 金额大 + 相关排，远处丧葬账不拉进来",
              h["lifeTitle"] == "这一生要花的大账" and "应急备用金" in h["lifeLead"] and
              h["lifeSrc"] == "AI 按这次情况挑过" and len(life_rows) >= 10 and
              life_rows[0]["name"] == "应急备用金" and
              not any(("丧葬" in x["name"] or "墓地" in x["name"]) for x in life_rows),
              (h["lifeTitle"], h["lifeSrc"], [x["name"] for x in life_rows[:5]]))
        check("人生账本里 AI 点名的账带上了和这次决定的关系",
              any(x["name"] == "应急备用金" and "辞职后没工资" in x["why"] for x in life_rows) and
              any(x["name"] == "自己交社保医保" and "断了要补" in x["why"] for x in life_rows) and
              "50,010 笔" in h["lifeCount"], (life_rows[:3], h["lifeCount"]))
        rel_names = [x["name"] for x in life_rows if x["rel"]]
        check("和这次决定相关的账在人生账本里被标出来（辞职→应急 / 空窗 / 社保 / 副业）",
              "应急备用金" in rel_names and "失业空窗期开销" in rel_names and
              "自己交社保医保" in rel_names and "副业试错成本" in rel_names, rel_names)
        sec_order = await page.evaluate("() => { const ids = ['secReport','secSim','secLife','secLoop']; const els = ids.map(id => document.getElementById(id)); return { all: els.every(Boolean), asc: els.every((e, i) => i === 0 || !!(els[i-1].compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)) }; }")
        check("结果页按「全局总结 → 推演与对弈 → 人生账 → 反例」顺序上下滚动",
              sec_order["all"] and sec_order["asc"], sec_order)
        check("追问建议由 AI 生成（3 条）", len(h["chips"]) == 3 and "8 万存款具体能撑几个月？" in h["chips"], h["chips"])
        check("AI 三步提示词齐全（定结论 → 走一遍 → 补底细），旧的两组编号已去掉",
              any("只做一件事：先定结论" in x for x in seen_sys) and
              any("把最可能那条路走一遍" in x for x in seen_sys) and
              any("把底细补上" in x for x in seen_sys) and
              not any("第 1 组（共 2 组）" in x for x in seen_sys), len(seen_sys))
        o_req = next((b for b in h_bodies if "把最可能那条路走一遍" in ((b.get("messages") or [{}])[0].get("content") or "")), None)
        m_req = next((b for b in h_bodies if "把底细补上" in ((b.get("messages") or [{}])[0].get("content") or "")), None)
        o_user = ((o_req or {}).get("messages") or [{}, {}])[1].get("content", "")
        m_user = ((m_req or {}).get("messages") or [{}, {}])[1].get("content", "")
        check("第 2、3 步都带着第 1 步定下的结论（四条路/概率/事实）",
              "已定结论" in o_user and "先稳住主业业余试单" in o_user and '"p":44' in o_user and "存款 8 万" in o_user and
              "已定结论" in m_user and '"p":22' in m_user, (o_user[:120], m_user[:120]))
        check("第 3 步带着本地人生账本候选（id 固定，只许从词库里挑）",
              "本地人生账本词库" in m_user and "emergency｜应急备用金" in m_user and
              "只能从下面挑 id" in m_user, m_user[-160:])
        check("人生账本提示词要求 AI 从词库挑 6~8 笔并说清和这次决定的关系",
              any("life.picks 写 6~8 笔" in x and "本地人生账本词库" in x for x in seen_sys), len(seen_sys))
        check("结构化请求开启 response_format=json_object",
              bool(o_req) and (o_req.get("response_format") or {}).get("type") == "json_object", (o_req or {}).get("response_format"))
        check("结论卡列出它用上的事实",
              "存款 8 万" in h.get("facts", "") and "没有稳定客户" in h.get("facts", ""), h.get("facts"))

        # 追问：上下文要带上 AI 结论，不能再出现旧六段/术语指令
        await page.wait_for_function("() => (document.querySelector('#pane-report').innerText || '').trim().length > 0", timeout=8000)
        await page.fill('#followupInput', '如果存款只有 2 万呢？')
        await page.click('#followupSend')
        await page.wait_for_function("() => document.querySelectorAll('#followupThread .fu-msg--ai').length >= 1", timeout=8000)
        fu_req = next((b for b in reversed(h_bodies) if "用户最初的问题是" in (((b.get("messages") or [{}])[0].get("content")) or "")), None)
        fu_sys = ((fu_req or {}).get("messages") or [{}])[0].get("content", "")
        check("追问上下文带上 AI 结论与事实，不再出现旧六段/贝叶斯指令",
              bool(fu_req) and "先别裸辞" in fu_sys and "最可能：B" in fu_sys and "存款 8 万" in fu_sys and
              "六段" not in fu_sys and "贝叶斯" not in fu_sys, fu_sys[:160])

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
        check("结论卡给出「不做的账」（说清最吃亏的地方）",
              "不做的账" in stay and "代价" in stay, stay[:50])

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
          hasFab: !!document.getElementById('fabNav'),
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
        })""")
        check("摆摊问题进「摆摊与开店」领域", i3["shopVisible"] and i3["domain"] == "摆摊与开店", (i3["shopVisible"], i3["domain"]))
        check("保本算账：默认 23 份/天，日赚 10500", "23" in i3["out"] and "10500" in i3["out"], i3["out"][:50])
        check("算账面板随摆摊问题出现（无右侧目录，直接滚动可见）", i3["shopVisible"] and not i3["hasFab"], i3)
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
              j["n"] == 1 and j["days"] == 7 and "已记下" in j["pin"] and not j["open"], j)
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

        # ---------- J. DeepSeek 深挖：慢想 / 专家会诊 / 算草稿 / 假设清单 / 约束 / 拆理由 / 排练 / 小票 / 对赌 / 花费 ----------
        print("\n[J] DeepSeek 深挖（思考模式 + 专家会诊 + 算草稿 + 排练 + 小票 + 对赌 + 花费）")
        SLOW_J = {
            "first": {"best": "B", "p": 44, "why": "先稳住主业，8 万存款是缓冲。"},
            "rebuttals": [
                {"claim": "三个月接不到稳定单怎么办", "response": "所以先别辞，用周末试单验证。", "holds": "成立"},
                {"claim": "主业加班会让你没时间试单", "response": "部分成立，要提前跟家里说清周末安排。", "holds": "部分成立"},
                {"claim": "再等就错过机会", "response": "不成立，机会不会只开三个月。", "holds": "不成立"}],
            "final": {"best": "B", "p": 62, "why": "试单成本较低，胜率比裸辞高。"},
            "shift": "修正后更该干", "note": "最怕的是试单拖成两头空。"
        }
        DIG_J = {
            "experts": [
                {"name": "摆摊老手", "role": "干过五年早餐摊", "pick": "B", "p": 58, "weight": 0.35, "gist": "先试单再辞职", "why": "8 万存款够撑一阵，但客户不稳。"},
                {"name": "算账的会计", "role": "管现金流", "pick": "B", "p": 52, "weight": 0.25, "gist": "现金流撑得住", "why": "试单几个月花不了太多钱。"},
                {"name": "你家里人", "role": "怕你断了收入", "pick": "A", "p": 30, "weight": 0.25, "gist": "先把主业保住", "why": "家里最怕存款见底。"},
                {"name": "两年后的你", "role": "回看这次选择", "pick": "B", "p": 70, "weight": 0.15, "gist": "别拖太久", "why": "试三个月就该有答案。"}],
            "math": {
                "title": "试单这笔账",
                "inputs": [
                    {"key": "daily", "label": "日流水", "value": 800, "unit": "元", "src": "你补充", "hint": "按 8 万存款估的"},
                    {"key": "margin", "label": "毛利率", "value": 55, "unit": "%", "src": "假设", "hint": "先按一半多一点算"},
                    {"key": "rent", "label": "月固定支出", "value": 6500, "unit": "元", "src": "经验", "hint": "房租加生活"}],
                "steps": [
                    {"key": "rev", "label": "月流水", "expr": "daily * 30", "unit": "元"},
                    {"key": "profit", "label": "月利润", "expr": "rev * margin / 100 - rent", "unit": "元"}],
                "focus": "profit", "note": "这是试单期的粗账，不是承诺。"},
            "assumptions": [
                {"text": "每天能卖 80 份", "ifWrong": "利润掉到 3000 以下", "check": "摆三天摊记数", "impact": "high"},
                {"text": "房租年内不涨", "ifWrong": "回本多两个月", "check": "问房东口风", "impact": "mid"},
                {"text": "你能连起 25 天早班", "ifWrong": "干脆别干", "check": "先试一周 5 点起", "impact": "high"},
                {"text": "家里支持试三个月", "ifWrong": "会为钱吵架", "check": "今晚摊开聊一次", "impact": "mid"}],
            "constraints": [
                {"id": "tomorrow", "label": "如果明天必须决定", "pick": "B", "line": "先用周末试一单再说。"},
                {"id": "money", "label": "如果钱不是问题", "pick": "A", "line": "那就直接辞职全力做。"},
                {"id": "single", "label": "如果只能选一条且不能反悔", "pick": "B", "line": "试单成本最低，退路最多。"}]}
        REASON_J = {
            "items": [
                {"text": "不想再看老板脸色", "verdict": "半站", "why": "这是情绪动力，不是可行性证据。"},
                {"text": "手上有 8 万存款", "verdict": "站得住", "why": "现金缓冲能撑试错期。"},
                {"text": "朋友说能介绍客户", "verdict": "站不住", "why": "口头承诺没落实成订单。"}],
            "strongest": "8 万存款能撑住试错期", "weakest": "朋友说能介绍客户", "summary": "有缓冲，但客户还没影。"}
        OPEN_J = {"role": "你老婆", "openers": ["家里的钱你打算怎么算？", "亏了怎么办？", "你上次也这么说。"], "tip": "先别争，先把数算给她听。"}
        REVIEW_J = {"best": "你答应先试三个月再决定", "risk": "你回她「你懂什么」那句最容易被抓",
                    "opener": "我想先拿三个月试单，亏了从我这部分出。", "score": 72, "summary": "别急着证明自己，先给她确定性。"}
        seen_bodies = []
        slow_mode = {"mode": "ok"}
        mt_reject = {"on": False}

        def sse_j(content, reasoning=None):
            parts = []
            if reasoning:
                parts.append("data: " + json.dumps({"choices": [{"delta": {"reasoning_content": reasoning[:12]}}]}, ensure_ascii=False))
                parts.append("data: " + json.dumps({"choices": [{"delta": {"reasoning_content": reasoning[12:]}}]}, ensure_ascii=False))
            parts.append("data: " + json.dumps({"choices": [{"delta": {"content": content}}]}, ensure_ascii=False))
            parts.append("data: " + json.dumps({"choices": [], "usage": {
                "prompt_tokens": 1200, "completion_tokens": 300, "total_tokens": 1500,
                "prompt_cache_hit_tokens": 200, "prompt_cache_miss_tokens": 1000,
                "completion_tokens_details": {"reasoning_tokens": 220}}}, ensure_ascii=False))
            parts.append("data: [DONE]")
            return "\n\n".join(parts) + "\n\n"

        async def chat_j(route):
            try:
                body = json.loads(route.request.post_data or "{}")
            except Exception:
                body = {}
            seen_bodies.append(body)
            if mt_reject["on"] and body.get("max_tokens"):
                await route.fulfill(status=400, headers={"content-type": "application/json"},
                                    body='{"error":{"message":"max_tokens is too large: maximum is 32768"}}')
                return
            msgs = body.get("messages") or [{}]
            sys = msgs[0].get("content", "") if msgs else ""
            reasoning = None
            if "慢想引擎" in sys:
                reasoning = "先看 8 万存款能撑多久。再反驳：要是三个月接不到单呢？"
                if slow_mode["mode"] in ("cut", "empty"):
                    # 模拟：思考把输出额度占满——只有 reasoning，没有正式 JSON。
                    # cut 带 finish_reason=length；empty 连 finish_reason 都没有。
                    parts = ["data: " + json.dumps({"choices": [{"delta": {"reasoning_content": reasoning}}]}, ensure_ascii=False)]
                    if slow_mode["mode"] == "cut":
                        parts.append("data: " + json.dumps({"choices": [{"delta": {}, "finish_reason": "length"}]}, ensure_ascii=False))
                    parts.append("data: " + json.dumps({"choices": [], "usage": {
                        "prompt_tokens": 1200, "completion_tokens": 30000, "total_tokens": 31200,
                        "completion_tokens_details": {"reasoning_tokens": 30000}}}, ensure_ascii=False))
                    parts.append("data: [DONE]")
                    await route.fulfill(status=200, headers={"content-type": "text/event-stream"}, body="\n\n".join(parts) + "\n\n")
                    return
                content = json.dumps(SLOW_J, ensure_ascii=False)
            elif "深挖引擎" in sys:
                content = json.dumps(DIG_J, ensure_ascii=False)
            elif "拆理由" in sys:
                content = json.dumps(REASON_J, ensure_ascii=False)
            elif "跳出角色做复盘" in sys:
                content = json.dumps(REVIEW_J, ensure_ascii=False)
            elif "对方最可能先甩出来的话" in sys:
                content = json.dumps(OPEN_J, ensure_ascii=False)
            elif "扮演对方" in sys:
                content = "那钱呢？亏了算谁的？"
            elif "把底细补上" in sys:
                content = json.dumps(AI_M, ensure_ascii=False)
            elif "把最可能那条路走一遍" in sys:
                content = json.dumps(AI_O, ensure_ascii=False)
            elif "只做一件事：先定结论" in sys:
                content = json.dumps(AI_C, ensure_ascii=False)
            elif "冷静的决策推演师" in sys:
                content = "## 一、先稳住\n\n模拟报告正文。\n"
            elif "热点选题" in sys:
                content = "[]"
            else:
                content = "模拟追问回复。"
            await route.fulfill(status=200, headers={"content-type": "text/event-stream"}, body=sse_j(content, reasoning))

        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.route("**/chat/completions", chat_j)
        await page.route("**/api.github.com/**", lambda route: route.fulfill(status=200, headers={"content-type": "application/json"}, body='{"content":"","sha":"x"}'))
        await page.goto(base, wait_until="load")
        # 旧模型名自动迁移到 deepseek-flash，思考强度默认 max
        await page.evaluate("""() => localStorage.setItem('nailiang_settings_v1', JSON.stringify({
            baseUrl:'https://mock.local/v1', apiKey:'sk-test', model:'deepseek-chat', theme:'ink', prefetch:false, mode:'ai'}))""")
        await page.reload(wait_until="load")
        await page.wait_for_timeout(500)
        mig = await page.evaluate("""() => ({
          model: document.getElementById('cfgModel').value,
          effort: document.getElementById('cfgEffort') ? document.getElementById('cfgEffort').value : ''
        })""")
        check("旧模型名 deepseek-chat 自动迁到 deepseek-flash，思考强度默认 max",
              mig["model"] == "deepseek-flash" and mig["effort"] == "max", mig)

        await page.fill("#promptInput", qa)
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await page.wait_for_function(
            "() => document.querySelectorAll('#resultContent .triage').length === 8 && !!document.querySelector('.verdict__src')",
            timeout=30000)
        await page.wait_for_timeout(400)

        # 请求体：DeepSeek 思考模式 + 最大推理 + include_usage
        a_body = next((b for b in seen_bodies if "只做一件事：先定结论" in ((b.get("messages") or [{}])[0].get("content") or "")), None)
        check("DeepSeek 请求带 thinking=enabled / reasoning_effort=max / include_usage",
              bool(a_body) and a_body.get("model") == "deepseek-flash" and
              a_body.get("thinking") == {"type": "enabled"} and a_body.get("reasoning_effort") == "max" and
              (a_body.get("stream_options") or {}).get("include_usage") is True and "temperature" not in a_body and
              (a_body.get("response_format") or {}).get("type") == "json_object",
              {k: a_body.get(k) for k in ("model", "thinking", "reasoning_effort", "stream_options", "temperature", "response_format")} if a_body else None)
        chip_after = await page.evaluate("() => document.getElementById('thinkChip').hidden")
        check("生成完成后思考中提示收起", chip_after is True, chip_after)

        # DeepSeek 深挖区与入口
        d0 = await page.evaluate("""() => ({
          secVisible: !document.getElementById('secDeep').hidden,
          buttons: [...document.querySelectorAll('#pane-deep [data-action]')].map(x => x.getAttribute('data-action')),
          tools: [...document.querySelectorAll('#followupTools .followup-tool')].map(x => x.textContent),
          voiceRow: !document.getElementById('voiceRow').hidden
        })""")
        check("AI 模式出现 DeepSeek 深挖区与慢想/深挖入口",
              d0["secVisible"] and "deepSlow" in d0["buttons"] and "deepDig" in d0["buttons"], d0["buttons"])
        check("追问区出现「帮我把理由挑挑刺」「提前排练这场对话」", d0["tools"] == ["帮我把理由挑挑刺", "提前排练这场对话"], d0["tools"])

        # 慢想：初判 → 自我反驳 → 修正，且思考过程可见
        await page.click('#pane-deep [data-action="deepSlow"]')
        await page.wait_for_function("() => !!document.querySelector('#deepSlow .slow__card--final')", timeout=15000)
        await page.wait_for_timeout(200)
        slow = await page.evaluate("""() => ({
          ps: [...document.querySelectorAll('#deepSlow .slow__p')].map(x => x.textContent.replace(/\\s+/g,'')),
          shift: (document.querySelector('#deepSlow .slow__shift') || {}).textContent || '',
          holds: [...document.querySelectorAll('#deepSlow .slow__holds')].map(x => x.textContent),
          rebuts: document.querySelectorAll('#deepSlow .slow__item').length,
          think: (document.querySelector('#deepSlow .thinklog__body') || {}).textContent || '',
          thinkSum: (document.querySelector('#deepSlow .thinklog summary') || {}).textContent || '',
          note: (document.querySelector('#deepSlow .deep-note') || {}).textContent || '',
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
        })""")
        check("慢想：初判 B 44% → 修正 B 62%，并标出修正方向",
              slow["ps"] == ["B44%", "B62%"] and "修正后更该干" in slow["shift"] and "+18" in slow["shift"], slow["ps"])
        check("慢想：三条自我反驳与成立/部分成立/不成立判定",
              slow["rebuts"] == 3 and slow["holds"] == ["成立", "部分成立", "不成立"], (slow["rebuts"], slow["holds"]))
        check("慢想：展示 DeepSeek 思考过程（reasoning_content 流式）",
              "先看 8 万存款能撑多久" in slow["think"] and "思考过程" in slow["thinkSum"], (slow["think"][:30], slow["thinkSum"]))
        check("慢想面板无横向溢出", not slow["overflow"])

        def slow_reqs():
            return [b for b in seen_bodies if "慢想引擎" in ((b.get("messages") or [{}])[0].get("content") or "")]

        # 改好之一：慢想默认降到「高」思考 + 请求放大 max_tokens 防截断
        first_slow = slow_reqs()[0] if slow_reqs() else None
        check("慢想默认用「高」思考（全局 max 也不跟着烧），并带 max_tokens=65536",
              bool(first_slow) and first_slow.get("reasoning_effort") == "high" and first_slow.get("max_tokens") == 65536 and
              first_slow.get("thinking") == {"type": "enabled"}, {k: first_slow.get(k) for k in ("reasoning_effort", "max_tokens")} if first_slow else None)

        # 改好之二：设置里开「慢想 / 深挖也打满 max」→ 慢想请求才变 max
        await page.evaluate("""() => {
          const k = 'nailiang_settings_v1'; const o = JSON.parse(localStorage.getItem(k) || '{}');
          o.deepMax = true; localStorage.setItem(k, JSON.stringify(o));
        }""")
        slow_mode["mode"] = "cut"
        n_before = len(seen_bodies)
        await page.click('#deepSlow [data-action="deepSlow"]')
        await page.wait_for_function("() => ((document.querySelector('#deepSlow .deep-err') || {}).innerText || '').length > 10", timeout=15000)
        await page.wait_for_timeout(150)
        slow_fail = await page.evaluate("""() => ({
          err: (document.querySelector('#deepSlow .deep-err') || {}).innerText || '',
          low: !!document.querySelector('#deepSlow [data-action="deepSlowLow"]'),
          think: (document.querySelector('#deepSlow .thinklog summary') || {}).textContent || ''
        })""")
        cut_req = slow_reqs()[-1] if slow_reqs() else None
        check("开了 deepMax：慢想请求按 max 发",
              bool(cut_req) and cut_req.get("reasoning_effort") == "max" and len(seen_bodies) > n_before,
              cut_req.get("reasoning_effort") if cut_req else None)
        check("慢想撞输出上限（finish_reason=length）：说清是思考太长，并给「用「高」思考重试」",
              "输出额度用完了" in slow_fail["err"] and "不是网络也不是页面超时" in slow_fail["err"] and
              slow_fail["low"] and "已经想到哪" in slow_fail["think"], (slow_fail["err"][:90], slow_fail["low"]))
        slow_mode["mode"] = "ok"
        n_before = len(seen_bodies)
        await page.click('#deepSlow [data-action="deepSlowLow"]')
        await page.wait_for_function("() => !!document.querySelector('#deepSlow .slow__card--final')", timeout=15000)
        await page.wait_for_timeout(150)
        last_slow = slow_reqs()[-1] if slow_reqs() else None
        check("降档重试：这次请求把 reasoning_effort 降到 high 并成功出结果",
              bool(last_slow) and last_slow.get("reasoning_effort") == "high" and len(seen_bodies) > n_before,
              last_slow.get("reasoning_effort") if last_slow else None)

        # 慢想只想了没写正文（没有 finish_reason 也能识别）
        slow_mode["mode"] = "empty"
        await page.click('#deepSlow [data-action="deepSlow"]')
        await page.wait_for_function("() => (((document.querySelector('#deepSlow .deep-err') || {}).innerText || '').includes('只想了'))", timeout=15000)
        empty_err = await page.evaluate("() => (document.querySelector('#deepSlow .deep-err') || {}).innerText || ''")
        check("慢想只收到思考没有正文：报「只想了，没写出结论」",
              "挑毛病只想了，没写出结论" in empty_err and "用「高」思考重试" in (await page.evaluate("() => (document.querySelector('#deepSlow [data-action=\"deepSlowLow\"]') || {}).textContent || ''")),
              empty_err[:80])
        slow_mode["mode"] = "ok"
        # 恢复一个成功状态，供后面步骤使用
        await page.click('#deepSlow [data-action="deepSlowLow"]')
        await page.wait_for_function("() => !!document.querySelector('#deepSlow .slow__card--final')", timeout=15000)

        # 改好之三：接口嫌 max_tokens 太大（400）时，自动去掉该字段重发成功
        mt_reject["on"] = True
        n0 = len(slow_reqs())
        await page.click('#deepSlow [data-action="deepSlow"]')
        await page.wait_for_timeout(600)
        await page.wait_for_function("() => !!document.querySelector('#deepSlow .slow__card--final')", timeout=15000)
        mt_reject["on"] = False
        rq = slow_reqs()
        check("400 拒绝 max_tokens：自动去掉该字段重发并成功",
              len(rq) >= n0 + 2 and rq[-2].get("max_tokens") == 65536 and "max_tokens" not in rq[-1] and
              not (await page.evaluate("() => !!document.querySelector('#deepSlow .deep-err')")),
              [(x.get("max_tokens"), x.get("reasoning_effort")) for x in rq[n0:]])

        # 深挖：专家会诊（MoE 加权）/ 算草稿 / 假设清单 / 约束翻转
        await page.click('#pane-deep [data-action="deepDig"]')
        await page.wait_for_function("() => document.querySelectorAll('#deepDig .moe__row').length === 4", timeout=15000)
        await page.wait_for_timeout(200)
        dig = await page.evaluate("""() => ({
          rows: document.querySelectorAll('#deepDig .moe__row').length,
          names: [...document.querySelectorAll('#deepDig .moe__who b')].map(x => x.textContent),
          route: (document.querySelector('#deepDig .moe__route') || {}).textContent || '',
          routeSub: (document.querySelector('#deepDig .moe__route-sub') || {}).textContent || '',
          final: (document.querySelector('#deepDig .paper__final') || {}).textContent || '',
          steps: [...document.querySelectorAll('#deepDig .paper__step')].map(x => x.textContent),
          srcs: [...document.querySelectorAll('#deepDig .paper__src')].map(x => x.textContent),
          assume: document.querySelectorAll('#deepDig .assume__row').length,
          flips: [...document.querySelectorAll('#deepDig .flip__card')].map(x => x.textContent),
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
        })""")
        check("专家会诊：4 位专家带权重，MoE 路由加权得 51%",
              dig["rows"] == 4 and dig["names"] == ["摆摊老手", "算账的会计", "你家里人", "两年后的你"] and
              "= 51%" in dig["route"] and "主结论 44%" in dig["routeSub"] and "投票 A×1 / B×3" in dig["routeSub"], dig["route"])
        check("算草稿：月利润 6,700，输入标注来源",
              "6,700" in dig["final"] and "每天能卖 80 份" not in dig["final"] and
              dig["srcs"] == ["你补充", "假设", "经验"] and any("月流水" in x and "24,000" in x for x in dig["steps"]),
              (dig["final"], dig["srcs"], dig["steps"]))
        check("假设清单 4 条 + 约束翻转 3 条",
              dig["assume"] == 4 and len(dig["flips"]) == 3 and "如果明天必须决定" in dig["flips"][0] and
              "如果钱不是问题" in dig["flips"][1] and "只能选一条" in dig["flips"][2], dig["flips"])
        check("深挖面板无横向溢出", not dig["overflow"])

        # 320px 小屏检查新面板不横向溢出
        await page.set_viewport_size({"width": 320, "height": 640})
        await page.wait_for_timeout(200)
        ov320 = await page.evaluate("() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1")
        check("320px 宽：深挖四块面板无横向溢出", not ov320, ov320)
        await page.set_viewport_size({"width": 390, "height": 844})
        await page.wait_for_timeout(150)

        # 改草稿数字 → 当场重算
        await page.evaluate("""() => {
          const el = document.querySelector('#deepDig .math-in[data-key="daily"]');
          el.value = '1000';
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }""")
        await page.wait_for_timeout(150)
        recalc = await page.evaluate("() => (document.querySelector('#deepDig .paper__final') || {}).textContent || ''")
        check("算草稿：改日流水 800→1000，月利润重算为 10,000", "10,000" in recalc, recalc)

        # 假设打勾 → 计数
        await page.click('#deepDig .assume__cb')
        await page.wait_for_timeout(150)
        assumed = await page.evaluate("""() => ({
          foot: (document.querySelector('#deepDig .assume__foot') || {}).textContent || '',
          checked: document.querySelectorAll('#deepDig .assume__row.is-checked').length,
          kept: document.querySelectorAll('#deepDig .moe__row').length
        })""")
        check("假设清单：打勾后计数 1/4 且结果保持", "1 / 4" in assumed["foot"] and assumed["checked"] == 1 and assumed["kept"] == 4, assumed)

        # 拆我的理由
        await page.click('[data-action="reasonOpen"]')
        await page.wait_for_selector('#reasonInput', timeout=5000)
        await page.fill('#reasonInput', '不想再看老板脸色；手上有 8 万；朋友说能介绍客户')
        await page.click('[data-action="reasonRun"]')
        await page.wait_for_function("() => document.querySelectorAll('#reasonOut .reason__item').length === 3", timeout=15000)
        rj = await page.evaluate("""() => ({
          verdicts: [...document.querySelectorAll('#reasonOut .reason__v')].map(x => x.textContent),
          sum: (document.querySelector('#reasonOut .reason__sum') || {}).textContent || '',
          weak: (document.querySelector('#reasonOut .reason__sum--weak') || {}).textContent || '',
          note: (document.querySelector('#reasonOut .deep-note') || {}).textContent || ''
        })""")
        check("拆我的理由：逐条标站得住/半站/站不住并点出最强最弱",
              rj["verdicts"] == ["半站", "站得住", "站不住"] and "8 万存款" in rj["sum"] and
              "朋友说能介绍客户" in rj["weak"] and "有缓冲" in rj["note"], rj)

        # 排练：三句开场 → 三轮对练 → 复盘
        await page.click('[data-action="drillOpen"]')
        await page.wait_for_function("() => document.querySelectorAll('#drillBox .drill__chip').length === 3", timeout=15000)
        op = await page.evaluate("""() => ({
          role: (document.querySelector('#drillBox .drill__role') || {}).textContent || '',
          chips: [...document.querySelectorAll('#drillBox .drill__chip')].map(x => x.textContent)
        })""")
        check("排练：推断对方角色并给出三句开场", "你老婆" in op["role"] and "亏了怎么办？" in op["chips"], op)
        await page.click('#drillBox .drill__chip')
        await page.wait_for_selector('#drillInput', timeout=5000)
        replies = ["我想先拿三个月试单，亏了从我这部分出。", "我把账算给你听，每天卖多少保本。", "三个月没起色我就停。"]
        for i, reply in enumerate(replies):
            await page.fill('#drillInput', reply)
            await page.click('#drillBox [data-action="drillSend"]')
            if i < 2:
                await page.wait_for_function(
                    "() => document.querySelectorAll('#drillBox .drill__msg--them').length >= %d" % (i + 2), timeout=15000)
                await page.wait_for_timeout(120)
            else:
                await page.wait_for_function("() => !!document.querySelector('#drillBox .drill__review')", timeout=15000)
        dr = await page.evaluate("""() => ({
          msgs: document.querySelectorAll('#drillBox .drill__msg').length,
          review: (document.querySelector('#drillBox .drill__review') || {}).textContent || '',
          typing: !!document.querySelector('#drillBox .drill__msg--typing')
        })""")
        check("排练：三轮对练后给复盘（最稳/最容易被抓/推荐开场）",
              "复盘 · 72 分" in dr["review"] and "最稳的一句" in dr["review"] and "推荐开场" in dr["review"] and
              "三个月试单" in dr["review"], dr["review"][:80])
        await page.click('#drillBox [data-action="drillClose"]')
        await page.wait_for_timeout(150)

        # 决策小票（canvas 生成 PNG）
        await page.click('[data-action="ticketOpen"]')
        await page.wait_for_function("() => document.getElementById('ticketSheet').classList.contains('is-open') && document.getElementById('ticketImg').naturalWidth > 0", timeout=8000)
        tk = await page.evaluate("""() => {
          const img = document.getElementById('ticketImg');
          return { ok: img.src.indexOf('data:image/png') === 0, w: img.naturalWidth, h: img.naturalHeight,
                   dl: document.getElementById('ticketDownload').getAttribute('download'),
                   href: (document.getElementById('ticketDownload').getAttribute('href') || '').slice(0, 22) };
        }""")
        check("决策小票：canvas 生成 720 宽 PNG 并可保存", tk["ok"] and tk["w"] == 720 and tk["h"] > 700 and tk["dl"] == "nailiang-ticket.png", tk)
        await page.click('#ticketSheet [data-action="closeTicket"]')
        await page.wait_for_timeout(150)
        closed = await page.evaluate("() => document.getElementById('ticketSheet').classList.contains('is-open')")
        check("决策小票关闭", closed is False)

        # 钉住 + 押注
        await page.click('[data-action="journalOpen"]')
        await page.wait_for_timeout(250)
        bet0 = await page.evaluate("""() => ({
          paths: [...document.querySelectorAll('#journalBetPaths .bet-path')].map(x => x.textContent),
          ai: (document.getElementById('journalBetAi') || {}).textContent || '',
          val: (document.getElementById('journalBetVal') || {}).textContent || ''
        })""")
        check("钉住面板出现押注：四条路可选，默认跟 AI", bet0["paths"] == ["A", "B", "C", "D"] and "AI 押 B · 44%" in bet0["ai"], bet0)
        await page.click('#journalBetPaths .bet-path[data-id="C"]')
        await page.evaluate("""() => {
          const el = document.getElementById('journalBetP');
          el.value = '85'; el.dispatchEvent(new Event('input', { bubbles: true }));
        }""")
        await page.wait_for_timeout(100)
        bet1 = await page.evaluate("() => document.getElementById('journalBetVal').textContent")
        check("押注：选 C 并拖到 85%", bet1 == "85%", bet1)
        await page.click('[data-action="journalSave"]')
        await page.wait_for_timeout(300)
        jr = await page.evaluate("""() => {
          const a = JSON.parse(localStorage.getItem('nailiang_decisions_v1') || '[]');
          return { n: a.length, myPick: a[0] && a[0].myPick, myP: a[0] && a[0].myP, bestP: a[0] && a[0].bestP };
        }""")
        check("钉住：押注（C / 85%）与 AI 的 44% 一起写入日志", jr["n"] == 1 and jr["myPick"] == "C" and jr["myP"] == 85 and jr["bestP"] == 44, jr)

        # 花费账本（设置面板）
        await page.click('#view-result [data-action="settings"]')
        await page.wait_for_timeout(300)
        led = await page.evaluate("""() => ({
          box: (document.getElementById('ledgerBox') || {}).innerText || '',
          total: JSON.parse(localStorage.getItem('nailiang_ledger_v1') || 'null')
        })""")
        check("花费透明：按 usage 计入 token 与人民币（多次调用累计）",
              "累计" in led["box"] and "¥" in led["box"] and led["total"] and led["total"]["calls"] >= 8 and
              led["total"]["reason"] > 0 and led["total"]["cost"] > 0, (led["box"][:60], led["total"]))
        await page.click('#settingsSheet [data-action="closeSettings"]')
        await page.wait_for_timeout(200)

        # 对赌记分牌（档案）
        await page.evaluate("""() => {
          const a = JSON.parse(localStorage.getItem('nailiang_decisions_v1') || '[]');
          const now = Date.now();
          a.push({ id:'d1', q:'对赌一', ts:now, due:now, plan:'', verdict:'', bestId:'B', bestP:60, myPick:'B', myP:80, outcome:'good', note:'', closedAt:now });
          a.push({ id:'d2', q:'对赌二', ts:now, due:now, plan:'', verdict:'', bestId:'B', bestP:70, myPick:'A', myP:50, outcome:'bad', note:'', closedAt:now });
          a.push({ id:'d3', q:'对赌三', ts:now, due:now, plan:'', verdict:'', bestId:'B', bestP:80, myPick:'B', myP:90, outcome:'bad', note:'', closedAt:now });
          localStorage.setItem('nailiang_decisions_v1', JSON.stringify(a));
        }""")
        await page.reload(wait_until="load")
        await page.wait_for_timeout(500)
        await page.click('[data-action="openCloud"]')
        await page.wait_for_function("() => ((document.querySelector('#journalArchive .duel') || {}).innerText || '').length > 10", timeout=8000)
        duel = await page.evaluate("() => document.querySelector('#journalArchive .duel').innerText")
        check("「谁猜得更准」记分牌：按离事实的差距算你 2 胜 AI 1 胜",
              "谁猜得更准" in duel and "你 2" in duel and "AI 1" in duel and "差距" in duel, duel[:80])
        check("档案无横向溢出 / 无 CSP 违规", await page.evaluate("() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1") and len(await page.evaluate("() => window.__csp")) == 0)
        # 故意触发的 400（max_tokens 自适应测试）会被浏览器记一条网络错误，属预期；其余错误仍须为零
        real_logs = [x for x in logs if "400 (Bad Request)" not in x]
        check("深挖全程无控制台错误（除故意触发的 400）", len(real_logs) == 0, real_logs[:3])
        await ctx.close()

        # ---------- K. 问法微调 · 领域细分 · 显示完整性 ----------
        print("\n[K] 问法微调 · 领域细分 · 显示完整性")
        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.route("**/api.github.com/**", lambda route: route.fulfill(status=200, headers={"content-type": "application/json"}, body='{"content":"","sha":"x"}'))
        await page.goto(base, wait_until="load")
        await page.wait_for_timeout(600)

        async def ask_k(q):
            in_res = await page.evaluate("() => document.querySelector('.view.active')?.id === 'view-result'")
            if in_res:
                await page.click('[data-action="newQuestion"]')
                await page.wait_for_timeout(250)
            await page.fill("#promptInput", q)
            await page.evaluate("() => document.getElementById('promptInput').blur()")
            await page.click('[data-action="start"]')
            await wait_verdict(page)
            await page.wait_for_timeout(650)
            return await page.evaluate("""() => ({
              tag: (document.querySelector('.verdict__ask-tag') || {}).textContent || '',
              txt: (document.querySelector('.verdict__ask-txt') || {}).textContent || '',
              hint: (document.querySelector('.verdict__ask-hint') || {}).textContent || '',
              pnames: [...document.querySelectorAll('#pane-prob .pchart__name')].map(x => x.textContent),
              pTrunc: [...document.querySelectorAll('#pane-prob .pchart__name')].some(x => x.scrollWidth > x.clientWidth + 1),
              bars: [...document.querySelectorAll('.verdict__bar-p')].map(x => parseInt(x.textContent, 10)),
              probP: [...document.querySelectorAll('#pane-prob .pchart__val')].map(x => x.textContent),
              probHint: (document.querySelector('#pane-prob .viz-card__hint') || {}).textContent || '',
              note: (document.querySelector('.verdict__note') || {}).textContent || '',
              stay: (document.querySelector('.verdict__stay') || {}).textContent || '',
              nums: (document.querySelector('.verdict__nums') || {}).textContent || '',
              report: (document.getElementById('pane-report') || {}).innerText || '',
              domain: (document.querySelector('#pane-insight .metric__val') || {}).textContent || '',
              secProb: (document.querySelector('#secProb .gblock__title') || {}).textContent || '',
              secChain: (document.querySelector('#secChain .gblock__title') || {}).textContent || '',
              chain: (document.getElementById('pane-chain') || {}).textContent || '',
              flat: (document.querySelector('.scen--flat') || {}).innerText || '',
              bestPath: (document.querySelector('.verdict__path') || {}).textContent || '',
              tableDisp: (() => { const t = document.querySelector('#pane-report table'); return t ? getComputedStyle(t).display : ''; })(),
              tdLabels: [...document.querySelectorAll('#pane-report td')].map(td => td.getAttribute('data-label') || ''),
              overflow: document.documentElement.scrollWidth - window.innerWidth,
              csp: window.__csp.length
            })""")

        # 1) 时机题不再被当成「要不要做」
        k1 = await ask_k("现在是买房的好时机吗？手里 30 万首付，县城房价五千一平。")
        check("时机题：问法识别为「时机题」并给出该看的账",
              k1["tag"] == "问法 · 时机题" and "窗口" in k1["hint"], (k1["tag"], k1["hint"]))
        check("时机题：概率合计 100 且金额一句带过",
              sum(k1["bars"]) == 100 and "30 万" in k1["nums"] and "已按具体数字算进" in k1["nums"], (k1["bars"], k1["nums"]))

        # 2) 投多少：按投入档位排路，不再套 MVP 路径
        k2 = await ask_k("手里有 10 万块，拿多少出来开店比较稳？")
        check("投多少：问法识别为「投多少」", k2["tag"] == "问法 · 投多少", k2["tag"])
        check("投多少：四档投入路径取代 MVP 模板",
              "先拿一小笔试（两成以内）" in k2["pnames"] and "一次投到位，别错过窗口" in k2["pnames"] and
              "最小可行验证（MVP）" not in k2["pnames"], k2["pnames"])
        check("投多少：小节标题改成投入档位", k2["secProb"] == "投多少更靠得住", k2["secProb"])
        check("投多少：数字已记入时不再劝「补个数字」", "补一个具体数字" not in k2["probHint"] and "补上具体数字" not in k2["probHint"], k2["probHint"])
        check("投多少：报告概率依据不再用「没有证据」搪塞", "没有提供足够证据" not in k2["report"] and "先拿一小笔试" in k2["report"])

        # 3) 二选一：两边直接上桌
        k3 = await ask_k("去大公司上班还是留在现在的小公司？大公司钱多但加班，小公司轻松但涨薪慢。")
        check("二选一：两边选项直接成为两条路",
              k3["pnames"][0] == "选「去大公司上班」" and k3["pnames"][1] == "选「留在现在的小公司」" and
              "先不选，用小实验换信息" in k3["pnames"], k3["pnames"])
        check("二选一：小节标题与问法说明跟着换",
              k3["secProb"] == "两边哪边更靠得住" and "选哪边" in k3["hint"], (k3["secProb"], k3["hint"]))
        check("二选一：A/B 动作分别点名两边，第四步不嵌套引号",
              "已经选了「去大公司上班」的人" in k3["report"] and "已经选了「留在现在的小公司」的人" in k3["report"] and
              "「「" not in k3["chain"] and "继续 A（" in k3["chain"] and await page.evaluate("() => document.querySelectorAll('#pane-chain .tree__branch').length === 3"), k3["chain"][:120])
        check("二选一：概率条路径名完整显示不截断", not k3["pTrunc"], k3["pnames"])
        check("二选一：报告开头按问法改写",
              "在「去大公司上班」和「留在现在的小公司」之间做选择" in k3["report"] and
              "只比两边的好处" in k3["report"], k3["report"][:120])
        check("报告不再带重复的汇总表", k3["tableDisp"] == "" and k3["tdLabels"] == [], (k3["tableDisp"], k3["tdLabels"][:4]))
        tree_clr = await page.evaluate("""() => {
          const p = document.querySelector('.tree__root .tree__rbody p');
          const leaf = document.querySelector('.tree__branch--good .tree__leaf');
          const rgb = s => (s.match(/\d+/g) || [0,0,0]).slice(0,3).map(Number);
          const luma = s => { const c = rgb(s); return 0.299*c[0] + 0.587*c[1] + 0.114*c[2]; };
          return {
            pfg: p ? luma(getComputedStyle(p).color) : null,
            pbg: p ? luma(getComputedStyle(p.closest('.tree__root')).backgroundColor) : null,
            lfg: leaf ? luma(getComputedStyle(leaf).color) : null,
            lbg: leaf ? luma(getComputedStyle(leaf).backgroundColor) : null
          };
        }""")
        check("变化树：浅底块文字为深色，深色主题下也看得清",
              tree_clr["pfg"] is not None and tree_clr["pbg"] - tree_clr["pfg"] > 100 and tree_clr["lbg"] - tree_clr["lfg"] > 100, tree_clr)

        # 4) 涨租怎么谈：进「谈判与沟通」，不再走法律程序
        k4 = await ask_k("房东下个月要涨租 20%，我该怎么跟他谈？")
        check("怎么谈：涨租进「谈判与沟通」领域，路径是替代方案/开价/换条件/走人",
              k4["domain"] == "谈判与沟通" and k4["pnames"][0] == "先算清替代方案，再开口" and
              all("法律" not in x and "起诉" not in x for x in k4["pnames"]), (k4["domain"], k4["pnames"]))
        check("怎么谈：20% 不再被当成「你提到的 20 块」",
              "「20」" not in k4["probHint"] and "「20」" not in k4["report"], k4["probHint"][:60])

        # 5) 跑步：进「习惯与坚持」，不再被当成搬家
        k5 = await ask_k("我想每天早起跑步 5 公里，值不值得坚持？")
        check("习惯题：跑步进「习惯与坚持」，不再出现「短期试住验证」",
              k5["domain"] == "习惯与坚持" and k5["pnames"][0] == "先从最小剂量开始" and
              "试住" not in "".join(k5["pnames"]) and "搬迁" not in "".join(k5["pnames"]), (k5["domain"], k5["pnames"]))

        # 6) 合伙出资：进「创业与商业」，规则路径被顶上来
        k6 = await ask_k("朋友拉我合伙开奶茶店，要我出 8 万占三成，能不能干？")
        check("合伙题：进「创业与商业」且「明确规则后再投入」成为最可能",
              k6["domain"] == "创业与商业" and k6["bestPath"] == "明确规则后再投入" and
              "明确规则后再投入" in k6["pnames"] and "先摆小摊试水" not in "".join(k6["pnames"]), (k6["domain"], k6["bestPath"]))
        check("合伙题：概率修正有可解释的理由（先验→后验挪动 10 个点）",
              "合伙出资" in k6["report"] and "10 个点" in k6["probHint"], k6["probHint"][:80])
        check("合伙题：不再用「没有加分项 / 只能定性判断」这类自我削弱的行话",
              "没有单独的加分项" not in k6["report"] and "只能定性判断" not in k6["report"])

        # 7) 为什么/怎么才能：找原因，而不是硬塞要不要做
        k7 = await ask_k("为什么我最近老是存不下钱？")
        check("原因题：问法识别为「找原因 / 想办法」",
              k7["tag"] == "问法 · 找原因 / 想办法" and "不是要不要的选择题" in k7["hint"], (k7["tag"], k7["hint"]))
        check("原因题：四类做法 + 小节标题按问法改写",
              k7["pnames"][:4] == ["先记两周，找到漏点", "只改一个变量，试两周", "找做成的人照着做", "改规则或换环境"] and
              k7["secProb"] == "哪种做法更管用", (k7["pnames"], k7["secProb"]))
        check("原因题：报告开头改成「琢磨一个卡住的问题」，不摆「不做的账」",
              "你在琢磨一个卡住的问题" in k7["report"] and "先查漏点" in k7["report"] and k7["stay"] == "", (k7["report"][:90], k7["stay"][:40]))

        # 8) 早餐店加摊位：已有基础会修正概率；数字不再逐条塞括号
        k8 = await ask_k("要不要把早餐店门口加一个手抓饼摊位？")
        check("已有基础的小步加码：先验 38 → 后验 45，引导语说明挪了 7 个点",
              k8["pnames"][0] == "先摆小摊试水，压低投入" and "45%" in k8["probP"] and "7 个点" in k8["probHint"] and
              "明显领先" in k8["note"], (k8["probP"], k8["probHint"][:60], k8["note"][:40]))
        check("「换品类/换位置」不再被误当成「不做的账」", "不做的账" not in k8["stay"], k8["stay"][:40])
        check("报告不再逐条塞「（你提到的…已算进去）」", "已算进去" not in k8["report"])
        check("报告开头按问题给出最该先做的那一步（先算保本）",
              "先算每天卖多少份才保本" in k8["report"] and "不再用更多可能性来稀释" not in k8["report"], k8["report"][:170])

        # 8b) 学区房 / 扩店 / 网约车：不误入恋爱模板或通用兜底
        k9 = await ask_k("孩子上小学，现在买学区房还来得及吗？")
        check("学区房：进「财务与资产」且识别为时机题，不落恋爱模板",
              k9["domain"] == "财务与资产" and k9["tag"] == "问法 · 时机题" and
              "结束关系" not in "".join(k9["pnames"]) and k9["secProb"] == "现在动还是再等等，哪个更稳",
              (k9["domain"], k9["tag"], k9["pnames"]))
        k10 = await ask_k("手里有 10 万，要不要现在把店扩大？")
        check("扩店：进「摆摊与开店」并提示先算保本",
              k10["domain"] == "摆摊与开店" and "先算每天卖多少份才保本" in k10["report"] and
              k10["pnames"][0] == "先摆小摊试水，压低投入", (k10["domain"], k10["report"][:80]))
        k11 = await ask_k("要不要现在买辆车跑网约车？")
        check("跑网约车：进「创业与商业」，不再落通用兜底",
              k11["domain"] == "创业与商业" and "先做一个可回退的小步" not in k11["pnames"],
              (k11["domain"], k11["pnames"]))

        # 9) 中性剧本补上句号；结论卡提示完整
        check("情景中性剧本：落进局面完整且以句号收尾",
              "停在原地" in k8["flat"] and "。。" not in k8["flat"], k8["flat"][:100])
        scen_mid = await ask_k("我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。")
        check("结论卡：不做的账即使不动本身最可能，也把成本说清",
              "不做的账" in scen_mid["stay"] and "本身也是一种选择" in scen_mid["stay"], scen_mid["stay"][:80])

        # 10) 截断 JSON 抢救 + 账本 token 单位
        salv = await page.evaluate("""() => {
          const d = new Deep();
          const full = JSON.stringify({first:{best:'B',p:44,why:'先试'},rebuttals:[{claim:'a',response:'b',holds:'成立'},{claim:'c',response:'d',holds:'部分成立'},{claim:'e',response:'f',holds:'不成立'}],final:{best:'B',p:52,why:'改'},shift:'修正后更该干',note:'怕现金流'});
          return {
            full: !!d.parse(full),
            cutTail: !!d.parse(full.slice(0, full.length - 2)),
            cutStr: (d.parse(full.slice(0, full.indexOf('怕现金流') + 2)) || {}).note || '',
            keyEnd: !!d.parse(full.slice(0, full.indexOf('"note"') + 2)),
            rawNl: (d.parse(full.replace('怕现金流', '怕\\n现金流')) || {}).note || '',
            rawQuote: (d.parse(full.replace('怕现金流', '他说"稳"就行')) || {}).note || '',
            wrapped: (d.parse('好的，判断如下：\\n' + full + '\\n以上供参考。') || {}).note || '',
            twoObj: (d.parse('说明 {"x":1}\\n' + full) || {}).note || '',
            cutArr: ((d.parse(full.slice(0, full.indexOf('怕现金流') - 12)) || {}).rebuttals || []).length,
            t1: NLLedger.tokens(35900), t2: NLLedger.tokens(150000), t3: NLLedger.tokens(1130),
            t4: NLLedger.tokens(860), t5: NLLedger.tokens(1200000)
          };
        }""")
        check("截断 JSON 抢救：少右括号 / 半个键 / 半个字符串都能补回",
              salv["full"] and salv["cutTail"] and salv["keyEnd"] and salv["cutStr"].startswith("怕现"), salv)
        check("宽松解析：字符串裸换行 / 内层引号 / 前后夹说明 / 多对象都救回",
              salv["rawNl"] == "怕\n现金流" and "稳" in salv["rawQuote"] and salv["wrapped"] == "怕现金流" and
              salv["twoObj"] == "怕现金流", salv)
        check("宽松解析：截断在数组中段时仍能保留已写出的条目", salv["cutArr"] >= 2, salv)
        check("账本 token 换算：35,900 显示 3.6万（原来错显示成 35.9万）",
              salv["t1"] == "3.6万" and salv["t2"] == "15万" and salv["t3"] == "1.1k" and
              salv["t4"] == "860" and salv["t5"] == "1.2M", salv)
        check("全过程无横向溢出 / 无 CSP 违规 / 无控制台错误",
              k3["overflow"] == 0 and k3["csp"] == 0 and len(logs) == 0, (logs[:2], k3["overflow"]))
        await ctx.close()

        # ---------- K. 全模块补全：宽松解析 / 对弈 / 弹层 / 清除 / 云端失败 ----------
        print("\n[K] 全模块补全：宽松解析 / 对弈 / 弹层 / 清除 / 云端失败")
        sw_src = open(os.path.join(ROOT, "sw.js"), encoding="utf-8").read()
        check("SW 预缓存词典与人生大账词库，首次打开后断网也能本地推演", "'./dict.js?v=" in sw_src and "'./life.js?v=" in sw_src, sw_src[:200])

        seen_k = []
        cloud_fail = {"on": False}

        async def chat_k(route):
            try:
                body = json.loads(route.request.post_data or "{}")
            except Exception:
                body = {}
            seen_k.append(body)
            msgs = body.get("messages") or [{}]
            sys = msgs[0].get("content", "") if msgs else ""
            last = msgs[-1].get("content", "") if msgs else ""
            if "棋盘上的执黑棋手" in sys:
                if "这盘棋已经终局" in last:
                    content = json.dumps({"title": "答得实，走通了", "summary": "三答都给了具体数字，退路也交代清楚。", "advice": "把 8 万存款按每月支出列一张表。"}, ensure_ascii=False)
                else:
                    opening = len(msgs) <= 2
                    content = json.dumps({"move": "问底牌", "read": "" if opening else "答得实，有数字。",
                        "label": "开局" if opening else "扎实", "delta": 0 if opening else 12,
                        "question": "你现在手上有多少能撑住试错的存款？", "why": "现金流决定能不能等。"}, ensure_ascii=False)
            elif "把底细补上" in sys:
                content = json.dumps(AI_M, ensure_ascii=False)
            elif "把最可能那条路走一遍" in sys:
                content = json.dumps(AI_O, ensure_ascii=False)
            elif "只做一件事：先定结论" in sys:
                content = json.dumps(AI_C, ensure_ascii=False)
            elif "慢想引擎" in sys:
                content = json.dumps(SLOW_J, ensure_ascii=False)
            elif "深挖引擎" in sys:
                content = json.dumps(DIG_J, ensure_ascii=False)
            elif "拆理由" in sys:
                content = json.dumps(REASON_J, ensure_ascii=False)
            elif "跳出角色做复盘" in sys:
                content = json.dumps(REVIEW_J, ensure_ascii=False)
            elif "对方最可能先甩出来的话" in sys:
                content = json.dumps(OPEN_J, ensure_ascii=False)
            elif "冷静的决策推演师" in sys:
                content = "## 一、先稳住\n\n模拟报告正文。\n"
            elif "热点选题" in sys:
                content = "[]"
            else:
                content = "模拟回复：先把账算清。"
            sse = "data: " + json.dumps({"choices": [{"delta": {"content": content}}]}, ensure_ascii=False) + "\n"
            sse += "data: " + json.dumps({"choices": [], "usage": {"prompt_tokens": 100, "completion_tokens": 200, "total_tokens": 300}}, ensure_ascii=False) + "\n"
            sse += "data: [DONE]\n\n"
            await route.fulfill(status=200, headers={"content-type": "text/event-stream"}, body=sse)

        async def github_k(route):
            if cloud_fail["on"]:
                await route.fulfill(status=500, headers={"content-type": "application/json"}, body='{"message":"boom"}')
            else:
                await route.fulfill(status=200, headers={"content-type": "application/json"}, body='{"content":"","sha":"x"}')

        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await ctx.add_init_script("""try { localStorage.setItem('nailiang_settings_v1', JSON.stringify({
            baseUrl:'https://mock.local/v1', apiKey:'sk-test', model:'deepseek-flash', theme:'ink',
            prefetch:false, mode:'ai', effort:'high'})); } catch(e) {}""")
        await page.route("**/chat/completions", chat_k)
        await page.route("**/api.github.com/**", github_k)
        await page.goto(base, wait_until="load")
        await page.wait_for_timeout(600)
        await page.wait_for_function("() => !!window.NLLife && NLLife.size() > 0", timeout=10000)

        loose = await page.evaluate("""() => {
          const full = JSON.stringify({verdict:{best:'B'},paths:[1,2],note:'怕现金流'});
          const cut = full.slice(0, full.length - 2);
          const a = new AiFull().parse(cut);
          const d = new Deep().parse(full.slice(0, full.indexOf('怕现金流') + 2));
          const v = new Viz();
          let safe = true;
          try { v.verdict(null); v.probChart(null); v.riskRadar(null); v.chainTimeline(null);
                v.scenarioBoard({}, null); v.signalBoard(null); v.sensitivityPanel({}, {}, null, null);
                v.insightCards(null); } catch(e) { safe = false; }
          const shop = new ShopCalc().compute({fixed:-3000,price:8,cost:3.5,vol:-100,invest:-1});
          return {a:!!a, best:(a||{}).verdict && a.verdict.best, note:(d||{}).note,
                  safe:safe, shopOk:shop.ok, beDay:shop.beDay, vol:shop.vol};
        }""")
        check("宽松解析全站共用：A 组截断 JSON 也能抢救", loose["a"] and loose["best"] == "B", loose)
        check("宽松解析全站共用：深挖半个字符串补回", (loose["note"] or "").startswith("怕现"), loose)
        check("可视化库对空结果不抛异常", loose["safe"], loose)
        check("保本算账拒绝负数输入（钳制为 0）", loose["shopOk"] and loose["beDay"] >= 0 and loose["vol"] == 0, loose)

        pct = await page.evaluate("""() => {
          const q = '我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。';
          const ps = [22,44,18,16];
          const base = { result: {
            paths: ps.map((v,i)=>({id:'ABCD'[i], t:'草稿路'+i, p:v})),
            prob: { bestIdx:1, posteriors:ps.slice(), priors:[25,25,25,25] },
            analysis: { question:q, domain:'career', domainName:'职业与事业' }
          }, scenario:null, sens:null };
          const C = { facts:['存款 8 万'], verdict:{headline:'先稳住主业再试单', path:'先稳住主业再试单', note:'8 万存款撑着', honest:'x', tags:[{k:'代价',v:'中'},{k:'第二名',v:'A 20%'}]},
            paths: ps.map((v,i)=>({id:'abcd'[i], t:'测试路'+i, p:(v+'%')})),
            prob: { hint:'hint', rows: ps.map((v,i)=>({id:'abcd'[i], prior:'25%', post:(v+'%')})) } };
          const m = new AiFull().merge(C, null, null, base);
          const sum = (m.result.prob.posteriors||[]).reduce((a,b)=>a+b,0);
          return { ok: m.anyAi, sum: sum, titles: m.result.paths.map(x=>x.t), src: m.result.__ai && m.result.__ai.srcNote };
        }""")
        check("AI 把概率写成 '22%'、id 写成小写也能收下", pct["ok"] and pct["sum"] == 100 and pct["titles"][0].startswith("测试路"), pct)

        lifeunit = await page.evaluate("""() => {
          NLLife.setProfile(null);
          try { localStorage.removeItem('nailiang_life_profile_v1'); } catch (e) {}
          const meta = NLLife.meta();
          const a = NLLife.build('我打算离婚，孩子跟谁？', {});
          const b = NLLife.build('要不要做试管生二胎？', {});
          const all = NLLife.build('你好', {});
          const bad = NLLife.mergeAi(all, {picks:[{id:'nope',why:'x'},{id:'x',why:'y'}]});
          const q1 = NLLife.build('我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。', {});
          const q2 = NLLife.build('要不要跟朋友合伙开奶茶店？我出 15 万，他说半年能回本，但我怕他中途撂挑子不干。', {});
          const inf = NLLife.build('在县城过日子，预算少，要不要买二手车？', {});
          const exp = NLLife.build('随便问问', {}, {city:'t1', std:'s5'});
          const srch = NLLife.search('月子', {});
          const skids = NLLife.search('保险', {stage:'kids'});
          const emBase = all.items.find(x => x.id === 'emergency');
          const emExp = exp.items.find(x => x.id === 'emergency');
          const marry = NLLife.build('我今年28，想和女朋友结婚，彩礼要18万，该不该结？', {});
          const school = NLLife.build('我今年35岁，孩子马上上小学，要不要买学区房？', {});
          const young = NLLife.build('我今年24岁，刚毕业，去杭州还是留县城？', {});
          const shop = NLLife.build('我想开一家奶茶店，投入15万，能赚钱吗？', {});
          const mom = NLLife.build('我妈今年62岁，查出癌症，要不要卖房治病？', {});
          const fq = NLLife.build('我爸去世了，丧事要花多少钱？', {});
          const ids = x => x.list.map(y => y.id);
          return { n: all.count, base: meta.baseCount, size: meta.size, cityN: meta.cities.length, stdN: meta.stds.length,
            stageN: meta.stages.length, sorted: all.items.every((x,i) => i === 0 || all.items[i-1].p >= x.p),
            itemN: all.items.length, profile: all.profile.cityName + '|' + all.profile.stdName,
            divorce: a.items.filter(x => x.rel).map(x => x.id),
            second: b.items.filter(x => x.rel).map(x => x.id), badAi: bad.ai,
            q1rel: q1.items.filter(x => x.rel).map(x => x.id),
            q2rel: q2.items.filter(x => x.rel).map(x => x.id),
            infProfile: inf.profile.cityName + '|' + inf.profile.stdName + '|' + inf.profile.inferred,
            expProfile: exp.profile.cityName + '|' + exp.profile.stdName + '|' + exp.profile.inferred,
            expCount: exp.items.length, expMore: Number(emExp.hi) > Number(emBase.hi),
            expCost: emExp.costText, baseCost: emBase.costText,
            srchTotal: srch.total, srchCity: srch.items[0].cityName, srchVer: srch.items[0].stdName,
            skidsTotal: skids.total, skidsStage: skids.items[0].stage,
            allAge: all.age, allMaxNear: Math.max.apply(null, all.list.filter(x => !x.rel).map(x => x.dist)),
            marryAge: marry.age, marryList: ids(marry).slice(0, 4), marryFar: ids(marry).indexOf('funeral') >= 0 || ids(marry).indexOf('kid_marry') >= 0,
            marryWhen: marry.list.slice(0, 2).map(x => x.when),
            schoolAge: school.age, schoolRels: school.rels, schoolTop: ids(school).slice(0, 3),
            youngAge: young.age, youngList: ids(young).slice(0, 8), youngFar: ids(young).indexOf('funeral') >= 0,
            shopAge: shop.age, shopRels: shop.rels.slice(0, 3), shopTop: ids(shop)[0],
            momAge: mom.age, momTop: ids(mom)[0],
            fqTop: ids(fq)[0], fqHasFuneral: ids(fq).indexOf('funeral') >= 0 };
        }""")
        check("人生账本词库 50,010 笔 = 1,667 个账目 × 6 档城市 × 5 档生活标准，按可能排序；离婚 / 试管二胎等特殊情况会触发",
              lifeunit["n"] == 50010 and lifeunit["base"] == 1667 and lifeunit["size"] == 50010 and
              lifeunit["cityN"] == 6 and lifeunit["stdN"] == 5 and lifeunit["stageN"] == 8 and
              lifeunit["itemN"] == 1667 and lifeunit["sorted"] and "divorce" in lifeunit["divorce"] and
              "second_child" in lifeunit["second"] and "fertility" in lifeunit["second"], lifeunit)
        check("默认按二线·普通算，问题里提到县城与预算少会自动换到县城·省着过",
              lifeunit["profile"] == "二线|普通" and
              lifeunit["infProfile"] == "县城|省着过|true", (lifeunit["profile"], lifeunit["infProfile"]))
        check("指定一线·豪华档位：1,667 笔全部按该档换算，金额高于二线·普通",
              lifeunit["expProfile"] == "一线|豪华|false" and lifeunit["expCount"] == 1667 and
              lifeunit["expMore"] and lifeunit["baseCost"] != lifeunit["expCost"],
              (lifeunit["expProfile"], lifeunit["baseCost"], lifeunit["expCost"]))
        check("辞职题恰好 4 笔相关（应急 / 空窗 / 社保 / 副业），合伙题 4 笔相关（本金 / 店面租金 / 亏损 / 翻脸）",
              lifeunit["q1rel"] == ["emergency", "unemp", "social", "side_gig"] and
              lifeunit["q2rel"] == ["startup_cap", "shop_rent", "startup_loss", "betray"], (lifeunit["q1rel"], lifeunit["q2rel"]))
        check("全词库检索跨城市跨标准：月子 270 笔（农村 · 豪华也列出），保险限养娃 120 笔",
              lifeunit["srchTotal"] == 270 and lifeunit["srchCity"] == "农村" and lifeunit["srchVer"] == "豪华" and
              lifeunit["skidsTotal"] == 120 and lifeunit["skidsStage"] == "kids", lifeunit)
        check("AI 给出词库外 id 时人生账本回退本地（不展示编出来的名目）",
              lifeunit["badAi"] is False, lifeunit)
        check("主列表精挑：离现在近的才上（没对上账也按 30 岁估，非相关的账都在 5 年内）",
              lifeunit["allAge"] == 30 and lifeunit["allMaxNear"] <= 5, (lifeunit["allAge"], lifeunit["allMaxNear"]))
        check("28 岁结婚题：彩礼 / 婚礼排最前，丧葬与二十多年后的孩子婚房不上主列表",
              lifeunit["marryAge"] == 28 and lifeunit["marryList"][0] == "bride_price" and
              "wedding" in lifeunit["marryList"] and not lifeunit["marryFar"] and
              lifeunit["marryWhen"][0] == "眼下这几年", (lifeunit["marryAge"], lifeunit["marryList"], lifeunit["marryWhen"]))
        check("35 岁学区房按家长视角挑账：学区房溢价排第一，择校与学区账对上",
              lifeunit["schoolAge"] == 35 and "school_district" in lifeunit["schoolRels"] and
              lifeunit["schoolTop"][0] == "school_district", (lifeunit["schoolAge"], lifeunit["schoolRels"], lifeunit["schoolTop"]))
        check("24 岁刚毕业题：近的大账排前，丧葬与创业失败/合伙等特殊情况不凭空冒出来",
              lifeunit["youngAge"] == 24 and lifeunit["youngList"][0] == "house_down" and
              not lifeunit["youngFar"] and "startup_loss" not in lifeunit["youngList"], lifeunit["youngList"])
        check("奶茶店题：开店三笔（本金 / 亏损 / 店面租金）对上并排前，按刚工作阶段估",
              lifeunit["shopAge"] == 22 and lifeunit["shopRels"] == ["startup_cap", "startup_loss", "shop_rent"] and
              lifeunit["shopTop"] == "startup_cap", (lifeunit["shopAge"], lifeunit["shopRels"], lifeunit["shopTop"]))
        check("家人年龄换算：我妈 62 → 约 34 岁；丧事题才把丧葬账排前",
              lifeunit["momAge"] == 34 and lifeunit["momTop"] == "critical" and
              lifeunit["fqTop"] == "cemetery" and lifeunit["fqHasFuneral"], (lifeunit["momAge"], lifeunit["momTop"], lifeunit["fqTop"]))

        # 弹层焦点：打开设置焦点进入，Escape 关闭后归还
        await page.evaluate("() => document.querySelector('[data-action=\"settings\"]').click()")
        await page.wait_for_timeout(200)
        focus_in = await page.evaluate("() => !!document.activeElement.closest('#settingsSheet')")
        await page.keyboard.press("Escape")
        await page.wait_for_timeout(200)
        focus_out = await page.evaluate("() => ({open:document.getElementById('settingsSheet').classList.contains('is-open'), inside:!!document.activeElement.closest('#settingsSheet')})")
        check("弹层焦点管理：打开进入、Escape 关闭并归还", focus_in and not focus_out["open"] and not focus_out["inside"], (focus_in, focus_out))

        # 本地推演后的视觉交互（AI 模式结果页）
        await page.fill("#promptInput", "我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。")
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await page.wait_for_function("() => document.querySelectorAll('#resultContent .triage').length === 8 && !!document.querySelector('.verdict__src')", timeout=30000)
        await page.wait_for_timeout(500)

        # 重新推演途中点旧结果页按钮：以前会空值崩溃
        before_err = len(logs)
        await page.evaluate("""() => {
          document.querySelector('[data-action="start"]').click();
          const b = document.querySelector('[data-action="radarFocus"]');
          if (b) b.click();
          const s = document.querySelector('[data-action="sensReset"]');
          if (s) s.click();
        }""")
        await page.wait_for_timeout(700)
        check("新推演途中点旧结果按钮不崩溃", len(logs) == before_err, logs[before_err:before_err + 3])
        await page.evaluate("() => document.querySelector('[data-action=\"back\"]').click()")
        await page.wait_for_timeout(300)
        await page.fill("#promptInput", "我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。")
        await page.click('[data-action="start"]')
        await page.wait_for_function("() => document.querySelectorAll('#resultContent .triage').length === 8 && !!document.querySelector('.verdict__src')", timeout=30000)
        await page.wait_for_timeout(400)

        # 对弈模式端到端：选对手 → 开局 → 三答 → 破局终局 → 复盘 → 返回
        await page.evaluate("() => document.getElementById('chessCta').click()")
        await page.wait_for_timeout(300)
        check("对弈：三种陪练可选", await page.locator('[data-action="chessPick"]').count() == 3)
        await page.evaluate("() => document.querySelector('[data-action=\"chessPick\"][data-style=\"ledger\"]').click()")
        await page.evaluate("() => document.querySelector('[data-action=\"chessStart\"]').click()")
        await page.wait_for_selector("#chessFeed .cmove--ai", timeout=15000)
        prob0 = await page.evaluate("() => document.getElementById('chessProb').innerText")
        check("对弈：开局 50% 且 AI 先发问", prob0.strip().startswith("50"), prob0)
        for i in range(3):
            await page.fill("#chessInput", "手上有 8 万存款，每月支出约 6500，已试过两单。")
            await page.evaluate("() => document.querySelector('[data-action=\"chessSend\"]').click()")
            await page.wait_for_timeout(700)
        prob_end = await page.evaluate("() => document.getElementById('chessProb').innerText")
        final_shown = await page.evaluate("() => !document.getElementById('chessFinal').hidden")
        check("对弈：三答后走通概率上升并触发终局", int(re.sub(r"\D", "", prob_end) or 0) > 50 and final_shown, (prob_end, final_shown))
        cbody = next((b for b in seen_k if "棋盘上的执黑棋手" in ((b.get("messages") or [{}])[0].get("content") or "")), None)
        check("思考强度作用到对弈请求（reasoning_effort=high）",
              bool(cbody) and cbody.get("reasoning_effort") == "high" and cbody.get("thinking") == {"type": "enabled"},
              {k: cbody.get(k) for k in ("reasoning_effort", "thinking")} if cbody else None)
        try:
            await page.wait_for_function("() => document.getElementById('chessFinal').innerText.indexOf('答得实') >= 0", timeout=10000)
        except Exception:
            pass
        check("对弈终局说明由 AI 给出", "答得实" in (await page.evaluate("() => document.getElementById('chessFinal').innerText")), "")
        await page.evaluate("() => document.querySelector('[data-action=\"chessBack\"]').click()")
        await page.wait_for_timeout(250)
        check("对弈可返回报告页", await page.evaluate("() => document.querySelector('.view.active').id") == "view-result")

        # 云端失败可见，本机存档仍展示
        cloud_fail["on"] = True
        await page.evaluate("() => document.querySelector('[data-action=\"openCloud\"]').click()")
        await page.wait_for_function("() => document.getElementById('cloudList').innerText.indexOf('云端读取失败') >= 0", timeout=10000)
        cloud_txt = await page.evaluate("() => document.getElementById('cloudList').innerText")
        check("云端读取失败有可见提示且保留本机存档", "云端读取失败" in cloud_txt and "本机" in cloud_txt, cloud_txt[:160])
        await page.keyboard.press("Escape")
        await page.wait_for_timeout(200)
        cloud_fail["on"] = False

        # 设置保存失败不再静默
        await page.evaluate("""() => {
          window.__origSet = Storage.prototype.setItem;
          Storage.prototype.setItem = function(){ throw new Error('QuotaExceeded'); };
        }""")
        await page.evaluate("() => document.querySelector('[data-action=\"settings\"]').click()")
        await page.wait_for_timeout(150)
        await page.evaluate("() => document.querySelector('[data-action=\"saveSettings\"]').click()")
        await page.wait_for_timeout(200)
        cfg_err = await page.evaluate("""() => ({shown:!document.getElementById('cfgErr').hidden,
          text:document.getElementById('cfgErr').textContent, status:document.getElementById('statusText').innerText,
          open:document.getElementById('settingsSheet').classList.contains('is-open')})""")
        check("设置保存失败有可见提示且面板不关闭",
              cfg_err["shown"] and "本机存储不可用" in cfg_err["text"] and "未保存" in cfg_err["status"] and cfg_err["open"], cfg_err)
        await page.evaluate("() => { Storage.prototype.setItem = window.__origSet; }")
        await page.keyboard.press("Escape")
        await page.wait_for_timeout(150)

        # 清除本机数据彻底（含热点缓存与会话内 AI 结果缓存）
        await page.evaluate("""() => {
          localStorage.setItem('nailiang_hot_topics_v1', JSON.stringify({ts:Date.now(),items:[{tag:'x',q:'y'}]}));
          localStorage.setItem('nailiang_aifull_v3:test', '{}');
          localStorage.setItem('nailiang_aifull_rep_v1:test', '{}');
          localStorage.setItem('nailiang_loop_v1', JSON.stringify({v:1,lessons:[{id:'k_buffer',kind:'buffer',rule:'x'}]}));
          sessionStorage.setItem('nailiang_aifull_v2:test', '{}');
        }""")
        await page.evaluate("() => document.querySelector('[data-action=\"settings\"]').click()")
        await page.wait_for_timeout(150)
        await page.evaluate("() => document.querySelector('[data-action=\"clearData\"]').click()")
        await page.evaluate("() => document.querySelector('[data-action=\"clearData\"]').click()")
        await page.wait_for_timeout(300)
        cleared = await page.evaluate("""() => ({
          hot:localStorage.getItem('nailiang_hot_topics_v1'),
          recent:localStorage.getItem('nailiang_recent_v1'),
          cfg:localStorage.getItem('nailiang_settings_v1'),
          sess:sessionStorage.getItem('nailiang_aifull_v2:test'),
          aicache:Object.keys(localStorage).filter(k => k.indexOf('nailiang_aifull_') === 0),
          loop:localStorage.getItem('nailiang_loop_v1')
        })""")
        # 刷新热点会重新写回兜底状态，但不应保留旧的热点内容
        check("清除本机数据：热点缓存、历史、会话缓存、跨会话 AI 缓存与教训库一并清掉",
              (cleared["hot"] is None or '\"tag\":\"x\"' not in cleared["hot"]) and
              not cleared["recent"] and not cleared["cfg"] and not cleared["sess"] and not cleared["aicache"] and not cleared["loop"], cleared)

        # 上面故意让云端接口返回 500；浏览器会记一条资源加载失败，属预期噪声
        k_logs = [x for x in logs if "500 (Internal Server Error)" not in x]
        check("[K] 全过程无脚本异常 / CSP 违规",
              len(k_logs) == 0 and len(await page.evaluate("() => window.__csp || []")) == 0, k_logs[:4])
        await ctx.close()

        # ---------- M. 质量闸门：两遍互证 / 分歧定夺 / 本地复核 / 经验回流 / 追问折叠 ----------
        print("\n[M] 质量闸门：两遍互证 · 分歧定夺 · 本地复核 · 经验回流 · 追问折叠")
        C_ALT = json.loads(json.dumps(AI_C))
        C_ALT["paths"] = [
            {"id": "A", "t": "立刻辞职全力接单", "p": 41},
            {"id": "B", "t": "先稳住主业业余试单", "p": 30},
            {"id": "C", "t": "放弃自由职业留下", "p": 16},
            {"id": "D", "t": "边找工作边试单", "p": 13}]
        C_ALT["prob"]["rows"] = [
            {"id": "A", "prior": 30, "post": 41}, {"id": "B", "prior": 30, "post": 30},
            {"id": "C", "prior": 25, "post": 16}, {"id": "D", "prior": 15, "post": 13}]
        C_ALT["verdict"]["best"] = "A"
        C_ALT["verdict"]["headline"] = "先递了辞职信再说"
        C_ARB = json.loads(json.dumps(AI_C))
        C_ARB["paths"] = [
            {"id": "A", "t": "立刻辞职全力接单", "p": 24},
            {"id": "B", "t": "先稳住主业业余试单", "p": 47},
            {"id": "C", "t": "放弃自由职业留下", "p": 17},
            {"id": "D", "t": "边找工作边试单", "p": 12}]
        C_ARB["prob"]["rows"] = [
            {"id": "A", "prior": 30, "post": 24}, {"id": "B", "prior": 30, "post": 47},
            {"id": "C", "prior": 25, "post": 17}, {"id": "D", "prior": 15, "post": 12}]
        C_ARB["verdict"]["headline"] = "先别辞，周末试单三个月再定"
        C_ARB["facts"] = ["出资 15 万"]
        C_BADBEST = {
            "facts": ["想换一台洗衣机"],
            "verdict": {"best": "A", "headline": "先递了辞职信再说", "path": "先稳住主业，业余试单",
                        "tags": [{"k": "代价", "v": "中"}, {"k": "第二名", "v": "B 46%"}],
                        "note": "先看洗衣机是不是真坏了。", "honest": "要是洗衣机还能用，这个结论要改。"},
            "paths": [
                {"id": "A", "t": "立刻辞职全力接单", "p": 22},
                {"id": "B", "t": "先稳住主业业余试单", "p": 46},
                {"id": "C", "t": "放弃自由职业留下", "p": 18},
                {"id": "D", "t": "边找工作边试单", "p": 14}],
            "prob": {"hint": "你提到的三千块，把「先稳住」往上挪了。",
                     "rows": [{"id": "A", "prior": 30, "post": 22}, {"id": "B", "prior": 30, "post": 46},
                              {"id": "C", "prior": 25, "post": 18}, {"id": "D", "prior": 15, "post": 14}],
                     "foot": "四个数是按你的描述估的。"}}
        C_FIX = json.loads(json.dumps(C_BADBEST))
        C_FIX["verdict"]["best"] = "B"
        C_FIX["verdict"]["headline"] = "先别裸辞，周末试单三个月"
        C_FIX["verdict"]["note"] = "四条路里 B 把握最高，和洗衣机能不能再用没关系，先按这个走。"

        mm = {"mode": "agree", "calls": 0}
        seen_m = []

        def sse_m(content):
            return "data: " + json.dumps({"choices": [{"delta": {"content": content}}]}, ensure_ascii=False) + "\ndata: [DONE]\n\n"

        async def chat_m(route):
            try:
                body = json.loads(route.request.post_data or "{}")
            except Exception:
                body = {}
            seen_m.append(body)
            sysmsg = ((body.get("messages") or [{}])[0].get("content") or "")
            if "把分歧定下来" in sysmsg:
                content = json.dumps(C_ARB, ensure_ascii=False)
            elif "照着「审稿意见」" in sysmsg:
                content = json.dumps(C_FIX, ensure_ascii=False)
            elif "只做一件事：先定结论" in sysmsg:
                mm["calls"] += 1
                if mm["mode"] == "disagree":
                    content = json.dumps(AI_C if mm["calls"] % 2 == 1 else C_ALT, ensure_ascii=False)
                elif mm["mode"] == "review":
                    content = json.dumps(C_BADBEST, ensure_ascii=False)
                else:
                    content = json.dumps(AI_C, ensure_ascii=False)
            elif "把最可能那条路走一遍" in sysmsg:
                content = json.dumps(AI_O, ensure_ascii=False)
            elif "把底细补上" in sysmsg:
                content = json.dumps(AI_M, ensure_ascii=False)
            elif "复盘助手" in sysmsg:
                content = json.dumps({"lesson": "下次这类事先算清能撑几个月再押"}, ensure_ascii=False)
            elif "冷静的决策推演师" in sysmsg:
                content = "## 一、先稳住\n\n模拟报告正文。\n"
            elif "热点选题" in sysmsg:
                content = "[]"
            else:
                content = "模拟追问回复：先把 8 万存款能撑几个月算清。"
            await route.fulfill(status=200, headers={"content-type": "text/event-stream"}, body=sse_m(content))

        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.route("**/chat/completions", chat_m)
        await page.route("**/api.github.com/**", lambda route: route.fulfill(status=200, headers={"content-type": "application/json"}, body='{"content":"","sha":"x"}'))
        await page.goto(base, wait_until="load")
        await page.evaluate("""() => localStorage.setItem('nailiang_settings_v1', JSON.stringify({
            baseUrl:'https://mock.local/v1', apiKey:'sk-test', model:'mock-1', theme:'ink', prefetch:false, mode:'ai'}))""")
        await page.reload(wait_until="load")
        await page.wait_for_timeout(500)

        async def ask_m(q):
            in_res = await page.evaluate("() => document.querySelector('.view.active')?.id === 'view-result'")
            if in_res:
                await page.click('[data-action="newQuestion"]')
                await page.wait_for_timeout(250)
            await page.fill("#promptInput", q)
            await page.evaluate("() => document.getElementById('promptInput').blur()")
            await page.click('[data-action="start"]')
            await page.wait_for_function(
                "() => document.querySelectorAll('#resultContent .triage').length === 8 && "
                "!!document.querySelector('.verdict__src')", timeout=30000)
            await page.wait_for_timeout(400)

        def sys_of(b):
            return ((b.get("messages") or [{}])[0].get("content") or "")

        # 1) 重要问题：并行推两遍，一致
        mm["mode"] = "agree"
        mm["calls"] = 0
        await ask_m("我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。")
        m1 = await page.evaluate("""() => ({
          runs: (document.querySelector('.verdict__runs') || {}).textContent || '',
          head: (document.querySelector('.verdict__headline') || {}).textContent || '',
          src: (document.querySelector('.verdict__src') || {}).textContent || '',
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
        })""")
        check("重要问题并行推两遍，结论一致时在结论卡标明",
              mm["calls"] == 2 and "并行推了两遍，结论一致" in m1["runs"] and "不一样" not in m1["runs"] and m1["overflow"] is False,
              (mm["calls"], m1["runs"]))
        check("两遍一致时仍只给一份结论", m1["head"] == "先别裸辞，用三个月接单验证再走" and "AI" in m1["src"], (m1["head"], m1["src"]))

        # 2) 两遍结论不一致 → 请 AI 定夺
        mm["mode"] = "disagree"
        mm["calls"] = 0
        await ask_m("要不要跟朋友合伙开奶茶店？我出 15 万，他说半年能回本，但我怕他中途撂挑子不干。")
        m2 = await page.evaluate("""() => ({
          runs: (document.querySelector('.verdict__runs') || {}).textContent || '',
          head: (document.querySelector('.verdict__headline') || {}).textContent || '',
          bars: [...document.querySelectorAll('#pane-prob .pchart__val')].map(x => x.textContent)
        })""")
        arb_req = next((b for b in reversed(seen_m) if "把分歧定下来" in sys_of(b)), None)
        arb_sys = sys_of(arb_req) if arb_req else ""
        check("两遍结论不一致：再请 AI 定夺，采用定夺后的结论",
              mm["calls"] == 2 and m2["head"] == "先别辞，周末试单三个月再定" and
              "已让 AI 再定夺一次" in m2["runs"], (mm["calls"], m2["head"], m2["runs"]))
        check("定夺请求里摆着两份候选（含各自概率与结论）",
              bool(arb_req) and "候选 1" in arb_sys and "候选 2" in arb_sys and
              "先递了辞职信再说" in arb_sys and '"p":41' in arb_sys and '"p":44' in arb_sys,
              arb_sys[:80])

        # 3) 轻题只算一遍；结论与概率打架 → 本地复核回炉
        mm["mode"] = "review"
        mm["calls"] = 0
        await ask_m("要不要现在给家里换一台三千块的洗衣机？")
        m3 = await page.evaluate("""() => ({
          runs: (document.querySelector('.verdict__runs') || {}).textContent || '',
          head: (document.querySelector('.verdict__headline') || {}).textContent || '',
          best: (document.querySelector('.verdict__path') || {}).textContent || ''
        })""")
        rev_req = next((b for b in reversed(seen_m) if "照着「审稿意见」" in sys_of(b)), None)
        rev_user = ((rev_req or {}).get("messages") or [{}, {}])[1].get("content", "")
        rev_sys = sys_of(rev_req) if rev_req else ""
        check("轻题只推一遍，不浪费两遍的钱", mm["calls"] == 1, mm["calls"])
        check("本地复核发现结论与概率排序打架：回炉修订并标明",
              bool(rev_req) and "本地内核复核提了 1 点" in m3["runs"] and "AI 据此改了结论" in m3["runs"] and
              m3["head"] == "先别裸辞，周末试单三个月" and m3["best"] == "先稳住主业，业余试单",
              (m3["runs"], m3["head"], m3["best"]))
        check("复核请求带上原稿与具体审稿意见",
              "【原稿】" in rev_user and "【审稿意见】" in rev_sys and "最可能的是 A" in rev_sys and "B 最高" in rev_sys,
              rev_sys[-160:])

        # 4) 旧经验带回第 1 步并显示在结论卡
        await page.evaluate("""() => {
          const a = [{ id:'L1', q:'上次要不要辞职的决定', ts:Date.now()-86400000*40, due:Date.now()-86400000*10,
            plan:'先周末试单', verdict:'B · 先稳住主业（44%）', bestId:'B', bestP:44, myPick:'B', myP:60,
            domain:'career', domainName:'职业与事业', mode:'ai', outcome:'good',
            note:'', lesson:'这类事先算清能撑几个月再押', closedAt:Date.now()-86400000*10 }];
          localStorage.setItem('nailiang_decisions_v1', JSON.stringify(a));
        }""")
        mm["mode"] = "agree"
        mm["calls"] = 0
        await ask_m("我该不该辞掉现在的工作去创业？")
        c_last = [b for b in seen_m if "只做一件事：先定结论" in sys_of(b)][-1]
        c_user = ((c_last.get("messages") or [{}, {}])[1].get("content", ""))
        exp = await page.evaluate("""() => ({
          sum: (document.querySelector('.verdict__exp summary') || {}).textContent || '',
          items: [...document.querySelectorAll('.verdict__exp li')].map(x => x.textContent)
        })""")
        check("旧经验自动带进第 1 步提示词（同类题参考）",
              "用户以前记下的经验" in c_user and "这类事先算清能撑几个月再押" in c_user, c_user[-120:])
        check("结论卡标明这次参考了几条旧经验，且可展开查看",
              "参考了你以前记下的 1 条经验" in exp["sum"] and exp["items"] == ["这类事先算清能撑几个月再押"], exp)

        # 5) 回访结果 → 自动写成一条经验
        await page.evaluate("""() => {
          const a = JSON.parse(localStorage.getItem('nailiang_decisions_v1') || '[]');
          a.unshift({ id:'D1', q:'要不要接那个兼职', ts:Date.now()-86400000*30, due:Date.now()-3600000, plan:'先接一周',
            verdict:'B · 先接一周（40%）', bestId:'B', bestP:40, myPick:'B', myP:50, domain:'career', domainName:'职业与事业',
            mode:'ai', outcome:null, note:'', lesson:'', closedAt:null });
          localStorage.setItem('nailiang_decisions_v1', JSON.stringify(a));
        }""")
        await page.reload(wait_until="load")
        await page.wait_for_timeout(500)
        await page.click('.due-btn--good')
        try:
            await page.wait_for_function("""() => {
              const a = JSON.parse(localStorage.getItem('nailiang_decisions_v1') || '[]');
              const r = a.find(x => x.id === 'D1'); return !!(r && r.lesson === '下次这类事先算清能撑几个月再押');
            }""", timeout=8000)
        except Exception:
            pass
        dl = await page.evaluate("""() => {
          const a = JSON.parse(localStorage.getItem('nailiang_decisions_v1') || '[]');
          const r = a.find(x => x.id === 'D1') || {};
          return { outcome: r.outcome, lesson: r.lesson || '' };
        }""")
        check("回访点「成了」后，结果自动写成一条下次能用的经验",
              dl["outcome"] == "good" and dl["lesson"] == "下次这类事先算清能撑几个月再押", dl)

        # 6) 追问超过 6 轮：折叠最早几轮，不再无限变长
        await ask_m("我该不该辞掉现在的工作去创业？")
        await page.wait_for_function("() => (document.querySelector('#pane-report').innerText || '').trim().length > 0", timeout=8000)
        for i in range(6):
            await page.fill("#followupInput", f"追问 {i+1}：钱不够怎么办")
            await page.click("#followupSend")
            await page.wait_for_function(
                f"() => document.querySelectorAll('#followupThread .fu-msg--ai').length >= {i+1}", timeout=8000)
        fu_bodies = [b for b in seen_m if any("用户最初的问题是" in (m.get("content") or "") for m in (b.get("messages") or []))]
        last_fu = fu_bodies[-1] if fu_bodies else {}
        msgs = last_fu.get("messages") or []
        folded = [m for m in msgs if "已折叠" in (m.get("content") or "")]
        check("追问超过 6 轮自动折叠最早几轮，上下文不再无限变长",
              len(msgs) <= 12 and bool(folded) and "更早的" in folded[0].get("content", ""), (len(msgs), folded[:1]))
        check("折叠后仍带着最新一问与 AI 的身份设定",
              bool(msgs) and msgs[-1].get("role") == "user" and "追问 6" in msgs[-1].get("content", "") and
              "用户最初的问题是" in ((msgs[0].get("content") or "")), (msgs[-1].get("content", "")[:24] if msgs else None))
        check("[M] 全程无控制台报错 / CSP 违规",
              len(logs) == 0 and len(await page.evaluate("() => window.__csp || []")) == 0, (logs[:3], await page.evaluate("() => window.__csp || []")))
        await ctx.close()

        # ---------- N. 省钱与复用：分步降档 / 收紧额度 / 跨会话缓存 ----------
        print("\n[N] 省钱与复用：分步降档 · 收紧额度 · 跨会话缓存")
        seen_n = []

        def n_sys(b):
            return ((b.get("messages") or [{}])[0].get("content") or "")

        async def chat_n(route):
            try:
                body = json.loads(route.request.post_data or "{}")
            except Exception:
                body = {}
            seen_n.append(body)
            sysm = n_sys(body)
            if "把底细补上" in sysm:
                content = json.dumps(AI_M, ensure_ascii=False)
            elif "把最可能那条路走一遍" in sysm:
                content = json.dumps(AI_O, ensure_ascii=False)
            elif "只做一件事：先定结论" in sysm:
                content = json.dumps(AI_C, ensure_ascii=False)
            elif "冷静的决策推演师" in sysm:
                content = "## 一、先稳住\n\n模拟报告正文。\n"
            elif "热点选题" in sysm:
                content = "[]"
            else:
                content = "模拟追问回复。"
            sse_n = "data: " + json.dumps({"choices": [{"delta": {"content": content}}]}, ensure_ascii=False) + "\ndata: [DONE]\n\n"
            await route.fulfill(status=200, headers={"content-type": "text/event-stream"}, body=sse_n)

        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.route("**/chat/completions", chat_n)
        await page.route("**/api.github.com/**", lambda route: route.fulfill(status=200, headers={"content-type": "application/json"}, body='{"content":"","sha":"x"}'))
        await page.goto(base, wait_until="load")
        await page.evaluate("""() => localStorage.setItem('nailiang_settings_v1', JSON.stringify({
            baseUrl:'https://api.deepseek.com/v1', apiKey:'sk-test', model:'deepseek-flash', theme:'ink', prefetch:false, mode:'ai', effort:'max', verify:true}))""")
        await page.reload(wait_until="load")
        await page.wait_for_timeout(400)

        qn = "我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。"
        await page.fill("#promptInput", qn)
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await page.wait_for_function(
            "() => document.querySelectorAll('#resultContent .triage').length === 8 && "
            "!!document.querySelector('.verdict__src')", timeout=30000)
        await page.wait_for_timeout(600)

        c_reqs = [b for b in seen_n if "只做一件事：先定结论" in n_sys(b)]
        o_n = next((b for b in seen_n if "把最可能那条路走一遍" in n_sys(b)), None)
        m_n = next((b for b in seen_n if "把底细补上" in n_sys(b)), None)
        rep_n = next((b for b in seen_n if "冷静的决策推演师" in n_sys(b)), None)
        check("第 1 步第一遍按全局「最大」思考，第 2/3 步、报告、第二遍互证降到「高」",
              len(c_reqs) == 2 and c_reqs[0].get("reasoning_effort") == "max" and
              c_reqs[1].get("reasoning_effort") == "high" and
              bool(o_n) and o_n.get("reasoning_effort") == "high" and
              bool(m_n) and m_n.get("reasoning_effort") == "high" and
              bool(rep_n) and rep_n.get("reasoning_effort") == "high",
              [(b.get("reasoning_effort"), b.get("max_tokens")) for b in seen_n])
        check("按步骤收紧 max_tokens（第 1 步 65536 / 第二遍 16384 / 其余 32768）",
              bool(c_reqs) and c_reqs[0].get("max_tokens") == 65536 and len(c_reqs) > 1 and c_reqs[1].get("max_tokens") == 16384 and
              bool(o_n) and o_n.get("max_tokens") == 32768 and bool(m_n) and m_n.get("max_tokens") == 32768 and
              bool(rep_n) and rep_n.get("max_tokens") == 32768,
              [(b.get("reasoning_effort"), b.get("max_tokens")) for b in seen_n])
        keys_n = await page.evaluate("""() => Object.keys(localStorage).filter(k => k.indexOf('nailiang_aifull_') === 0)""")
        check("结果与报告正文写进本机缓存（跨会话可复用）",
              any(k.startswith("nailiang_aifull_v3:") for k in keys_n) and any(k.startswith("nailiang_aifull_rep_v1:") for k in keys_n), keys_n)

        # 换了一个会话（刷新页面）再问同一道题：不再调 AI，报告也直接从缓存恢复
        n_first = len(seen_n)
        await page.reload(wait_until="load")
        await page.wait_for_timeout(400)
        await page.fill("#promptInput", qn)
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await page.wait_for_function(
            "() => document.querySelectorAll('#resultContent .triage').length === 8 && "
            "!!document.querySelector('.verdict__src')", timeout=30000)
        await page.wait_for_timeout(600)
        n_after = await page.evaluate("""() => ({
          stat: (document.getElementById('statusText') || {}).textContent || '',
          rep: (document.getElementById('pane-report').innerText || '').trim(),
          src: (document.querySelector('.verdict__src') || {}).textContent || ''
        })""")
        n_new = [b for b in seen_n[n_first:] if any(x in n_sys(b) for x in ("只做一件事：先定结论", "把最可能那条路走一遍", "把底细补上", "冷静的决策推演师"))]
        check("刷新后再问同一道题：沿用上次结果，一次 AI 都没再调",
              len(n_new) == 0 and "这次没再调 AI" in n_after["stat"] and "模拟报告正文" in n_after["rep"] and "AI" in n_after["src"],
              (len(n_new), n_after["stat"], n_after["rep"][:20]))

        # 选了「关」思考：第 1 步也不再开思考，且缓存键跟着档位走（不会拿 max 的结果顶替）
        await page.evaluate("""() => {
          const k = 'nailiang_settings_v1'; const o = JSON.parse(localStorage.getItem(k) || '{}');
          o.effort = 'off'; localStorage.setItem(k, JSON.stringify(o));
        }""")
        n_before = len(seen_n)
        await page.reload(wait_until="load")
        await page.wait_for_timeout(400)
        await page.fill("#promptInput", qn)
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await page.wait_for_function(
            "() => document.querySelectorAll('#resultContent .triage').length === 8 && "
            "!!document.querySelector('.verdict__src')", timeout=30000)
        await page.wait_for_timeout(400)
        off_c = [b for b in seen_n[n_before:] if "只做一件事：先定结论" in n_sys(b)]
        check("思考强度选「关」：第 1 步也关思考，且不会命中 max 的旧缓存",
              bool(off_c) and off_c[0].get("thinking") == {"type": "disabled"} and off_c[0].get("temperature") == 0.4 and
              "reasoning_effort" not in off_c[0], [(b.get("thinking"), b.get("reasoning_effort")) for b in off_c][:2])
        check("[N] 全程无控制台报错 / CSP 违规",
              len(logs) == 0 and len(await page.evaluate("() => window.__csp || []")) == 0, (logs[:3], await page.evaluate("() => window.__csp || []")))
        await ctx.close()

        # ---------- O. 反例回流：生成 → 找反例 → 教训 → 写回生成 ----------
        print("\n[O] 反例回流：本地复算 · AI 反例审查 · 教训生效与防污染")

        # 1) 本地模式：区块出现、教训库可见、320px 不横向溢出
        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.goto(base, wait_until="load")
        await page.wait_for_timeout(400)
        await page.fill("#promptInput", "我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。")
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await wait_verdict(page)
        await page.wait_for_timeout(600)
        o_loc = await page.evaluate("""() => ({
          sec: !!document.querySelector('#secLoop .loop'),
          stats: [...document.querySelectorAll('#secLoop .loop__stat span')].map(x => x.textContent),
          lib: (document.querySelector('#secLoop .loop__lib summary') || {}).textContent || '',
          kind: document.querySelectorAll('#secLoop .loop__stat').length,
          hasFab: !!document.getElementById('fabNav'),
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
        })""")
        check("本地模式也跑反例复算：区块与教训库都能看到",
              o_loc["sec"] and o_loc["kind"] == 3 and "本轮采信反例" in o_loc["stats"] and
              "教训库" in o_loc["lib"] and not o_loc["hasFab"] and o_loc["overflow"] is False, o_loc)
        await page.set_viewport_size({"width": 320, "height": 700})
        await page.wait_for_timeout(250)
        o_320 = await page.evaluate("() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1")
        check("反例审查区块在 320px 下不横向溢出", o_320 is False, o_320)
        await ctx.close()

        # 2) AI 模式：本地复算 + AI 反例审查员 + 筛选 + 教训生效与注入
        L_Q1 = "我该不该辞职？手上有 6 万存款，没有下家。"
        L_Q2 = "我想开个店，朋友说半年回本，要不要投 15 万？"
        L_Q3 = "我该不该辞职？手上有 5 万存款，没有下家。"
        L_Q4 = "我该不该卖房创业？手上有 10 万存款。"
        L_BAD = {"facts": ["存款 6 万", "没有下家"],
                 "verdict": {"best": "A", "headline": "直接辞职，全力创业", "path": "立刻辞职单干",
                             "tags": [{"k": "代价", "v": "高"}, {"k": "第二名", "v": "B 20%"}],
                             "note": "存款 6 万够起步，趁年轻拼一把。", "honest": "最怕没客户。"},
                 "paths": [{"id": "A", "t": "立刻辞职全力创业", "p": 60}, {"id": "B", "t": "继续上班不创业", "p": 20},
                           {"id": "C", "t": "找朋友借钱再干", "p": 12}, {"id": "D", "t": "边上班边看项目", "p": 8}],
                 "prob": {"hint": "存款 6 万把直接辞职往上抬了。",
                          "rows": [{"id": "A", "prior": 30, "post": 60}, {"id": "B", "prior": 30, "post": 20},
                                   {"id": "C", "prior": 20, "post": 12}, {"id": "D", "prior": 20, "post": 8}],
                          "foot": "估的。"}}
        L_GOOD = {"facts": [],
                  "verdict": {"best": "B", "headline": "先小步试，再决定要不要全押", "path": "先稳住主业，周末小规模试水",
                              "tags": [{"k": "代价", "v": "中"}], "note": "先用小钱试，别一步到位。", "honest": "试了两个月没起色就停。"},
                  "paths": [{"id": "A", "t": "立刻辞职全力干", "p": 20}, {"id": "B", "t": "先稳住主业周末试水", "p": 52},
                            {"id": "C", "t": "找朋友借钱再干", "p": 16}, {"id": "D", "t": "边上班边看项目", "p": 12}],
                  "prob": {"hint": "", "rows": [{"id": "A", "prior": 30, "post": 20}, {"id": "B", "prior": 30, "post": 52},
                                               {"id": "C", "prior": 20, "post": 16}, {"id": "D", "prior": 20, "post": 12}],
                           "foot": "估的。"}}
        L_FIX = {"facts": ["存款 6 万", "没有下家"],
                 "verdict": {"best": "B", "headline": "先兼职试单三个月，再决定辞不辞", "path": "先稳住主业，周末接单试水",
                             "tags": [{"k": "代价", "v": "低"}, {"k": "第二名", "v": "A 22%"}],
                             "note": "6 万存款先算清能撑几个月，周末试单验证有没有人买。", "honest": "要是连续两个月接不到单，就说明问题不在报价。"},
                 "paths": [{"id": "A", "t": "立刻辞职全力创业", "p": 22}, {"id": "B", "t": "先稳住主业周末试单", "p": 50},
                           {"id": "C", "t": "找朋友借钱再干", "p": 16}, {"id": "D", "t": "边上班边看项目", "p": 12}],
                 "prob": {"hint": "存款 6 万和没有下家，把「先稳住」往上抬了。",
                          "rows": [{"id": "A", "prior": 30, "post": 22}, {"id": "B", "prior": 30, "post": 50},
                                   {"id": "C", "prior": 20, "post": 16}, {"id": "D", "prior": 20, "post": 12}],
                          "foot": "估的。"}}
        L_CE_OK = {"kind": "market", "case": "同一条街的同类小店开了三个月就关门，因为客流撑不起房租。",
                   "why": "按满座算的回本周期，实际客流只有一半，回本会拖到两年。",
                   "test": "去附近同类店蹲两个工作日，数一数一天卖多少杯。",
                   "fix": "先蹲点算真实客流和保本杯数，再决定要不要投。", "severity": 3}
        L_CE_CLICHE = {"kind": "buffer", "case": "综合考虑各种情况，还是要理性分析。",
                       "why": "因人而异，具体情况具体分析，不能一概而论。", "test": "自己想想。",
                       "fix": "综合考虑再做决定。", "severity": 2}
        L_CE_FAKE = {"kind": "market", "case": "据说 90% 的同类店一年内倒闭。",
                     "why": "九成创业者都会在头一年亏光本钱。", "test": "去查工商登记数据。",
                     "fix": "先查行业存活率再决定。", "severity": 2}
        seen_o = []
        st_o = {"q": "", "hunt": 0}

        def sse_o(content):
            return "data: " + json.dumps({"choices": [{"delta": {"content": content}}]}, ensure_ascii=False) + "\ndata: [DONE]\n\n"

        def sys_o(b):
            return ((b.get("messages") or [{}])[0].get("content") or "")

        def user_o(b):
            m = b.get("messages") or [{}, {}]
            return (m[1].get("content") or "") if len(m) > 1 else ""

        async def chat_o(route):
            try:
                body = json.loads(route.request.post_data or "{}")
            except Exception:
                body = {}
            seen_o.append(body)
            sysm = sys_o(body)
            if "反例审查员" in sysm:
                st_o["hunt"] += 1
                ok_ce = L_CE_OK
                if st_o["q"] == L_Q2:
                    ok_ce = {"kind": "market", "case": "朋友推荐的那个铺面，同品牌隔壁两家开了半年还在亏。",
                             "why": "说的半年回本只在周末满座时成立，工作日客流不到三成。",
                             "test": "工作日中午去那条街数半小时进店人数。",
                             "fix": "先蹲点算真实客流和保本杯数，再决定要不要投。", "severity": 3}
                content = json.dumps({"counterexamples": [ok_ce, L_CE_CLICHE, L_CE_FAKE]}, ensure_ascii=False)
            elif "照着「审稿意见」" in sysm:
                content = json.dumps(L_FIX, ensure_ascii=False)
            elif "只做一件事：先定结论" in sysm:
                content = json.dumps(L_BAD if st_o["q"] == L_Q1 else L_GOOD, ensure_ascii=False)
            elif "把最可能那条路走一遍" in sysm:
                content = json.dumps(AI_O, ensure_ascii=False)
            elif "把底细补上" in sysm:
                content = json.dumps(AI_M, ensure_ascii=False)
            elif "冷静的决策推演师" in sysm:
                content = "## 一、先稳住\n\n模拟报告正文。\n"
            elif "热点选题" in sysm:
                content = "[]"
            else:
                content = "模拟追问回复：先把存款能撑几个月算清。"
            await route.fulfill(status=200, headers={"content-type": "text/event-stream"}, body=sse_o(content))

        ctx, page, logs, reqs = await new_page(browser, MOBILE)
        await page.route("**/chat/completions", chat_o)
        await page.route("**/api.github.com/**", lambda route: route.fulfill(status=200, headers={"content-type": "application/json"}, body='{"content":"","sha":"x"}'))
        await page.goto(base, wait_until="load")
        await page.evaluate("""() => localStorage.setItem('nailiang_settings_v1', JSON.stringify({
            baseUrl:'https://api.deepseek.com/v1', apiKey:'sk-test', model:'deepseek-flash', theme:'ink', prefetch:false, mode:'ai', verify:true, counter:true}))""")
        await page.reload(wait_until="load")
        await page.wait_for_timeout(400)

        async def ask_o(q):
            st_o["q"] = q
            in_res = await page.evaluate("() => document.querySelector('.view.active')?.id === 'view-result'")
            if in_res:
                await page.click('[data-action="newQuestion"]')
                await page.wait_for_timeout(250)
            await page.fill("#promptInput", q)
            await page.evaluate("() => document.getElementById('promptInput').blur()")
            await page.click('[data-action="start"]')
            await page.wait_for_function(
                "() => document.querySelectorAll('#resultContent .triage').length === 8 && "
                "!!document.querySelector('.verdict__src')", timeout=30000)
            await page.wait_for_timeout(500)

        # 2a) 第一题：坏结论 → 本地复算抓 buffer、AI 反例抓 market；假数字与空话被驳回；回炉修订
        await ask_o(L_Q1)
        o1 = await page.evaluate("""() => ({
          head: (document.querySelector('.verdict__headline') || {}).textContent || '',
          runs: (document.querySelector('.verdict__runs') || {}).textContent || '',
          loop: {
            acc: [...document.querySelectorAll('#secLoop .loop__item')].map(x => x.textContent),
            rej: [...document.querySelectorAll('#secLoop .loop__item--rej')].map(x => x.textContent),
            stats: [...document.querySelectorAll('#secLoop .loop__stat strong')].map(x => x.textContent),
            lead: (document.querySelector('#secLoop .loop__lead-tx') || {}).textContent || '',
            src: (document.querySelector('#secLoop .loop__src') || {}).textContent || ''
          },
          lessons: NLLoop.list().map(l => ({kind:l.kind, status:l.status, conf:l.conf, rule:l.rule, n:l.n})),
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
        })""")
        hunt_req = next((b for b in seen_o if "反例审查员" in sys_o(b)), None)
        rev_o = next((b for b in seen_o if "照着「审稿意见」" in sys_o(b)), None)
        c_first = next((b for b in seen_o if "只做一件事：先定结论" in sys_o(b)), None)
        rev_sys_o = sys_o(rev_o) if rev_o else ""
        order_ok = False
        if hunt_req and rev_o:
            order_ok = seen_o.index(hunt_req) < seen_o.index(rev_o)
        check("重题自动请 AI 反例审查员：额度收紧、走「高」思考、提示词要求找不到就返回空数组",
              bool(hunt_req) and hunt_req.get("max_tokens") == 8192 and hunt_req.get("reasoning_effort") == "high" and
              "空数组" in sys_o(hunt_req) and "不要编数字" in sys_o(hunt_req), (bool(hunt_req), hunt_req and hunt_req.get("max_tokens")))
        check("反例审查在回炉修订之前：先找反例，再把采信的反例当审稿意见回炉",
              order_ok and "反例（现金缓冲）" in rev_sys_o and "反例（没验证需求）" in rev_sys_o and
              "存款 6 万" in (user_o(rev_o) if rev_o else ""), rev_sys_o[-200:])
        check("AI 反例先筛选：空话与原话里没有的百分比被驳回，真实反例采信",
              bool(o1["loop"]["rej"]) and any("空话太多" in x for x in o1["loop"]["rej"]) and
              any("没法核实" in x for x in o1["loop"]["rej"]) and
              any("客流" in x and "AI 反例" in x for x in o1["loop"]["acc"]) and
              any("本地复算" in x and "现金缓冲" in x for x in o1["loop"]["acc"]), o1["loop"]["acc"])
        check("采信反例后结论真的被改：从「直接辞职」改成先试单，且区块标明双重审查",
              o1["head"] == "先兼职试单三个月，再决定辞不辞" and "AI 据此改了结论" in o1["runs"] and
              "本地复算 + AI 反例审查" in o1["loop"]["src"] and o1["overflow"] is False,
              (o1["head"], o1["runs"], o1["loop"]["src"]))
        kinds_o1 = {x["kind"]: x for x in o1["lessons"]}
        check("教训落库：本地复算的立刻生效，AI 单条反例只记候补（防污染）",
              kinds_o1.get("buffer", {}).get("status") == "active" and
              "动收入前先算清" in kinds_o1.get("buffer", {}).get("rule", "") and
              kinds_o1.get("market", {}).get("status") == "candidate" and
              kinds_o1.get("market", {}).get("n") == 1 and
              "不算证据" in kinds_o1.get("market", {}).get("rule", ""), o1["lessons"])
        check("第一题生成时教训库还是空的：提示词里没有「教训」补丁",
              "以前从反例里总结的教训" not in (user_o(c_first) if c_first else ""), user_o(c_first)[-160:] if c_first else "")

        # 2b) 第二题：候补教训先不注入；同类反例再撞到一次 → 转正生效
        n_hunt_before = st_o["hunt"]
        await ask_o(L_Q2)
        c2 = [b for b in seen_o if "只做一件事：先定结论" in sys_o(b)][-1]
        c2_user = user_o(c2)
        lessons2 = await page.evaluate("() => NLLoop.list().map(l => ({kind:l.kind, status:l.status, conf:l.conf, n:l.n}))")
        k2 = {x["kind"]: x for x in lessons2}
        check("候补教训不写进提示词；已生效的教训会带上（同类题先别踩同样的坑）",
              "以前从反例里总结的教训" in c2_user and "动收入前先算清" in c2_user and
              "不算证据" not in c2_user, c2_user[-220:])
        check("同一类反例在第二个不同问题上再撞到 → 候补转正生效",
              k2.get("market", {}).get("status") == "active" and k2.get("market", {}).get("n", 0) >= 2,
              lessons2)

        # 2c) 第三题：转正后的教训写进第 1 步生成提示词
        await ask_o(L_Q3)
        c3 = [b for b in seen_o if "只做一件事：先定结论" in sys_o(b)][-1]
        c3_user = user_o(c3)
        check("转正后的教训写进下一次生成提示词（市场类反例教训已注入）",
              "以前从反例里总结的教训" in c3_user and "「半年回本」「别人都赚」不算证据" in c3_user,
              c3_user[-260:])

        # 2d) 教训库界面：暂停 / 删除按钮可用
        ui_lib = await page.evaluate("""() => ({
          summary: (document.querySelector('#secLoop .loop__lib summary') || {}).textContent || '',
          items: document.querySelectorAll('#secLoop .loop__item--lib').length,
          toggle: document.querySelectorAll('#secLoop [data-action="loopToggle"]').length,
          del: document.querySelectorAll('#secLoop [data-action="loopDel"]').length
        })""")
        check("教训库可展开：每条都能暂停 / 删除", "教训库" in ui_lib["summary"] and ui_lib["items"] >= 3 and
              ui_lib["toggle"] == ui_lib["items"] and ui_lib["del"] == ui_lib["items"], ui_lib)
        await page.evaluate("() => { const b = document.querySelector('#secLoop [data-action=\"loopToggle\"]'); if (b) b.click(); }")
        await page.wait_for_timeout(200)
        paused_n = await page.evaluate("() => NLLoop.list().filter(l => l.status === 'paused').length")
        items_after_toggle = await page.evaluate("() => document.querySelectorAll('#secLoop .loop__item--lib').length")
        await page.evaluate("() => { const b = document.querySelector('#secLoop [data-action=\"loopDel\"]'); if (b) b.click(); }")
        await page.wait_for_timeout(200)
        after_del = await page.evaluate("() => ({n: NLLoop.list().length, items: document.querySelectorAll('#secLoop .loop__item--lib').length})")
        check("教训库按钮生效：点「暂停」状态变暂停，点「删除」条数减少",
              paused_n >= 1 and items_after_toggle >= 3 and after_del["n"] <= len(lessons2) - 1 and after_del["items"] == after_del["n"],
              (paused_n, items_after_toggle, after_del, len(lessons2)))

        # 2e) 关掉「反例审查」开关：重题不再多调一次 AI 找反例
        h_before = st_o["hunt"]
        n_before = len([b for b in seen_o if "只做一件事：先定结论" in sys_o(b)])
        await page.evaluate("""() => {
          const k = 'nailiang_settings_v1'; const o = JSON.parse(localStorage.getItem(k) || '{}');
          o.counter = false; localStorage.setItem(k, JSON.stringify(o));
        }""")
        await page.reload(wait_until="load")
        await page.wait_for_timeout(400)
        await ask_o(L_Q4)
        c4 = [b for b in seen_o if "只做一件事：先定结论" in sys_o(b)][n_before:]
        check("关掉反例审查开关：不再调 AI 反例审查员，其余步骤照常",
              st_o["hunt"] == h_before and len(c4) == 2, (st_o["hunt"] - h_before, len(c4)))
        check("[O] 全程无控制台报错 / CSP 违规",
              len(logs) == 0 and len(await page.evaluate("() => window.__csp || []")) == 0, (logs[:3], await page.evaluate("() => window.__csp || []")))
        await ctx.close()

        # ---------- P. 页面级重构：合并 / 换路 / 重推 / 人生账 / 联网搜索 / 对弈 ----------
        print("\n[P] 页面级重构：全局合并 / 推演换路 / 试算重推 / 人生账补充 / 联网搜索 / 对弈内嵌")
        ctx, page, logs, reqs = await new_page(browser, DESKTOP)
        web = {"hits": 0, "ok": True}

        async def _web_route(route):
            web["hits"] += 1
            url = route.request.url
            if not web["ok"]:
                await route.abort()
                return
            if "zh.wikipedia.org" in url:
                body = {"query": {"search": [
                    {"title": "自由职业者的现金流管理", "snippet": "离职创业前通常需要准备 6 到 12 个月的生活费，客户不稳定时更要留足现金缓冲。"},
                    {"title": "副业转全职的常见失败原因", "snippet": "没有稳定客户就辞职，是很多人失败的直接原因。"},
                ]}}
            elif "api.duckduckgo.com" in url:
                body = {"Heading": "Freelance", "AbstractText": "自由职业者需要自己承担收入波动和社保成本。", "RelatedTopics": [
                    {"Text": "Freelance survival: build a cash buffer before quitting your job.", "FirstURL": "https://duckduckgo.com/Freelance"},
                ]}
            else:
                body = {"hits": [
                    {"title": "Ask HN: Should I quit my job to freelance?", "url": "https://news.ycombinator.com/item?id=123",
                     "story_text": "I have six months of savings and no stable clients yet."},
                ]}
            await route.fulfill(status=200, content_type="application/json", body=json.dumps(body, ensure_ascii=False))

        await page.route("https://zh.wikipedia.org/**", _web_route)
        await page.route("https://api.duckduckgo.com/**", _web_route)
        await page.route("https://hn.algolia.com/**", _web_route)
        ai_plan = {"calls": 0, "body": None}

        async def _ai_route(route):
            ai_plan["calls"] += 1
            ai_plan["body"] = json.loads(route.request.post_data or "{}")
            plan_txt = json.dumps({
                "brief": "辞职做自由职业前的现金与客户验证",
                "queries": [
                    {"label": "核心", "q": "裸辞 自由职业 存款"},
                    {"label": "同向", "q": "副业试单 转全职 经验"},
                    {"label": "对立面", "q": "裸辞 创业 失败 教训"},
                ],
            }, ensure_ascii=False)
            await route.fulfill(status=200, content_type="application/json", body=json.dumps({
                "choices": [{"message": {"content": plan_txt}}]
            }, ensure_ascii=False))

        await page.route("https://api.deepseek.com/**", _ai_route)
        await page.goto(base, wait_until="load")
        await page.wait_for_timeout(300)
        await page.fill("#promptInput", "我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。")
        await page.evaluate("() => document.getElementById('promptInput').blur()")
        await page.click('[data-action="start"]')
        await wait_verdict(page)
        await page.wait_for_timeout(1200)

        st = await page.evaluate("""() => ({
          secOrder: [...document.querySelectorAll('#resultContent > .rsec')].map(s => s.id),
          globalBlocks: [...document.querySelectorAll('#globalSummary > .gblock')].map(s => s.id),
          simBlocks: [...document.querySelectorAll('#secSim > .gblock')].map(s => s.id),
          dividerCount: document.querySelectorAll('#kernelDivider').length,
          hasFab: !!document.getElementById('fabNav'),
          scrollable: document.getElementById('resultContent').scrollHeight > document.getElementById('resultContent').clientHeight,
          simItems: document.querySelectorAll('#simFocus .sim-pick__item').length
        })""")
        order_p = [x for x in st["secOrder"] if x != "secShop"]
        check("页面级合并：5 个模块 + 试算补充收进「全局总结」，三情景 / 往后看 / 对弈收进「推演与对弈」",
              order_p[:4] == ["secReport", "secSim", "secLife", "secLoop"] and
              st["globalBlocks"] == ["secProb", "secRadar", "secSignals", "secSens", "secInsight", "secTune"] and
              st["simBlocks"] == ["secScenario", "secChain", "chessBlock"] and st["dividerCount"] == 1, st)
        check("去掉右侧目录后结果直接上下滚动，旧目录节点不再存在",
              not st["hasFab"] and st["scrollable"] and st["simItems"] >= 2, st)

        ui = await page.evaluate("""() => {
          const cs = e => getComputedStyle(e);
          const before = e => getComputedStyle(e, '::before');
          const cv = document.createElement('canvas'); cv.width = cv.height = 1;
          const cx = cv.getContext('2d');
          const rgbOf = c => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return 'rgb(' + d[0] + ', ' + d[1] + ', ' + d[2] + ')'; };
          const rc = document.getElementById('resultContent');
          const rsec = document.getElementById('secSim');
          const gblock = document.getElementById('secRadar');
          const title = rsec.querySelector('.rsec__title');
          const pill = document.querySelector('#simFocus .sim-pick__item.is-active');
          const tab = document.querySelector('#pane-scenario .scen-tab.is-active');
          const fold = document.querySelector('#pane-insight .viz-fold');
          const sum = fold ? fold.querySelector('summary') : null;
          const vp = document.querySelector('#verdictCard .verdict__path');
          const why = document.querySelector('#verdictCard .verdict__why li');
          const ac = (cs(rc).getPropertyValue('--v20-ac') || '').trim();
          return {
            rsecBorder: parseFloat(cs(rsec).borderTopWidth) + parseFloat(cs(rsec).borderLeftWidth),
            rsecBg: cs(rsec).backgroundColor,
            gTop: parseFloat(cs(gblock).borderTopWidth),
            titleNo: before(title).content, titleFs: parseFloat(cs(title).fontSize),
            pillBg: cs(pill).backgroundColor, pillColor: cs(pill).color, pillRadius: cs(pill).borderTopLeftRadius,
            acRgb: rgbOf(ac),
            tabBg: tab ? cs(tab).backgroundColor : '', tabRadius: tab ? cs(tab).borderTopLeftRadius : '',
            foldBg: fold ? cs(fold).backgroundColor : '', foldLeft: fold ? parseFloat(cs(fold).borderLeftWidth) : -1,
            sumBorder: sum ? parseFloat(cs(sum).borderTopWidth) : -1, sumBg: sum ? cs(sum).backgroundColor : '',
            vpFont: vp ? parseFloat(cs(vp).fontSize) : 0, vpFF: vp ? cs(vp).fontFamily : '',
            whyNo: why ? before(why).content : ''
          };
        }""")
        check("界面融合：大节不再套卡片（无边框、无底色），模块之间只用一条细线分隔",
              ui["rsecBorder"] == 0 and ui["rsecBg"] == "rgba(0, 0, 0, 0)" and ui["gTop"] == 1, ui)
        check("界面融合：大节标题带序号徽标且字号够大",
              "counter" in ui["titleNo"] and ui["titleFs"] >= 18, (ui["titleNo"], ui["titleFs"]))
        check("界面融合：路径与三情景共用同一种实心强调色胶囊（选中态一致）",
              ui["pillBg"] == ui["acRgb"] and ui["pillRadius"] == "999px" and
              ui["tabBg"] == ui["pillBg"] and ui["tabRadius"] == ui["pillRadius"], ui)
        check("界面融合：折叠收成细线一行不再套盒，结论主句放大用衬线、理由自动编号",
              ui["foldBg"] == "rgba(0, 0, 0, 0)" and ui["foldLeft"] == 0 and ui["sumBorder"] == 0 and
              ui["sumBg"] == "rgba(0, 0, 0, 0)" and ui["vpFont"] >= 26 and "serif" in ui["vpFF"].lower() and
              "counter" in ui["whyNo"] and "why" in ui["whyNo"], ui)

        before = await page.evaluate("""() => ({
          active: document.querySelector('#simFocus .sim-pick__item.is-active b').textContent,
          scen: document.getElementById('pane-scenario').innerText,
          chain: document.getElementById('pane-chain').innerText
        })""")
        await page.evaluate("() => document.querySelectorAll('#simFocus .sim-pick__item')[1].click()")
        await page.wait_for_timeout(300)
        after = await page.evaluate("""() => ({
          active: document.querySelector('#simFocus .sim-pick__item.is-active b').textContent,
          scen: document.getElementById('pane-scenario').innerText,
          chain: document.getElementById('pane-chain').innerText,
          scope: (document.querySelector('#pane-scenario .scen-scope') || {}).innerText || ''
        })""")
        check("选另一条路：三情景与往后看同步换成这条路，并标明看的是哪条路",
              after["active"] != before["active"] and "看这条路的三种局面" in after["scope"] and
              after["active"] in after["scope"] and after["chain"] != before["chain"] and len(after["scen"]) > 50,
              (after["active"], after["scope"]))

        await page.evaluate("""() => {
          const s = document.getElementById('secScenario');
          if (s.classList.contains('is-quiet')){
            const b = s.querySelector('[data-action="triageToggle"]');
            if (b) b.click();
          }
        }""")
        await page.wait_for_timeout(200)
        tabs0 = await page.evaluate("""() => ({
          n: document.querySelectorAll('#pane-scenario .scen-tab').length,
          active: (document.querySelector('#pane-scenario .scen-tab.is-active span') || {}).textContent || '',
          shown: [...document.querySelectorAll('#pane-scenario .scen')].filter(x => x.offsetParent !== null).length
        })""")
        await page.evaluate("() => document.querySelectorAll('#pane-scenario .scen-tab')[0].click()")
        await page.wait_for_timeout(250)
        tabs1 = await page.evaluate("""() => ({
          active: (document.querySelector('#pane-scenario .scen-tab.is-active span') || {}).textContent || '',
          shown: [...document.querySelectorAll('#pane-scenario .scen')].filter(x => x.offsetParent !== null).length,
          text: (document.querySelector('#pane-scenario .scen.is-active') || {}).innerText || ''
        })""")
        check("三情景改成标签切换：默认露中性，同一时间只展开一格，点乐观切过去",
              tabs0["n"] == 3 and tabs0["shown"] == 1 and tabs0["active"] == "中性" and
              tabs1["shown"] == 1 and tabs1["active"] == "乐观" and len(tabs1["text"]) > 30,
              (tabs0, tabs1))

        tune_closed = await page.evaluate("() => { const s = document.getElementById('secTune'); const p = document.getElementById('pane-tune'); return !s.open && !p.checkVisibility() && s.offsetHeight < 120; }")
        check("试算与补充默认收起，不占半屏", tune_closed, tune_closed)
        await page.evaluate("() => { document.getElementById('secTune').open = true; }")
        await page.evaluate("() => document.querySelector('[data-action=\"tuneAddVar\"]').click()")
        await page.wait_for_timeout(200)
        await page.fill('#pane-tune [data-tune-var="name"]', "每月固定开销")
        await page.fill('#pane-tune [data-tune-var="value"]', "6500 元")
        await page.fill('#tuneNote', "手上 8 万，已经接过两单小活。")
        await page.evaluate("() => { window.__oldReport = document.getElementById('pane-report').firstChild; document.querySelector('[data-action=\"tuneRerun\"]').click(); }")
        await page.wait_for_function("() => window.__oldReport && window.__oldReport.parentNode === null && document.querySelector('.tune__ok')", timeout=30000)
        await page.wait_for_timeout(800)
        tu = await page.evaluate("""() => ({
          name: (document.querySelector('#pane-tune [data-tune-var="name"]') || {}).value || '',
          val: (document.querySelector('#pane-tune [data-tune-var="value"]') || {}).value || '',
          note: (document.getElementById('tuneNote') || {}).value || '',
          ok: (document.querySelector('.tune__ok') || {}).textContent || '',
          verdict: document.getElementById('verdictCard').innerText.slice(0, 40)
        })""")
        check("自定义变量 + 补充说明改完一键重推：结论重新渲染，补充内容保留",
              tu["name"] == "每月固定开销" and tu["val"] == "6500 元" and "两单小活" in tu["note"] and
              "已带上" in tu["ok"] and len(tu["verdict"]) > 0, tu)

        life0 = await page.evaluate("""() => ({
          all: document.querySelectorAll('#pane-life .life__list:not(.life__list--all) > .life__row').length,
          shown: [...document.querySelectorAll('#pane-life .life__list:not(.life__list--all) > .life__row')].filter(x => x.offsetParent !== null).length,
          btn: (document.querySelector('#pane-life .life__morebtn') || {}).textContent || ''
        })""")
        await page.evaluate("() => document.querySelector('#pane-life .life__morebtn').click()")
        await page.wait_for_timeout(200)
        life1 = await page.evaluate("() => [...document.querySelectorAll('#pane-life .life__list:not(.life__list--all) > .life__row')].filter(x => x.offsetParent !== null).length")
        check("人生账默认只摆前 4 笔大账，点「展开全部」再摊开整张列表",
              life0["all"] >= 10 and life0["shown"] == 4 and "展开全部" in life0["btn"] and life1 == life0["all"], (life0, life1))

        l0 = await page.evaluate("() => document.querySelector('#pane-life .life__stat--wide').innerText")
        await page.evaluate("() => document.querySelector('[data-action=\"lifeAddOpen\"]').click()")
        await page.wait_for_timeout(200)
        await page.fill("#lifeCFName", "测试留学保证金")
        await page.fill("#lifeCFLo", "1000")
        await page.fill("#lifeCFHi", "1000")
        await page.fill("#lifeCFP", "99")
        await page.fill("#lifeCFNote", "按四年本科粗估")
        await page.evaluate("() => document.querySelector('[data-action=\"lifeSave\"]').click()")
        await page.wait_for_timeout(500)
        l1 = await page.evaluate("""() => ({
          stat: document.querySelector('#pane-life .life__stat--wide').innerText,
          rows: [...document.querySelectorAll('#lifeMine .life__mine-row')].map(x => x.innerText),
          api: NLLife.customList().map(x => ({id:x.id, t:x.t, lo:x.lo, hi:x.hi})),
          stored: JSON.parse(localStorage.getItem('nailiang_life_custom_v1') || '[]').length
        })""")
        check("人生账手动添加大项：落库、带「手动补充」标，并自动并进总账",
              len(l1["rows"]) == 1 and "测试留学保证金" in l1["rows"][0] and "手动补充" in l1["rows"][0] and
              len(l1["api"]) == 1 and l1["stat"] != l0 and l1["stored"] == 1, (l1["rows"], l1["api"]))
        await page.evaluate("() => document.querySelector('#lifeMine [data-action=\"lifeEdit\"]').click()")
        await page.wait_for_timeout(200)
        await page.fill("#lifeCFName", "改过的留学保证金")
        await page.fill("#lifeCFLo", "1200")
        await page.fill("#lifeCFHi", "1500")
        await page.evaluate("() => document.querySelector('[data-action=\"lifeSave\"]').click()")
        await page.wait_for_timeout(400)
        l2 = await page.evaluate("""() => ({ rows: [...document.querySelectorAll('#lifeMine .life__mine-row')].map(x => x.innerText), api: NLLife.customList() })""")
        check("人生账修改已补充的大项：原条目更新且总账重算",
              len(l2["api"]) == 1 and l2["api"][0]["t"] == "改过的留学保证金" and l2["api"][0]["lo"] == 1200 and
              l2["api"][0]["hi"] == 1500 and "1200–1500" in l2["rows"][0], l2["rows"])
        await page.evaluate("() => document.querySelector('#lifeMine [data-action=\"lifeDel\"]').click()")
        await page.wait_for_timeout(400)
        l3 = await page.evaluate("""() => ({ rows: document.querySelectorAll('#lifeMine .life__mine-row').length, api: NLLife.customList().length, empty: (document.querySelector('#lifeMine .life__mine-empty') || {}).textContent || '' })""")
        check("人生账删除补充项：列表清空并回到空态提示", l3["rows"] == 0 and l3["api"] == 0 and "还没有" in l3["empty"], l3)

        await page.evaluate("() => document.querySelector('[data-action=\"loopWebSearch\"]').click()")
        await page.wait_for_function("() => document.querySelectorAll('#secLoop .loop__webres-item').length > 0", timeout=15000)
        await page.wait_for_timeout(300)
        ws = await page.evaluate("""() => ({
          items: [...document.querySelectorAll('#secLoop .loop__webres-item')].map(x => x.innerText.slice(0, 60)),
          q: (document.querySelector('#secLoop .loop__webq') || {}).textContent || '',
          links: [...document.querySelectorAll('#secLoop .loop__weblinks a')].map(a => [a.textContent, a.getAttribute('target'), a.getAttribute('rel')])
        })""")
        check("反例联网搜索：并行查维基 / DuckDuckGo / HN，汇总结果并标出来源",
              web["hits"] >= 3 and len(ws["items"]) >= 3 and "搜的是" in ws["q"] and
              any("维基百科" in x for x in ws["items"]) and any("Hacker News" in x for x in ws["items"]), (web, ws))
        check("联网搜索结果都是新窗口外链，带 noopener，并给出必应 / 百度手工搜索入口",
              len(ws["links"]) == 2 and all(x[1] == "_blank" and "noopener" in (x[2] or "") for x in ws["links"]), ws["links"])
        qs0 = await page.evaluate("""() => ({
          tag: (document.querySelector('#secLoop .loop__qplan-tag') || {}).textContent || '',
          chips: [...document.querySelectorAll('#secLoop .loop__qchip')].map(x => x.textContent),
          plan: NLLoop.webQueryPlan('我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。', null)
        })""")
        check("没填 Key 也先本地提炼成 3 组短搜索词（核心 / 同向 / 对立面），不再拿整段原话去搜",
              "提炼的搜索词" in qs0["tag"] and len(qs0["chips"]) == 3 and
              any("核心" in x and "8万存款" in x for x in qs0["chips"]) and
              any("对立面" in x and "失败" in x for x in qs0["chips"]) and
              all(len(x["q"]) <= 30 for x in qs0["plan"]["queries"]) and
              all(x["q"] != "我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。" for x in qs0["plan"]["queries"]),
              (qs0["tag"], qs0["chips"]))

        # 填了 Key：先让 AI 精简出核心词与对立面，再用 AI 给的词去搜
        await page.evaluate("""() => localStorage.setItem('nailiang_settings_v1', JSON.stringify({baseUrl:'https://api.deepseek.com/v1', apiKey:'sk-test', model:'deepseek-flash'}))""")
        await page.evaluate("() => document.querySelector('[data-action=\"loopWebSearch\"]').click()")
        await page.wait_for_function("() => { const el = document.querySelector('#secLoop .loop__qplan-tag'); return !!el && el.textContent.indexOf('AI') >= 0 && document.querySelectorAll('#secLoop .loop__webres-item').length > 0; }", timeout=15000)
        ai_res = await page.evaluate("""() => ({
          tag: (document.querySelector('#secLoop .loop__qplan-tag') || {}).textContent || '',
          chips: [...document.querySelectorAll('#secLoop .loop__qchip')].map(x => x.textContent),
          brief: (document.querySelector('#secLoop .loop__qplan-brief') || {}).textContent || ''
        })""")
        ai_sys = "\n".join(m.get("content", "") for m in (ai_plan["body"] or {}).get("messages", []) if m.get("role") == "system")
        check("填了 Key 时先请 AI 精简搜索词：要求 3 组短词并覆盖对立面，关闭思考省钱",
              ai_plan["calls"] == 1 and "对立面" in ai_sys and "4 到 16 个字" in ai_sys and
              (ai_plan["body"] or {}).get("thinking") == {"type": "disabled"} and
              "AI 提炼" in ai_res["tag"] and len(ai_res["chips"]) == 3 and
              any("裸辞 自由职业" in x for x in ai_res["chips"]) and
              any("对立面" in x and "失败 教训" in x for x in ai_res["chips"]) and
              "现金" in ai_res["brief"],
              (ai_plan["calls"], ai_res, ai_sys[:80]))

        web["ok"] = False
        await page.evaluate("() => document.querySelector('[data-action=\"loopWebSearch\"]').click()")
        await page.wait_for_function("() => !document.querySelector('#secLoop .loop__webres-item') && document.querySelector('#secLoop .loop__none')", timeout=15000)
        await page.wait_for_timeout(300)
        wf = await page.evaluate("""() => ({ none: (document.querySelector('#secLoop .loop__none') || {}).textContent || '', btn: (document.querySelector('#secLoop [data-action=\"loopWebSearch\"]') || {}).textContent || '' })""")
        check("联网搜索全部失败时给出中文兜底和手工搜索链接，按钮可重试",
              len(wf["none"]) > 4 and "搜索类似案例" in wf["btn"], wf)
        logs.clear()

        chess0 = await page.evaluate("""() => ({
          collapsed: document.getElementById('chessBlock').classList.contains('is-collapsed'),
          display: getComputedStyle(document.querySelector('#chessBlock .chess-embed')).display,
          openBtn: !!document.querySelector('#chessOpenBtn')
        })""")
        check("棋盘默认收成一条入口，不先摊开占半屏", chess0["collapsed"] and chess0["display"] == "none" and chess0["openBtn"], chess0)
        await page.evaluate("() => document.querySelector('#view-result [data-action=\"openChess\"]').click()")
        await page.wait_for_timeout(500)
        ch = await page.evaluate("""() => {
          const r = document.getElementById('chessBlock').getBoundingClientRect();
          return {
            view: document.querySelector('.view.active').id,
            visible: r.top < innerHeight && r.bottom > 0,
            dockPos: getComputedStyle(document.getElementById('chessDock')).position,
            feedOver: getComputedStyle(document.getElementById('chessFeed')).overflowY,
            scrollTop: document.getElementById('resultContent').scrollTop
          };
        }""")
        check("对弈并进「推演与对弈」：点入口不再切页，直接滚到棋盘，棋盘随文档流展开",
              ch["view"] == "view-result" and ch["visible"] and ch["dockPos"] == "static" and
              ch["feedOver"] == "visible" and ch["scrollTop"] > 0, ch)

        await page.set_viewport_size({"width": 320, "height": 700})
        await page.wait_for_timeout(400)
        ov = await page.evaluate("""() => ({ doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, rc: document.getElementById('resultContent').scrollWidth - document.getElementById('resultContent').clientWidth })""")
        check("320px 窄屏合并后的页面与结果区都不横向溢出", ov["doc"] <= 1 and ov["rc"] <= 1, ov)
        csp = await page.evaluate("() => window.__csp")
        check("[P] 全程无控制台报错 / CSP 违规", len(logs) == 0 and len(csp) == 0, (logs[:3], csp[:3]))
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
