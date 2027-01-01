"""Handle exact source echoes on a completed, validated literal extraction."""
import re

WORD = re.compile(r'(["«„“\'])([^\W\d_]{2,48})(["»“”\'])')
PAIRS = dict(zip("«„“'\"", "»“”'\""))
INSTRUCTION = ('Answer this self-contained question directly. Use only the given text or numbers. '
               'No tools needed. Return only the requested result. Extract one letter only. '
               'Never repeat the source word. The locally computed literal result is ')

def checked_letter(text, message, reason):
    if reason != 'stop' or message.get('tool_calls') or not isinstance(text,str) or len(text)>4096 or text.count(INSTRUCTION)!=1:
        return message
    _,_,tail=text.partition(INSTRUCTION)
    detail,_,question=tail.partition('\n\n')
    matches=list(WORD.finditer(question))
    if len(matches)!=1 or '\n' in question.strip() or not re.search(r'\b(last|letzten|letzte|dernière|finale?|últim[ao])\b',question,re.I):
        return message
    left,word,right=matches[0].groups()
    if PAIRS[left]!=right or word!=(message.get('content') or '').strip():
        return message
    # Only the original final letter or the same lowercased letter can be returned.
    for letter in (word[-1],word[-1].lower()):
        if len(letter)==1 and detail==f'"{letter}". Copy that exact value without quotes. Output length: 1 character.':
            return {**message,'content':letter}
    return message
