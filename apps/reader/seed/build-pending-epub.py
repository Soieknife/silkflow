"""Builds a second small Chinese EPUB used to demo the moderation queue.

Contains 桃花源记 (陶渊明) and 陋室铭 (刘禹锡), both public domain.
Run from `apps/reader`: python seed/build-pending-epub.py
"""
import json
import os
import re
import urllib.parse
import urllib.request
import zipfile

from lxml import html as LH
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join("seed", "epubs", "taohuayuan.epub")
COVER = os.path.join("seed", "covers", "taohuayuan.jpg")
TITLE = "桃花源记 · 陋室铭"
AUTHOR = "陶渊明 / 刘禹锡"
PAGES = [("桃花源記", "陶渊明"), ("陋室銘", "刘禹锡")]
USER_AGENT = "SilkFlowSeed/1.0 (demo; contact: hello@silkflow.app)"


def fetch(page: str) -> list[str]:
    url = (
        "https://zh.wikisource.org/w/api.php?action=parse&format=json&prop=text&page="
        + urllib.parse.quote(page)
        + "&formatversion=2&variant=zh-hans"
    )
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=40) as response:
        payload = json.load(response)
    doc = LH.fromstring(payload["parse"]["text"])
    for bad in doc.xpath("//table|//style|//script|//div[contains(@class,'noprint')]"):
        bad.drop_tree()
    paragraphs = []
    skip_markers = ("公有领域", "Public domain", "版权期限", "这部作品", "此作品")
    for node in doc.xpath("//p"):
        text = re.sub(r"\s+", " ", node.text_content().replace("\u200b", "")).strip()
        if any(marker in text for marker in skip_markers):
            continue
        if len(text) > 4:
            paragraphs.append(text)
    return paragraphs


def escape(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def font(size: int):
    for path in ("C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simsun.ttc"):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def cover() -> None:
    image = Image.new("RGB", (1200, 1600), (122, 79, 42))
    draw = ImageDraw.Draw(image)
    draw.text((110, 240), "桃花源记", font=font(120), fill=(247, 240, 228))
    draw.text((110, 420), "陋室铭", font=font(96), fill=(240, 226, 203))
    draw.text((110, 620), "陶渊明 · 刘禹锡", font=font(44), fill=(232, 212, 184))
    draw.text((110, 1430), "SilkFlow 演示", font=font(34), fill=(214, 186, 150))
    image.save(COVER, "JPEG", quality=88)


def build() -> None:
    cover()
    texts = [(title, author, fetch(title)) for title, author in PAGES]
    for title, _, paragraphs in texts:
        print(title, len(paragraphs), "paragraphs")

    with zipfile.ZipFile(OUT, "w") as archive:
        archive.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        archive.writestr(
            "META-INF/container.xml",
            '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
        )
        manifest = [
            '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
            '<item id="css" href="style.css" media-type="text/css"/>',
            '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>',
            '<item id="cover-image" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>',
        ]
        spine = ['<itemref idref="cover"/>']
        for index, (title, author, paragraphs) in enumerate(texts, start=1):
            archive.writestr(
                f"OEBPS/text/{index:02d}.xhtml",
                f'<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-Hans" lang="zh-Hans"><head><title>{title}</title><link rel="stylesheet" type="text/css" href="../style.css"/></head><body><h1>{title}</h1><p class="meta">{author}</p>'
                + "".join(f"<p>{escape(paragraph)}</p>" for paragraph in paragraphs)
                + "</body></html>",
            )
            manifest.append(
                f'<item id="ch{index}" href="text/{index:02d}.xhtml" media-type="application/xhtml+xml"/>'
            )
            spine.append(f'<itemref idref="ch{index}"/>')

        archive.writestr(
            "OEBPS/style.css",
            'body{font-family:"Songti SC","Noto Serif CJK SC",serif;line-height:2;margin:0 5%}h1{font-size:1.7em;margin:1.6em 0 .4em}p{text-indent:2em;margin:0 0 1em;text-align:justify}p.meta{text-indent:0;color:#8a7358;font-size:.85em;margin-bottom:1.6em}',
        )
        archive.writestr(
            "OEBPS/cover.xhtml",
            '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-Hans" lang="zh-Hans"><head><title>封面</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body><div><img src="images/cover.jpg" alt="封面"/></div></body></html>',
        )
        archive.writestr(
            "OEBPS/nav.xhtml",
            '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-Hans" lang="zh-Hans"><head><title>目录</title></head><body><nav epub:type="toc" id="toc"><h1>目录</h1><ol>'
            + "".join(f'<li><a href="text/{i:02d}.xhtml">{t}</a></li>' for i, (t, _, _) in enumerate(texts, start=1))
            + "</ol></nav></body></html>",
        )
        archive.writestr(
            "OEBPS/content.opf",
            f'<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="zh-Hans"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">silkflow-demo-taohuayuan</dc:identifier><dc:title>{TITLE}</dc:title><dc:creator>{AUTHOR}</dc:creator><dc:language>zh</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta><meta name="cover" content="cover-image"/></metadata><manifest>'
            + "".join(manifest)
            + "</manifest><spine>"
            + "".join(spine)
            + "</spine></package>",
        )
        with open(COVER, "rb") as handle:
            archive.writestr("OEBPS/images/cover.jpg", handle.read())

    print("wrote", OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    build()


