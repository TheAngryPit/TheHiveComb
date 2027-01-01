"""Verify only completed, digits-only answers to explicit single-word letter counts."""
import re
import unicodedata

MARKER = ("Answer this self-contained question directly. Use only the given text or numbers. "
          "No tools needed. Return only the requested result. Letter positions: ")
COUNT = re.compile(
    r"(?:how many letters are in|count the letters (?:in|of)|quantas letras tem|"
    r"conta as letras de|wie viele buchstaben hat|combien de lettres contient|"
    r"¿?cuántas letras tiene) ([«„“'\"]) *([^\W\d_]{1,24}) *([»“”'\"])"
    r"(?:[?.] | und )(?:antworte nur mit (?:einer ziffer|ziffern)|"
    r"(?:respond|reply) with digits only|responde apenas com o número em algarismos|"
    r"réponds uniquement en chiffres|responde solo con el número en cifras)\.?",
    re.I)
PAIRS = dict(zip("«„“'\"", "»“”'\""))


def check_count(content, message, reason):
    if (reason != "stop" or message.get("tool_calls") or not isinstance(content, str)
            or len(content) > 4096 or content.count(MARKER) != 1
            or not re.fullmatch(r"[0-9]{1,2}", (message.get("content") or "").strip())):
        return message
    _, _, tail = content.partition(MARKER)
    details, _, prompt = tail.partition("\n\n")
    match = COUNT.fullmatch(unicodedata.normalize("NFC", prompt.strip()))
    if not match or PAIRS[match[1]] != match[3] or not match[2].isalpha():
        return message
    word = match[2]
    total = str(len(word))
    positions = ", ".join(f"{i}={c}" for i, c in enumerate(word, 1))
    expected = (f'{positions}. The locally computed literal result is "{total}". '
                f'Copy that exact value without quotes. Output length: {len(total)} '
                + ("character." if len(total) == 1 else "characters."))
    if unicodedata.normalize("NFC", details) != expected or message["content"].strip() == total:
        return message
    return {**message, "content": total}
