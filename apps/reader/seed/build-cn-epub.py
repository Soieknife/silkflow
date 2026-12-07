"""Builds a small Chinese EPUB (朱自清散文) from Wikisource text.

Used only for demo seed data. Run from `apps/reader`:
    python seed/build-cn-epub.py
"""
import io
import json
import os
import re
import urllib.parse
import urllib.request
import zipfile

from lxml import html as LH
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join("seed", "epubs", "zhuyi-prose.epub")
COVER = os.path.join("seed", "epubs", "zhuyi-prose-cover.jpg")
ESSAYS = [("背影", "背影", "1925"), ("荷塘月色", "荷塘月色", "1927"), ("匆匆", "匆匆", "1922")]
TITLE = "朱自清散文选"
AUTHOR = "朱自清"

USER_AGENT = "SilkFlowSeed/1.0 (demo; contact: hello@silkflow.app)"


def fetch_essay(page: str) -> list[str]:
    url = (
        "https://zh.wikisource.org/w/api.php?action=parse&format=json&prop=text&page="
        + urllib.parse.quote(page)
        + "&formatversion=2&variant=zh-hans"
    )
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=40) as response:
        payload = json.load(response)
    doc = LH.fromstring(payload["parse"]["text"])
    for bad in doc.xpath(
        "//table|//div[contains(@class,'ws-header')]|//div[contains(@class,'noprint')]"
        "|//style|//script"
    ):
        bad.drop_tree()
    paragraphs = []
    skip_markers = ("公有领域", "Public domain", "版权期限", "这部作品", "此作品")
    for node in doc.xpath("//p"):
        text = node.text_content().replace("\u200b", "").strip()
        text = re.sub(r"\s+", " ", text)
        if any(marker in text for marker in skip_markers):
            continue
        if len(text) > 10:
            paragraphs.append(text)
    return paragraphs


def escape(text: str) -> str:
    return (
        text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
    )


def font(size: int):
    for path in ("C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simsun.ttc"):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def make_cover() -> None:
    width, height = 1200, 1600
    image = Image.new("RGB", (width, height), (46, 92, 79))
    draw = ImageDraw.Draw(image)
    draw.rectangle([90, 120, 1110, 120 + 2], fill=(214, 227, 216))
    draw.text((110, 220), TITLE, font=font(110), fill=(247, 245, 240))
    draw.text((110, 380), AUTHOR, font=font(52), fill=(214, 227, 216))
    draw.text((110, 1420), "SilkFlow · 云上书房", font=font(34), fill=(190, 210, 196))
    image.save(COVER, "JPEG", quality=88)


def build() -> None:
    make_cover()
    chapters = []
    for slug, label, year in ESSAYS:
        paragraphs = fetch_essay(slug)
        if not paragraphs:
            raise RuntimeError(f"no text for {slug}")
        chapters.append((slug, label, year, paragraphs))
        print(f"{slug}: {len(paragraphs)} paragraphs")

    with zipfile.ZipFile(OUT, "w") as archive:
        archive.writestr(
            "mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED
        )
        archive.writestr(
            "META-INF/container.xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>""",
        )

        manifest_items = [
            '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
            '<item id="css" href="style.css" media-type="text/css"/>',
            '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>',
            '<item id="cover-image" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>',
        ]
        spine_items = ['<itemref idref="cover"/>']
        for index, (slug, label, year, paragraphs) in enumerate(chapters, start=1):
            file_name = f"text/{index:02d}-{index}.xhtml"
            body = "\n".join(f"<p>{escape(p)}</p>" for p in paragraphs)
            archive.writestr(
                f"OEBPS/{file_name}",
                f"""<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-Hans" lang="zh-Hans">
<head><title>{escape(label)}</title><link rel="stylesheet" type="text/css" href="../style.css"/></head>
<body>
<h1>{escape(label)}</h1>
<p class="meta">朱自清 · {year}</p>
{body}
</body>
</html>""",
            )
            manifest_items.append(
                f'<item id="ch{index}" href="{file_name}" media-type="application/xhtml+xml"/>'
            )
            spine_items.append(f'<itemref idref="ch{index}"/>')

        archive.writestr(
            "OEBPS/style.css",
            """@charset "utf-8";
body { font-family: "Songti SC", "Noto Serif CJK SC", serif; line-height: 1.9; margin: 0 4%; }
h1 { font-size: 1.6em; font-weight: 600; margin: 1.6em 0 0.4em; }
p { text-indent: 2em; margin: 0 0 0.9em; text-align: justify; }
p.meta { text-indent: 0; color: #7a6a55; font-size: 0.82em; margin-bottom: 1.6em; }
""",
        )

        archive.writestr(
            "OEBPS/cover.xhtml",
            """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-Hans" lang="zh-Hans">
<head><title>封面</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body class="cover"><div><img src="images/cover.jpg" alt="封面"/></div></body>
</html>""",
        )

        nav_items = "\n".join(
            f'<li><a href="text/{i:02d}-{i}.xhtml">{escape(label)}</a></li>'
            for i, (_, label, _, _) in enumerate(chapters, start=1)
        )
        archive.writestr(
            "OEBPS/nav.xhtml",
            f"""<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"
      xml:lang="zh-Hans" lang="zh-Hans">
<head><title>目录</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
<nav epub:type="toc" id="toc"><h1>目录</h1><ol>
{nav_items}
</ol></nav>
</body>
</html>""",
        )

        archive.writestr(
            "OEBPS/content.opf",
            f"""<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="zh-Hans">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">silkflow-demo-zhuyi-prose</dc:identifier>
    <dc:title>{escape(TITLE)}</dc:title>
    <dc:creator>{escape(AUTHOR)}</dc:creator>
    <dc:language>zh</dc:language>
    <dc:publisher>SilkFlow 演示书库</dc:publisher>
    <dc:source>https://zh.wikisource.org/</dc:source>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
    {' '.join(manifest_items)}
  </manifest>
  <spine>
    {' '.join(spine_items)}
  </spine>
</package>""",
        )

        with open(COVER, "rb") as handle:
            archive.writestr("OEBPS/images/cover.jpg", handle.read())

    print("wrote", OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    build()

