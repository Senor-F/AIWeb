"""Small Markdown to Pango markup converter for chat replies.

Returns blocks: ("text", markup) for prose, ("code", plain_text) for fenced code, which the chat
shows in a monospace box, and ("table", rows) for tables: a list of rows of cell markup, the
first row being the header. Every tag it writes is closed, so partial text
(while a reply streams) is always valid markup.
"""

import re
from html import escape

_INLINE = [
    (re.compile(r"\*\*(?=\S)(.+?)(?<=\S)\*\*"), r"<b>\1</b>"),
    (re.compile(r"__(?=\S)(.+?)(?<=\S)__"), r"<b>\1</b>"),
    (re.compile(r"(?<![\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])"), r"<i>\1</i>"),
    (re.compile(r"(?<!\w)_(?=\S)(.+?)(?<=\S)_(?!\w)"), r"<i>\1</i>"),
    (re.compile(r"~~(?=\S)(.+?)(?<=\S)~~"), r"<s>\1</s>"),
]
_LINK = re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)\)")
_BARE_URL = re.compile(r"(?<![\"'>=])\bhttps?://[^\s<>\"']+[^\s<>\"'.,;:!?)]")
_HEADING = re.compile(r"^(#{1,6})\s+(.*)$")
_BULLET = re.compile(r"^(\s*)[-*+]\s+(.*)$")
_NUMBERED = re.compile(r"^(\s*)(\d+)[.)]\s+(.*)$")
_SIZES = {1: "x-large", 2: "large", 3: "medium"}


def _inline(text):
    """Escape, then apply code spans, links and emphasis. Code spans are kept out of the rest."""
    parts = re.split(r"(`[^`]+`)", text)
    out = []
    for part in parts:
        if len(part) > 1 and part.startswith("`") and part.endswith("`"):
            out.append(f'<span font_family="monospace" background="#8884">{escape(part[1:-1], quote=False)}</span>')
            continue
        s = escape(part, quote=False)
        links = []

        def keep(label, url, links=links):
            # s is already escaped, so the URL is valid inside the attribute as it stands.
            links.append(f'<a href="{url}">{label}</a>')
            return f"\x00{len(links) - 1}\x00"

        s = _LINK.sub(lambda m: keep(m.group(1), m.group(2)), s)
        s = _BARE_URL.sub(lambda m: keep(m.group(0), m.group(0)), s)
        for pattern, repl in _INLINE:
            s = pattern.sub(repl, s)
        s = re.sub(r"\x00(\d+)\x00", lambda m: links[int(m.group(1))], s)
        out.append(s)
    return "".join(out)


def _line(line):
    m = _HEADING.match(line)
    if m:
        size = _SIZES.get(len(m.group(1)), "medium")
        return f'<span size="{size}" weight="bold">{_inline(m.group(2))}</span>'
    m = _BULLET.match(line)
    if m:
        return f"{m.group(1)}  • {_inline(m.group(2))}"
    m = _NUMBERED.match(line)
    if m:
        return f"{m.group(1)}  {m.group(2)}. {_inline(m.group(3))}"
    if re.fullmatch(r"\s*([-*_])(\s*\1){2,}\s*", line):
        return "────────────"
    if line.startswith(">"):
        return f'<span foreground="#888">┃ {_inline(line.lstrip("> "))}</span>'
    return _inline(line)


_TABLE_RULE = re.compile(r"^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$")


def _table(lines):
    """Rows of cell markup; the |---| rule line is dropped, \\| stays a literal bar."""
    rows = []
    for line in lines:
        if _TABLE_RULE.match(line):
            continue
        s = line.strip()
        s = s[1:] if s.startswith("|") else s
        s = s[:-1] if s.endswith("|") and not s.endswith("\\|") else s
        cells = re.split(r"(?<!\\)\|", s)
        rows.append([_inline(c.strip().replace("\\|", "|")) for c in cells])
    return rows


def blocks(text):
    result = []
    prose, code = [], None

    def flush_prose():
        if any(p.strip() for p in prose):
            result.append(("text", "\n".join(_line(p) for p in prose).strip("\n")))
        prose.clear()

    lines = text.split("\n")
    i = 0
    while i < len(lines):
        line = lines[i]
        if code is not None:
            if line.lstrip().startswith("```"):
                result.append(("code", "\n".join(code)))
                code = None
            else:
                code.append(line)
        elif line.lstrip().startswith("```"):
            flush_prose()
            code = []
        elif line.lstrip().startswith("|"):
            flush_prose()
            table = []
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                table.append(lines[i])
                i += 1
            result.append(("table", _table(table)))
            continue
        else:
            prose.append(line)
        i += 1
    if code is not None:  # still streaming: show what has arrived
        result.append(("code", "\n".join(code)))
    flush_prose()
    return result
