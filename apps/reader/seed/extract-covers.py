"""Extract cover images from the demo EPUBs into `seed/covers/`.

Demo-only helper: real uploads extract covers in the browser via epub.js.
"""
import json
import os
import posixpath
import re
import zipfile

from lxml import etree

EPUBS = [
    "alice.epub",
    "art-of-war.epub",
    "metamorphosis.epub",
    "pride.epub",
    "zhuyi-prose.epub",
]

NS = {
    "c": "urn:oasis:names:tc:opendocument:xmlns:container",
    "opf": "http://www.idpf.org/2007/opf",
    "dc": "http://purl.org/dc/elements/1.1/",
}


def extract(name: str) -> dict | None:
    path = os.path.join("seed", "epubs", name)
    with zipfile.ZipFile(path) as archive:
        container = etree.fromstring(archive.read("META-INF/container.xml"))
        rootfile = container.find(".//c:rootfile", NS)
        if rootfile is None:
            return None
        opf_path = rootfile.get("full-path")
        opf = etree.fromstring(archive.read(opf_path))
        base = posixpath.dirname(opf_path)

        title = opf.findtext(".//dc:title", namespaces=NS, default="").strip()
        creator = opf.findtext(".//dc:creator", namespaces=NS, default="").strip()

        cover_id = None
        for meta in opf.findall(".//opf:meta", NS):
            if meta.get("name") == "cover":
                cover_id = meta.get("content")

        href = None
        items = opf.findall(".//opf:manifest/opf:item", NS)
        if cover_id:
            for item in items:
                if item.get("id") == cover_id:
                    href = item.get("href")
                    break
        if not href:
            for item in items:
                if "cover" in (item.get("id") or "").lower() or "cover" in (item.get("href") or "").lower():
                    if (item.get("media-type") or "").startswith("image/"):
                        href = item.get("href")
                        break
        if not href:
            for item in items:
                if (item.get("media-type") or "").startswith("image/"):
                    href = item.get("href")
                    break
        if not href:
            return None

        target = posixpath.normpath(posixpath.join(base, href))
        data = archive.read(target)
        ext = os.path.splitext(target)[1].lower()
        if ext not in (".jpg", ".jpeg", ".png", ".webp", ".gif"):
            ext = ".jpg"
        output = os.path.join("seed", "covers", os.path.splitext(name)[0] + ext)
        os.makedirs(os.path.dirname(output), exist_ok=True)
        with open(output, "wb") as handle:
            handle.write(data)
        return {
            "file": name,
            "title": re.sub(r"\s+", " ", title),
            "author": re.sub(r"\s+", " ", creator),
            "cover": output.replace("\\", "/"),
        }


if __name__ == "__main__":
    results = []
    for name in EPUBS:
        info = extract(name)
        if info:
            print("cover:", info["file"], "->", info["cover"], "|", info["title"], "|", info["author"])
            results.append(info)
        else:
            print("no cover for", name)
    with open(os.path.join("seed", "epub-meta.json"), "w", encoding="utf-8") as handle:
        json.dump(results, handle, ensure_ascii=False, indent=2)
