"""Remove mobile phone numbers from a report before it is published.

The author list on the cover also loses its 팀장/팀원 and cohort (39기) columns, so
it shows names only.

Reads the approved PDF and writes a separate public copy; the original is never
modified. Numbers can be real text, outlined shapes or part of a picture, so
the first pages are also read by OCR. The result is checked again and the run
fails rather than publishing a number that could not be removed. Only counts
are printed: the output reaches public workflow logs.
"""
import csv
import io
import json
import os
import re
import subprocess
import sys

import pymupdf

# Reports print author contacts on the cover, so OCR reads only these pages.
OCR_PAGES = 2
OCR_SCALE = 3
SEPARATOR = r'[ \t\-\u2010-\u2015\u2212.\u00b7)]{0,3}'
PHONE = re.compile(r'(?<![\d.,])01[016789]' + SEPARATOR + r'\d{3,4}' + SEPARATOR + r'\d{4}(?![\d,])')
ROLE = re.compile(r'\s*(팀\s?[장원])\s*[:：]?\s*(?=$|\d{1,3}\s?기|[가-힣]{2,4}(?![가-힣]))')
COHORT = re.compile(r'\s*(\d{1,3}\s?기)\s*(?=$|[가-힣]{2,4}(?![가-힣]))')
FLAGS = pymupdf.TEXT_PRESERVE_WHITESPACE | pymupdf.TEXT_PRESERVE_LIGATURES
KEEP_ART, KEEP_IMAGE = pymupdf.PDF_REDACT_LINE_ART_NONE, pymupdf.PDF_REDACT_IMAGE_NONE


def text_rows(page):
    """Printed rows as (text, glyph boxes); a wide gap becomes a newline with no box."""
    glyphs = [(c['c'], pymupdf.Rect(c['bbox'])) for block in page.get_text('rawdict', flags=FLAGS)['blocks']
              for line in block.get('lines', []) for span in line['spans'] for c in span['chars']]
    # Join glyphs printed on one row even when the PDF stores them as separate
    # lines, but never join different rows into one number.
    rows = []
    for char, box in glyphs:
        middle = (box.y0 + box.y1) / 2
        row = next((r for r in rows if abs(r[0] - middle) < max(1, box.height * .3)), None)
        if row is None:
            row = (middle, [])
            rows.append(row)
        row[1].append((char, box))
    for _, row in rows:
        row.sort(key=lambda g: g[1].x0)
        text, boxes = '', []
        for char, box in row:
            if boxes and boxes[-1] is not None and box.x0 - boxes[-1].x1 > box.height * 1.5:
                text += '\n'
                boxes.append(None)
            text += char[:1] or ' '
            boxes.append(box)
        yield text, boxes


def union(boxes):
    area = pymupdf.Rect()
    for box in boxes:
        area |= box
    return area


def text_boxes(page):
    """One box per number found in the text layer."""
    if not re.search('01[016789]', re.sub(r'\s', '', page.get_text(flags=FLAGS))):
        return []
    return [union(boxes[match.start():match.end()])
            for text, boxes in text_rows(page) for match in PHONE.finditer(text)]


def role_boxes(page):
    """The 팀장/팀원 and cohort cells of the author list, never the names.

    Only a 팀장 printed in the same column as a 팀원 is an author list; the words
    also appear in ordinary sentences.
    """
    roles, cohorts = [], []
    for text, boxes in text_rows(page):
        start = 0
        for cell in text.split('\n'):
            role = ROLE.match(cell)
            if role:
                roles.append((re.sub(r'\s', '', role[1]), union(boxes[start + role.start(1):start + role.end(1)])))
            cohort = COHORT.match(cell, role.end() if role else 0)
            if cohort:
                cohorts.append(union(boxes[start + cohort.start(1):start + cohort.end(1)]))
            start += len(cell) + 1
    labels = [box for name, box in roles if any(
        name != other and abs(box.x0 - near.x0) < 4 and abs(box.y0 - near.y0) < box.height * 8 for other, near in roles)]
    # A cohort counts beside a label, or further down that same column.
    beside = [c for c in cohorts if any(
        abs(c.y0 - b.y0) < b.height * .5 and 0 < c.x0 - b.x0 < b.height * 10 for b in labels)]
    column = [c for c in cohorts if any(abs(c.x0 - b.x0) < 4 and c.y0 >= b.y0 - 1 for b in beside)]
    return labels + column


def picture(page):
    return page.get_pixmap(matrix=pymupdf.Matrix(OCR_SCALE, OCR_SCALE), alpha=False)


