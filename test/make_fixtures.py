"""Writes the PDF and EPUB files used by reader.mjs. Needs PyMuPDF for the PDFs: python test/make_fixtures.py"""
import os
import zipfile
import pymupdf

here = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')
os.makedirs(here, exist_ok=True)

LEFT = ["Rivers shape the land slowly. Over thou-", "sands of years they cut valleys, carry sand", "to the sea and feed the plains on both", "sides of their banks.",
        "", "People have always settled near water. The", "oldest cities grew beside rivers because", "boats were the cheapest way to move goods."]
RIGHT = ["Floods are the price of this comfort. A", "wet spring can raise the water by several", "metres in a single night.",
         "", "Engineers now prefer to give rivers more", "room instead of building higher walls."]

doc = pymupdf.open()
page = doc.new_page(width=595, height=842)
page.draw_rect(pymupdf.Rect(0, 0, 595, 90), color=None, fill=(0.1, 0.2, 0.4))
page.insert_text((50, 55), "How Rivers Build Countries", fontsize=24, color=(1, 1, 1))
for x, col in ((50, LEFT), (310, RIGHT)):
    y = 140
    for line in col:
        if line:
            page.insert_text((x, y), line, fontsize=11)
        y += 15
page.insert_text((245, 400), "PREAMBLE TEXT", fontsize=11)
page.insert_text((50, 415), "The assembly met in the old town hall and agreed on the rules that follow below.", fontsize=11)
page.insert_text((50, 300), "Attention(Q, K, V) = softmax(QK) + mc2", fontsize=11)
page.insert_text((560, 600), "turned margin note", fontsize=9, rotate=90)
for n in range(2, 13):
    doc.new_page(width=595, height=842).insert_text((50, 100), f"This is the text of page number {n} in the report.", fontsize=12)
doc.save(os.path.join(here, 'rivers.pdf'))
doc.save(os.path.join(here, 'locked.pdf'), encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw='owner', user_pw='test')

scan = pymupdf.open()
scan.new_page(width=300, height=300).insert_image(pymupdf.Rect(20, 20, 280, 280), pixmap=doc[0].get_pixmap())
scan.save(os.path.join(here, 'scan.pdf'))

