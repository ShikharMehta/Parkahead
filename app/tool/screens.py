"""Walks the web build of the app against the demo server and screenshots each screen.

Expects the demo server (npm run demo) on http://localhost:8787 serving the
web build at /app/. Screenshots go to ./screens and, base64-encoded, to stdout
so they can be read from the CI log.
"""
import asyncio
import base64
import os
import sys

from playwright.async_api import async_playwright

BASE = os.environ.get("PARKAHEAD_URL", "http://localhost:8787")
OUT = "screens"


async def tap(page, name):
    await page.get_by_role("button", name=name).first.click()
    await page.wait_for_timeout(1500)


async def main():
    os.makedirs(OUT, exist_ok=True)
    shots = []
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        page.on("console", lambda m: print("console:", m.text) if m.type == "error" else None)

        async def shot(name):
            path = f"{OUT}/{name}.png"
            await page.screenshot(path=path)
            shots.append(path)

        await page.goto(f"{BASE}/app/")
        await page.wait_for_timeout(6000)
        # Turn on Flutter's accessibility tree so buttons can be found by name.
        await page.evaluate("document.querySelector('flt-semantics-placeholder')?.click()")
        await page.wait_for_timeout(1500)
        await shot("1-home")

        await tap(page, "Book a space")
        field = page.get_by_role("textbox").first
        await field.click()
        await page.keyboard.type("UP16AB1234")
        await page.wait_for_timeout(800)
        await shot("2-book")

        await page.get_by_role("button", name="Pay").first.click()
        await page.wait_for_timeout(3000)
        await shot("3-ticket")

        await page.mouse.wheel(0, 900)
        await page.wait_for_timeout(800)
        await shot("4-ticket-receipt")

        # The mall's camera reads the plate: the ticket should switch to "Parked".
        await page.request.post(f"{BASE}/mock-mall/anpr", data={"plate": "UP16AB1234", "direction": "entry"})
        await page.mouse.wheel(0, -900)
        await page.wait_for_timeout(6500)
        await shot("5-ticket-parked")

        await page.go_back()
        await page.wait_for_timeout(500)
        await page.goto(f"{BASE}/app/")
        await page.wait_for_timeout(6000)
        await page.evaluate("document.querySelector('flt-semantics-placeholder')?.click()")
        await page.wait_for_timeout(1500)
        await shot("6-home-with-ticket")
        await browser.close()

    for path in shots:
        data = base64.b64encode(open(path, "rb").read()).decode()
        name = os.path.basename(path)
        for i in range(0, len(data), 4000):
            print(f"SCREEN {name} {data[i:i + 4000]}")
    print(f"Captured {len(shots)} screens", file=sys.stderr)


asyncio.run(main())
