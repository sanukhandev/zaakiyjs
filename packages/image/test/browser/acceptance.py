#!/usr/bin/env python3
"""Real compiled image fixture, responsive decoding and layout evidence."""
import json
import struct
import subprocess
import time
import urllib.request
import zlib
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[4]
FIXTURE = Path(__file__).resolve().parent / "fixture"
CONFIG = "packages/image/test/browser/vite.config.ts"
PORT = 4197

def png_chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

def generate():
    width, height = 640, 480
    row = bytes([0]) + bytes((x % 256 for x in range(width * 3)))
    png = b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
    png += png_chunk(b"IDAT", zlib.compress(row * height)) + png_chunk(b"IEND", b"")
    path = FIXTURE / "src/assets/images/hero.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)

def main():
    generate()
    subprocess.run(["pnpm", "exec", "vite", "build", "--config", CONFIG], cwd=ROOT, check=True)
    preview = subprocess.Popen(["pnpm", "exec", "vite", "preview", "--config", CONFIG,
        "--host", "127.0.0.1", "--port", str(PORT), "--strictPort"], cwd=ROOT)
    url = f"http://127.0.0.1:{PORT}/"
    try:
        for _ in range(100):
            if preview.poll() is not None:
                raise RuntimeError("Image preview exited")
            try:
                with urllib.request.urlopen(url, timeout=1) as response:
                    if response.status == 200:
                        break
            except Exception:
                time.sleep(0.25)
        else:
            raise RuntimeError("Image preview not ready")
        with sync_playwright() as p:
            for engine in ("chromium", "firefox", "webkit"):
                browser = getattr(p, engine).launch()
                page = browser.new_page(viewport={"width": 800, "height": 600}, device_scale_factor=1)
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.add_init_script("""window.imageMetrics = { lcp: null, cls: null };
                    if (PerformanceObserver.supportedEntryTypes.includes('largest-contentful-paint')) {
                      new PerformanceObserver(list => { for (const e of list.getEntries()) window.imageMetrics.lcp=e.startTime; }).observe({type:'largest-contentful-paint',buffered:true});
                    }
                    if (PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
                      window.imageMetrics.cls=0;
                      new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.imageMetrics.cls+=e.value; }).observe({type:'layout-shift',buffered:true});
                    }""")
                try:
                    page.goto(url, wait_until="networkidle")
                    hero = page.get_by_role("img", name="Hero photograph")
                    lazy = page.get_by_role("img", name="Below fold photograph")
                    expect(hero).to_have_attribute("loading", "eager")
                    expect(hero).to_have_attribute("fetchpriority", "high")
                    expect(hero).to_have_attribute("width", "640")
                    expect(hero).to_have_attribute("height", "480")
                    expect(lazy).to_have_attribute("loading", "lazy")
                    page.wait_for_function("document.querySelector('img').complete && document.querySelector('img').naturalWidth > 0")
                    result = hero.evaluate("""img => ({ currentSrc: img.currentSrc,
                      width: img.getBoundingClientRect().width, height: img.getBoundingClientRect().height,
                      variants: [...img.parentElement.querySelectorAll('source')].map(s => s.srcset),
                      transfer: performance.getEntriesByName(img.currentSrc).map(e => e.transferSize) })""")
                    assert "/assets/images/" in result["currentSrc"], result
                    assert result["width"] == 320 and result["height"] == 240, result
                    assert len(result["variants"]) == 2, result
                    assert any(result["currentSrc"].endswith(candidate.split(" ")[0])
                               for source in result["variants"] for candidate in source.split(", ")), result
                    lazy.scroll_into_view_if_needed()
                    page.wait_for_function("[...document.images].every(img => img.complete && img.naturalWidth > 0)")
                    metrics = page.evaluate("window.imageMetrics")
                    if metrics["cls"] is not None:
                        assert metrics["cls"] < 0.1, metrics
                    print(json.dumps({"browser": engine, **result, **metrics}))
                    page.evaluate("window.__disposeImage()")
                    expect(page.locator("picture")).to_have_count(0)
                    assert not errors, errors
                finally:
                    browser.close()
    finally:
        preview.terminate()
        try:
            preview.wait(timeout=5)
        except subprocess.TimeoutExpired:
            preview.kill()

if __name__ == "__main__":
    main()