PORT = 11535  # the test web server, which counts requests to /leak
png = doc[0].get_pixmap(dpi=20).tobytes('png')
X = '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>t</title><style>body{display:none}</style></head><body>%s</body></html>'
with zipfile.ZipFile(os.path.join(here, 'book.epub'), 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('mimetype', 'application/epub+zip', zipfile.ZIP_STORED)
    z.writestr('META-INF/container.xml', '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
    z.writestr('OEBPS/book.opf', '''<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The Lighthouse</dc:title></metadata>
<manifest><item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/><item id="c1" href="text/one%20a.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/two.xhtml" media-type="application/xhtml+xml"/>
<item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="p" href="img/p.png" media-type="image/png"/></manifest><spine><itemref idref="cover"/><itemref idref="c1"/><itemref idref="c2"/></spine></package>''')
    z.writestr('OEBPS/nav.xhtml', X % '<nav epub:type="toc"><ol><li><a href="text/one%20a.xhtml">Arrival</a></li><li><a href="text/two.xhtml">The Storm</a></li></ol></nav>')
    z.writestr('OEBPS/cover.xhtml', X % '<img src="img/p.png" alt=""/>')
    z.writestr('OEBPS/text/one a.xhtml', X % f'''<h1>Arrival</h1><p id="name" onclick="window.pwned=1">The boat reached the <em>island</em> just before dark.</p>
<script>window.pwned=1</script><img src="http://localhost:{PORT}/leak.png" onerror="window.pwned=1"/><iframe src="http://localhost:{PORT}/leak"></iframe><img src="../img/p.png" alt="map"/>
<p>Nobody was waiting on the pier. See <a href="two.xhtml#note">the note</a> or <a href="javascript:window.pwned=1">this</a>.</p>''')
    z.writestr('OEBPS/text/two.xhtml', X % '<h1>The Storm</h1><p>At midnight the wind turned north.</p><div style="height:10px"/><p id="note">The keeper never explained the note.</p>')
    z.writestr('OEBPS/img/p.png', png)
with zipfile.ZipFile(os.path.join(here, 'drm.epub'), 'w', zipfile.ZIP_DEFLATED) as z:
    with zipfile.ZipFile(os.path.join(here, 'book.epub')) as src:
        for n in src.namelist():
            z.writestr(n, src.read(n))
    z.writestr('META-INF/encryption.xml', '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:CipherData><enc:CipherReference URI="OEBPS/cover.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>')
print(os.listdir(here))

# --- subtitles (made-up dialogue) ---
def put(name, data):
    with open(os.path.join(here, name), 'wb') as f:
        f.write(data)

SRT = '''1
00:00:01,000 --> 00:00:03,500
I've been thinking about what you said

2
00:00:03,600 --> 00:00:05,900
the night before we left the city.

3
00:00:06,000 --> 00:00:08,000
<i>- Where is she?</i>
- She left an hour ago.

4
00:00:08,200 --> 00:00:09,000
♪ ♪

5
00:00:20,000 --> 00:00:22,000
{\\an8}Nobody told me she was leaving.

6
00:00:22,100 --> 00:00:24,000
这一句已经是中文。
'''
put('talk.srt', SRT.replace('\n', '\r\n').encode('utf-8'))
put('talk.vtt', '''WEBVTT - sample

NOTE keep this comment

intro
00:01.000 --> 00:03.500 line:80% align:center
<v Ana>Close the <b>door</b> &amp; sit down.

00:04.000 --> 00:06.000
We don't have much time.
'''.encode('utf-8'))
put('talk.ass', '''[Script Info]
Title: sample
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Arial,20

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\an8\\fad(200,200)}The train leaves at six,\\Nso don't be late.
Dialogue: 0,0:00:03.20,0:00:05.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}
Comment: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,Translator note, do not touch
Dialogue: 0,0:00:06.00,0:00:08.00,Default,,0,0,0,,I promise, I'll be there.
'''.encode('utf-8'))
put('sjis.srt', '1\n00:00:01,000 --> 00:00:03,000\n彼が来る前に片付けておかないと\n\n2\n00:00:03,100 --> 00:00:05,000\n怒られるよ。\n'.encode('shift_jis'))

# --- comic pages, drawn here ---
from PIL import Image, ImageDraw, ImageFont  # noqa: E402
import io  # noqa: E402
FONTS = 'C:/Windows/Fonts/'

def comic(bubbles, upright, panel=(205, 210, 215)):
    im = Image.new('RGB', (800, 1000), 'white')
    d = ImageDraw.Draw(im)
    for box in ((25, 25, 775, 480), (25, 510, 775, 975)):
        d.rectangle(box, fill=panel, outline='black', width=5)
        d.ellipse((80, box[3] - 220, 200, box[3] - 100), fill=(240, 220, 200), outline='black', width=4)
        d.rectangle((100, box[3] - 100, 180, box[3] - 5), fill=(60, 60, 90))
    for cx, cy, rx, ry, lines in bubbles:
        d.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), fill='white', outline='black', width=4)
        if upright:
            font = ImageFont.truetype(FONTS + 'YuGothB.ttc', 34)
            for i, line in enumerate(lines):
                for j, c in enumerate(line):
                    d.text((cx + len(lines) * 21 - 38 - i * 42, cy - max(map(len, lines)) * 18 + j * 37), c, font=font, fill='black')
        else:
            font = ImageFont.truetype(FONTS + 'comicbd.ttf', 27)
            for i, line in enumerate(lines):
                d.text((cx - d.textlength(line, font=font) / 2, cy - len(lines) * 17 + i * 34), line, font=font, fill='black')
    out = io.BytesIO()
    im.save(out, 'PNG')
    return out.getvalue()

en = comic([(400, 130, 190, 85, ['WHERE HAVE YOU', 'BEEN ALL NIGHT?']), (540, 640, 200, 100, ['I WAS FIXING', 'THE BOAT IN', 'THE HARBOUR.'])], False)
ja = comic([(600, 190, 110, 140, ['どうして', 'ここに', 'いるの？']), (420, 680, 100, 130, ['君を', '待って', 'いたんだ'])], True)
blank = comic([], False)
put('comic-en.png', en)
put('comic-ja.png', ja)
with zipfile.ZipFile(os.path.join(here, 'comic.cbz'), 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('ch1/page10.png', blank)  # read after page2
    z.writestr('ch1/page1.png', en)
    z.writestr('ch1/page2.png', ja)
    z.writestr('__MACOSX/ch1/._page1.png', b'x')
    z.writestr('ComicInfo.xml', '<x/>')