def ocr_boxes(page):
    """One box per number a reader can see, whatever it is drawn with."""
    run = subprocess.run(['tesseract', '-', '-', '--psm', '11', '-l', 'eng', 'tsv'], input=picture(page).tobytes('png'),
                         capture_output=True, timeout=60, check=True, env={**os.environ, 'OMP_THREAD_LIMIT': '1'})
    lines = {}
    for word in csv.DictReader(io.StringIO(run.stdout.decode()), delimiter='\t', quoting=csv.QUOTE_NONE):
        if (word['text'] or '').strip():
            lines.setdefault((word['block_num'], word['par_num'], word['line_num']), []).append(word)
    found = []
    for words in lines.values():
        text, owners = '', []
        for word in words:
            if text:
                text += ' '
                owners.append(None)
            text += word['text']
            owners += [word] * len(word['text'])
        for match in PHONE.finditer(text):
            area = pymupdf.Rect()
            for word in owners[match.start():match.end()]:
                if word:
                    x, y, w, h = (int(word[k]) / OCR_SCALE for k in ('left', 'top', 'width', 'height'))
                    area |= pymupdf.Rect(x, y, x + w, y + h)
            found.append(area * page.derotation_matrix)
    return found


def overlaps(box, others):
    return any(not (box & other).is_empty and (box & other).get_area() > .3 * min(box.get_area(), other.get_area()) for other in others)


def surrounding(page, box):
    """The most common colour in the area: the panel the number is printed on."""
    pixels = page.get_pixmap(clip=box * page.rotation_matrix, alpha=False).color_topusage()[1]
    return [level / 255 for level in pixels]


def cover(page, boxes, fill=False, **options):
    for box in boxes:
        # Trim the line spacing so rows above and below are not touched.
        page.add_redact_annot(pymupdf.Rect(box.x0 - .5, box.y0 + box.height * .12, box.x1 + .5, box.y1 - box.height * .12), fill=surrounding(page, box) if fill else False)
    page.apply_redactions(text=pymupdf.PDF_REDACT_TEXT_REMOVE, **options)


def looks(page, box):
    return page.get_pixmap(matrix=pymupdf.Matrix(OCR_SCALE, OCR_SCALE), clip=box * page.rotation_matrix, alpha=False).samples


def hide(page, boxes):
    """Remove known cells, also when the visible letters are shapes or pixels."""
    before = [looks(page, box) for box in boxes]
    cover(page, boxes, graphics=KEEP_ART, images=KEEP_IMAGE)
    # Removing invisible text over outlined letters changes nothing on the page.
    for options in ({'graphics': pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED, 'images': KEEP_IMAGE},
                    {'graphics': KEEP_ART, 'images': pymupdf.PDF_REDACT_IMAGE_PIXELS, 'fill': True}):
        left = [n for n, box in enumerate(boxes) if looks(page, box) == before[n]]
        if not left:
            return
        cover(page, [pymupdf.Rect(b.x0 - 1.5, b.y0 - 2, b.x1 + 1.5, b.y1 + 2) for b in (boxes[n] for n in left)], **options)


def clean(page, ocr):
    boxes = text_boxes(page)
    seen = ocr_boxes(page) if ocr else []
    for box in seen:
        if not overlaps(box, boxes):
            boxes.append(box)
    if not boxes:
        return 0
    cover(page, boxes, graphics=KEEP_ART, images=KEEP_IMAGE)
    # The visible digits may be shapes or pixels under (or without) the text.
    left = ocr_boxes(page) if ocr else []
    if left:
        grown = [pymupdf.Rect(b.x0 - 1.5, b.y0 - 2, b.x1 + 1.5, b.y1 + 2) for b in left]
        cover(page, grown, graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED, images=KEEP_IMAGE)
        left = ocr_boxes(page)
    if left:
        grown = [pymupdf.Rect(b.x0 - 1.5, b.y0 - 2, b.x1 + 1.5, b.y1 + 2) for b in left]
        # Clearing pixels leaves a white hole, so paint the panel colour over it.
        cover(page, grown, fill=True, graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED, images=pymupdf.PDF_REDACT_IMAGE_PIXELS)
    return len(boxes)


def main(source, destination):
    with pymupdf.open(source) as pdf:
        pages, removed, changed = len(pdf), 0, set(range(OCR_PAGES))
        roles = role_boxes(pdf[0]) if pages else []
        if roles:
            hide(pdf[0], roles)
        for page in pdf:
            count = clean(page, page.number < OCR_PAGES)
            if count:
                removed += count
                changed.add(page.number)
        if not removed and not roles:
            return {'phones': 0, 'roles': 0}
        # A full rewrite drops the replaced page contents from the file.
        pdf.save(destination, garbage=2, deflate=True, use_objstms=1)
    with pymupdf.open(destination) as result:
        if len(result) != pages:
            raise RuntimeError('Invalid redacted document')
        if any(text_boxes(page) or (page.number < OCR_PAGES and ocr_boxes(page))
               for page in result if page.number in changed):
            raise RuntimeError('phone_left')
    return {'phones': removed, 'roles': len(roles)}


if __name__ == '__main__':
    print(json.dumps(main(*sys.argv[1:3])))
